import { z } from 'zod';
import type { AppSettings } from '@shared/settings';
import {
  ACCOUNT_ACCENT_COUNT,
  CLOSE_BEHAVIORS,
  DEFAULT_APP_SETTINGS,
  DEFAULT_DELEGATION,
  DEFAULT_KEEP_ALIVE,
  DELEGATION_DEPTH_MAX,
  DELEGATION_DEPTH_MIN,
  DEFAULT_PERMISSION_MODES,
  IDLE_CLOSE_LIMITS,
  IMPORTED_CONTEXT_LIMITS,
  KEEP_ALIVE_MAX_PAUSE_MAX,
  KEEP_ALIVE_MAX_PAUSE_MIN,
  KEEP_ALIVE_MIN_CONTEXT_MAX,
  KEEP_ALIVE_MIN_CONTEXT_MIN,
  NEW_CONVERSATION_FOLDERS,
  RUNNING_TAB_CLOSE_BEHAVIORS,
  RUNTIME_SHELLS,
  PROVIDER_FILTERS,
  SCRATCH_RETENTIONS,
  THEME_PREFERENCES,
  ACCOUNT_AVATARS_PLACEMENTS,
  SEPARATOR_CONTRASTS,
  UI_SCALE_MAX,
  UI_SCALE_MIN,
  ACCOUNT_ALIAS_MAX,
  PLAN_PRICE_MAX_MICRO_USD,
  WEEKLY_WARN_MAX_PCT,
  WEEKLY_WARN_MIN_PCT,
} from '@shared/settings';
import { UI_LANGUAGE_PREFERENCES } from '@shared/i18n/language';
import { writeAtomic, type AtomicWriteDeps } from '../os/atomicFile';

// Persistencia de la configuracion de la app en userData/app-settings.json. Como WorkspaceStore: FS inyectado, lectura
// tolerante (ausente o JSON corrupto dan los valores por defecto: es config local) y escritura atomica (os/atomicFile.ts).
export interface SettingsStoreDeps extends AtomicWriteDeps {
  readonly filePath: string;
  // Marca de modificacion del fichero, para cachear sin mentir. Opcional: sin ella el store relee siempre.
  readonly mtimeMs?: (path: string) => number;
}

// Esquema laxo en la frontera: valida forma y tipos; ignora campos extra.
const NOTIFICATION_RULE_SCHEMA = z.object({
  id: z.string().min(1),
  label: z.string(),
  pattern: z.string(),
  enabled: z.boolean(),
});

const CHAT_PROJECT_SCHEMA = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  instructions: z.string(),
  cwd: z.string().min(1).nullable(),
  sessionIds: z.array(z.string().min(1)),
});

// Regla `tokenColors` de un tema de VS Code (scopes TextMate a estilo). La forma la sanea ThemeMarketService al
// importar; aqui solo se valida lo que hay en disco.
const VSCODE_TOKEN_COLOR_SCHEMA = z.object({
  scope: z.union([z.string(), z.array(z.string())]).optional(),
  settings: z.object({
    foreground: z.string().optional(),
    background: z.string().optional(),
    fontStyle: z.string().optional(),
  }),
});

// Tema importado (Open VSX): tokens = mapa de --color-mg-* -> color (strings). record laxo.
const IMPORTED_THEME_SCHEMA = z.object({
  id: z.string().min(1),
  label: z.string(),
  type: z.enum(['light', 'dark']),
  tokens: z.record(z.string(), z.string()),
  // Ausente o invalido da undefined: el tema se sigue aplicando y solo se pierde el resaltado del codigo, que cae al tema base.
  tokenColors: z.array(VSCODE_TOKEN_COLOR_SCHEMA).optional().catch(undefined),
});

// Override de atajo: forma laxa a proposito, `actionId` o `keys` invalidos (accion que ya no existe, combinacion
// malformada) se resuelven en el renderer (resolver.ts cae al valor por defecto), no aqui.
const KEYBINDING_OVERRIDE_SCHEMA = z.object({
  actionId: z.string().min(1),
  keys: z.string().min(1),
});

// Proveedor del usuario: endpoint compatible con la API de OpenAI. `baseUrl` se exige no vacia aqui y se valida a
// fondo (parseable, http o https) con `chatCompletionsUrl`, el mismo parser en la UI y en el runtime. La api key no
// se persiste aqui (vive en la boveda de main): un fichero antiguo que la traiga sale sin ella al primer guardado,
// tras `migrateLegacyProviderKeys`. `hasApiKey` es un reflejo: al cargar para el renderer manda la boveda.
const CUSTOM_PROVIDER_SCHEMA = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  baseUrl: z.string().min(1),
  hasApiKey: z.boolean().catch(false),
  models: z.array(z.object({ id: z.string().min(1), label: z.string() })),
  // Opcionales y tolerantes: un valor raro se descarta y no tira el proveedor.
  contextWindow: z.number().int().positive().optional().catch(undefined),
  supportsTools: z.boolean().optional().catch(undefined),
});

