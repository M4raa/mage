import { randomUUID } from 'node:crypto';
import type { ImageAttachment } from '@shared/ipc';
import type { PermissionDecision } from '@shared/events';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { ElicitationAnswer } from '@shared/elicitation';
import type { CreateSessionParams, SessionEventPayload } from '@shared/ipc';
import type { AgentSessionDeps, SessionLogFn } from './agentSession';
import type { EngineRequest } from './providerAdapter';
import { resolveLaunchParams, type DefaultsDeps } from './sessionDefaults';
import { pathEquals } from '../os/pathUtils';
import { AGY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID, ownsConversation } from '@shared/providers';
import { isUuid } from '@shared/sessionInput';

// Divergir: solo Claude, sin `resumeSessionId` y con dos UUID. Es una frontera IPC: se valida aqui.
function validateForkFrom(params: CreateSessionParams, resumeId: string | null): NonNullable<CreateSessionParams['forkFrom']> {
  const fork = params.forkFrom;
  const received = JSON.stringify({ provider: params.provider, resumeSessionId: params.resumeSessionId, forkFrom: fork });
  if (fork === undefined || params.provider !== CLAUDE_PROVIDER_ID || resumeId !== null || !isUuid(fork.sessionId) || !isUuid(fork.atUuid)) {
    throw new Error(`forkFrom no valido (solo Claude, sin resumeSessionId y con dos UUID): ${received}`);
  }
  return fork;
}

// Sumidero de eventos hacia el consumidor (en produccion, webContents.send del renderer).
export type EventSink = (payload: SessionEventPayload) => void;

// Subconjunto de AgentSession que usa el manager, para inyectar un doble en los tests sin arrancar procesos.
export interface ManagedSession {
  start(): void;
  sendUserMessage(text: string, attachments?: readonly ImageAttachment[], messageId?: string): void;
  steerUserMessage?(messageId: string, text: string, attachments?: readonly ImageAttachment[]): void;
  answerPermission(requestId: string, decision: PermissionDecision): void;
  answerElicitation?(answer: ElicitationAnswer): void;
  interrupt(): void;
  setModel(model: string): void;
  setEffort?(effort: string): void;
  setPermissionMode(mode: string): void;
  stopTask(taskId: string): void;
  engineRequest?(requestId: string, request: EngineRequest): void;
  stop(): void;
  // PID del proceso propio de la sesión (su CLI), o null si no está en marcha. Quien no lo implementa corre dentro de
  // `main` (el runtime propio) y no tiene proceso que medir.
  processId?(): number | null;
}

// Fabrica de sesiones inyectable: dado el proveedor, decide el runtime (su CLI o el propio, `sessionFactory.ts`).
export type SessionFactory = (provider: string, base: Pick<AgentSessionDeps, 'params' | 'emit' | 'log'>) => ManagedSession;

// Gestiona el ciclo de vida de las sesiones (una por pestaña), con acceso O(1) por id.
export class SessionManager {
  private readonly sessions = new Map<string, ManagedSession>();
  // Dueño de cada sesion: el id del webContents que la creo. Las sesiones viven en main: sin esto, cerrar una ventana
  // dejaria CLI corriendo sin nadie que recibiera sus eventos y un permiso pendiente colgado.
  private readonly owners = new Map<string, number>();
  // Config dir de la cuenta de cada sesion: hace falta para parar las de una cuenta que se va a borrar, en la ventana que sea.
  private readonly accountDirs = new Map<string, string>();

  constructor(
    private readonly createSession: SessionFactory,
    private readonly defaults: DefaultsDeps,
    private readonly log?: SessionLogFn,
  ) {}

