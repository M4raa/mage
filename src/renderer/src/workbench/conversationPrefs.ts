import { sanitizeAlwaysAllow } from './permissionRules';
import type { ConversationPrefs, ProviderSegment } from '@shared/conversationIndex';
import { sanitizeAnsweredBy } from './answeredBy';
import type { PermissionMode } from '@shared/ipc';
import { isPermissionMode, PERMISSION_MODES } from '@shared/ipc';
import { resolveDefaultModel } from './modelDefaults';
import type { ContextUsage, TurnUsage } from '@shared/events';
import type { ProviderUsageTotals, SavedProviderUsage } from '@shared/providerUsage';

// Decisión PURA de con qué modelo, esfuerzo y modo de permiso se abre una conversación del historial. Vive fuera de
// `openConversation` porque esa es una acción del store con `set`/`get`; esto son datos → datos.
//
// El índice de Mage MANDA sobre los valores por defecto: si el usuario dejó esa conversación en `high` + `plan`,
// reabrirla tiene que devolverla ahí. Lo que el índice no tenga cae a la cadena de siempre.

export interface ReopenedTabPrefsContext {
  // Lo guardado para ESA conversacion (null si nunca se guardo nada).
  readonly indexPrefs: ConversationPrefs | null;
  readonly accountDefaultModel: string | null;
  // Modelo configurado para el proveedor en Ajustes › Proveedores y modelos: reabrir del historial lo respeta igual que crear.
  readonly providerDefaultModel: string | null;
}

export interface ReopenedTabPrefs {
  readonly model: string;
  readonly effort?: string;
  // Ultracode (solo Claude); ausente = apagado.
  readonly ultracode?: boolean;
  readonly permissionMode?: PermissionMode;
  // Reglas «Permitir siempre <tool> aquí» con las que se dejó la conversación.
  readonly alwaysAllowTools?: readonly string[];
  // Proveedor con el que se abrió. Ausente = Claude.
  readonly provider?: string;
  // Tramos de una conversación migrada de proveedor (de main, solo lectura).
  readonly answeredBy?: readonly ProviderSegment[];
}

export function resolveReopenedTabPrefs(ctx: ReopenedTabPrefsContext): ReopenedTabPrefs {
  const saved = ctx.indexPrefs;
  const model = firstNonEmpty(saved?.model)
    ?? resolveDefaultModel({
      lastUsedModel: null,
      accountDefaultModel: ctx.accountDefaultModel,
      providerDefaultModel: ctx.providerDefaultModel,
    });
  const effort = firstNonEmpty(saved?.effort);
  const permissionMode = toPermissionMode(saved?.permissionMode);
  const alwaysAllowTools = sanitizeAlwaysAllow(saved?.alwaysAllowTools);
  const provider = firstNonEmpty(saved?.provider);
  const answeredBy = sanitizeAnsweredBy(saved?.answeredBy);
  return {
    model,
    // Las claves ausentes NO se ponen a undefined: `Tab` las declara opcionales y un `effort:
    // undefined` explicito acabaria viajando al workspace persistido como ruido.
    ...(effort === undefined ? {} : { effort }),
    ...(saved?.ultracode === true ? { ultracode: true } : {}),
    ...(permissionMode === undefined ? {} : { permissionMode }),
    ...(alwaysAllowTools.length === 0 ? {} : { alwaysAllowTools }),
    ...(provider === undefined ? {} : { provider }),
    ...(answeredBy === undefined ? {} : { answeredBy }),
  };
}

// `replaced`: el modelo guardado que ya no está en el catálogo del proveedor (null = ninguno).
export interface ReopenedModel {
  readonly model: string;
  readonly replaced: string | null;
}

// Modelo de una conversación de otro CLI (Codex, agy, runtime propio) al reabrirla: el que el índice guardó para ella con
// ESE proveedor (la bifurcación de agy lo hereda así de la original), si sigue en su catálogo (`catalog`: el vivo de la
// cuenta o, sin él, el de respaldo); si no, el del proveedor, porque un modelo de Claude del índice o de la cuenta no le
// vale y uno que el proveedor ya no tiene lo rechazaría en cada lanzamiento. Sin catálogo no se puede comprobar.
export function reopenedProviderModel(
  indexPrefs: ConversationPrefs | null,
  providerId: string | undefined,
  providerModel: string,
  catalog: readonly { readonly id: string }[] | null,
): ReopenedModel {
  const saved = firstNonEmpty(indexPrefs?.model);
  if (saved === undefined || providerId === undefined || indexPrefs?.provider !== providerId) return { model: providerModel, replaced: null };
  if (catalog === null || catalog.length === 0 || catalog.some((model) => model.id === saved)) return { model: saved, replaced: null };
  return { model: providerModel, replaced: saved };
}

