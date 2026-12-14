import type { CreateSessionParams, SendMessageParams, SessionEventPayload, SessionIdleState } from '@shared/ipc';
import type { ContextUsage, MageEvent, PermissionDecision, PermissionRequest } from '@shared/events';
import { foreignText, localized, localizedFromError, UserFacingError } from '@shared/i18n/localizedText';
import { z } from 'zod';
import { isUuid } from '@shared/sessionInput';
import { nextTurnStart } from '@shared/turnClock';
import type { ElicitationAnswer } from '@shared/elicitation';
import type { AnswerReceipt, CloseReceipt, ConversationId, ConversationSnapshot, CoordinatedState, MessageDelivery, NativeSessionRef, PendingRequest, QueuedMessage, SendReceipt } from '@shared/coordination';
import { enqueueMessage, removeQueuedMessage, takeNextMessage, updateQueuedMessage } from '@shared/messageQueue';
import { ownsConversation, supportsSteer, writesClaudeTranscript } from '@shared/providers';
import type { ProviderUsageUpdate } from '@shared/providerUsage';
import type { KeepAliveSettings } from '@shared/settings';
import { automaticAnswer, automaticDecision, type AutomaticAnswer } from '@shared/permissionPolicy';
import type { SessionManager } from '../engine/sessionManager';
import type { SessionLogFn } from '../engine/agentSession';
import type { EngineRequest } from '../engine/providerAdapter';
import type { KeepAliveSample } from '../conversations/rewindStateStore';
import { decideKeepAlive, KEEP_ALIVE_PROMPT, type KeepAliveDecision } from './keepAlivePolicy';
import { keepAliveStep, type KeepAliveRun, type KeepAliveStep } from './keepAliveRun';
import { ENGINE_REQUEST_TIMEOUT_MS } from './rewindCoordinator';
import { turnCostMicroUsd } from '../usage/apiUsage';

// Coordinación de sesiones: un único propietario en main que da a cada evento su conversación de Mage y una
// secuencia monótona, y mantiene una instantánea consultable de cada sesión viva. Va SOBRE `SessionManager` (no
// hay otra lista de procesos): crear y parar pasan por aquí para que el seguimiento no se desincronice. Es el
// ÚNICO dueño de la cola de mensajes (decide en un solo paso si un envío va al motor o espera, y saca el
// siguiente al acabar el turno) y lleva las peticiones que esperan al usuario (permisos, preguntas y
// elicitations): cada una se contesta UNA vez, gane quien gane, y la respuesta aceptada se anuncia a todos los
// clientes. Decide también las respuestas automáticas (fuera del proyecto > «Permitir siempre» > preguntar)
// ANTES de anunciar el permiso: lo que contesta main no llega a ningún cliente como petición.
// Ver docs/arquitectura/mcp-y-host.md#una-sesión-viva-y-sus-clientes.

// Evento de sesion con su identidad y su secuencia. Los campos nuevos son opcionales en el contrato del
// IPC (`SessionEventPayload`) para que un cliente que no los usa siga igual.
export interface SequencedSessionEvent extends SessionEventPayload {
  readonly conversationId: ConversationId | null;
  readonly seq: number;
  readonly at: number;
}

export type SequencedSink = (payload: SequencedSessionEvent) => void;

// Un cliente suscrito a una sesión: su sumidero y el aviso de que la sesion termino. El renderer que la
// creo es uno mas; el host local (terminal, MCP, widget) suma los suyos con `subscribe`.
export interface SessionListener {
  readonly sink: SequencedSink;
  readonly onClosed: () => void;
}

export interface SessionSubscription {
  // La instantanea y los eventos posteriores van juntos: todo lo que llegue despues tiene `seq` mayor que `snapshot.lastSeq`.
  readonly snapshot: ConversationSnapshot;
  readonly unsubscribe: () => void;
}

// Lo que necesita del indice de conversaciones (`ConversationIndexStore`).
export interface ConversationIdentityIndex {
  resolveConversation(ref: NativeSessionRef): { readonly conversationId: ConversationId; readonly lastSeq: number };
  recordLastSeq(conversationId: ConversationId, seq: number): void;
  recordProviderUsage(conversationId: ConversationId, updates: readonly ProviderUsageUpdate[]): void;
}

export type CoordinatedSessions = Pick<SessionManager,
  'create' | 'stop' | 'stopOwnedBy' | 'stopByConfigDir' | 'stopAll' | 'sendMessage' | 'steerMessage' | 'interrupt' | 'answerPermission' | 'answerElicitation' | 'engineRequest'>;

// Respuesta del motor a una peticion de Mage (`engineRequest`).
export type EngineResponse = Extract<MageEvent, { kind: 'engine_response' }>;

export interface SessionCoordinatorDeps {
  readonly sessions: CoordinatedSessions;
  readonly index: ConversationIdentityIndex;
  readonly now: () => number;
  readonly log: SessionLogFn;
  // Id de un envio que no trae el suyo (`randomUUID` en produccion).
  readonly newId: () => string;
  // Reglas «Permitir siempre» de una conversacion (su ConversationId, o el id de la sesion si aun no lo tiene).
  readonly alwaysAllowTools: (key: string) => readonly string[];
  // Aplaza la respuesta automatica (`queueMicrotask` en produccion): el motor termina de emitir la peticion
  // (el runtime emite despues `requires_action`) antes de recibir la respuesta.
  readonly defer: (fn: () => void) => void;
  // Temporizador cancelable (`setTimeout` en produccion): la caducidad del segundo plano.
  readonly setTimer: (fn: () => void, ms: number) => () => void;
  // Bloqueo entre instancias: una sesion en segundo plano CON turno sigue teniendo su conversacion aunque
  // ya no tenga pestaña; la suelta al acabar el turno (segundo plano sin turno) o al parar.
  readonly conversationHold?: ConversationHold;
  // La sesion deja de estar viva (parada, cerrada sin trabajo o caducada). Lo usa el navegador de Mage para cerrarse
  // con ella al momento, y su ventana propia si la tiene, sin esperar al barrido.
  readonly onReleased?: (sessionId: string) => void;
  // Se llama, si la sesion tiene su referencia nativa, justo despues de que un envio (directo o de la cola) llegue al
  // motor sin lanzar. Con ella main borra el corte pendiente de esa conversacion: desde ese mensaje la hoja
  // nueva basta.
  readonly onUserMessageSent?: (nativeRef: NativeSessionRef) => void;
  // Keep-alive de la cache de Claude. Sin `keepAliveSettings` el keep-alive no existe.
  readonly keepAliveSettings?: () => KeepAliveSettings;
  // true si la cuenta (su config dir) factura por clave de API (el keep-alive viene apagado para ellas).
  readonly isApiKeyAccount?: (accountDir: string) => boolean;
  // Un keep-alive acabo: lo que midio, si su rewind salio bien y el uuid del mensaje oculto (el corte pendiente).
  readonly onKeepAliveDone?: (nativeRef: NativeSessionRef, sample: KeepAliveSample, rewound: boolean, kaUuid: string) => void;
  // Cada evento que sale a los clientes (ya con su secuencia), para quien necesita reaccionar en main sin ser un cliente
  // más (un suscriptor contaría en `subscriberCount`). No recibe los eventos internos (directos, respuestas del motor, keep-alive).
  readonly onSessionEvent?: (sessionId: string, event: MageEvent) => void;
  // Un envio aceptado (de quien sea: el usuario, la creadora de una delegada o el propio main) a la sesion, con su texto.
  readonly onSend?: (sessionId: string, text: string) => void;
  // La sesion queda ligada a su conversacion (al crearla con su id nativo o con su `session_init`): esa conversacion
  // vuelve a tener proceso. Se llama aplazado (`defer`), fuera de la creacion y del reparto del evento.
  readonly onConversationBound?: (sessionId: string, conversationId: ConversationId) => void;
}

