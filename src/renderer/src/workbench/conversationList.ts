// Fusión PURA del historial EN DISCO con las pestañas ABIERTAS, por cuenta y privacidad. Una conversación abierta se
// muestra con su estado vivo; el resto del historial, como filas reabribles. Sin store ni IPC.
import type { ConversationSummary } from '@shared/conversations';
import type { Tab } from './types';
import type { ReopenedTabPrefs } from './conversationPrefs';
import { conversationIdOfTab } from './conversationId';
import { displayTitle } from './conversationTitle';
import { formatDecimal } from '../i18n/format';
import { t } from '../i18n/uiLanguage';

// Una pestaña abierta lleva el resumen de su transcripción en disco, si ya la tiene: sin él su fila diría
// `claude · opus[1m]` y la de una cerrada `hace 3 min · 2,1 MB`.
export type ConversationRow =
  | { readonly kind: 'tab'; readonly tab: Tab; readonly history?: ConversationSummary }
  | { readonly kind: 'history'; readonly item: ConversationSummary };

// Título de una fila (pestaña abierta o entrada de historial), para buscar y mostrar.
export function rowTitle(row: ConversationRow): string {
  return row.kind === 'tab' ? displayTitle(row.tab.title) : row.item.title;
}

// Filtra filas por texto (case-insensitive, sin acentos-sensibilidad basica) sobre el titulo. Query
// vacia -> sin filtrar (devuelve todas). PURO: testeable sin store.
export function filterConversationRows(rows: readonly ConversationRow[], query: string): ConversationRow[] {
  const needle = query.trim().toLowerCase();
  if (needle.length === 0) return [...rows];
  return rows.filter((row) => rowTitle(row).toLowerCase().includes(needle));
}

// Instante (ms epoch) por el que se ordena una fila: la última INTERACCIÓN. Para una pestaña, el mayor de su último
// mensaje enviado y el mtime de su transcripción (la respuesta del agente también escribe, así que cuenta; abrir un
// chat no escribe nada y no lo sube); si no hay ninguno, cuándo se creó. 0 si no se sabe nada (pestañas restauradas
// de un formato anterior sin marcas de tiempo): va al final, pero nunca rompe el orden.
export function rowRecency(row: ConversationRow): number {
  if (row.kind === 'history') return row.item.updatedAtMs;
  const interaction = Math.max(row.tab.lastMessageAtMs ?? 0, row.history?.updatedAtMs ?? 0);
  return interaction > 0 ? interaction : (row.tab.createdAtMs ?? 0);
}

// --- Formato de la segunda linea de una fila (antes dentro de ChatSidebar) -------------------------

const BYTES_PER_KB = 1024;
const ONE_DECIMAL_BELOW = 10;

// Peso del fichero de la conversación, compacto. Un decimal solo por debajo de 10 para que la columna no baile:
// «9,4 kB» y «940 kB» ocupan casi lo mismo, pero «1024 kB» frente a «1 MB» no.
export function formatSize(bytes: number): string {
  if (!Number.isInteger(bytes) || bytes < 0) throw new Error(`Tamaño invalido: ${JSON.stringify(bytes)}`);
  if (bytes < BYTES_PER_KB) return `${bytes} B`;
  const kb = bytes / BYTES_PER_KB;
  if (kb < BYTES_PER_KB) return withUnit(kb, 'kB');
  return withUnit(kb / BYTES_PER_KB, 'MB');
}

function withUnit(value: number, unit: string): string {
  return value < ONE_DECIMAL_BELOW ? `${formatDecimal(value, 1)} ${unit}` : `${Math.round(value)} ${unit}`;
}

const MS_PER_MINUTE = 60_000;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const DAYS_BEFORE_DATE = 30;

// Tiempo relativo compacto (es). Sin libs: umbrales simples. `now` inyectable para los tests; un
// instante futuro (reloj movido) cuenta como "ahora" en vez de dar un negativo.
export function relativeTime(ms: number, now: number = Date.now()): string {
  const min = Math.floor((now - ms) / MS_PER_MINUTE);
  if (min < 1) return t('format.time.now');
  if (min < MINUTES_PER_HOUR) return t('format.time.minutesAgo', { count: String(min) });
  const hours = Math.floor(min / MINUTES_PER_HOUR);
  if (hours < HOURS_PER_DAY) return t('format.time.hoursAgo', { count: String(hours) });
  const days = Math.floor(hours / HOURS_PER_DAY);
  if (days < DAYS_BEFORE_DATE) return t('format.time.daysAgo', { count: String(days) });
  return new Date(ms).toISOString().slice(0, 10);
}

