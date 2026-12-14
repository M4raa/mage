import { parseAskUserQuestion } from '@shared/askUserQuestion';
import { sessionResultMessage } from '@shared/systemWrappers';
import type { ConversationSnapshot } from '@shared/coordination';
import type { MageEvent } from '@shared/events';
import type { SequencedSessionEvent, SessionCoordinator } from '../coordination/sessionCoordinator';
import type { HostLaunchRequest } from '../host/hostProtocol';
import type { OnDone } from './delegatedCloser';
import type { CreatedBy, PublicMessage, SessionState } from './types';

// Registro de delegaciones de main: sigue a cada sesión que una conversación crea por el MCP y guarda,
// por delegada, su estado público, sus mensajes y su contador de turnos. Es UNO para todas las conexiones: el
// puerto de cada conexión lo consulta y filtra por descendencia. La delegada se sigue con una suscripción más
// del coordinador; `closeFromWindow` descuenta esa suscripción (`watchCount`) para que cerrar la ventana de la
// delegada no la deje viva por culpa del propio registro.

export const MAX_MESSAGES_PER_SESSION = 500;
export const MAX_DELEGATIONS = 200;
export const MAX_ANNOUNCED_TEXT_CHARS = 4000;
export const MAX_PENDING_RESULTS_PER_CREATOR = 50;
// Textos del resultado de un turno que no dio respuesta normal; los lee el modelo de la creadora.
export const TURN_ERROR_TEXT = 'El turno terminó con un error: ';
export const LAST_TEXT_BEFORE_ERROR = '\n\nÚltimo texto antes del error: ';
export const EMPTY_TURN_TEXT = 'El turno terminó sin texto de respuesta.';

export interface DelegatedSession {
  readonly sessionId: string;
  readonly conversationId: string;
  readonly creatorSessionId: string;
  readonly creatorConversationId: string;
  readonly title: string;
  readonly provider: string;
  readonly accountId: string;
  readonly projectId: string;
  readonly createdBy: CreatedBy;
  readonly creatorChain: readonly string[];
  // Id que recibió la creadora cuando la sesión esperaba a que el usuario la lanzara: la sigue nombrando con él.
  readonly launchId?: string;
  // Con qué se lanzó, para reabrirla con `--resume` cuando se cierra por haber acabado (`mage_send` posterior).
  readonly relaunch?: DelegatedRelaunch;
}
export interface DelegatedRelaunch {
  readonly request: HostLaunchRequest;
  // El modo de permisos de Codex no va en el arranque: se fija tras lanzar.
  readonly permissionMode: string;
  readonly onDone: OnDone;
  readonly resumeOnReset: boolean;
}
// Los estados públicos de `mage_get_status` son los de `SessionState` del núcleo MCP.
export type McpState = SessionState;

export interface DelegationView {
  readonly child: DelegatedSession;
  readonly state: McpState;
  readonly turnCount: number;
  readonly lastEventAt: string;
  readonly closed: boolean;
  // Cerrada a propósito (por acabar o con `mage_close_session`): cuenta como terminada y un envío la reabre.
  readonly retired?: boolean;
}
export interface DelegationLogDeps {
  readonly coordinator: Pick<SessionCoordinator, 'subscribe' | 'snapshot' | 'announce' | 'ownerOf' | 'send' | 'liveSessionOfConversation'>;
  readonly now: () => number;
  readonly log?: (level: 'warn', message: string, data: Readonly<Record<string, unknown>>) => void;
  // Acabó un turno de una delegada; `resultDelivered` = dio un resultado y ya está entregado (a la creadora, o a nadie si
  // ya no existe).
  readonly onTurnDone?: (child: DelegatedSession, resultDelivered: boolean) => void;
}
interface Entry {
  readonly child: DelegatedSession;
  readonly messages: PublicMessage[];
  nextSeq: number;
  turnCount: number;
  lastEventAt: string;
  state: McpState;
  closed: boolean;
  retired: boolean;
  lastAssistant: string | null;
  // Error del turno en marcha (`turnErrorOf`); se limpia al entregar su resultado.
  turnError: string | null;
  // El último turno acabó con error: `interrupted` hasta que empiece otro.
  lastTurnFailed: boolean;
  // Secuencia del último mensaje del asistente y hasta dónde lo leyó ya la creadora con mage_read_result:
  // si ya lo leyó, el aviso de fin de turno sobra (le abría un turno de más).
  lastAssistantSeq: number;
  readUpTo: number;
  // La delegada preguntó a su creadora con `mage_ask_creator`; `turnEnded` marca que el turno que preguntó ya acabó.
  awaiting: { turnEnded: boolean } | null;
  readonly unsubscribe: () => void;
}

