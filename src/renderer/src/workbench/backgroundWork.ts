import type { MageEvent } from '@shared/events';
import type { AdoptableSession } from '@shared/ipc';
import type { RunningTabCloseBehavior } from '@shared/settings';
import type { ChatStatus } from './types';
import { t } from '../i18n/uiLanguage';

// Cerrar una conversación con trabajo en vuelo NO la corta: la sesión del CLI sigue viva «en segundo plano» y la
// conversación reaparece en el panel de Conversaciones marcada como pendiente. Aquí viven las decisiones PURAS de ese
// estado (sin store ni IPC); el cableado (parar sesiones, notificar, temporizadores) vive en workbenchStore.
export type BackgroundState =
  | 'working' // el agente sigue trabajando sin pestaña a la vista
  | 'needs_action' // pidio un permiso y nadie puede contestarle: hay que reabrirla
  | 'done'; // el turno acabo: pendiente de revision

export interface BackgroundSession {
  readonly sessionId: string; // la sesion VIVA de Mage: con la que se habla con main (parar, eventos)
  // La CONVERSACION (conversationIdOfTab al cerrar), con la que pregunta el historial. En Codex y agy es el
  // hilo y no coincide con `sessionId`; sin hilo todavia no hay conversacion que buscar.
  readonly conversationId: string | undefined;
  readonly title: string; // el de la pestaña al cerrarla (la fila del historial puede tardar en refrescarse)
  readonly accountId: string;
  readonly state: BackgroundState;
  readonly sinceMs: number; // cuándo se mandó a segundo plano (la caducidad la lleva main)
  // Solo una subsesión del MCP que aún no tiene pestaña (decisión 13-11): con ella se abre su pestaña
  // enganchada a la sesión viva. Ausente = una pestaña que se cerró trabajando.
  readonly hostSession?: AdoptableSession;
  // La subsesión espera la respuesta de su creadora (`mage_ask_creator`); pasa a la pestaña al abrirla.
  readonly awaitingCreator?: boolean;
}

// Solo se manda a segundo plano lo que TIENE trabajo vivo. Una conversación parada se cierra como siempre (su proceso
// se para): dejarla viva sería pagar un CLI por cada pestaña que se cierra.
export function shouldBackgroundOnClose(status: ChatStatus | undefined): boolean {
  return status === 'streaming' || status === 'needs_permission';
}

// Qué hacer al cerrar a mano una pestaña: cerrar sin más, preguntar, o lo que diga el ajuste.
export type TabCloseDecision = 'close' | 'ask' | 'background' | 'stop';

export function tabCloseDecision(status: ChatStatus | undefined, hasSession: boolean, behavior: RunningTabCloseBehavior): TabCloseDecision {
  if (!hasSession || !shouldBackgroundOnClose(status)) return 'close';
  return behavior;
}

// Motivo por el que una pestaña NO se puede mover a otra ventana (ni arrastrar fuera), o null si se puede. Con un
// turno en marcha, moverla es cerrarla aquí (la mandaría a segundo plano con el CLI vivo) y la otra ventana no podría
// reanudarla: no hay traspaso en vivo de la sesión.
export function tabMoveBlockedReason(status: ChatStatus | undefined): string | null {
  if (!shouldBackgroundOnClose(status)) return null;
  return t('history.background.tabMoveBlocked');
}

// La entrada de segundo plano de una conversacion del historial. La UNICA busqueda por conversacion: el mapa
// va por la sesion viva y el historial no la conoce. Recorre las entradas: son las pocas que se cerraron
// trabajando, nunca el historial entero.
export function backgroundOfConversation(
  sessions: Readonly<Record<string, BackgroundSession>>,
  conversationId: string,
): BackgroundSession | undefined {
  return Object.values(sessions).find((b) => b.conversationId === conversationId);
}

// Lo mismo para una fila del historial que sigue viva en segundo plano. Terminada ('done') si se puede:
// solo queda revisarla, y abrirla en otra ventana corta su sesion como abrirla aqui.
export function backgroundMoveBlockedReason(background: BackgroundSession | undefined): string | null {
  if (background === undefined || background.state === 'done') return null;
  return t('history.background.moveBlocked');
}

// Señales de que una conversación que había terminado empieza otro turno (una subsesión recibe otro encargo).
const TURN_ACTIVITY_KINDS: ReadonlySet<MageEvent['kind']> = new Set<MageEvent['kind']>([
  'request_started',
  'stream_delta',
  'thinking_delta',
  'assistant_text',
  'tool_use',
]);

// Transicion de estado al llegar un evento de una sesion SIN pestaña. Devuelve el estado actual si el
// evento no cambia nada (la inmensa mayoria: deltas de texto, herramientas...), para que quien llama
// pueda no tocar el store.
export function nextBackgroundState(current: BackgroundState, event: MageEvent): BackgroundState {
  if (event.kind === 'permission_request' || event.kind === 'elicitation_request') return 'needs_action';
  // `error` cuenta como fin de turno: el trabajo ya no avanza y lo que queda es mirarlo.
  if (event.kind === 'result' || event.kind === 'error') return 'done';
  // Un permiso cancelado (por timeout del CLI o por el propio agente) deja de exigir accion: si el
  // turno sigue, vuelve a ser trabajo normal.
  if ((event.kind === 'permission_cancelled' || event.kind === 'elicitation_cancelled' || event.kind === 'elicitation_resolved') && current === 'needs_action') return 'working';
  if (current === 'done' && TURN_ACTIVITY_KINDS.has(event.kind)) return 'working';
  return current;
}

// Eventos tras los que ya no hay sesión viva detrás de la entrada: main la caducó o la cerró él mismo (subsesión
// terminada). La fila pasa a ser la del historial, que se abre con `--resume`.
export function endsBackgroundEntry(event: MageEvent): boolean {
  return event.kind === 'background_expired' || event.kind === 'closed_by_mage';
}

// Cambio de una entrada que no es de estado: el hilo que dan Codex y agy al arrancar, o la espera de una subsesión a
// su creadora. null = el evento no la toca.
export function backgroundMetaPatch(entry: BackgroundSession, event: MageEvent): BackgroundSession | null {
  if (event.kind === 'session_init' && entry.conversationId === undefined) return { ...entry, conversationId: event.sessionId };
  if (event.kind === 'delegation_waiting') return { ...entry, awaitingCreator: event.waiting };
  return null;
}

// Cuántas sesiones sin pestaña siguen haciendo algo que importa: trabajando o esperando una acción tuya. Las
// terminadas ('done') solo esperan revisión y no cuentan. Es el número de «N en segundo plano» de la barra de título.
export function countBackgroundWork(sessions: Readonly<Record<string, BackgroundSession>>): number {
  return Object.values(sessions).filter((session) => session.state !== 'done').length;
}

// Etiqueta de la fila del panel de Conversaciones.
export function backgroundLabel(state: BackgroundState): string {
  if (state === 'working') return t('history.background.working');
  return state === 'needs_action' ? t('history.background.needsAction') : t('history.background.done');
}

// Conversaciones que un «Cerrar Mage» cortaria: las pestañas con un turno en marcha (o esperando un
// permiso) y las que siguen vivas en segundo plano sin haber terminado. Lo dice el dialogo de cierre.
export function countWorkingConversations(
  tabStatuses: readonly (ChatStatus | undefined)[],
  background: readonly BackgroundSession[],
): number {
  const busyTabs = tabStatuses.filter(shouldBackgroundOnClose).length;
  return busyTabs + background.filter((session) => session.state !== 'done').length;
}