export interface ConversationHold {
  hold(sessionId: string, ref: NativeSessionRef): void;
  release(sessionId: string): void;
}

// Una sesion en segundo plano que nadie reclama se para a la semana (decision del usuario, 2026-09-15): su CLI
// ya no le sirve a nadie. Cabe en un setTimeout (el tope son ~24,8 dias).
export const BACKGROUND_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Recibos recordados por sesion para deduplicar reintentos: los ultimos, no todos.
const MAX_RECEIPTS = 100;

const MS_PER_SECOND = 1_000;

// Directo en vuelo, por el id con el que lo conoce el motor. `settled` lo rellena su destino; si llega
// DURANTE la llamada al motor (codex sin turno contesta en el acto), `send` lo devuelve como recibo.
interface Steering {
  readonly commandId: string;
  readonly message: QueuedMessage;
  settled: MessageDelivery | null;
}

// Lo que lee el modelo cuando el keep-alive le deniega una herramienta (en castellano, como F-0293).
const KEEP_ALIVE_TOOL_DENIED = 'El mantenimiento de la caché no usa herramientas.';

// Respuesta de `rewind_conversation`: solo importa si se aplico.
const REWIND_RESULT_SCHEMA = z.object({ rewound: z.boolean().optional() }).passthrough();

// Eventos tras los que puede cambiar el plazo o la elegibilidad del keep-alive.
const KEEP_ALIVE_RESCHEDULE_EVENTS: ReadonlySet<MageEvent['kind']> = new Set(['result', 'context_usage', 'queue_changed', 'permission_mode', 'background_tasks']);

// Modo «Omitir permisos» de Claude: el keep-alive no se manda con él.
const BYPASS_PERMISSIONS_MODE = 'bypassPermissions';

// Tipo de turno que rechaza directos cuando el motor no lo dice.
const UNKNOWN_TURN_KIND = 'unknown';

// Seguimiento mutable de una sesion; hacia fuera solo salen copias (`snapshot`).
interface Tracked {
  sessionId: string;
  readonly provider: string;
  readonly accountDir: string;
  readonly cwd: string;
  conversationId: ConversationId | null;
  nativeRef: NativeSessionRef | null;
  lastSeq: number;
  state: CoordinatedState;
  queue: readonly QueuedMessage[];
  readonly receipts: Map<string, SendReceipt>;
  // Peticiones que esperan al usuario, por requestId (en orden de llegada).
  readonly pending: Map<string, PendingRequest>;
  // Directos en vuelo, por el id del motor.
  readonly steering: Map<string, Steering>;
  // El turno en marcha no admite directos (review/compact): su tipo hasta el `result`. null si los admite.
  notSteerable: string | null;
  // En segundo plano: cancela su caducidad. null si tiene cliente.
  cancelExpiry: (() => void) | null;
  // Webcontents que la creo (null si no se dijo): solo el y la ventana principal le dan ordenes.
  readonly ownerId: number | null;
  // Clientes suscritos: el que la creo y los que se sumen despues.
  readonly listeners: Set<SessionListener>;
  // Como guarda Codex el historial del hilo (`thread_history`); null hasta que lo dice.
  historyMode: 'legacy' | 'paginated' | null;
  // Peticiones al motor esperando su respuesta, por requestId.
  readonly engineWaiters: Map<string, (response: EngineResponse) => void>;
  // Quien espera a que la sesion quede en reposo (`waitForIdle`).
  readonly idleWaiters: Set<() => void>;
  // Emite un evento propio de la coordinacion por el mismo camino que los del motor (con secuencia).
  emit: (event: MageEvent) => void;
  // Keep-alive de la cache: el que esta en vuelo (null si ninguno), si la sesion lo desactivo, su temporizador
  // y lo ultimo que se sabe para decidir el siguiente.
  keepAlive: KeepAliveRun | null;
  keepAliveDisabled: boolean;
  cancelKeepAlive: (() => void) | null;
  lastRequestStartMs: number | null;
  lastRealRequestStartMs: number | null;
  cacheTtlMs: number | null;
  contextTokens: number | null;
  // Modo de permiso vigente (el del arranque y luego el que diga el CLI) y tareas en segundo plano vivas: con permisos
  // omitidos o con tareas vivas no se manda keep-alive.
  permissionMode: string | null;
  backgroundTaskCount: number;
  // Último coste ACUMULADO (el CLI suma desde que arrancó el proceso) que dio un `result`. Con él sale lo que costó un keep-alive.
  lastCumulativeCostMicroUsd: number | null;
  // «Continuar al restablecerse»: el único sitio donde vive el booleano de la sesión (lo programado vive en `ResumeOnReset`).
  resumeOnReset: boolean;
  // Inicio del turno en marcha (null sin turno): lo cambia solo `setState`.
  turnStartedAtMs: number | null;
  // Última ocupación de Codex o agy aún sin guardar en el índice: se guarda con el turno (`result`) o al soltar la sesión.
  pendingContext: ContextUsage | null;
}

// Lo que necesita el rewind de una sesion viva (`rewindContext`).
export interface RewindContext {
  readonly provider: string;
  readonly accountDir: string;
  readonly cwd: string;
  readonly nativeId: string | null;
  readonly busy: boolean;
  readonly background: boolean;
  readonly queueLength: number;
  readonly pendingCount: number;
  readonly historyMode: 'legacy' | 'paginated' | null;
}

export class SessionCoordinator {
  private readonly tracked = new Map<string, Tracked>();

  constructor(private readonly deps: SessionCoordinatorDeps) {}

  // Crea la sesion (ver `SessionManager.create`) y la sigue. `params.accountDir` es el config dir EFECTIVO.
  // El registro existe antes del arranque: un evento emitido durante `start()` ya lleva su secuencia.
  create(params: CreateSessionParams, sink: SequencedSink, ownerId?: number): string {
    const tracked: Tracked = {
      sessionId: '', provider: params.provider, accountDir: params.accountDir, cwd: params.cwd, conversationId: null, nativeRef: null, lastSeq: 0, state: 'starting',
      queue: [], receipts: new Map(), pending: new Map(), steering: new Map(), notSteerable: null, cancelExpiry: null, ownerId: ownerId ?? null,
      listeners: new Set([{ sink, onClosed: () => undefined }]), historyMode: null, engineWaiters: new Map(), idleWaiters: new Set(), emit: () => undefined,
      keepAlive: null, keepAliveDisabled: false, cancelKeepAlive: null, lastRequestStartMs: null, lastRealRequestStartMs: null, cacheTtlMs: null, contextTokens: null, lastCumulativeCostMicroUsd: null, resumeOnReset: false,
      permissionMode: params.permissionMode ?? null, backgroundTaskCount: 0, turnStartedAtMs: null, pendingContext: null,
    };
    tracked.emit = (event) => this.relay(tracked, { sessionId: tracked.sessionId, event });
    const sessionId = this.deps.sessions.create(params, (payload) => this.relay(tracked, payload), ownerId);
    tracked.sessionId = sessionId;
    this.tracked.set(sessionId, tracked);
    const nativeId = initialNativeId(params, sessionId);
    if (nativeId !== null) this.bind(tracked, nativeId);
    return sessionId;
  }

  // «Continuar al restablecerse» de la sesion. Una que ya no se sigue cuenta como apagada (no lanza).
  resumeOnResetOf(sessionId: string): boolean {
    return this.tracked.get(sessionId)?.resumeOnReset ?? false;
  }