// Keep-alive de la caché. Ausente o basura da el valor por defecto; cada campo cae al suyo por separado y los enteros
// se acotan aquí también (el fichero es editable a mano).
const DELEGATION_SCHEMA = z.object({
  maxDepth: z.number().int().min(DELEGATION_DEPTH_MIN).max(DELEGATION_DEPTH_MAX).catch(DEFAULT_DELEGATION.maxDepth),
}).catch(DEFAULT_DELEGATION);

const KEEP_ALIVE_SCHEMA = z.object({
  subscriptionEnabled: z.boolean().catch(DEFAULT_KEEP_ALIVE.subscriptionEnabled),
  apiKeyEnabled: z.boolean().catch(DEFAULT_KEEP_ALIVE.apiKeyEnabled),
  minContextTokens: z.number().int().min(KEEP_ALIVE_MIN_CONTEXT_MIN).max(KEEP_ALIVE_MIN_CONTEXT_MAX).catch(DEFAULT_KEEP_ALIVE.minContextTokens),
  maxPauseHours: z.number().int().min(KEEP_ALIVE_MAX_PAUSE_MIN).max(KEEP_ALIVE_MAX_PAUSE_MAX).catch(DEFAULT_KEEP_ALIVE.maxPauseHours),
}).catch(DEFAULT_KEEP_ALIVE);