// Un evento de estos DESPUÉS del result del turno que preguntó es un turno nuevo: la pregunta queda contestada.
const TURN_START_KINDS: ReadonlySet<MageEvent['kind']> = new Set(['request_started', 'stream_delta', 'thinking_delta', 'tool_use', 'assistant_text', 'queued_message_sent']);

// Lo que la creadora ve del error de un turno: el detalle del error de Mage (la API cortó la respuesta, p. ej.) o el
// aviso de límite. null si el evento no es un error.
export function turnErrorOf(event: MageEvent): string | null {
  if (event.kind === 'rate_limit') return event.summary;
  if (event.kind !== 'error') return null;
  const detail = event.localized.values?.detail;
  return detail === undefined || detail === '' ? event.localized.key : String(detail);
}

// El resultado que recibe la creadora al acabar un turno. null: nada que entregar (preguntó a su creadora y no dijo más).
export function turnResultText(turn: { readonly text: string | null; readonly error: string | null; readonly awaitingCreator: boolean }): string | null {
  const { text, error, awaitingCreator } = turn;
  if (error !== null) return text === null ? `${TURN_ERROR_TEXT}${error}` : `${TURN_ERROR_TEXT}${error}${LAST_TEXT_BEFORE_ERROR}${text}`;
  if (text !== null) return text;
  return awaitingCreator ? null : EMPTY_TURN_TEXT;
}

export function mcpStateOf(input: {
  readonly snapshot: ConversationSnapshot | null; readonly closed: boolean; readonly turnCount: number; readonly awaitingCreator?: boolean;
  readonly retired?: boolean; readonly lastTurnFailed?: boolean;
}): McpState {
  const { snapshot, closed, turnCount, awaitingCreator, retired, lastTurnFailed } = input;
  const failed = lastTurnFailed === true;
  if (closed || snapshot === null) return retired === true && !failed ? 'done' : 'interrupted';
  if (snapshot.pending.some(isQuestionRequest)) return 'waiting_answer';
  if (snapshot.pending.length > 0) return 'permission_pending';
  if (awaitingCreator === true) return 'waiting_answer';
  switch (snapshot.state) {
    case 'running': case 'starting': case 'restarting': return 'working';
    case 'requires_action': return 'permission_pending';
    case 'error': return 'interrupted';
    case 'idle': return idleState(turnCount, failed);
  }
}
function idleState(turnCount: number, lastTurnFailed: boolean): McpState {
  if (turnCount === 0) return 'working';
  return lastTurnFailed ? 'interrupted' : 'done';
}
function isQuestionRequest(pending: ConversationSnapshot['pending'][number]): boolean {
  // Una elicitation (Codex pide así la aprobación de cada herramienta MCP) la contesta el usuario, no la creadora: es un permiso.
  if (pending.kind === 'elicitation') return false;
  return parseAskUserQuestion(pending.request.input) !== null;
}

export class DelegationLog {
  private readonly entries = new Map<string, Entry>();
  private readonly byConversation = new Map<string, Entry>();
  // Resultados que no encontraron a su creadora (sin proceso): por la conversación de la creadora, en orden de llegada.
  // Solo en memoria: un reinicio de Mage los pierde y queda `mage_read_result`.
  private readonly pendingByCreator = new Map<string, string[]>();

  constructor(private readonly deps: DelegationLogDeps) {}

  watch(child: DelegatedSession): void {
    if (this.entries.has(child.sessionId)) throw new Error(`La sesión ya está en el registro de delegaciones: ${child.sessionId}`);
    this.register(this.follow(child, { messages: [], nextSeq: 1, turnCount: 0, readUpTo: 0, lastAssistantSeq: 0 }));
    this.evictOldest();
  }

  // Cerrada a propósito: se llama ANTES de pararla, para que su cierre cuente como terminada y no como interrumpida.
  retire(sessionId: string): void {
    this.require(sessionId).retired = true;
  }