  setResumeOnReset(sessionId: string, enabled: boolean): void {
    this.require(sessionId).resumeOnReset = enabled;
  }

  // La sesion no se mantiene caliente (keep-alive): las delegadas que se cierran solas al acabar. Cancela el que hubiera.
  excludeFromKeepAlive(sessionId: string): void {
    const tracked = this.require(sessionId);
    tracked.keepAliveDisabled = true;
    tracked.cancelKeepAlive?.();
    tracked.cancelKeepAlive = null;
  }

  // Quien puede dar ordenes: el id del webContents que creo la sesion, null si no tiene, undefined si no se sigue.
  ownerOf(sessionId: string): number | null | undefined {
    return this.tracked.get(sessionId)?.ownerId;
  }

  // Instantaneas de todas las sesiones vivas (para un cliente que llega y no conoce ningun id).
  listSessions(): readonly ConversationSnapshot[] {
    return [...this.tracked.keys()].map((sessionId) => this.snapshot(sessionId));
  }

  // Suma un cliente a la sesion. Todo es sincrono: la instantanea y el primer evento posterior no dejan
  // hueco ni repeticion. `onClosed` avisa cuando la sesion para; soltar la suscripcion es idempotente.
  subscribe(sessionId: string, listener: SessionListener): SessionSubscription {
    const tracked = this.require(sessionId);
    tracked.listeners.add(listener);
    return { snapshot: this.snapshot(sessionId), unsubscribe: () => { tracked.listeners.delete(listener); } };
  }

  // Clientes suscritos ademas del que la creo (la terminal, el MCP o una ventana que la adopto).
  subscriberCount(sessionId: string): number {
    return this.require(sessionId).listeners.size - 1;
  }

  // Lo que solo sabe main para soltar el proceso de una pestaña inactiva: el keep-alive en marcha o
  // programado (`cancelKeepAlive` solo existe con la decisión `wait`) y los clientes además de su ventana.
  idleState(sessionId: string): SessionIdleState {
    const tracked = this.require(sessionId);
    return { keepAliveActive: tracked.keepAlive !== null || tracked.cancelKeepAlive !== null, otherClients: this.subscriberCount(sessionId) };
  }

  snapshot(sessionId: string): ConversationSnapshot {
    const tracked = this.require(sessionId);
    const { sessionId: id, provider, conversationId, nativeRef, lastSeq, state, queue, turnStartedAtMs } = tracked;
    return {
      sessionId: id, provider, conversationId, nativeRef, lastSeq, state, queue, pending: [...tracked.pending.values()], background: tracked.cancelExpiry !== null,
      ...(tracked.resumeOnReset ? { resumeOnReset: true } : {}),
      ...(turnStartedAtMs === null ? {} : { turnStartedAtMs }),
    };
  }

  // El único sitio que cambia el estado: el inicio del turno va con él (la regla es la del contador de la pestaña).
  private setState(tracked: Tracked, next: CoordinatedState): void {
    tracked.turnStartedAtMs = nextTurnStart({ previous: tracked.turnStartedAtMs, wasLive: isBusy(tracked.state), isLive: isBusy(next), nowMs: this.deps.now() });
    tracked.state = next;
  }

  // Cierra la conversacion de un cliente. Con trabajo en vuelo NO se corta: queda en segundo plano (la cola se
  // descarta en el MISMO paso, asi que el `result` ya no saca nada) y caduca a la semana. Sin trabajo, se para.
  close(sessionId: string): CloseReceipt {
    const tracked = this.require(sessionId);
    if (!isBusy(tracked.state)) {
      this.stop(sessionId);
      return { background: false };
    }
    if (tracked.queue.length > 0) this.setQueue(tracked, []);
    tracked.cancelExpiry?.();
    tracked.cancelKeepAlive?.();
    tracked.cancelKeepAlive = null;
    tracked.cancelExpiry = this.deps.setTimer(() => this.expire(tracked), BACKGROUND_TTL_MS);
    if (tracked.nativeRef !== null) this.deps.conversationHold?.hold(sessionId, tracked.nativeRef);
    return { background: true };
  }

  // Contesta un permiso (o pregunta) UNA vez. La respuesta aceptada sale de pendientes ANTES de llegar al
  // motor, asi que una segunda —de otro cliente o un doble clic— se rechaza sin tocarlo. Si el motor lanza,
  // la peticion no vuelve a pendientes: el CLI ya no la espera, y el error llega a quien contesto.
  answerPermission(sessionId: string, requestId: string, decision: PermissionDecision): AnswerReceipt {
    const tracked = this.require(sessionId);
    if (tracked.pending.get(requestId)?.kind !== 'permission') return ALREADY_ANSWERED;
    tracked.pending.delete(requestId);
    this.answerEngine(tracked, requestId, decision);
    const answers = answersOf(decision);
    tracked.emit({ kind: 'permission_resolved', requestId, behavior: decision.behavior, ...(answers === null ? {} : { answers }) });
    return ACCEPTED;
  }

  // Igual para una elicitation; su resolucion la anuncia la propia sesion (`elicitation_resolved`).
  answerElicitation(answer: ElicitationAnswer): AnswerReceipt {
    const tracked = this.require(answer.sessionId);
    if (tracked.pending.get(answer.requestId)?.kind !== 'elicitation') return ALREADY_ANSWERED;
    tracked.pending.delete(answer.requestId);
    this.deps.sessions.answerElicitation(answer);
    return ACCEPTED;
  }

  // Envia, deja en la cola o —«Enviar ahora» con turno en marcha— mete el mensaje en el turno: la decision y el
  // cambio de estado van juntos, asi que dos envios seguidos nunca salen los dos al motor. El mismo `commandId`
  // devuelve el mismo recibo.
  send(params: SendMessageParams): SendReceipt {
    const tracked = this.require(params.sessionId);
    const commandId = params.commandId ?? this.deps.newId();
    const previous = tracked.receipts.get(commandId);
    if (previous !== undefined) return previous;
    const receipt = this.route(tracked, commandId, params);
    remember(tracked.receipts, commandId, receipt);
    this.observe(tracked, 'onSend', () => this.deps.onSend?.(tracked.sessionId, params.text));
    return receipt;
  }

  // Edita el texto de un mensaje de la cola sin moverlo. null si ya no estaba (salio o lo quitaron).
  updateQueued(sessionId: string, messageId: string, text: string): QueuedMessage | null {
    const tracked = this.require(sessionId);
    const current = tracked.queue.find((message) => message.id === messageId);
    if (current === undefined) return null;
    if (text.trim().length === 0 && current.attachments.length === 0) throw new Error(`Un mensaje de la cola no puede quedar vacío: ${messageId}`);
    const updated: QueuedMessage = { ...current, text };
    this.setQueue(tracked, updateQueuedMessage(tracked.queue, updated));
    return updated;
  }

  // Un directo con turno en marcha que lo admite va al turno; lo demas, por la logica de siempre.
  private route(tracked: Tracked, commandId: string, params: SendMessageParams): SendReceipt {
    if (params.mode === 'steer' && !supportsSteer(tracked.provider)) throw new Error(`El proveedor ${tracked.provider} no admite mensajes directos`);
    const steers = params.mode === 'steer' && isBusy(tracked.state) && tracked.notSteerable === null;
    return steers ? this.steer(tracked, commandId, params) : this.sendNormally(tracked, commandId, params);
  }

  // Con turno en marcha, o con un directo en vuelo que puede abrir el suyo, espera en la cola; si no, al motor.
  private sendNormally(tracked: Tracked, commandId: string, params: SendMessageParams): SendReceipt {
    const waits = isBusy(tracked.state) || tracked.steering.size > 0;
    return waits ? this.enqueue(tracked, commandId, params) : this.deliver(tracked, commandId, params);
  }