const APP_SETTINGS_SCHEMA = z.object({
  version: z.number(),
  notificationRules: z.array(NOTIFICATION_RULE_SCHEMA),
  chatProjects: z.array(CHAT_PROJECT_SCHEMA).catch([]),
  // Ids de conversación fijadas/archivadas: un valor que no sea array de cadenas no vacías cae a [].
  pinnedConversations: z.array(z.string().min(1)).catch([]),
  // Ids de los proyectos fijados: mismo trato tolerante (un fichero anterior no lo trae).
  pinnedProjects: z.array(z.string().min(1)).catch([]),
  // Orden manual de las carpetas del lateral (claves de grupo): mismo trato tolerante.
  projectOrder: z.array(z.string().min(1)).catch([]),
  // Tarjetas de proyecto plegadas (claves de grupo): mismo trato tolerante.
  collapsedProjects: z.array(z.string().min(1)).catch([]),
  // Creadoras con subsesiones plegadas (ids de conversación): mismo trato tolerante.
  collapsedBranches: z.array(z.string().min(1)).catch([]),
  archivedConversations: z.array(z.string().min(1)).catch([]),
  // `theme` opcional en disco: ausente o invalido cae a 'dark'.
  theme: z.enum(THEME_PREFERENCES).catch('dark'),
  // Colocación de los avatares y contraste de separaciones: un valor inválido cae al defecto.
  accountAvatarsPlacement: z.enum(ACCOUNT_AVATARS_PLACEMENTS).catch('top'),
  separatorContrast: z.enum(SEPARATOR_CONTRASTS).catch('normal'),
  // Entero >= 0; cualquier otra cosa cae a 0 (se reaplicarían los defaults del dock una vez).
  dockDefaultsVersion: z.number().int().min(0).catch(0),
  // `widgetEnabled` opcional en disco: ausente o invalido cae a false (el widget es opt-in).
  widgetEnabled: z.boolean().catch(false),
  // Sin la clave o con basura, apagado.
  scheduledTasksKeepAwake: z.boolean().catch(false),
  // Igual que el widget: sin la clave o con basura, apagado.
  mageMcpEnabled: z.boolean().catch(false),
  // Un valor fuera de rango o basura no puede dejar la app ilegible: se acota al rango util y, sin dato, opaca.
  backgroundOpacity: z.number().min(50).max(100).catch(100),
  // Temas importados: un array invalido se descarta a [] entero (con `.catch` no se puede descartar tema a tema).
  importedThemes: z.array(IMPORTED_THEME_SCHEMA).catch([]),
  // Id del tema importado activo; ausente/invalido -> null (tema base).
  activeThemeId: z.string().nullable().catch(null),
  // Modelo por defecto por proveedor: mapa laxo proveedor a modelo. Ausente o invalido da {} (sin preferencia).
  defaultModelByProvider: z.record(z.string(), z.string()).catch({}),
  // Modo de permiso por defecto. Ausente o basura da '' (el de la cuenta), el lado que no relaja nada.
  defaultPermissionMode: z.enum(DEFAULT_PERMISSION_MODES).catch(''),
  // Overrides de atajos: un array invalido se descarta a [] (como importedThemes). Las entradas con forma valida pero
  // `actionId` o `keys` que ya no aplican se conservan y se ignoran al resolver, nunca al guardar.
  keybindingOverrides: z.array(KEYBINDING_OVERRIDE_SCHEMA).catch([]),
  // Proveedores del usuario: ausente o invalido da [] sin perder el resto de la config (como importedThemes).
  customProviders: z.array(CUSTOM_PROVIDER_SCHEMA).catch([]),
  // Carpetas autorizadas para lanzar un agente. Cae a [] y no a «todo confiado»: al perderse el dato se vuelve a
  // preguntar, el lado seguro.
  trustedFolders: z.array(z.string().min(1)).catch([]),
  distrustedFolders: z.array(z.string().min(1)).catch([]),
  // Retencion de scratchpads. Ausente o basura da 'never', el lado que no borra nada: equivocarse hacia el borrado
  // destruiria trabajo por un fichero corrupto.
  scratchRetention: z.enum(SCRATCH_RETENTIONS).catch('never'),
  // Filtro por proveedor de Ajustes. Ausente o basura da 'all': ver todo, el lado que no esconde nada.
  settingsProviderFilter: z.enum(PROVIDER_FILTERS).catch('all'),
  // Cerrar la ventana. Ausente o basura da 'ask', el lado que vuelve a preguntar.
  closeBehavior: z.enum(CLOSE_BEHAVIORS).catch('ask'),
  runningTabClose: z.enum(RUNNING_TAB_CLOSE_BEHAVIORS).catch('ask'),
  // Carpeta de «Nuevo chat». Ausente o basura da 'scratch'.
  newConversationFolder: z.enum(NEW_CONVERSATION_FOLDERS).catch('scratch'),
  // Ausente o basura -> el valor por defecto; el fichero es editable a mano, así que se acota aquí también.
  importedContextMaxChars: z.number().int().min(IMPORTED_CONTEXT_LIMITS.min).max(IMPORTED_CONTEXT_LIMITS.max).catch(IMPORTED_CONTEXT_LIMITS.default),
  // Asistente de primer arranque ya completado (y con que version). Ausente o basura da 0, «no lo ha visto»: enseñarlo
  // de mas molesta, pero no enseñarlo nunca deja sin el unico sitio donde se explica como instalar el motor.
  onboardingCompletedVersion: z.number().int().min(0).catch(0),
  // Ultimas notas de version vistas. Ausente o basura da '': el renderer lo trata como «actualizacion desde una version
  // sin el campo» si el asistente ya se completo, y las enseña.
  lastSeenReleaseNotesVersion: z.string().catch(''),
  // Escala de la UI. Se acota aqui tambien (no solo en la UI): el fichero es editable a mano y un 500
  // dejaria la app inservible sin forma de volver atras desde dentro.
  uiScale: z.number().min(UI_SCALE_MIN).max(UI_SCALE_MAX).catch(100),
  // Proveedor por defecto de "Nueva conversacion". No se valida contra la lista: los proveedores del
  // usuario son dinamicos, y el dialogo ya cae al primero disponible si el id no existe.
  defaultProvider: z.string().min(1).catch('claude'),
  // Color por cuenta. Ausente o invalido da {}: las cuentas vuelven al color de su posicion.
  accentByAccount: z.record(z.string(), z.number().int().min(0).max(ACCOUNT_ACCENT_COUNT - 1)).catch({}),
  aliasByAccount: z.record(z.string(), z.string().trim().min(1).max(ACCOUNT_ALIAS_MAX)).catch({}),
  // Precio del plan: micro-USD enteros; ausente o basura da {} (sin «valor»).
  planPriceMicroUsdByAccount: z.record(z.string(), z.number().int().min(0).max(PLAN_PRICE_MAX_MICRO_USD)).catch({}),
  // Tope de aviso semanal por cuenta: ausente o fuera de rango -> {} (todas las cuentas, al de por defecto).
  weeklyWarnPctByAccount: z.record(z.string(), z.number().int().min(WEEKLY_WARN_MIN_PCT).max(WEEKLY_WARN_MAX_PCT)).catch({}),
  adminMode: z.boolean().catch(false),
  hiddenAccounts: z.array(z.string().min(1)).catch([]),
  // Conectores de claude.ai apagados por cuenta. Ausente o basura da [] (encendidos).
  claudeAiConnectorsOff: z.array(z.string().min(1)).catch([]),
  // Contestar permisos desde la terminal. Ausente o basura da false, el lado que no deja contestar.
  hostPermissionAnswers: z.boolean().catch(false),
  // Enlaces del chat. Ausente o basura -> false: el clic normal abre en el navegador de Mage.
  linksOpenExternally: z.boolean().catch(false),
  // Aviso de gh descartado. Ausente o basura da false, el lado que vuelve a avisar.
  ghNoticeDismissed: z.boolean().catch(false),
  // Auto-archivar al cerrarse el PR. Ausente o basura -> false: no se cierra nada solo.
  autoArchiveOnPrClose: z.boolean().catch(false),
  // Reglas de comandos de agy. Ausente o basura -> ninguna: el lado que no concede nada.
  agyCommandRules: z.object({ allow: z.array(z.string().min(1)), deny: z.array(z.string().min(1)) }).catch({ allow: [], deny: [] }),
  // Reglas de «Siempre» de Codex por cuenta. Ausente o basura -> ninguna; una cuenta basura pierde solo las suyas.
  codexAlwaysRules: z
    .record(z.string().min(1), z.object({ allow: z.array(z.string().min(1)), deny: z.array(z.string().min(1)) }).catch({ allow: [], deny: [] }))
    .catch({}),
  runtimeShell: z.enum(RUNTIME_SHELLS).catch('auto'),
  runtimeToolAccess: z
    .record(
      z.string(),
      z.array(z.object({ model: z.string().min(1), allow: z.array(z.string().min(1)).nullable(), deny: z.array(z.string().min(1)) })),
    )
    .catch({}),
  // Idioma. Ausente o basura da ausente («sin preferencia»): hereda la inicial o sigue al sistema.
  uiLanguage: z.enum(UI_LANGUAGE_PREFERENCES).optional().catch(undefined),
  keepAlive: KEEP_ALIVE_SCHEMA,
  // Ausente o basura -> 30 (el valor por defecto).
  idleCloseMinutes: z.number().int().min(IDLE_CLOSE_LIMITS.min).max(IDLE_CLOSE_LIMITS.max).catch(IDLE_CLOSE_LIMITS.default),
  delegation: DELEGATION_SCHEMA,
});