  // Una cerrada a propósito vuelve a vivir en `newSessionId` (el mismo id en Claude; uno nuevo en Codex): conserva sus
  // mensajes, su contador de turnos y lo que su creadora ya leyó.
  reopen(sessionId: string, newSessionId: string): void {
    const old = this.require(sessionId);
    if (!old.closed || !old.retired) throw new Error(`Solo se reabre una sesión cerrada a propósito: ${sessionId}`);
    const { messages, nextSeq, turnCount, readUpTo, lastAssistantSeq } = old;
    this.entries.delete(sessionId);
    this.register(this.follow({ ...old.child, sessionId: newSessionId }, { messages, nextSeq, turnCount, readUpTo, lastAssistantSeq }));
  }

  // Sigue a la sesión con una suscripción más del coordinador y arma su entrada con lo que se arrastra.
  private follow(child: DelegatedSession, carried: Pick<Entry, 'messages' | 'nextSeq' | 'turnCount' | 'readUpTo' | 'lastAssistantSeq'>): Entry {
    const holder: { entry: Entry | null } = { entry: null };
    const subscription = this.deps.coordinator.subscribe(child.sessionId, {
      sink: (event) => { if (holder.entry !== null) this.onEvent(holder.entry, event); },
      onClosed: () => { if (holder.entry !== null) this.onClosed(holder.entry); },
    });
    const entry: Entry = {
      child, ...carried, lastEventAt: new Date(this.deps.now()).toISOString(),
      state: mcpStateOf({ snapshot: subscription.snapshot, closed: false, turnCount: carried.turnCount }), closed: false, retired: false, lastAssistant: null,
      turnError: null, lastTurnFailed: false, awaiting: null, unsubscribe: subscription.unsubscribe,
    };
    holder.entry = entry;
    return entry;
  }

  private register(entry: Entry): void {
    const { child } = entry;
    this.entries.set(child.sessionId, entry);
    this.byConversation.set(child.conversationId, entry);
    if (child.launchId !== undefined) this.byConversation.set(child.launchId, entry);
  }

  recordInstruction(sessionId: string, text: string): void {
    this.push(this.require(sessionId), 'user', text);
  }

  // La delegada pregunta a su creadora. Sin creadora viva la pregunta es para el usuario (`to_user`): la pestaña de la
  // delegada queda esperando igual y lo que el usuario escriba allí la contesta (el turno siguiente la da por contestada).
  recordQuestion(sessionId: string, text: string): 'recorded' | 'to_user' {
    const entry = this.require(sessionId);
    this.push(entry, 'question', text);
    const creatorAlive = this.deps.coordinator.ownerOf(entry.child.creatorSessionId) !== undefined;
    this.announceToCreator(entry, { kind: 'delegation_message', fromId: entry.child.conversationId, toId: entry.child.creatorConversationId, messageKind: 'question', text: text.slice(0, MAX_ANNOUNCED_TEXT_CHARS) });
    this.setAwaiting(entry, { turnEnded: false });
    return creatorAlive ? 'recorded' : 'to_user';
  }

  // La creadora contesta (mage_send). true si había una pregunta esperando: entonces es su respuesta, y ya no espera.
  settleQuestion(sessionId: string): boolean {
    const entry = this.require(sessionId);
    if (entry.awaiting === null) return false;
    this.setAwaiting(entry, null);
    return true;
  }

  get(conversationId: string): DelegationView | null {
    const entry = this.byConversation.get(conversationId);
    return entry === undefined ? null : viewOf(entry);
  }

  list(): readonly DelegationView[] {
    return [...this.entries.values()].map(viewOf);
  }

  // Lo que lee la creadora con mage_read_result: además de devolverlo, apunta hasta dónde leyó.
  readMessages(conversationId: string, afterSeq: number): readonly PublicMessage[] {
    const messages = this.messagesAfter(conversationId, afterSeq);
    const entry = this.byConversation.get(conversationId);
    const last = messages.at(-1);
    if (entry !== undefined && last !== undefined) entry.readUpTo = Math.max(entry.readUpTo, last.seq);
    return messages;
  }

  messagesAfter(conversationId: string, afterSeq: number): readonly PublicMessage[] {
    const entry = this.byConversation.get(conversationId);
    if (entry === undefined) return [];
    return entry.messages.filter((message) => message.seq > afterSeq).map((message) => ({ ...message }));
  }