  // El id del motor es el `commandId` si es un UUID (en Claude es el `uuid` del mensaje); si no, uno nuevo.
  private steer(tracked: Tracked, commandId: string, params: SendMessageParams): SendReceipt {
    const engineId = isUuid(commandId) ? commandId : this.deps.newId();
    const steering: Steering = { commandId, message: { id: commandId, text: params.text, attachments: params.attachments ?? [] }, settled: null };
    tracked.steering.set(engineId, steering);
    try {
      this.deps.sessions.steerMessage(tracked.sessionId, engineId, params.text, params.attachments ?? []);
    } catch (err) {
      tracked.steering.delete(engineId);
      throw err;
    }
    if (steering.settled === null) return { status: 'steering', commandId, awaitsAnswer: tracked.pending.size > 0 };
    return settledReceipt(steering.settled, commandId);
  }

  // Un Stop no envia la cola: la vacia ANTES de interrumpir (el `result` del turno parado ya no saca nada) y
  // devuelve sus mensajes para que vuelvan al input.
  interrupt(sessionId: string): readonly QueuedMessage[] {
    const taken = this.takeQueue(sessionId);
    this.deps.sessions.interrupt(sessionId);
    return taken;
  }

  removeQueued(sessionId: string, messageId: string): QueuedMessage | null {
    const tracked = this.require(sessionId);
    const message = tracked.queue.find((m) => m.id === messageId) ?? null;
    if (message === null) return null;
    this.setQueue(tracked, removeQueuedMessage(tracked.queue, messageId));
    return message;
  }

  takeQueue(sessionId: string): readonly QueuedMessage[] {
    const tracked = this.require(sessionId);
    const taken = tracked.queue;
    if (taken.length > 0) this.setQueue(tracked, []);
    return taken;
  }

  // Lo que necesita el rewind de una sesion viva. Lanza `sessionMissing` (como `require`) si no se sigue.
  rewindContext(sessionId: string): RewindContext {
    const tracked = this.require(sessionId);
    return {
      provider: tracked.provider, accountDir: tracked.accountDir, cwd: tracked.cwd, nativeId: tracked.nativeRef?.nativeId ?? null,
      busy: isBusy(tracked.state), background: tracked.cancelExpiry !== null, queueLength: tracked.queue.length,
      pendingCount: tracked.pending.size, historyMode: tracked.historyMode,
    };
  }

  // Peticion al motor con su respuesta. Rechaza con `engine_request_timeout <kind>` si no llega en `timeoutMs`; si
  // el motor la rechaza al enviarla, con ese error (y sin dejar el waiter).
  engineRequest(sessionId: string, request: EngineRequest, timeoutMs: number): Promise<EngineResponse> {
    const tracked = this.require(sessionId);
    const requestId = this.deps.newId();
    return new Promise<EngineResponse>((resolve, reject) => {
      const cancelTimer = this.deps.setTimer(() => {
        tracked.engineWaiters.delete(requestId);
        reject(new Error(`engine_request_timeout ${request.kind}`));
      }, timeoutMs);
      tracked.engineWaiters.set(requestId, (response) => {
        cancelTimer();
        resolve(response);
      });
      try {
        this.deps.sessions.engineRequest(tracked.sessionId, requestId, request);
      } catch (err) {
        cancelTimer();
        tracked.engineWaiters.delete(requestId);
        reject(err);
      }
    });
  }