  // Crea y arranca una sesion; devuelve su id. Los eventos van al sink dado y `ownerId` (el webContents que la pide)
  // permite pararlas juntas cuando ese dueño desaparece. Solo Claude y el runtime propio reanudan con el id de Mage
  // (`resume`); el resto ignora `resumeSessionId` y arranca una sesion nueva.
  create(params: CreateSessionParams, sink: EventSink, ownerId?: number): string {
    const resumeId = typeof params.resumeSessionId === 'string' && params.resumeSessionId.length > 0 ? params.resumeSessionId : null;
    // Codex y agy llevan su propia conversacion: `resumeSessionId` es ese id y la sesion de Mage es nueva.
    const fork = params.forkFrom === undefined ? null : validateForkFrom(params, resumeId);
    const providerOwnsConversation = ownsConversation(params.provider);
    const isResume = resumeId !== null && !providerOwnsConversation;
    const sessionId = isResume ? resumeId : randomUUID();
    // Una conversacion no puede estar viva dos veces (dos procesos escribiendo la misma transcripcion la corromperian).
    // El renderer ya lo evita, pero esto es una frontera IPC y el estado persistido puede traer dos pestañas con el
    // mismo `resumeSessionId`; sin la guarda, el segundo `create` pisaria el registro del primero.
    if (this.sessions.has(sessionId)) {
      throw new UserFacingError(localized('errors.engine.conversationAlreadyOpen', { sessionId }));
    }
    const resolved = resolveLaunchParams(sessionId, params, this.defaults, isResume);
    const withConversation = resumeId !== null && providerOwnsConversation && (params.provider === CODEX_PROVIDER_ID || params.provider === AGY_PROVIDER_ID) ? { ...resolved, conversationId: resumeId } : resolved;
    const launch = fork === null ? withConversation : { ...withConversation, forkFrom: fork };
    // `/clear` abre otra conversacion en el mismo proceso: tras su `conversation_reset` la sesion se etiqueta con el id
    // nuevo (el de la transcripcion, la persistencia y `--resume`); el evento del reset aun sale con el viejo para que el
    // renderer sepa de que pestaña es.
    let key = sessionId;
    const session = this.createSession(params.provider, {
      params: launch,
      emit: (event) => {
        sink({ sessionId: key, event });
        if (event.kind === 'conversation_reset') key = this.rekey(key, event.newSessionId);
      },
      ...(this.log === undefined ? {} : { log: this.log }),
    });
    // El registro se deshace si el arranque falla: si no, el id quedaria en el mapa y la guarda anterior impediria
    // reabrir la conversacion hasta reiniciar Mage.
    this.sessions.set(sessionId, session);
    this.accountDirs.set(sessionId, params.accountDir);
    try {
      session.start();
    } catch (err) {
      this.sessions.delete(sessionId);
      this.accountDirs.delete(sessionId);
      throw err;
    }
    if (ownerId !== undefined) this.owners.set(sessionId, ownerId);
    return sessionId;
  }

  sendMessage(sessionId: string, text: string, attachments: readonly ImageAttachment[] = [], messageId?: string): void {
    const session = this.require(sessionId);
    // Sin id, la llamada no lleva el argumento extra (un doble o un RuntimeSession no lo esperan).
    if (messageId === undefined) session.sendUserMessage(text, attachments);
    else session.sendUserMessage(text, attachments, messageId);
  }

  // Directo. Lanza si la sesion no lo admite (agy, runtime propio): la coordinacion no lo pide ahi.
  steerMessage(sessionId: string, messageId: string, text: string, attachments: readonly ImageAttachment[] = []): void {
    const session = this.require(sessionId);
    if (session.steerUserMessage === undefined) throw new Error(`La sesion no admite mensajes directos: ${sessionId}`);
    session.steerUserMessage(messageId, text, attachments);
  }

  // Peticion al motor con respuesta (rewind, fork). Lanza si la sesion no la admite (runtime propio).
  engineRequest(sessionId: string, requestId: string, request: EngineRequest): void {
    const session = this.require(sessionId);
    if (session.engineRequest === undefined) throw new Error(`La sesion no admite peticiones al motor: ${sessionId}`);
    session.engineRequest(requestId, request);
  }

  answerPermission(sessionId: string, requestId: string, decision: PermissionDecision): void {
    this.require(sessionId).answerPermission(requestId, decision);
  }