  // 1 si el registro sigue a la sesión y no está cerrada; `closeFromWindow` lo resta de los suscriptores.
  watchCount(sessionId: string): number {
    const entry = this.entries.get(sessionId);
    return entry === undefined || entry.closed ? 0 : 1;
  }

  private onEvent(entry: Entry, payload: SequencedSessionEvent): void {
    entry.lastEventAt = new Date(payload.at).toISOString();
    const { event } = payload;
    if (entry.awaiting?.turnEnded === true && TURN_START_KINDS.has(event.kind)) this.setAwaiting(entry, null);
    if (TURN_START_KINDS.has(event.kind)) entry.lastTurnFailed = false;
    const turnError = turnErrorOf(event);
    if (turnError !== null) entry.turnError = turnError;
    if (event.kind === 'assistant_text') {
      // Texto DESPUÉS del error: el CLI reintentó y el turno se recuperó.
      entry.turnError = null;
      this.push(entry, 'assistant', event.text);
      entry.lastAssistant = event.text;
      entry.lastAssistantSeq = entry.nextSeq - 1;
    }
    if (event.kind === 'permission_request') this.onPermission(entry, event.request.input);
    if (event.kind === 'result') {
      this.onResult(entry);
      if (entry.awaiting !== null) entry.awaiting.turnEnded = true;
    }
    this.refreshState(entry, false);
  }

  private onPermission(entry: Entry, input: Readonly<Record<string, unknown>>): void {
    const questions = parseAskUserQuestion(input);
    if (questions === null) return;
    const text = questions.map((question) => question.question).join('\n');
    this.push(entry, 'question', text);
    this.announceToCreator(entry, { kind: 'delegation_message', fromId: entry.child.conversationId, toId: entry.child.creatorConversationId, messageKind: 'question', text });
  }

  private onResult(entry: Entry): void {
    entry.turnCount += 1;
    entry.lastTurnFailed = entry.turnError !== null;
    const delivered = this.deliverResult(entry);
    // Una que espera la respuesta de su creadora (`mage_ask_creator`) no ha terminado: no se cierra.
    this.deps.onTurnDone?.(entry.child, delivered && entry.awaiting === null);
  }

  // Cada turno da un resultado (`turnResultText`): su texto, su error o el aviso de turno vacío. Se entrega a la creadora
  // salvo que ya leyera ese texto. Con la creadora sin proceso cuenta como entregado (queda pendiente hasta que vuelva): si
  // no, la delegada no se cerraba nunca sola y seguía ocupando un CLI. false solo si preguntó a su creadora y no dijo más.
  private deliverResult(entry: Entry): boolean {
    const { lastAssistant, turnError } = entry;
    entry.lastAssistant = null;
    entry.turnError = null;
    const result = turnResultText({ text: lastAssistant, error: turnError, awaitingCreator: entry.awaiting !== null });
    if (result === null) return false;
    if (turnError !== null) this.push(entry, 'error', turnError);
    const text = result.slice(0, MAX_ANNOUNCED_TEXT_CHARS);
    this.announceToCreator(entry, { kind: 'delegation_message', fromId: entry.child.conversationId, toId: entry.child.creatorConversationId, messageKind: 'result', text });
    const alreadyRead = turnError === null && lastAssistant !== null && entry.readUpTo >= entry.lastAssistantSeq;
    if (!alreadyRead) this.deliverToCreator(entry, text);
    return true;
  }

  // La respuesta de la delegada le llega a la creadora como MENSAJE (a la cola si está trabajando; si no,
  // abre turno), así continúa sola en vez de quedarse «esperando» hasta que el usuario escriba. La creadora puede
  // haber vuelto con otro id de sesión (Codex relanzado); sin proceso, el mensaje espera a que vuelva.
  private deliverToCreator(entry: Entry, text: string): void {
    const message = sessionResultMessage({ title: entry.child.title, conversationId: entry.child.launchId ?? entry.child.conversationId, text });
    const target = this.liveCreatorSession(entry.child);
    if (target === undefined) {
      this.keepPending(entry.child.creatorConversationId, message);
      return;
    }
    this.deps.coordinator.send({ sessionId: target, text: message, announce: true });
  }