  // Resuelve cuando la sesion queda en reposo (idle o error); si ya lo esta, en el acto. Rechaza con `idle_timeout`.
  waitForIdle(sessionId: string, timeoutMs: number): Promise<void> {
    const tracked = this.require(sessionId);
    if (isAtRest(tracked.state)) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const cancelTimer = this.deps.setTimer(() => {
        tracked.idleWaiters.delete(onIdle);
        reject(new Error('idle_timeout'));
      }, timeoutMs);
      const onIdle = (): void => {
        cancelTimer();
        resolve();
      };
      tracked.idleWaiters.add(onIdle);
    });
  }

  // Vacia la cola en el mismo paso y la anuncia como `queue_returned` (ademas del `queue_changed` de siempre): al
  // rebobinar, sus mensajes vuelven a borradores sin ejecutarse. Cola vacia: no anuncia nada.
  returnQueueToDrafts(sessionId: string): readonly QueuedMessage[] {
    const tracked = this.require(sessionId);
    const taken = tracked.queue;
    if (taken.length === 0) return taken;
    this.setQueue(tracked, []);
    tracked.emit({ kind: 'queue_returned', messages: taken });
    return taken;
  }

  // Emite un evento de coordinacion por el camino secuenciado (lo usa el rewind para `conversation_rewound`).
  announce(sessionId: string, event: MageEvent): void {
    this.require(sessionId).emit(event);
  }

  // ConversationId de una sesion viva, o null si no se sigue o aun no se conoce su id nativo.
  conversationIdOf(sessionId: string): ConversationId | null {
    return this.tracked.get(sessionId)?.conversationId ?? null;
  }

  // Sesion viva de una conversacion (la inversa de `conversationIdOf`), o undefined si ahora no tiene proceso.
  liveSessionOfConversation(conversationId: ConversationId): string | undefined {
    for (const tracked of this.tracked.values()) if (tracked.conversationId === conversationId) return tracked.sessionId;
    return undefined;
  }

  stop(sessionId: string): void {
    this.deps.sessions.stop(sessionId);
    this.release(sessionId);
  }

  // Cierre decidido por Mage (subsesion terminada o `mage_close_session`): avisa a TODOS los clientes —la pestaña que la
  // tenga abierta incluida— y para la sesion. El aviso va antes: tras `stop` ya no queda nadie suscrito.
  closeByMage(sessionId: string): void {
    this.announce(sessionId, { kind: 'closed_by_mage' });
    this.stop(sessionId);
  }

  stopOwnedBy(ownerId: number): readonly string[] {
    const stopped = this.deps.sessions.stopOwnedBy(ownerId);
    for (const sessionId of stopped) this.release(sessionId);
    return stopped;
  }

  stopByConfigDir(configDir: string): readonly string[] {
    const stopped = this.deps.sessions.stopByConfigDir(configDir);
    for (const sessionId of stopped) this.release(sessionId);
    return stopped;
  }

  stopAll(): void {
    this.deps.sessions.stopAll();
    for (const sessionId of [...this.tracked.keys()]) this.release(sessionId);
  }

  // Cada evento: identidad (antes, si el evento la trae), estado, secuencia y salida. El reinicio de
  // conversacion (`/clear`) sale con la conversacion VIEJA y despues se liga a la nueva.
  private relay(tracked: Tracked, payload: SessionEventPayload): void {
    this.follow(tracked, payload.sessionId);
    const { event } = payload;
    // El destino de un directo es interno: sale a los clientes como `message_delivery`, sin secuencia propia.
    if (event.kind === 'steer_result') return this.settleSteer(tracked, event);
    // La respuesta a una peticion al motor es interna: va a quien la pidio, no a los clientes.
    if (event.kind === 'engine_response') return this.settleEngineRequest(tracked, event);
    // Un keep-alive en vuelo es oculto: sus eventos no salen, no tienen secuencia ni cambian el estado (salvo que muera).
    if (tracked.keepAlive !== null && this.onKeepAliveEvent(tracked, event)) return;
    if (event.kind === 'permission_request' && this.answerAutomatically(tracked, event.request)) return;
    if (event.kind === 'session_init' && event.sessionId !== tracked.nativeRef?.nativeId) this.bind(tracked, event.sessionId);
    trackPending(tracked.pending, event);
    const previousState = tracked.state;
    this.setState(tracked, nextState(tracked.state, event, tracked.pending.size));
    this.trackKeepAliveFacts(tracked, event);
    if (event.kind === 'thread_history') tracked.historyMode = event.mode;
    if (isAtRest(tracked.state)) this.releaseIdleWaiters(tracked);
    tracked.lastSeq += 1;
    this.fanOut(tracked, { ...payload, conversationId: tracked.conversationId, seq: tracked.lastSeq, at: this.deps.now() });
    this.observe(tracked, 'onSessionEvent', () => this.deps.onSessionEvent?.(tracked.sessionId, event));
    this.trackProviderUsage(tracked, event);
    if (event.kind === 'conversation_reset') this.rebind(tracked, event.newSessionId);
    if (event.kind === 'result') {
      tracked.notSteerable = null;
      this.drain(tracked);
      // En segundo plano y ya sin turno: la conversacion queda libre para otra instancia.
      if (tracked.cancelExpiry !== null) this.deps.conversationHold?.release(tracked.sessionId);
    }
    if (event.kind === 'session_restarting') this.failSteers(tracked);
    const becameIdle = tracked.state === 'idle' && previousState !== 'idle';
    if (becameIdle || KEEP_ALIVE_RESCHEDULE_EVENTS.has(event.kind)) this.scheduleKeepAlive(tracked);
  }

  // Lo que el keep-alive necesita saber de un turno real: cuando empezo su peticion, el TTL de su cache y el contexto.
  private trackKeepAliveFacts(tracked: Tracked, event: MageEvent): void {
    if (event.kind === 'request_started') {
      tracked.lastRequestStartMs = this.deps.now();
      tracked.lastRealRequestStartMs = tracked.lastRequestStartMs;
    }
    if (event.kind === 'result' && event.result.usage !== undefined) {
      const ttlSeconds = event.result.usage.cacheTtlSeconds ?? null;
      tracked.cacheTtlMs = ttlSeconds === null ? null : ttlSeconds * MS_PER_SECOND;
    }
    if (event.kind === 'context_usage') tracked.contextTokens = event.usage.totalTokens;
    if (event.kind === 'permission_mode') tracked.permissionMode = event.mode;
    if (event.kind === 'background_tasks') tracked.backgroundTaskCount = event.tasks.length;
    if (event.kind === 'result' && event.result.costMicroUsd !== undefined) tracked.lastCumulativeCostMicroUsd = event.result.costMicroUsd;
    if (event.kind === 'session_restarting') tracked.lastCumulativeCostMicroUsd = null;
  }

  // Un evento del keep-alive en vuelo. true = consumido (no sigue el camino normal); false = el keep-alive murio y el
  // evento (reinicio o error, reales) sigue a los clientes.
  private onKeepAliveEvent(tracked: Tracked, event: MageEvent): boolean {
    const run = tracked.keepAlive;
    if (run === null) return false;
    if (event.kind === 'request_started') {
      // El keep-alive refresca la cache, pero no es una peticion del usuario.
      tracked.lastRequestStartMs = this.deps.now();
      return true;
    }
    const { step, run: next } = keepAliveStep(run, event);
    tracked.keepAlive = next;
    this.applyKeepAliveStep(tracked, step);
    return step.kind !== 'abort';
  }

  private applyKeepAliveStep(tracked: Tracked, step: KeepAliveStep): void {
    switch (step.kind) {
      case 'deny_permission':
        this.guardKeepAlive(tracked, 'No se pudo denegar un permiso del keep-alive', () => this.deps.sessions.answerPermission(tracked.sessionId, step.requestId, { behavior: 'deny', message: KEEP_ALIVE_TOOL_DENIED }));
        return;
      case 'interrupt':
        this.guardKeepAlive(tracked, 'No se pudo interrumpir el keep-alive', () => this.deps.sessions.interrupt(tracked.sessionId));
        return;
      case 'finish':
        void this.finishKeepAlive(tracked, step);
        return;
      case 'abort':
        tracked.keepAlive = null;
        return;
      case 'ignore':
        return;
    }
  }

  private guardKeepAlive(tracked: Tracked, message: string, action: () => void): void {
    try {
      action();
    } catch (err) {
      this.deps.log('warn', message, { sessionId: tracked.sessionId, error: describe(err) });
    }
  }

  // El keep-alive acabo: se retira su par del historial con un rewind (objetivo y «ultimo visto» son su propio uuid).
  // Un fallo apaga el keep-alive de la sesion y se avisa. Pase lo que pase, el turno oculto termina y la cola sigue.
  private async finishKeepAlive(tracked: Tracked, step: Extract<KeepAliveStep, { kind: 'finish' }>): Promise<void> {
    const run = tracked.keepAlive;
    if (run === null || this.tracked.get(tracked.sessionId) !== tracked) return;
    const rewound = await this.rewindKeepAlive(tracked, run.uuid);
    const { usage, costMicroUsd } = step;
    tracked.keepAlive = null;
    this.setState(tracked, 'idle');
    if (!rewound) this.disableKeepAlive(tracked);
    // El `result` trae el acumulado; el keep-alive cuesta la diferencia con el último.
    const turnCost = costMicroUsd === null ? null : turnCostMicroUsd(tracked.lastCumulativeCostMicroUsd ?? undefined, costMicroUsd);
    if (costMicroUsd !== null) tracked.lastCumulativeCostMicroUsd = costMicroUsd;
    const sample: KeepAliveSample = { cacheReadTokens: usage?.cacheReadTokens ?? null, cacheCreationTokens: usage?.cacheCreationTokens ?? null, costMicroUsd: turnCost };
    this.notifyKeepAliveDone(tracked, sample, rewound, run.uuid);
    this.drain(tracked);
    this.scheduleKeepAlive(tracked);
  }

  // Cualquier fallo deja su motivo en el log: el código de rechazo del CLI, lo que contestó si no rebobinó, o la
  // excepción; con los ms desde el `result` del keep-alive (un rechazo justo al acabar el turno apunta a `turn_running`).
  private async rewindKeepAlive(tracked: Tracked, uuid: string): Promise<boolean> {
    const resultAtMs = this.deps.now();
    const logFailure = (reason: Record<string, unknown>): false => {
      this.deps.log('error', 'No se pudo retirar el mensaje del keep-alive', { sessionId: tracked.sessionId, ...reason, msSinceResult: this.deps.now() - resultAtMs });
      return false;
    };
    try {
      const response = await this.engineRequest(tracked.sessionId, { kind: 'rewind_conversation', targetUuid: uuid, lastSeenUuid: uuid }, ENGINE_REQUEST_TIMEOUT_MS);
      if (!response.ok) return logFailure({ error: response.error });
      if (REWIND_RESULT_SCHEMA.parse(response.result).rewound !== true) return logFailure({ result: response.result });
      return true;
    } catch (err) {
      return logFailure({ error: describe(err) });
    }
  }

  private disableKeepAlive(tracked: Tracked): void {
    tracked.keepAliveDisabled = true;
    this.deps.log('error', 'Keep-alive apagado en la sesion: su rewind fallo', { sessionId: tracked.sessionId });
    tracked.emit({ kind: 'notice', localized: localized('chat.keepAlive.rewindFailed') });
  }

  private notifyKeepAliveDone(tracked: Tracked, sample: KeepAliveSample, rewound: boolean, kaUuid: string): void {
    const { nativeRef } = tracked;
    if (nativeRef === null || this.deps.onKeepAliveDone === undefined) return;
    this.guardKeepAlive(tracked, 'onKeepAliveDone fallo', () => this.deps.onKeepAliveDone?.(nativeRef, sample, rewound, kaUuid));
  }

  // Programa el siguiente keep-alive (o lo envia ya si toca); siempre cancela el temporizador anterior. Sin ajustes
  // inyectados, o con la sesion ya parada, no hay keep-alive.
  private scheduleKeepAlive(tracked: Tracked): void {
    tracked.cancelKeepAlive?.();
    tracked.cancelKeepAlive = null;
    if (this.tracked.get(tracked.sessionId) !== tracked) return;
    const decision = this.decideKeepAliveFor(tracked);
    if (decision?.kind === 'send') this.sendKeepAlive(tracked);
    if (decision?.kind === 'wait') tracked.cancelKeepAlive = this.deps.setTimer(() => this.fireKeepAlive(tracked), decision.dueAtMs - this.deps.now());
  }

  // Solo con la sesion en reposo (`idle`): reiniciando, arrancando o en error tampoco se manda nada oculto.
  private decideKeepAliveFor(tracked: Tracked): KeepAliveDecision | null {
    const settings = this.deps.keepAliveSettings?.();
    if (settings === undefined) return null;
    return decideKeepAlive({
      settings, provider: tracked.provider, isApiKeyAccount: this.deps.isApiKeyAccount?.(tracked.accountDir) ?? false,
      hasClient: tracked.cancelExpiry === null, busy: tracked.state !== 'idle', queueLength: tracked.queue.length, pendingCount: tracked.pending.size,
      steeringCount: tracked.steering.size, bypassPermissions: tracked.permissionMode === BYPASS_PERMISSIONS_MODE, backgroundTaskCount: tracked.backgroundTaskCount,
      running: tracked.keepAlive !== null, disabled: tracked.keepAliveDisabled, contextTokens: tracked.contextTokens,
      lastRequestStartMs: tracked.lastRequestStartMs, lastRealRequestStartMs: tracked.lastRealRequestStartMs, cacheTtlMs: tracked.cacheTtlMs, nowMs: this.deps.now(),
    });
  }

  // Vencio el temporizador: se decide de nuevo (pudo cambiar algo) y solo con `send` se envia.
  private fireKeepAlive(tracked: Tracked): void {
    tracked.cancelKeepAlive = null;
    if (this.tracked.get(tracked.sessionId) !== tracked) return;
    if (this.decideKeepAliveFor(tracked)?.kind !== 'send') return this.scheduleKeepAlive(tracked);
    this.sendKeepAlive(tracked);
  }

  // El mensaje oculto: con su propio uuid; el estado pasa a `running` para que un envio del usuario espere en la cola.
  // No pasa por `notifyUserMessageSent`: no es un mensaje del usuario y no debe borrar el corte pendiente.
  private sendKeepAlive(tracked: Tracked): void {
    const uuid = this.deps.newId();
    tracked.keepAlive = { uuid, interrupted: false };
    this.setState(tracked, 'running');
    try {
      this.deps.sessions.sendMessage(tracked.sessionId, KEEP_ALIVE_PROMPT, [], uuid);
    } catch (err) {
      tracked.keepAlive = null;
      this.setState(tracked, 'idle');
      this.deps.log('warn', 'No se pudo enviar el keep-alive', { sessionId: tracked.sessionId, error: describe(err) });
      return;
    }
    this.deps.log('info', 'Keep-alive enviado', { sessionId: tracked.sessionId, contextTokens: tracked.contextTokens, cacheTtlMs: tracked.cacheTtlMs });
  }

  // Un observador de main que lanza no corta el envio ni el evento: queda en el log.
  private observe(tracked: Tracked, hook: string, call: () => void): void {
    try {
      call();
    } catch (err) {
      this.deps.log('warn', `${hook} fallo`, { sessionId: tracked.sessionId, error: describe(err) });
    }
  }

  // A todos los clientes, sobre una COPIA de la lista (un cliente puede soltarse mientras recibe). Un sumidero que
  // lanza no corta a los demas ni al motor: queda en el log.
  private fanOut(tracked: Tracked, payload: SequencedSessionEvent): void {
    for (const listener of [...tracked.listeners]) {
      try {
        listener.sink(payload);
      } catch (err) {
        this.deps.log('warn', 'Un cliente de la sesion fallo al recibir un evento', { sessionId: tracked.sessionId, seq: payload.seq, error: describe(err) });
      }
    }
  }

  // Si el motor rechaza la respuesta, los clientes cierran la tarjeta (`permission_cancelled`) y el error
  // llega a quien contesto.
  private answerEngine(tracked: Tracked, requestId: string, decision: PermissionDecision): void {
    try {
      this.deps.sessions.answerPermission(tracked.sessionId, requestId, decision);
    } catch (err) {
      tracked.emit({ kind: 'permission_cancelled', requestId });
      throw err;
    }
  }

  // Contesta sola la peticion si la politica lo decide; true si lo hace (entonces no se anuncia). La respuesta
  // se aplaza (ver `defer`); si la sesion ya no se sigue, no llega al motor. Un fallo queda en el log.
  private answerAutomatically(tracked: Tracked, request: PermissionRequest): boolean {
    const answer = this.automaticAnswerFor(tracked, request);
    if (answer === null) return false;
    this.deps.defer(() => {
      if (this.tracked.get(tracked.sessionId) !== tracked) return;
      try {
        this.deps.sessions.answerPermission(tracked.sessionId, request.requestId, automaticDecision(answer));
      } catch (err) {
        this.deps.log('warn', 'No se pudo enviar la respuesta automática al permiso', { sessionId: tracked.sessionId, requestId: request.requestId, error: describe(err) });
        return;
      }
      tracked.emit({ kind: 'permission_auto_answered', requestId: request.requestId, toolName: request.toolName, behavior: answer.behavior });
    });
    return true;
  }

  // Unas reglas que no se pueden leer no autorizan nada: se pregunta al usuario y queda trazado.
  private automaticAnswerFor(tracked: Tracked, request: PermissionRequest): AutomaticAnswer | null {
    let alwaysAllowTools: readonly string[] = [];
    try {
      alwaysAllowTools = this.deps.alwaysAllowTools(tracked.conversationId ?? tracked.sessionId);
    } catch (err) {
      this.deps.log('warn', 'No se pudieron leer las reglas «Permitir siempre» de la conversacion', { sessionId: tracked.sessionId, error: describe(err) });
    }
    return automaticAnswer({ alwaysAllowTools, request });
  }

  private enqueue(tracked: Tracked, commandId: string, params: SendMessageParams): SendReceipt {
    this.setQueue(tracked, enqueueMessage(tracked.queue, { id: commandId, text: params.text, attachments: params.attachments ?? [] }));
    return { status: 'queued', commandId };
  }

  // Al motor. Si lanza, el estado no cambia y el error llega a quien envio.
  private deliver(tracked: Tracked, commandId: string, params: SendMessageParams): SendReceipt {
    this.deps.sessions.sendMessage(tracked.sessionId, params.text, params.attachments ?? [], messageIdOf(commandId));
    this.setState(tracked, 'running');
    this.notifyUserMessageSent(tracked);
    if (params.announce === true) tracked.emit({ kind: 'injected_message_sent', text: params.text });
    return { status: 'accepted', commandId };
  }

  // Al acabar un turno sale el PRIMERO de la cola como turno propio; el siguiente espera a que acabe ese. Con un
  // directo en vuelo no sale nada: puede abrir su propio turno.
  private drain(tracked: Tracked): void {
    if (isBusy(tracked.state) || tracked.steering.size > 0) return;
    const { next, rest } = takeNextMessage(tracked.queue);
    if (next === null) return;
    tracked.queue = rest;
    try {
      this.deps.sessions.sendMessage(tracked.sessionId, next.text, next.attachments, messageIdOf(next.id));
      this.setState(tracked, 'running');
      this.notifyUserMessageSent(tracked);
      tracked.emit({ kind: 'queued_message_sent', message: next });
    } catch (err) {
      tracked.emit({ kind: 'queued_message_failed', message: next, localized: localizedFromError(err) });
    }
    tracked.emit({ kind: 'queue_changed', queue: rest });
  }

  // Entrega la respuesta a quien la pidio. Una que nadie espera (caducada, repetida) solo queda en el log.
  private settleEngineRequest(tracked: Tracked, event: EngineResponse): void {
    const waiter = tracked.engineWaiters.get(event.requestId);
    if (waiter === undefined) {
      this.deps.log('warn', 'Respuesta del motor que nadie espera', { sessionId: tracked.sessionId, requestId: event.requestId });
      return;
    }
    tracked.engineWaiters.delete(event.requestId);
    waiter(event);
  }

  private releaseIdleWaiters(tracked: Tracked): void {
    const waiters = [...tracked.idleWaiters];
    tracked.idleWaiters.clear();
    for (const waiter of waiters) waiter();
  }

  // El corte pendiente de un rewind sobra desde que sale un mensaje nuevo. Un fallo del llamante no deshace el envio.
  private notifyUserMessageSent(tracked: Tracked): void {
    if (tracked.nativeRef === null || this.deps.onUserMessageSent === undefined) return;
    try {
      this.deps.onUserMessageSent(tracked.nativeRef);
    } catch (err) {
      this.deps.log('warn', 'onUserMessageSent fallo', { sessionId: tracked.sessionId, error: describe(err) });
    }
  }

  // Consume el destino que da el motor a un directo y lo anuncia. Uno que no esta en vuelo (proceso anterior,
  // repetido) solo queda en el log.
  private settleSteer(tracked: Tracked, event: Extract<MageEvent, { kind: 'steer_result' }>): void {
    const steering = tracked.steering.get(event.messageId);
    if (steering === undefined) {
      this.deps.log('warn', 'Destino de un directo que no esta en vuelo', { sessionId: tracked.sessionId, messageId: event.messageId, outcome: event.outcome });
      return;
    }
    tracked.steering.delete(event.messageId);
    const delivery = this.deliveryOf(tracked, steering, event);
    steering.settled = delivery;
    tracked.emit({ kind: 'message_delivery', commandId: steering.commandId, message: steering.message, ...delivery });
    this.drain(tracked);
  }

  private deliveryOf(tracked: Tracked, steering: Steering, event: Extract<MageEvent, { kind: 'steer_result' }>): MessageDelivery {
    switch (event.outcome) {
      case 'active_turn':
        return { into: 'active_turn', late: false, turnKind: null };
      case 'new_turn':
        // Deducido tras el `result` del propio turno del directo: ese turno ya acabó. Marcar `running` aquí dejaba
        // la sesión ocupada sin ningún evento por llegar (turno fantasma de 0 tokens).
        if (event.inferred === true) return { into: 'new_turn', late: true, turnKind: null, turnClosed: true };
        // Claude abrio un turno propio para el directo tras el `result` del anterior.
        this.setState(tracked, 'running');
        return { into: 'new_turn', late: true, turnKind: null };
      case 'not_steerable':
        tracked.notSteerable = event.turnKind ?? UNKNOWN_TURN_KIND;
        return this.reroute(tracked, steering.message, { late: false, turnKind: tracked.notSteerable });
      case 'no_active_turn':
        return this.reroute(tracked, steering.message, { late: true, turnKind: null });
      case 'failed':
        return { into: 'failed', late: false, turnKind: null, ...(event.localized === undefined ? {} : { localized: event.localized }) };
    }
  }

  // El directo que no pudo entrar va por la logica de envio normal (cola con turno; si no, al motor).
  private reroute(tracked: Tracked, message: QueuedMessage, how: Pick<MessageDelivery, 'late' | 'turnKind'>): MessageDelivery {
    if (isBusy(tracked.state) || tracked.steering.size > 0) {
      this.setQueue(tracked, enqueueMessage(tracked.queue, message));
      return { into: 'queue', ...how };
    }
    try {
      this.deliver(tracked, message.id, { sessionId: tracked.sessionId, text: message.text, attachments: message.attachments });
    } catch (err) {
      return { into: 'failed', ...how, localized: localizedFromError(err) };
    }
    return { into: 'new_turn', ...how };
  }

  // El proceso se reinicia: los directos en vuelo murieron con el.
  private failSteers(tracked: Tracked): void {
    const lost = [...tracked.steering.values()];
    tracked.steering.clear();
    tracked.notSteerable = null;
    for (const steering of lost) {
      steering.settled = { into: 'failed', late: false, turnKind: null };
      tracked.emit({ kind: 'message_delivery', commandId: steering.commandId, message: steering.message, ...steering.settled });
    }
  }

  private setQueue(tracked: Tracked, queue: readonly QueuedMessage[]): void {
    tracked.queue = queue;
    tracked.emit({ kind: 'queue_changed', queue });
  }

  // `SessionManager` re-etiqueta la sesion tras un `/clear` (o no, si el id nuevo no sirve): el seguimiento
  // usa la misma clave que el gestor, que es la que llega en el evento.
  private follow(tracked: Tracked, sessionId: string): void {
    if (tracked.sessionId === '' || tracked.sessionId === sessionId) return;
    this.tracked.delete(tracked.sessionId);
    tracked.sessionId = sessionId;
    this.tracked.set(sessionId, tracked);
  }

  private rebind(tracked: Tracked, nativeId: string): void {
    this.persist(tracked);
    tracked.conversationId = null;
    this.bind(tracked, nativeId);
  }

  // Liga la sesion a su conversacion por su id nativo. La secuencia continua la ultima guardada, asi que es
  // monotona tambien entre sesiones de la misma conversacion. Un fallo del indice no corta los eventos: la
  // sesion sigue sin ConversationId y queda trazado.
  private bind(tracked: Tracked, nativeId: string): void {
    const nativeRef: NativeSessionRef = { provider: tracked.provider, accountDir: tracked.accountDir, nativeId };
    tracked.nativeRef = nativeRef;
    try {
      const { conversationId, lastSeq } = this.deps.index.resolveConversation(nativeRef);
      tracked.conversationId = conversationId;
      tracked.lastSeq = Math.max(tracked.lastSeq, lastSeq);
    } catch (err) {
      this.deps.log('warn', 'No se pudo ligar la sesion a su conversacion', { sessionId: tracked.sessionId, nativeId, error: describe(err) });
      return;
    }
    this.notifyBound(tracked);
  }

  private notifyBound(tracked: Tracked): void {
    const onBound = this.deps.onConversationBound;
    const conversationId = tracked.conversationId;
    if (onBound === undefined || conversationId === null) return;
    this.deps.defer(() => {
      if (this.tracked.get(tracked.sessionId) !== tracked) return;
      this.observe(tracked, 'onConversationBound', () => onBound(tracked.sessionId, conversationId));
    });
  }

  private expire(tracked: Tracked): void {
    if (this.tracked.get(tracked.sessionId) !== tracked) return;
    tracked.emit({ kind: 'background_expired' });
    this.stop(tracked.sessionId);
  }

  private release(sessionId: string): void {
    const tracked = this.tracked.get(sessionId);
    if (tracked === undefined) return;
    tracked.cancelExpiry?.();
    tracked.cancelExpiry = null;
    tracked.cancelKeepAlive?.();
    tracked.cancelKeepAlive = null;
    this.tracked.delete(sessionId);
    this.deps.conversationHold?.release(sessionId);
    this.persist(tracked);
    this.notifyClosed(tracked);
    this.deps.onReleased?.(sessionId);
  }

  private notifyClosed(tracked: Tracked): void {
    const listeners = [...tracked.listeners];
    tracked.listeners.clear();
    for (const listener of listeners) {
      try {
        listener.onClosed();
      } catch (err) {
        this.deps.log('warn', 'Un cliente de la sesion fallo al enterarse de su cierre', { sessionId: tracked.sessionId, error: describe(err) });
      }
    }
  }

  private persist(tracked: Tracked): void {
    if (tracked.conversationId === null) return;
    this.saveProviderUsage(tracked, []);
    try {
      this.deps.index.recordLastSeq(tracked.conversationId, tracked.lastSeq);
    } catch (err) {
      this.deps.log('warn', 'No se pudo guardar la secuencia de la conversacion', { conversationId: tracked.conversationId, error: describe(err) });
    }
  }

  // Codex y agy no guardan su uso en el historial: Mage guarda con la conversación el que ve, para enseñarlo al
  // reabrirla. Una escritura por turno: la ocupación llega varias veces por turno y espera al `result`.
  // ver docs/arquitectura/motor.md#invariantes-y-trampas
  private trackProviderUsage(tracked: Tracked, event: MageEvent): void {
    if (!ownsConversation(tracked.provider)) return;
    if (event.kind === 'context_usage') tracked.pendingContext = event.usage;
    if (event.kind !== 'result') return;
    this.saveProviderUsage(tracked, event.result.usage === undefined ? [] : [{ kind: 'turn', usage: event.result.usage }]);
  }

  // Guarda la ocupación pendiente y `turns`. Sin conversación todavía, la ocupación sigue pendiente. Un fallo del índice
  // no corta los eventos: queda trazado.
  private saveProviderUsage(tracked: Tracked, turns: readonly ProviderUsageUpdate[]): void {
    const conversationId = tracked.conversationId;
    const context: readonly ProviderUsageUpdate[] = tracked.pendingContext === null ? [] : [{ kind: 'context', usage: tracked.pendingContext }];
    if (conversationId === null || context.length + turns.length === 0) return;
    tracked.pendingContext = null;
    try {
      this.deps.index.recordProviderUsage(conversationId, [...context, ...turns]);
    } catch (err) {
      this.deps.log('warn', 'No se pudo guardar el uso de la conversacion', { conversationId, error: describe(err) });
    }
  }

  private require(sessionId: string): Tracked {
    const tracked = this.tracked.get(sessionId);
    if (tracked === undefined) throw new UserFacingError(localized('errors.engine.sessionMissing', { sessionId }));
    return tracked;
  }
}