// Modo de permiso guardado → modo válido. Un valor que ya no existe en el catálogo (fichero editado a mano, versión
// anterior de Mage) cae a `undefined`, que significa «el del CLI»: nunca se arranca una sesión con un modo que el CLI
// no conoce.
function toPermissionMode(value: string | undefined): PermissionMode | undefined {
  if (value === undefined) return undefined;
  return PERMISSION_MODES.find((mode) => mode === value);
}

function firstNonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : undefined;
}

// Lo que hay que GUARDAR en el índice de una pestaña. Se llama al crear la sesión y en cada cambio de modelo,
// esfuerzo o modo: los tres viven en la `Tab` y el índice es su copia duradera.
//
// `effort` vacío viaja como cadena vacía (no como ausente) A PROPÓSITO: el store trata '' como «sin esfuerzo» y el
// índice lo interpreta como BORRAR el campo. Con `undefined` se conservaría el valor viejo y la conversación seguiría
// reabriéndose con el esfuerzo que el usuario acaba de quitar.
export function toConversationPrefs(tab: {
  readonly model: string;
  readonly effort?: string;
  readonly ultracode?: boolean;
  readonly permissionMode?: string;
  readonly alwaysAllowTools?: readonly string[];
  readonly provider?: string;
  readonly accountId: string;
}): ConversationPrefs {
  return {
    model: tab.model,
    accountId: tab.accountId,
    effort: tab.effort ?? '',
    // Como `effort`, siempre viaja: `false` es BORRAR el campo del índice (si no, quitarlo no se recordaría).
    ultracode: tab.ultracode === true,
    ...(isPermissionMode(tab.permissionMode) ? { permissionMode: tab.permissionMode } : {}),
    // Se manda SIEMPRE que la pestaña tenga el campo, aunque esté vacío: la lista es el estado completo de las
    // reglas y vacía significa «revocadas todas»; omitirla dejaría en el índice las que el usuario acaba de quitar.
    ...(tab.alwaysAllowTools === undefined ? {} : { alwaysAllowTools: tab.alwaysAllowTools }),
    // Solo lo que no es Claude: el resto de conversaciones ya reabre con Claude por defecto.
    ...(tab.provider === undefined || tab.provider === 'claude' ? {} : { provider: tab.provider }),
  };
}

// Los tres mapas del panel de Contexto de una pestaña de Codex o agy (el store los llena en vivo).
export interface ProviderUsageMaps {
  readonly contextUsageByChat: Readonly<Record<string, ContextUsage>>;
  readonly providerUsageByChat: Readonly<Record<string, ProviderUsageTotals>>;
  readonly lastTurnUsageByChat: Readonly<Record<string, TurnUsage>>;
}

// Lo que Mage guardó del uso de una conversación de Codex o agy, sembrado al reabrirla o restaurarla: solo en los mapas
// sin dato vivo (un turno ya en marcha manda), y un turno nuevo acumula encima, como en main. Vacío si no hay nada.
export function seedSavedProviderUsage(maps: ProviderUsageMaps, tabId: string, saved: SavedProviderUsage | undefined): Partial<ProviderUsageMaps> {
  if (saved === undefined) return {};
  const { context, totals, lastTurn } = saved;
  return {
    ...(context === undefined || maps.contextUsageByChat[tabId] !== undefined ? {} : { contextUsageByChat: { ...maps.contextUsageByChat, [tabId]: context } }),
    ...(totals === undefined || maps.providerUsageByChat[tabId] !== undefined ? {} : { providerUsageByChat: { ...maps.providerUsageByChat, [tabId]: totals } }),
    ...(lastTurn === undefined || maps.lastTurnUsageByChat[tabId] !== undefined ? {} : { lastTurnUsageByChat: { ...maps.lastTurnUsageByChat, [tabId]: lastTurn } }),
  };
}