export class SettingsStore {
  constructor(private readonly deps: SettingsStoreDeps) {}

  // Cache por mtime del ultimo `load`: el fichero puede pesar cientos de kB y se consulta en cada peticion del runtime.
  // La invalidacion es por mtime, asi que editar el fichero a mano sigue aplicando en la siguiente lectura.
  private cached: { readonly mtimeMs: number; readonly value: AppSettings } | null = null;

  // Lee la configuracion persistida; valores por defecto si no existe, no es JSON valido o no encaja.
  load(): AppSettings {
    if (!this.deps.exists(this.deps.filePath)) return DEFAULT_APP_SETTINGS;
    const mtimeMs = this.deps.mtimeMs?.(this.deps.filePath);
    if (mtimeMs !== undefined && this.cached?.mtimeMs === mtimeMs) return this.cached.value;
    let parsed: unknown;
    try {
      parsed = JSON.parse(this.deps.readFile(this.deps.filePath));
    } catch (err) {
      // Solo un JSON mal formado justifica caer a los valores por defecto. Un EACCES o EBUSY (antivirus o backup
      // reteniendo el fichero, habitual en Windows) no: el siguiente `save()` sobrescribiria los datos reales.
      if (!(err instanceof SyntaxError)) {
        throw new Error(`No se pudo leer ${this.deps.filePath}: ${err instanceof Error ? err.message : String(err)}`);
      }
      return DEFAULT_APP_SETTINGS;
    }
    const result = APP_SETTINGS_SCHEMA.safeParse(parsed);
    const value = result.success ? result.data : DEFAULT_APP_SETTINGS;
    if (mtimeMs !== undefined) this.cached = { mtimeMs, value };
    return value;
  }

  // Guarda de forma atomica; valida antes de escribir (nunca escribe basura).
  save(settings: AppSettings): void {
    const result = APP_SETTINGS_SCHEMA.safeParse(settings);
    if (!result.success) {
      throw new Error(`Configuracion de app invalida al guardar: ${result.error.message}`);
    }
    writeAtomic(this.deps, this.deps.filePath, JSON.stringify(result.data, null, 2));
    // Se invalida siempre, sin fiarse del mtime: la granularidad del reloj de ficheros de Windows es del orden del tick,
    // dos guardados en el mismo tick comparten `mtimeMs` y un `load()` en medio serviria el valor viejo (una carpeta
    // cuyo permiso se acaba de retirar seguiria confiada).
    this.cached = null;
  }
}