// Id nativo conocido al crear: el de la conversacion que se reanuda, o el propio id de la sesion en los
// proveedores cuya transcripcion lleva el id de Mage (Claude y el runtime propio). Codex y agy nuevos lo
// dicen en su `session_init`.
function initialNativeId(params: CreateSessionParams, sessionId: string): string | null {
  const resume = typeof params.resumeSessionId === 'string' && params.resumeSessionId.length > 0 ? params.resumeSessionId : null;
  if (writesClaudeTranscript(params.provider)) return sessionId;
  return resume;
}

// Solo Claude y el runtime propio dicen su estado (`session_state`); Codex y agy no. Para ellos manda el
// turno: lista al arrancar, en marcha con la primera salida del modelo y en reposo con su `result`. Mismas
// transiciones que el estado del chat en el renderer, que es lo que decide la cola: un
// reinicio o un error dejan de contar como turno en marcha.
const RUNNING_EVENTS: ReadonlySet<MageEvent['kind']> = new Set(['request_started', 'stream_delta', 'thinking_delta', 'tool_use']);
const WAITING_EVENTS: ReadonlySet<MageEvent['kind']> = new Set(['permission_request', 'elicitation_request']);
const RESOLVING_EVENTS: ReadonlySet<MageEvent['kind']> = new Set(['permission_resolved', 'permission_cancelled', 'elicitation_resolved', 'elicitation_cancelled']);

