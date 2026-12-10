import { spawn as nodeSpawn } from 'node:child_process';
import type { ImageAttachment } from '@shared/ipc';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import type { LogLevel } from '@shared/debug';
import type { MageEvent, PermissionDecision } from '@shared/events';
import { localized, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import { validateElicitationAnswer, type ElicitationAnswer, type ElicitationRequest } from '@shared/elicitation';
import type { EngineRequest, LaunchParams, ProviderAdapter } from './providerAdapter';
import { DEFAULT_RESTART_POLICY, decideRestart, isConversationNotFound, type RestartDecision, type RestartPolicy } from './restartPolicy';
import { defaultKillTreeDeps, killProcessTree, type KillTreeDeps } from '../os/processTree';

// Única decisión que emite error: `none` sale antes y `restart` reprograma.
type GiveUpDecision = Extract<RestartDecision, { action: 'give_up' }>;

// Funcion de spawn inyectable (por defecto la de Node), para probar con un proceso falso.
export type SpawnFn = (
  command: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; cwd: string; stdio: 'pipe'[]; windowsHide: boolean },
) => ChildProcessWithoutNullStreams;

// Logger inyectable hacia el LogBus (opcional).
export type SessionLogFn = (level: LogLevel, message: string, data?: unknown) => void;

// Temporizador inyectable (por defecto el de Node) para que los tests de reinicio no esperen en tiempo real. El handle es opaco: en Node es un Timeout, en el DOM un number.
export type TimerHandle = unknown;
export type SetTimerFn = (callback: () => void, delayMs: number) => TimerHandle;
export type ClearTimerFn = (handle: TimerHandle) => void;

export interface AgentSessionDeps {
  readonly adapter: ProviderAdapter;
  readonly params: LaunchParams;
  readonly emit: (event: MageEvent) => void; // eventos comunes hacia el consumidor (IPC/UI)
  readonly spawn?: SpawnFn;
  readonly prepareCwd?: (cwd: string) => LocalizedText | null;
  readonly log?: SessionLogFn; // stream de debug (dev); nunca recibe credenciales
  // Reinicio automatico, inyectable para probar sin esperas ni reloj del sistema.
  readonly restartPolicy?: RestartPolicy;
  readonly setTimer?: SetTimerFn;
  readonly clearTimer?: ClearTimerFn;
  readonly now?: () => number;
  // Terminacion del arbol de procesos, inyectable para no lanzar `taskkill` de verdad en los tests.
  readonly killTree?: KillTreeDeps;
  // ¿Hay transcripcion en disco de `params.sessionId`? Solo la da Claude: sin transcripcion `--resume` sale con «No
  // conversation found» y el relanzado usa `--session-id`. Ausente = se reanuda siempre tras el handshake.
  readonly hasPersistedConversation?: (params: LaunchParams) => boolean;
}