// Conversación de una pestaña, la que lleva el historial (en Codex y agy, su hilo: ver `conversationIdOfTab`).
function sessionIdOf(tab: Tab, sessionIdByChat: Readonly<Record<string, string>>): string | undefined {
  return conversationIdOfTab(tab, sessionIdByChat[tab.id]);
}

// --- Apertura de una conversación del historial --------------------------------------------------

export interface ConversationTabContext {
  readonly id: string;
  readonly item: ConversationSummary;
  readonly accountId: string;
  readonly accountAlias: string;
  readonly prefs: ReopenedTabPrefs;
}

// La pestaña con la que se reanuda una conversación del historial (`--resume` al primer mensaje). PURA y compartida
// por abrirla AQUÍ y abrirla en una ventana nueva: las dos tienen que reanudar exactamente lo mismo. Sin
// createdAtMs/lastMessageAtMs a propósito: la fila conserva su sitio en el lateral (el mtime de su transcripción)
// hasta que se escriba en ella.
export function tabFromConversation(context: ConversationTabContext): Tab {
  const { item, prefs } = context;
  return {
    id: context.id,
    accountId: context.accountId,
    accountAlias: context.accountAlias,
    cwd: item.cwd,
    model: prefs.model,
    // El runtime con el que se abrió; lo antiguo, y lo que no dejó nada guardado, es Claude.
    provider: item.providerId ?? prefs.provider ?? 'claude',
    title: item.title,
    resolvedConfigDir: item.configDir,
    resumeSessionId: item.sessionId,
    ...(prefs.effort === undefined ? {} : { effort: prefs.effort }),
    // Ultracode solo existe en Claude: si el historial la abre con otro CLI, no se arrastra.
    ...(prefs.ultracode === true && (item.providerId ?? prefs.provider ?? 'claude') === 'claude' ? { ultracode: true } : {}),
    ...(prefs.permissionMode === undefined ? {} : { permissionMode: prefs.permissionMode }),
    ...(prefs.answeredBy === undefined ? {} : { answeredBy: prefs.answeredBy }),
  };
}

// Qué hacer al pulsar una fila del historial.
//  - 'activate': ya está abierta en la cuenta activa: solo enfocar su pestaña.
//  - 'reassign': abierta en OTRA cuenta pero SIN sesión viva: la pestaña pasa a la cuenta activa. Con una cuenta
//    seleccionada se abren con ELLA todas las conversaciones compartidas, sin que la app cambie de cuenta por detrás.
//  - 'follow': abierta en otra cuenta y con sesión VIVA: no puede haber dos procesos del CLI escribiendo la misma
//    transcripción, así que se va a donde está viva y el raíl sigue a esa cuenta (mentir sobre qué cuenta la
//    sostiene sería peor).
//  - 'create': no está abierta: pestaña nueva con la cuenta activa.
export type OpenConversationPlan =
  | { readonly action: 'activate'; readonly tabId: string }
  | { readonly action: 'reassign'; readonly tabId: string }
  | { readonly action: 'follow'; readonly tabId: string; readonly accountId: string }
  | { readonly action: 'create' };

export interface OpenConversationContext {
  readonly tabs: readonly Tab[];
  readonly sessionIdByChat: Readonly<Record<string, string>>;
  readonly activeAccountId: string;
  readonly sessionId: string; // la conversacion que se quiere abrir
}

// PURA: decide sin tocar el store. La búsqueda es por sessionId sobre TODAS las pestañas (no solo las de la cuenta
// activa) porque una conversación compartida puede estar abierta bajo otra cuenta: `projects/` es común a todas.
export function planOpenConversation(context: OpenConversationContext): OpenConversationPlan {
  if (context.sessionId.length === 0) {
    throw new Error('sessionId vacio al abrir una conversacion del historial');
  }
  const existing = context.tabs.find(
    (tab) => sessionIdOf(tab, context.sessionIdByChat) === context.sessionId,
  );
  if (existing === undefined) return { action: 'create' };
  if (existing.accountId === context.activeAccountId) return { action: 'activate', tabId: existing.id };
  const isLive = context.sessionIdByChat[existing.id] !== undefined;
  return isLive
    ? { action: 'follow', tabId: existing.id, accountId: existing.accountId }
    : { action: 'reassign', tabId: existing.id };
}