const ACCEPTED: AnswerReceipt = { status: 'accepted' };

// Respuestas de una pregunta: viajan en `updatedInput.answers` (texto por pregunta). null si no lo es.
function answersOf(decision: PermissionDecision): Readonly<Record<string, string>> | null {
  if (decision.behavior !== 'allow') return null;
  const answers = decision.updatedInput?.answers;
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers)) return null;
  const entries = Object.entries(answers);
  return entries.every(([, value]) => typeof value === 'string') ? (Object.fromEntries(entries) as Record<string, string>) : null;
}
const ALREADY_ANSWERED: AnswerReceipt = { status: 'rejected', reason: 'already_answered' };

// Lo que espera al usuario: entra con su peticion y sale cuando se contesta, se cancela o el turno acaba (una
// peticion de un turno ya terminado no la espera nadie). Un reenvio del mismo requestId no se duplica.
function trackPending(pending: Map<string, PendingRequest>, event: MageEvent): void {
  if (event.kind === 'permission_request' && !pending.has(event.request.requestId)) pending.set(event.request.requestId, { kind: 'permission', request: event.request });
  if (event.kind === 'elicitation_request' && !pending.has(event.request.requestId)) pending.set(event.request.requestId, { kind: 'elicitation', request: event.request });
  if (event.kind === 'permission_cancelled' || event.kind === 'elicitation_cancelled' || event.kind === 'elicitation_resolved') pending.delete(event.requestId);
  if (event.kind === 'result' || event.kind === 'session_restarting') pending.clear();
}