// Orquesta el proceso de agente de una conversacion: ciclo de vida, escritura NDJSON a stdin, parseo de stdout y
// puente de permisos (requestId -> toolUseId); lo especifico del proveedor vive en el adapter. La sesion sigue viva
// entre turnos (stdin abierto) para conservar contexto y cache. ver docs/arquitectura/motor.md#cómo-funciona
export class AgentSession {
  private child: ChildProcessWithoutNullStreams | null = null;
  private stdoutBuffer = '';
  private lastStderr = '';
  private stopping = false;
  // Permisos abiertos: request_id -> tool_use_id.
  private readonly pendingPermissions = new Map<string, string>();
  private readonly pendingElicitations = new Map<string, ElicitationRequest>();
  // Peticiones al motor sin respuesta: si el proceso muere, se contestan con error.
  private readonly pendingEngineRequests = new Set<string>();
  // Inicio de cada tool en curso (tool_use_id -> epoch ms), para medir su duracion.
  private readonly toolStartTimes = new Map<string, number>();
  private readonly spawnFn: SpawnFn;
  // Reinicio automatico: racha de reinicios seguidos, momento del ultimo arranque y timer del reinicio programado
  // (cancelable si el usuario para la sesion mientras espera).
  private restartStreak = 0;
  private launchErrorCode: string | undefined;
  private startedAtMs = 0;
  private pendingRestart: TimerHandle | null = null;
  // ¿Hubo handshake (system/init) alguna vez? Decide si el relanzado puede usar `--resume`: antes del init no hay
  // transcripcion y `--resume` fallaria con «No conversation found».
  private handshaked = false;
  // request_id de los control_request que manda Mage por su cuenta (hooks, desglose de contexto), para no ensuciar la
  // conversacion si el CLI los rechaza. Acotado: solo interesa lo reciente y las respuestas de exito no traen el id.
  private readonly ownControlRequests = new Set<string>();
  private readonly policy: RestartPolicy;
  private readonly setTimer: SetTimerFn;
  private readonly clearTimer: ClearTimerFn;
  private readonly now: () => number;
  private readonly killTree: KillTreeDeps;
  // Id de conversacion del proveedor, capturado de su primer `session_init` (en Claude coincide con el de Mage; en
  // agy y codex es otro): lo que un relanzado le devuelve para no empezar de cero.
  private providerConversationId: string | null = null;
  // Mensajes escritos al CLI que aun no han pasado su hook `UserPromptSubmit`. Un `initialize` con ese hook pendiente
  // lo cancela y el CLI descarta el prompt (medido en 2.1.319, `spike/resume-hook-spike.mjs`); con alguno pendiente, el
  // refresco del catalogo espera a un `result` sin ninguno. ver docs/arquitectura/motor.md#ciclo-de-vida-reinicio-y-cierre
  private promptsAwaitingHook = 0;
  // Id de la conversacion del CLI tras un `/clear`: el relanzado reanuda esa y no la anterior. null = la del arranque.
  private resetConversationId: string | null = null;
  // Hay un mensaje escrito cuyo turno aun no ha dado su `result`.
  private turnOutstanding = false;
  // Se pidio parar con el mensaje ya escrito pero el motor aun sin turno al que interrumpir (Codex y agy no lo abren
  // hasta contestar a su peticion de turno): se manda en cuanto el adapter pueda. ver docs/arquitectura/motor.md#cómo-funciona
  private interruptPending = false;
  // Id con el que se lanzo el proceso vigente (el de Mage, o el del ultimo `/clear` al reanudar).
  private launchedSessionId: string;
  // Como murio el ultimo proceso que no se paro a proposito: lo cuenta el error de «no esta activa».
  private lastDeath: { readonly code: string; readonly stderr: string } | null = null;