  private liveCreatorSession(child: DelegatedSession): string | undefined {
    const { coordinator } = this.deps;
    if (coordinator.ownerOf(child.creatorSessionId) !== undefined) return child.creatorSessionId;
    return coordinator.liveSessionOfConversation(child.creatorConversationId);
  }

  private keepPending(creatorConversationId: string, message: string): void {
    const queue = this.pendingByCreator.get(creatorConversationId) ?? [];
    queue.push(message);
    if (queue.length > MAX_PENDING_RESULTS_PER_CREATOR) {
      queue.shift();
      this.deps.log?.('warn', 'Resultado pendiente descartado: la creadora acumula demasiados', { creatorConversationId, max: MAX_PENDING_RESULTS_PER_CREATOR });
    }
    this.pendingByCreator.set(creatorConversationId, queue);
  }

  // La conversación `conversationId` vuelve a tener proceso en `sessionId`: recibe sus resultados pendientes, en orden y una vez.
  deliverPending(conversationId: string, sessionId: string): void {
    const queue = this.pendingByCreator.get(conversationId);
    if (queue === undefined) return;
    this.pendingByCreator.delete(conversationId);
    for (const text of queue) this.deps.coordinator.send({ sessionId, text, announce: true });
  }

  // La creadora se borró: sus pendientes ya no tienen a quién llegar.
  discardPending(conversationId: string): void {
    this.pendingByCreator.delete(conversationId);
  }

  private onClosed(entry: Entry): void {
    entry.closed = true;
    entry.unsubscribe();
    entry.awaiting = null;
    this.refreshState(entry, true);
  }

  // Avisa a la pestaña de la delegada solo cuando cambia «espera / no espera»; con la sesión cerrada no hay a quién.
  private setAwaiting(entry: Entry, awaiting: Entry['awaiting']): void {
    const changed = (entry.awaiting === null) !== (awaiting === null);
    entry.awaiting = awaiting;
    if (changed && !entry.closed) {
      this.deps.coordinator.announce(entry.child.sessionId, { kind: 'delegation_waiting', creatorId: entry.child.creatorConversationId, waiting: awaiting !== null });
    }
    this.refreshState(entry, entry.closed);
  }

  private refreshState(entry: Entry, closed: boolean): void {
    const snapshot = closed ? null : this.deps.coordinator.snapshot(entry.child.sessionId);
    const state = mcpStateOf({
      snapshot, closed, turnCount: entry.turnCount, awaitingCreator: entry.awaiting !== null, retired: entry.retired, lastTurnFailed: entry.lastTurnFailed,
    });
    if (state === entry.state) return;
    entry.state = state;
    this.announceToCreator(entry, { kind: 'delegation_state', childId: entry.child.conversationId, state });
  }

  // Si la creadora ya no existe no se anuncia nada: no es un error.
  private announceToCreator(entry: Entry, event: Parameters<DelegationLogDeps['coordinator']['announce']>[1]): void {
    const { coordinator } = this.deps;
    if (coordinator.ownerOf(entry.child.creatorSessionId) === undefined) return;
    coordinator.announce(entry.child.creatorSessionId, event);
  }

  private push(entry: Entry, role: string, text: string): void {
    entry.messages.push({ seq: entry.nextSeq, role, text });
    entry.nextSeq += 1;
    if (entry.messages.length > MAX_MESSAGES_PER_SESSION) entry.messages.shift();
  }

  // Tope de MAX_DELEGATIONS; si todas siguen abiertas no se borra ninguna y el registro crece hasta que cierren.
  private evictOldest(): void {
    if (this.entries.size <= MAX_DELEGATIONS) return;
    for (const [sessionId, entry] of this.entries) {
      if (!entry.closed) continue;
      this.entries.delete(sessionId);
      this.byConversation.delete(entry.child.conversationId);
      if (entry.child.launchId !== undefined) this.byConversation.delete(entry.child.launchId);
      return;
    }
  }

  private require(sessionId: string): Entry {
    const entry = this.entries.get(sessionId);
    if (entry === undefined) throw new Error(`La sesión no está en el registro de delegaciones: ${sessionId}`);
    return entry;
  }
}

function viewOf(entry: Entry): DelegationView {
  return { child: entry.child, state: entry.state, turnCount: entry.turnCount, lastEventAt: entry.lastEventAt, closed: entry.closed, retired: entry.retired };
}