function nextState(current: CoordinatedState, event: MageEvent, pendingCount: number): CoordinatedState {
  if (event.kind === 'session_state') return event.state;
  // Contestada la ultima peticion, el turno sigue (lo que hacia el chat del renderer al contestar).
  if (RESOLVING_EVENTS.has(event.kind)) return current === 'requires_action' && pendingCount === 0 ? 'running' : current;
  if (event.kind === 'session_restarting') return 'restarting';
  if (event.kind === 'result') return 'idle';
  if (event.kind === 'error') return 'error';
  if (event.kind === 'session_init' && current === 'starting') return 'idle';
  if (WAITING_EVENTS.has(event.kind)) return 'requires_action';
  if (RUNNING_EVENTS.has(event.kind) && current !== 'requires_action') return 'running';
  return current;
}

function isBusy(state: CoordinatedState): boolean {
  return state === 'running' || state === 'requires_action';
}

// En reposo: sin turno y sin nada que esperar (tras un error tampoco hay turno en marcha).
function isAtRest(state: CoordinatedState): boolean {
  return state === 'idle' || state === 'error';
}

// El id del envío llega al motor solo si es un UUID (el `uuid` del mensaje en Claude, el `clientId` en Codex).
function messageIdOf(commandId: string): string | undefined {
  return isUuid(commandId) ? commandId : undefined;
}

function remember(receipts: Map<string, SendReceipt>, commandId: string, receipt: SendReceipt): void {
  receipts.set(commandId, receipt);
  if (receipts.size <= MAX_RECEIPTS) return;
  const oldest = receipts.keys().next().value;
  if (oldest !== undefined) receipts.delete(oldest);
}

// Recibo de un directo que se resolvio durante la propia llamada al motor.
function settledReceipt(delivery: MessageDelivery, commandId: string): SendReceipt {
  if (delivery.into === 'failed') throw new UserFacingError(delivery.localized ?? foreignText(`No se pudo enviar el mensaje ${commandId}`));
  return delivery.into === 'queue' ? { status: 'queued', commandId } : { status: 'accepted', commandId };
}

function describe(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