  constructor(private readonly deps: AgentSessionDeps) {
    this.launchedSessionId = deps.params.sessionId;
    this.spawnFn = deps.spawn ?? (nodeSpawn as unknown as SpawnFn);
    this.killTree = deps.killTree ?? defaultKillTreeDeps();
    this.policy = deps.restartPolicy ?? DEFAULT_RESTART_POLICY;
    this.setTimer = deps.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle as NodeJS.Timeout));
    this.now = deps.now ?? (() => Date.now());
  }

  // Log hacia el LogBus (no hace nada si no se inyecto). El entorno nunca se loguea: lleva credenciales.
  private log(level: LogLevel, message: string, data?: unknown): void {
    this.deps.log?.(level, message, data);
  }

  // Arranca el proceso. Precondicion: no arrancado aun.
  start(): void {
    if (this.child !== null) throw new Error(`Sesion ${this.deps.params.sessionId} ya arrancada`);
    // Repone el flag por si la instancia se reutiliza tras un stop(): en true, el reinicio quedaria desactivado.
    this.stopping = false;
    this.launch(this.deps.params);
  }

  private launch(params: LaunchParams): void {
    const warning = this.deps.prepareCwd?.(params.cwd);
    if (warning) this.deps.emit({ kind: 'notice', localized: warning });
    // Buffers del proceso anterior fuera: un fragmento NDJSON a medias se concatenaria con la primera linea del nuevo
    // (JSON invalido y un `error` espurio al reanudar) y su stderr se atribuiria al proceso nuevo.
    this.stdoutBuffer = '';
    this.launchedSessionId = params.sessionId;
    this.launchErrorCode = undefined;
    this.lastStderr = '';
    this.promptsAwaitingHook = 0;
    const plan = this.deps.adapter.buildSpawnPlan(params);
    this.log('info', 'Spawn del agente', {
      sessionId: this.deps.params.sessionId,
      command: plan.command,
      args: plan.args,
      cwd: this.deps.params.cwd,
    });
    const child = this.spawnFn(plan.command, plan.args, {
      env: plan.env,
      cwd: this.deps.params.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => this.onStdout(chunk));
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      this.lastStderr = `${this.lastStderr}${chunk}`.slice(-STDERR_TAIL_CHARS);
      this.log('warn', 'stderr del CLI', { sessionId: this.deps.params.sessionId, chunk });
    });
    // Un spawn fallido (binario inexistente, PATH roto) emite `error` y `close` pero no `exit`: sin esta llamada
    // `child` apuntaria a un proceso muerto y `writeLine` escribiria en su stdin sin lanzar (medido). Se reusa el
    // cierre comun para cancelar permisos, limpiar y decidir el reinicio.
    child.on('error', (err) => {
      this.launchErrorCode = (err as NodeJS.ErrnoException).code;
      this.deps.emit({ kind: 'error', localized: describeSpawnError(err) });
      if (this.child === child) this.onExit(null, null);
    });
    // Un EPIPE al escribir justo cuando el hijo muere es una excepcion no capturada si nadie escucha el `error` del
    // stdin: solo se anota, el cierre lo gestionan los handlers de `exit` y `error`.
    child.stdin.on('error', (err) => {
      this.log('warn', 'Escritura en el stdin del CLI fallida (el proceso ya terminó)', {
        sessionId: this.deps.params.sessionId,
        code: (err as NodeJS.ErrnoException).code,
      });
    });
    // Solo se atiende el exit del hijo vigente: el `exit` tardio de uno viejo pondria `child = null` (dejando huerfano
    // al nuevo, que `stop()` ya no mataria), anunciaria una muerte inesperada y cancelaria sus permisos.
    child.on('exit', (code, signal) => {
      if (this.child !== child) return;
      this.onExit(code, signal);
    });
    this.child = child;
    this.startedAtMs = this.now();
    this.sendInitialize();
    // El desglose de contexto tambien antes del primer turno: el CLI lo contesta sin turno (medido en 2.1.284).
    this.requestContextUsage();
    // Lo que el adapter encolo al construir el plan (el `initialize` de JSON-RPC de codex).
    this.flushOutgoing();
  }

  // Registra los hooks de la sesion nada mas arrancar: el CLI no emite su `init` hasta recibir algo por stdin, asi que
  // esto tambien arranca el handshake. Si el proveedor no lo soporta no se manda nada y un fallo al escribir se
  // registra sin tumbar la sesion (los hooks son seguimiento).
  private sendInitialize(): void {
    const encode = this.deps.adapter.encodeInitialize;
    if (encode === undefined) return;
    try {
      this.writeOwnControlRequest(encode.call(this.deps.adapter));
    } catch (err) {
      this.log('warn', 'No se pudo registrar los hooks de la sesion', {
        sessionId: this.deps.params.sessionId,
        error: describeError(err),
      });
    }
  }

  // Contesta a un hook_callback: el CLI espera la respuesta hasta el timeout declarado al registrar el hook, asi que
  // se responde siempre y cuanto antes.
  private answerHook(requestId: string): void {
    const encode = this.deps.adapter.encodeHookResponse;
    if (encode === undefined || this.child === null) return;
    try {
      this.writeLine(encode.call(this.deps.adapter, requestId));
    } catch (err) {
      this.log('error', 'No se pudo responder a un hook del CLI', {
        sessionId: this.deps.params.sessionId,
        requestId,
        error: describeError(err),
      });
    }
  }

  // Envia un mensaje de usuario. Precondicion: proceso vivo o reinicio pendiente.
  sendUserMessage(text: string, attachments: readonly ImageAttachment[] = [], messageId?: string): void {
    // Sin proceso ni reinicio pendiente nadie leera el mensaje: un adapter que encola (agy, codex) lo perderia en
    // silencio. Durante la espera del reinicio decide el adapter.
    if (this.child === null && this.pendingRestart === null) throw this.sessionNotActive();
    this.promptsAwaitingHook += 1;
    this.turnOutstanding = true;
    this.writePayload(this.deps.adapter.encodeUserMessage(text, attachments, messageId));
  }

  // Directo en el turno en marcha. Sin proceso no hay turno al que entrar: se resuelve como `no_active_turn` y quien
  // lo pidio lo manda como mensaje normal (que relanza si hace falta).
  steerUserMessage(messageId: string, text: string, attachments: readonly ImageAttachment[] = []): void {
    const encode = this.deps.adapter.encodeSteer;
    if (encode === undefined) throw new Error(`El proveedor de la sesion ${this.deps.params.sessionId} no admite mensajes directos (messageId=${messageId})`);
    const encoding = this.child === null ? null : encode.call(this.deps.adapter, messageId, text, attachments);
    if (encoding === null || encoding.kind === 'resolved') {
      this.trackAndEmit({ kind: 'steer_result', messageId, outcome: 'no_active_turn' });
      return;
    }
    this.promptsAwaitingHook += 1;
    this.writePayload(encoding.payload);
  }

  // Peticion de Mage al motor con respuesta: llega como `engine_response` con este `requestId`. Sin proceso se
  // contesta aqui con error, para que quien espera no se quede colgado.
  engineRequest(requestId: string, request: EngineRequest): void {
    const encode = this.deps.adapter.encodeEngineRequest;
    if (encode === undefined) throw new Error(`El proveedor de la sesion ${this.deps.params.sessionId} no admite peticiones al motor (kind=${request.kind})`);
    if (this.child === null) {
      this.deps.emit({ kind: 'engine_response', requestId, ok: false, result: null, error: 'process_not_running' });
      return;
    }
    const payload = encode.call(this.deps.adapter, requestId, request);
    this.pendingEngineRequests.add(requestId);
    this.writePayload(payload);
  }

  // Las peticiones al motor sin respuesta mueren con el proceso (salida, corte o parada).
  private failPendingEngineRequests(): void {
    for (const requestId of this.pendingEngineRequests) {
      this.deps.emit({ kind: 'engine_response', requestId, ok: false, result: null, error: 'process_exited' });
    }
    this.pendingEngineRequests.clear();
  }

  // Params de un relanzado que reanuda: el id de Mage (o el del ultimo `/clear`) con `resume` y el id de conversacion
  // del proveedor si ya lo emitio. Sin handshake no hay nada que reanudar y se relanza con los params originales.
  private resumeParams(): LaunchParams {
    if (!this.handshaked) return this.deps.params;
    // Tras el `init` del fork la conversacion nueva ya existe: repetir el fork crearia otra. Y el nombre de arranque
    // ya esta escrito: `-n` con `--resume` lo reescribiria y desharia un renombrado posterior.
    const { forkFrom: _alreadyForked, title: _alreadyNamed, ...params } = this.deps.params;
    const target = { ...params, sessionId: this.resetConversationId ?? this.deps.params.sessionId };
    // El handshake no escribe la transcripcion: un CLI que murio antes del primer turno se relanza con `--session-id`,
    // que con un id sin transcripcion se acepta (medido en 2.1.337).
    if (this.deps.hasPersistedConversation?.(target) === false) return { ...target, resume: false };
    return {
      ...target,
      resume: true,
      ...(this.providerConversationId === null ? {} : { conversationId: this.providerConversationId }),
    };
  }

  // Responde a un permiso pendiente. Precondicion: el requestId existe.
  answerPermission(requestId: string, decision: PermissionDecision): void {
    const toolUseId = this.pendingPermissions.get(requestId);
    if (toolUseId === undefined) {
      throw new UserFacingError(localized('errors.engine.permissionUnknown', { requestId }));
    }
    this.pendingPermissions.delete(requestId);
    this.log('info', 'Respuesta de permiso', {
      sessionId: this.deps.params.sessionId,
      requestId,
      behavior: decision.behavior,
    });
    this.writePayload(this.deps.adapter.encodePermissionResponse({ requestId, toolUseId }, decision));
  }

  answerElicitation(answer: ElicitationAnswer): void {
    const request = this.pendingElicitations.get(answer.requestId);
    if (request === undefined) throw new UserFacingError(localized('errors.engine.elicitationUnknown', { requestId: answer.requestId }));
    if (!validateElicitationAnswer(request, answer)) throw new Error('Respuesta de elicitation inválida');
    const encode = this.deps.adapter.encodeElicitationResponse;
    if (encode === undefined) throw new Error('Este proveedor no admite elicitation');
    this.writePayload(encode.call(this.deps.adapter, answer));
    this.pendingElicitations.delete(answer.requestId);
    this.deps.emit({ kind: 'elicitation_resolved', requestId: answer.requestId, action: answer.action });
  }

  // Interrumpe el turno en marcha por el protocolo del CLI (el proceso sigue vivo). Sin turno que interrumpir (el
  // adapter devuelve null) solo se recuerda si hay un mensaje en vuelo: un parar con la sesion en reposo no puede
  // matar el turno siguiente.
  interrupt(): void {
    const payload = this.deps.adapter.encodeInterrupt();
    this.interruptPending = payload === null && this.turnOutstanding;
    this.writePayload(payload);
  }

  private sendPendingInterrupt(): void {
    if (!this.interruptPending) return;
    const payload = this.deps.adapter.encodeInterrupt();
    if (payload === null) return;
    this.interruptPending = false;
    this.writePayload(payload);
  }

  // Cambia el modelo de la sesion en caliente; el CLI lo aplica al siguiente turno. Su desglose de contexto ya refleja el
  // modelo nuevo al momento (medido, 2.1.337): se vuelve a pedir detrás, por el mismo stdin, para que la ventana cambie ya.
  setModel(model: string): void {
    if (model.trim().length === 0) throw new Error(`Modelo vacio para set_model: ${JSON.stringify(model)}`);
    this.log('info', 'Cambio de modelo en caliente', { sessionId: this.deps.params.sessionId, model });
    this.writePayload(this.deps.adapter.encodeSetModel(model));
    this.requestContextUsage();
  }

  setEffort(effort: string): void {
    if (this.deps.adapter.encodeSetEffort === undefined) throw new Error(`Este proveedor no admite cambiar esfuerzo: ${JSON.stringify(effort)}`);
    this.writePayload(this.deps.adapter.encodeSetEffort(effort));
  }

  // Cambia el modo de permiso de la sesion en caliente; el CLI responde y emite system/status.
  setPermissionMode(mode: string): void {
    if (mode.trim().length === 0) throw new Error(`Modo de permiso vacio para set_permission_mode: ${JSON.stringify(mode)}`);
    this.log('info', 'Cambio de modo de permiso', { sessionId: this.deps.params.sessionId, mode });
    this.writePayload(this.deps.adapter.encodeSetPermissionMode(mode));
  }

  // Para un subagente en segundo plano. Sin `encodeStopTask` el proveedor no puede (la UI solo lo ofrece en Claude).
  // Un error del CLI (tarea que ya acabo) llega como `control_error`.
  stopTask(taskId: string): void {
    const encode = this.deps.adapter.encodeStopTask;
    if (encode === undefined) throw new Error(`El proveedor de la sesion ${this.deps.params.sessionId} no puede parar un subagente (task_id=${JSON.stringify(taskId)})`);
    this.log('info', 'Parar subagente', { sessionId: this.deps.params.sessionId, taskId });
    this.writeLine(encode.call(this.deps.adapter, taskId));
  }

  processId(): number | null {
    return this.child?.pid ?? null;
  }

  // Detiene el proceso de forma intencionada (no es un crash). Marca `stopping` antes de matar al hijo para que su
  // `exit` no dispare el reinicio, y cancela un reinicio ya programado.
  stop(): void {
    this.stopping = true;
    this.cancelPendingRestart();
    for (const requestId of this.pendingElicitations.keys()) {
      try { this.answerElicitation({ sessionId: this.deps.params.sessionId, requestId, action: 'cancel' }); } catch { /* El proceso ya terminó. */ }
    }
    if (this.child === null) return;
    const child = this.child;
    // Cerrar stdin le pide al CLI que termine por las buenas; el stream puede estar ya destruido (no es un error).
    try {
      child.stdin.end();
    } catch {
      // Ya cerrado: se sigue con la terminacion.
    }
    // Y con todos sus descendientes (servidores MCP, `Bash`, hooks): en Windows `kill()` no recorre el arbol.
    const outcome = killProcessTree(child, this.killTree);
    this.log('info', 'Terminacion del arbol de procesos del agente', {
      sessionId: this.deps.params.sessionId,
      pid: child.pid,
      outcome,
    });
    this.child = null;
    this.pendingPermissions.clear();
    this.cancelPendingElicitations();
    this.failPendingEngineRequests();
    this.toolStartTimes.clear();
  }

  // --- Interno ---

  // Pide al CLI el desglose real de la ventana de contexto: peticion local, sin gastar suscripcion. Es telemetria:
  // si el proveedor no lo soporta o el proceso acaba de morir se registra en el log y no es un error de la conversacion.
  private requestContextUsage(): void {
    const encode = this.deps.adapter.encodeGetContextUsage;
    if (encode === undefined || this.child === null) return;
    try {
      this.writeOwnControlRequest(encode.call(this.deps.adapter));
    } catch (err) {
      this.log('warn', 'No se pudo pedir el uso de contexto', {
        sessionId: this.deps.params.sessionId,
        error: describeError(err),
      });
    }
  }

  // Re-pide el catalogo de comandos al cerrar turno, como requestContextUsage: sin `encodeInitialize` (agy, codex) o sin
  // proceso no hace nada y un fallo al escribir se loguea sin tumbar la sesion (es un refresco, no algo pedido).
  private requestCommandCatalog(): void {
    const encode = this.deps.adapter.encodeInitialize;
    if (encode === undefined || this.child === null) return;
    try {
      this.writeOwnControlRequest(encode.call(this.deps.adapter));
    } catch (err) {
      this.log('warn', 'No se pudo refrescar el catalogo de comandos', {
        sessionId: this.deps.params.sessionId,
        error: describeError(err),
      });
    }
  }

  // Escribe un control_request propio (no pedido por el usuario) anotando su request_id, para distinguir si un rechazo
  // del CLI le importa al usuario. El id se lee del payload; si no lo trae, no se anota.
  private writeOwnControlRequest(payload: unknown): void {
    const requestId = readControlRequestId(payload);
    if (requestId !== null) {
      // Cola acotada: al pasar el tope se olvida el mas antiguo (un Set conserva el orden de insercion).
      if (this.ownControlRequests.size >= MAX_TRACKED_CONTROL_REQUESTS) {
        const oldest = this.ownControlRequests.values().next().value;
        if (oldest !== undefined) this.ownControlRequests.delete(oldest);
      }
      this.ownControlRequests.add(requestId);
    }
    this.writeLine(payload);
  }

  private writeLine(obj: unknown): void {
    if (this.child === null) throw this.sessionNotActive();
    this.child.stdin.write(`${JSON.stringify(obj)}\n`);
  }

  private sessionNotActive(): UserFacingError {
    const sessionId = this.deps.params.sessionId;
    const death = this.lastDeath;
    if (death === null) return new UserFacingError(localized('errors.engine.sessionNotActive', { sessionId }));
    const stderr = death.stderr.length > 0 ? ` — stderr: ${death.stderr}` : '';
    return new UserFacingError(localized('errors.engine.sessionNotActiveBecause', { sessionId, code: death.code, stderr }));
  }

  // Lo que devuelve un `encode*`: null = nada que mandar ahora (el adapter lo aplica despues o lo encola). Despues,
  // lo que el adapter tenga en cola.
  private writePayload(payload: unknown): void {
    if (payload !== null) this.writeLine(payload);
    this.flushOutgoing();
  }

  // Mensajes que el adapter manda por su cuenta (JSON-RPC: `initialized`, abrir el hilo, contestar una peticion que
  // Mage no implementa). Sin proceso no se drenan: se quedan en la cola del adapter para el siguiente.
  private flushOutgoing(): void {
    const take = this.deps.adapter.takeOutgoing;
    if (take === undefined || this.child === null) return;
    for (const message of take.call(this.deps.adapter)) this.writeLine(message);
  }

  // Trocea el stdout en lineas NDJSON y procesa cada una.
  private onStdout(chunk: string): void {
    this.stdoutBuffer += chunk;
    let nl: number;
    while ((nl = this.stdoutBuffer.indexOf('\n')) !== -1) {
      const line = this.stdoutBuffer.slice(0, nl).trim();
      this.stdoutBuffer = this.stdoutBuffer.slice(nl + 1);
      if (line.length > 0) this.processLine(line);
    }
  }

  // Parsea y normaliza una linea; un error se convierte en evento 'error' sin matar el flujo.
  private processLine(line: string): void {
    let events: MageEvent[];
    try {
      events = this.deps.adapter.normalize(JSON.parse(line));
    } catch (err) {
      this.deps.emit({ kind: 'error', localized: localized('events.cli.unparseableEvent', { detail: describeError(err) }) });
      return;
    }
    for (const event of events) this.trackAndEmit(event);
    this.sendPendingInterrupt();
    this.flushOutgoing();
  }

  // Mantiene coherentes los mapas de correlacion (permisos, duracion de tools) y enriquece el evento antes de emitirlo.
  private trackAndEmit(rawEvent: MageEvent): void {
    const event = this.correlate(rawEvent);
    if (event === null) return; // consumido aqui
    // Al stream de debug: nivel error para 'error', debug el resto.
    this.log(event.kind === 'error' ? 'error' : 'debug', `Evento ${event.kind}`, {
      sessionId: this.deps.params.sessionId,
      event,
    });
    this.deps.emit(event);
  }

  // Correlacion entre lineas: permisos y duracion de tools (tool_use -> tool_result por tool_use_id). Devuelve el
  // evento, quiza con `durationMs`, o null si se consume aqui.
  private correlate(event: MageEvent): MageEvent | null {
    if (event.kind === 'session_init') {
      this.handshaked = true;
      this.captureProviderConversationId(event.sessionId);
    } else if (event.kind === 'result') {
      this.turnOutstanding = false;
      this.interruptPending = false;
      this.requestContextUsage();
      // Refresco del catalogo «/»: un plugin instalado a mitad de sesion aparece sin reiniciar. Un segundo `initialize`
      // devuelve el catalogo y no duplica los hooks (medido). Con un mensaje aun antes de su hook (ver
      // `promptsAwaitingHook`) se deja para un `result` posterior.
      if (this.promptsAwaitingHook === 0) this.requestCommandCatalog();
    } else if (event.kind === 'engine_response') {
      this.pendingEngineRequests.delete(event.requestId);
    } else if (event.kind === 'conversation_reset') {
      this.resetConversationId = event.newSessionId;
    } else if (event.kind === 'hook_fired') {
      this.answerHook(event.requestId);
      if (event.event === USER_PROMPT_SUBMIT && this.promptsAwaitingHook > 0) this.promptsAwaitingHook -= 1;
    } else if (event.kind === 'control_error') {
      return this.classifyControlError(event);
    } else if (event.kind === 'permission_request') {
      this.pendingPermissions.set(event.request.requestId, event.request.toolUseId);
    } else if (event.kind === 'elicitation_request') {
      this.pendingElicitations.set(event.request.requestId, event.request);
    } else if (event.kind === 'elicitation_cancelled') {
      this.pendingElicitations.delete(event.requestId);
    } else if (event.kind === 'elicitation_resolved') {
      this.pendingElicitations.delete(event.requestId);
    } else if (event.kind === 'permission_cancelled') {
      this.pendingPermissions.delete(event.requestId);
      // El CLI cancela con el mismo `control_cancel_request` una elicitation que un permiso.
      if (this.pendingElicitations.delete(event.requestId)) this.deps.emit({ kind: 'elicitation_cancelled', requestId: event.requestId });
    } else if (event.kind === 'steer_result' && event.inferred === true) {
      // Salvaguarda del adapter: se dio por turno propio sin la señal del CLI; si pasa, el protocolo cambio.
      this.log('warn', 'Directo resuelto sin command_lifecycle started', { sessionId: this.deps.params.sessionId, messageId: event.messageId });
    } else if (event.kind === 'tool_use') {
      this.toolStartTimes.set(event.tool.toolUseId, this.now());
    } else if (event.kind === 'tool_result') {
      return this.enrichToolResult(event);
    }
    return event;
  }

  // El `session_init` del proveedor trae su id de conversacion. Se guarda el primero y no se toca: un id nuevo a
  // mitad significa otra conversacion y cambiarlo dejaria la anterior huerfana; solo se avisa. El `/clear` de Claude
  // va por `conversation_reset`.
  private captureProviderConversationId(conversationId: string): void {
    if (conversationId.length === 0) return;
    if (this.providerConversationId === null) {
      this.providerConversationId = conversationId;
      return;
    }
    if (this.providerConversationId !== conversationId) {
      this.log('warn', 'El proveedor abrio otra conversacion en vez de continuar la de la pestana', {
        sessionId: this.deps.params.sessionId,
        expected: this.providerConversationId,
        received: conversationId,
      });
    }
  }

  // Un control_request rechazado solo es un error de la conversacion si lo pidio el usuario. Si era telemetria de
  // Mage (hooks, desglose de contexto) se queda en el log: un CLI sin esos subtypes los rechazaria en cada arranque.
  private classifyControlError(event: Extract<MageEvent, { kind: 'control_error' }>): MageEvent | null {
    if (this.ownControlRequests.delete(event.requestId)) {
      this.log('warn', 'El CLI rechazo una peticion de control propia de Mage', {
        sessionId: this.deps.params.sessionId,
        requestId: event.requestId,
        detail: event.message,
      });
      return null;
    }
    return { kind: 'error', localized: localized('events.cli.controlRejected', { detail: event.message }) };
  }

  private enrichToolResult(event: Extract<MageEvent, { kind: 'tool_result' }>): MageEvent {
    const start = this.toolStartTimes.get(event.result.toolUseId);
    if (start === undefined) return event; // sin inicio conocido, `durationMs` queda en null
    this.toolStartTimes.delete(event.result.toolUseId);
    return { ...event, result: { ...event.result, durationMs: this.now() - start } };
  }

  private onExit(code: number | null, signal: NodeJS.Signals | null): void {
    const uptimeMs = Math.max(0, this.now() - this.startedAtMs);
    this.child = null;
    this.turnOutstanding = false;
    this.interruptPending = false;
    // Los permisos abiertos mueren con el proceso: se cancelan explicitamente para que la UI no deje un dialogo esperando.
    for (const requestId of this.pendingPermissions.keys()) {
      this.deps.emit({ kind: 'permission_cancelled', requestId });
    }
    this.pendingPermissions.clear();
    this.cancelPendingElicitations();
    this.failPendingEngineRequests();
    this.toolStartTimes.clear();
    this.log(this.stopping ? 'info' : 'error', 'Exit del proceso del agente', {
      sessionId: this.deps.params.sessionId,
      code,
      signal,
      intentional: this.stopping,
      uptimeMs,
    });
    if (!this.stopping) this.lastDeath = { code: describeExitCode(code, signal, this.launchErrorCode), stderr: this.lastStderr.trim() };
    this.applyRestartDecision(code, signal, uptimeMs);
  }

  private applyRestartDecision(code: number | null, signal: NodeJS.Signals | null, uptimeMs: number): void {
    const decision = decideRestart(
      {
        attempt: this.restartStreak, uptimeMs, exitCode: code, signal, intentional: this.stopping, launchErrorCode: this.launchErrorCode,
        conversationNotFound: isConversationNotFound(this.lastStderr),
      },
      this.policy,
    );
    if (decision.action === 'none') {
      if (decision.reason === 'conversation_not_found') this.deps.emit({ kind: 'error', localized: localized('events.agent.conversationNotFound', { sessionId: this.launchedSessionId }) });
      return;
    }
    if (decision.action === 'give_up') {
      this.emitUnexpectedExit(code, signal, decision);
      return;
    }
    this.scheduleRestart(decision.attempt, decision.delayMs, decision.streakReset);
  }

  private cancelPendingElicitations(): void {
    for (const requestId of this.pendingElicitations.keys()) this.deps.emit({ kind: 'elicitation_cancelled', requestId });
    this.pendingElicitations.clear();
  }

  // Programa el relanzado. No se reenvia el mensaje en curso: el CLI pudo procesarlo a medias y repetirlo duplicaria
  // trabajo y coste; el usuario decide si repite.
  private scheduleRestart(attempt: number, delayMs: number, streakReset: boolean): void {
    this.restartStreak = attempt;
    this.log('warn', 'Reinicio automatico del agente programado', {
      sessionId: this.deps.params.sessionId,
      attempt,
      delayMs,
      streakReset,
    });
    this.deps.emit({ kind: 'session_restarting', attempt, delayMs });
    this.pendingRestart = this.setTimer(() => {
      this.pendingRestart = null;
      this.restartNow();
    }, delayMs);
  }

  // Relanza reanudando la conversacion (`resumeParams`): relanzar con `--session-id` de un id ya usado hace que el CLI
  // salga con «Session ID … is already in use» y los reintentos fallarian en cadena.
  private restartNow(): void {
    if (this.stopping || this.child !== null) return; // pararon la sesion o ya revivio durante la espera
    try {
      this.launch(this.resumeParams());
    } catch (err) {
      // Si ni siquiera se puede construir el plan o lanzar el proceso, se reporta y se deja de insistir.
      this.deps.emit({ kind: 'error', localized: localized('events.agent.resumeFailed', { detail: describeError(err) }) });
    }
  }

  private cancelPendingRestart(): void {
    if (this.pendingRestart === null) return;
    this.clearTimer(this.pendingRestart);
    this.pendingRestart = null;
  }

  private emitUnexpectedExit(code: number | null, signal: NodeJS.Signals | null, decision: GiveUpDecision): void {
    const detail = this.lastStderr.trim();
    const common = { code: String(code), signal: signal ?? 'none', stderr: detail.length > 0 ? ` — stderr: ${detail}` : '' };
    this.deps.emit({ kind: 'error', localized: localized('events.agent.exitGaveUp', { ...common, attempts: String(decision.attempts), lastCode: decision.lastCode, lastSignal: decision.lastSignal }) });
  }
}