  answerElicitation(answer: ElicitationAnswer): void {
    const session = this.require(answer.sessionId);
    if (session.answerElicitation === undefined) throw new Error('Esta sesión no admite elicitation');
    session.answerElicitation(answer);
  }

  interrupt(sessionId: string): void {
    this.require(sessionId).interrupt();
  }

  // Cambio de modelo en caliente; aplica al siguiente turno.
  setModel(sessionId: string, model: string): void {
    this.require(sessionId).setModel(model);
  }

  setEffort(sessionId: string, effort: string): void {
    const session = this.require(sessionId);
    if (session.setEffort === undefined) throw new Error(`La sesion no admite cambiar esfuerzo: ${sessionId}`);
    session.setEffort(effort);
  }

  // Cambio de modo de permiso en caliente.
  setPermissionMode(sessionId: string, mode: string): void {
    this.require(sessionId).setPermissionMode(mode);
  }

  // Para un subagente de la sesion.
  stopTask(sessionId: string, taskId: string): void {
    this.require(sessionId).stopTask(taskId);
  }

  stop(sessionId: string): void {
    this.require(sessionId).stop();
    this.sessions.delete(sessionId);
    this.owners.delete(sessionId);
    this.accountDirs.delete(sessionId);
  }

  // Para las sesiones de un dueño (la ventana que se destruye) y devuelve los ids parados, con los que la coordinacion cierra su seguimiento.
  stopOwnedBy(ownerId: number): readonly string[] {
    const owned = [...this.owners].filter(([, owner]) => owner === ownerId).map(([sessionId]) => sessionId);
    for (const sessionId of owned) this.stop(sessionId);
    return owned;
  }

  // Para todas las sesiones bajo `configDir` y devuelve los ids. Antes de borrar una cuenta: un CLI vivo sobre un dir borrado lo recrearia.
  stopByConfigDir(configDir: string): readonly string[] {
    const ids = [...this.accountDirs]
      .filter(([, dir]) => pathEquals(dir, configDir))
      .map(([id]) => id);
    for (const id of ids) this.stop(id);
    return ids;
  }

  // Mueve la sesion `from` al id `to` y devuelve el id con el que queda: `from` si `to` no sirve (vacio, el mismo, o
  // ya ocupado por otra pestaña, que mezclaria dos conversaciones).
  private rekey(from: string, to: string): string {
    const session = this.sessions.get(from);
    if (session === undefined || to.length === 0 || to === from || this.sessions.has(to)) {
      this.log?.('warn', 'conversation_reset sin re-etiquetar la sesion', { from, to });
      return from;
    }
    this.sessions.delete(from);
    this.sessions.set(to, session);
    // El config dir viaja con la sesion: si no, borrar la cuenta no pararia una sesion tras un `/clear`.
    const accountDir = this.accountDirs.get(from);
    this.accountDirs.delete(from);
    if (accountDir !== undefined) this.accountDirs.set(to, accountDir);
    // Y el dueño: cerrar su ventana tiene que seguir parandola despues del `/clear`.
    const owner = this.owners.get(from);
    this.owners.delete(from);
    if (owner !== undefined) this.owners.set(to, owner);
    return to;
  }

  // El proceso de una sesión, para medir su consumo: su PID; 'in-app' si corre dentro de `main`; null si la sesión no
  // existe o su proceso no está en marcha.
  processIdOf(sessionId: string): number | 'in-app' | null {
    const session = this.sessions.get(sessionId);
    if (session === undefined) return null;
    if (session.processId === undefined) return 'in-app';
    return session.processId();
  }

  // Detiene todas las sesiones (al cerrar la app).
  stopAll(): void {
    for (const session of this.sessions.values()) session.stop();
    this.sessions.clear();
    this.owners.clear();
    this.accountDirs.clear();
  }

  private require(sessionId: string): ManagedSession {
    const session = this.sessions.get(sessionId);
    if (session === undefined) throw new Error(`Sesion inexistente: ${sessionId}`);
    return session;
  }
}
