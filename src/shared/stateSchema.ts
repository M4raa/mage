import { z } from 'zod';

// ÚNICA declaración de la forma del workspace persistido. Los tipos (`PersistedTab`, `PersistedWorkspace` en
// `state.ts`) se DERIVAN de aquí, no se escriben a mano (ver docs/arquitectura/ipc-y-compartido.md#invariantes-y-trampas).
//
// Módulo aparte porque el renderer importa `WORKSPACE_STATE_VERSION` como VALOR de `state.ts`: con el esquema
// allí, ese import arrastraría Zod al bundle del renderer. `state.ts` referencia este módulo con un import de
// SOLO TIPO.
//
// Derivar y no declarar dos veces: el esquema es LAXO en la frontera (valida forma y tipos; los campos extra los
// BORRA, para no propagar datos corruptos) y `load`/`save` devuelven y escriben `result.data`. Un campo que exista
// en el TIPO pero no aquí se pierde en silencio en la ida y en la vuelta (ya ocurrió con `pinned`, `colorIndex`,
// `splitTabId` y `splitDirection`).

// Una pestaña persistida = una conversación reabrible ligada a {cuenta, proyecto, modelo}.
export const PERSISTED_TAB_SCHEMA = z.object({
  id: z.string().min(1),
  accountId: z.string(), // configDir de la cuenta (ruta, NO un secreto)
  accountAlias: z.string(),
  cwd: z.string(),
  model: z.string(),
  provider: z.string(),
  title: z.string(),
  projectId: z.string().min(1).optional(),
  // Un estado guardado antiguo puede traer el campo de las conversaciones privadas (retiradas): Zod
  // descarta las claves que el esquema no declara, así que la pestaña se lee como cualquier otra.
  // Config dir de la ultima sesion. Ausente en pestañas nunca arrancadas.
  resolvedConfigDir: z.string().optional(),
  sessionId: z.string().optional(), // presente solo si la sesion llego a crearse (permite --resume)
  effort: z.string().optional(), // nivel --effort
  ultracode: z.boolean().optional(), // Ultracode (solo Claude), de arranque
  maxBudgetUsdCents: z.number().int().positive().optional(), // tope --max-budget-usd, centavos enteros
  // `.catch(undefined)`: un modo que esta versión no conoce no tumba la restauración del workspace entero.
  permissionMode: z.enum(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']).optional().catch(undefined),
  // Marcas de tiempo para ORDENAR el sidebar por recencia (ms epoch). Ausentes en estados
  // persistidos anteriores: la fusion cae al mtime de la transcripcion.
  createdAtMs: z.number().int().positive().optional(),
  lastMessageAtMs: z.number().int().positive().optional(),
  // Tools con "Permitir siempre aqui" concedido en esta conversacion (2.3b). Se persiste en los DOS
  // sitios a proposito: aqui, para que una pestana restaurada al arrancar siga teniendo sus reglas sin
  // ir al indice; y en el indice de conversaciones, para que sobrevivan al cierre de la pestana y a
  // reabrir la conversacion desde el historial.
  alwaysAllowTools: z.array(z.string().min(1)).optional(),
  pinned: z.boolean().optional(),
  accountPinned: z.boolean().optional(),
  worktreeOff: z.boolean().optional(),
  colorIndex: z.number().int().min(0).optional(), // indice de acento del tema (0..5)
  // Nombre puesto en Mage que aun no llego al CLI (`-n` en Claude, `/rename` en el runtime propio). Opcional: un
  // estado anterior sin el campo parsea igual.
  pendingCliTitle: z.string().min(1).optional(),
  // PR vinculado a la pestaña: el que vigila main. `prDismissed` es el que el usuario quito con
  // la ✕, para no volver a vincularlo solo; `prAutoFix`, la casilla «Ofrecer arreglo» de ese PR (apagada):
  // encendida, un CI roto se avisa y se ofrece, nunca se envía solo. Conserva el nombre para leer el estado ya guardado.
  // `.catch(undefined)`: un valor raro deja la pestaña sin PR, no sin restaurar.
  prNumber: z.number().int().positive().optional().catch(undefined),
  prDismissed: z.number().int().positive().optional().catch(undefined),
  prAutoFix: z.boolean().optional().catch(undefined),
  // Tramos de una conversación migrada de proveedor (ver `ConversationPrefs.answeredBy`). Raros: se pierden, no la pestaña.
  answeredBy: z.array(z.object({ provider: z.string().min(1), untilMs: z.number().int().nonnegative() })).optional().catch(undefined),
});

// Árbol de división del centro: N paneles anidando divisiones binarias (generaliza `splitTabId`/`splitDirection`,
// que admitían un solo segundo panel). Cada HOJA es un GRUPO de pestañas con su propia barra (como los «grupos
// de editor» de VS Code). Interfaces declaradas a mano porque `z.lazy()` recursivo no puede inferir su propio
// tipo sin una anotación explícita.
export interface SplitLeafShape {
  readonly kind: 'leaf';
  readonly tabIds: readonly string[]; // nunca vacia: una hoja vacia no existe, colapsa
  readonly activeTabId: string; // SIEMPRE uno de `tabIds`
}
export interface SplitNodeShape {
  readonly kind: 'split';
  readonly direction: 'row' | 'col';
  readonly ratio: number; // 0..1, fraccion que ocupa `a` frente a `b`
  readonly a: SplitLayoutShape;
  readonly b: SplitLayoutShape;
}
export type SplitLayoutShape = SplitLeafShape | SplitNodeShape;

// Hoja en la forma ACTUAL (grupo). `activeTabId` se NORMALIZA en vez de rechazar el fichero entero:
// un estado persistido con la activa fuera del grupo es recuperable (se activa la primera), y tirar
// todo el workspace por eso le costaria al usuario sus pestañas.
const LEAF_GROUP_SCHEMA = z
  .object({
    kind: z.literal('leaf'),
    tabIds: z.array(z.string()).min(1),
    activeTabId: z.string(),
  })
  .transform(
    (raw): SplitLeafShape => ({
      kind: 'leaf',
      tabIds: raw.tabIds,
      activeTabId: raw.tabIds.includes(raw.activeTabId) ? raw.activeTabId : raw.tabIds[0]!,
    }),
  );

// Forma heredada de la hoja (una hoja = UNA pestaña). Se acepta en la LECTURA y se migra a un grupo de una, como
// hace `fromLegacySplit` con `splitTabId`/`splitDirection`. La escritura solo produce la forma de grupo.
const LEGACY_LEAF_SCHEMA = z
  .object({ kind: z.literal('leaf'), tabId: z.string() })
  .transform((raw): SplitLeafShape => ({ kind: 'leaf', tabIds: [raw.tabId], activeTabId: raw.tabId }));

// `z.ZodType<Salida, Entrada>`: la entrada es `unknown` porque las dos formas de hoja se
// transforman, así que el tipo de entrada no coincide con el de salida.
export const SPLIT_LAYOUT_SCHEMA: z.ZodType<SplitLayoutShape, unknown> = z.lazy(() =>
  z.union([
    LEAF_GROUP_SCHEMA,
    LEGACY_LEAF_SCHEMA,
    z.object({
      kind: z.literal('split'),
      direction: z.enum(['row', 'col']),
      ratio: z.number().min(0).max(1),
      a: SPLIT_LAYOUT_SCHEMA,
      b: SPLIT_LAYOUT_SCHEMA,
    }),
  ]),
);

export const WORKSPACE_SCHEMA = z.object({
  version: z.number(),
  activeTabId: z.string(),
  tabs: z.array(PERSISTED_TAB_SCHEMA),
  // Fuente de verdad cuando está presente. Las dos de abajo son la forma heredada (como mucho un segundo panel
  // FIJO): se aceptan en la LECTURA para migrar un fichero escrito por una versión anterior (ver
  // `workspaceView.ts`); la escritura solo produce `splitLayout`. Se validan las tres por separado a propósito:
  // `restoreTabs` decide qué hacer con cada combinación en vez de descartar entero un fichero al que le falta una.
  splitLayout: SPLIT_LAYOUT_SCHEMA.optional(),
  splitTabId: z.string().optional(),
  splitDirection: z.enum(['row', 'col']).optional(),
});