// Tope de control_request propios recordados para correlacionar su respuesta: solo interesa lo reciente y las de
// exito no traen el id con el que borrar la entrada. Son dos por fin de turno (contexto y catalogo) mas el `initialize`.
const MAX_TRACKED_CONTROL_REQUESTS = 16;
// Cola del stderr que se recuerda del proceso vigente: lo ultimo que dijo antes de morir, sin retener una salida larga.
const STDERR_TAIL_CHARS = 500;
// El hook que el CLI dispara al aceptar cada prompt (`hook_event_name` del hook_callback).
const USER_PROMPT_SUBMIT = 'UserPromptSubmit';

// Lee el request_id (en la raiz) de un control_request; con otra forma devuelve null y no se correlaciona.
function readControlRequestId(payload: unknown): string | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const value = (payload as { request_id?: unknown }).request_id;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

// El codigo de salida; sin el, la señal; y si no llego a arrancar, el error del spawn (ENOENT, EACCES).
function describeExitCode(code: number | null, signal: NodeJS.Signals | null, launchErrorCode: string | undefined): string {
  if (launchErrorCode !== undefined) return launchErrorCode;
  if (code !== null) return String(code);
  return signal ?? 'none';
}

function describeSpawnError(err: unknown): LocalizedText {
  return localized('events.agent.spawnFailed', { detail: describeError(err) });
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
