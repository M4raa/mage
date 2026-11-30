import type { ImageAttachment } from '@shared/ipc';
import { RUNTIME_PERMISSION_MODES, type RuntimePermissionMode } from '@shared/providers';
import { localized, UserFacingError, wrapError, type LocalizedText } from '@shared/i18n/localizedText';
import type { ContextUsage, MageEvent, McpServerStatus, PermissionDecision, PermissionScope, TurnUsage } from '@shared/events';
import type { ManagedSession } from '../engine/sessionManager';
import type { EngineRequest } from '../engine/providerAdapter';
import type { ElicitationAnswer } from '@shared/elicitation';
import type { ElicitationBroker } from './mcp/elicitationBroker';
import type { SessionLogFn } from '../engine/agentSession';
import { runTurn, type Authorization, type LoopEvent, type LoopTools, type PreparedCall, type TurnOutcome } from './agentLoop';
import type { ChatClient, ChatMessage } from './chatClient';
import { loopToMageEvents } from './loopToMageEvents';
import { ContextOverflowError } from './contextBudget';
import { compactedHistory, KEEP_RECENT_RATIO, splitForCompaction, summaryRequest } from './compaction';

// Una sesion del runtime propio (P-032): implementa `ManagedSession`, asi que el `SessionManager` y la
// UI la tratan igual que a un CLI. Guarda el historial, encola los mensajes que llegan con un turno en
// curso, lleva el `AbortController` del turno y los permisos pendientes.
//
// ponytail: corre en el hilo de `main` (todo es E/S asincrona; los comandos son procesos hijo). Si alguna
// vez se mide un bloqueo (Glob/Grep sobre un arbol enorme), se mueve `runTurn` a un `utilityProcess` sin
// cambiar estos contratos.

export { RUNTIME_PERMISSION_MODES, type RuntimePermissionMode };

export function isRuntimePermissionMode(mode: string): mode is RuntimePermissionMode {
  return (RUNTIME_PERMISSION_MODES as readonly string[]).includes(mode);
}

// `outside` en un `ask` = fuera del proyecto o red (su motivo, para la tarjeta): nunca se recuerda.
export type GateVerdict =
  | { readonly verdict: 'allow' }
  | { readonly verdict: 'ask'; readonly outside?: string; readonly outsideTarget?: string }
  | { readonly verdict: 'deny'; readonly reason: string };

// Lo que el runtime registra de un turno para la transcripcion (R4). Opcional: sin el, nada se escribe.
export interface TurnRecorder {
  user(text: string): void;
  loop(event: LoopEvent): void;
  // Mensajes nuevos que dejo el turno en el historial (para reanudar con lo mismo que vio el modelo).
  turnEnd(added: readonly ChatMessage[], outcome: TurnOutcome): void;
  reset(newSessionId: string): void;
  rename(title: string): void;
  // Compactacion por resumen (R9): lo que queda del historial es `compactedHistory(summary, tail)`.
  compact(summary: string, tail: readonly ChatMessage[], trigger: 'auto' | 'manual'): void;
}

export interface RuntimeSessionDeps {
  readonly sessionId: string;
  readonly model: string;
  readonly permissionMode: RuntimePermissionMode;
  readonly client: ChatClient;
  readonly tools: LoopTools & { names(): readonly string[] };
  readonly gate: (call: PreparedCall, mode: RuntimePermissionMode) => GateVerdict;
  // Se construye en cada turno (la fecha; las notas del proyecto se leen una vez al crear la sesion);
  // cambia si el modelo no tiene herramientas nativas.
  readonly systemPrompt: (toolsEnabled: boolean) => string;
  readonly emit: (event: MageEvent) => void;
  readonly now: () => number;
  readonly newId: () => string;
  readonly toolsEnabled: boolean;
  readonly history?: readonly ChatMessage[]; // al reanudar (R4)
  readonly recorder?: TurnRecorder;
  // Lo que se sabe del modelo (ventana, herramientas), preguntado ANTES del primer turno y al cambiar de
  // modelo (R5). Ausente = sin presupuesto de contexto (tests, servidores sin catalogo).
  readonly prepareModel?: (model: string) => Promise<PreparedModel>;
  // Servidores MCP de la sesion (R8): el primer turno espera a que conecten; su estado va al `session_init`.
  readonly mcp?: SessionMcp;
  readonly elicitation?: ElicitationBroker;
  readonly log?: SessionLogFn;
}

export interface SessionMcp {
  readonly ready: Promise<void>;
  statuses(): readonly McpServerStatus[];
  close(): Promise<void>;
}

// La espera a los MCP se corta con Escape o «Parar». Un `ready` que falla sigue fallando.
function untilReadyOrAborted(ready: Promise<void>, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const onAbort = (): void => resolve();
    signal.addEventListener('abort', onAbort, { once: true });
    ready.then(
      () => { signal.removeEventListener('abort', onAbort); resolve(); },
      (err: unknown) => { signal.removeEventListener('abort', onAbort); reject(err); },
    );
  });
}

// Presupuesto de contexto de la sesion (lo implementa `contextBudget.ts`).
export interface ModelBudget {
  readonly window: number;
  readonly limit: number;
  fit(messages: readonly ChatMessage[]): readonly ChatMessage[];
  recalibrate(actualInputTokens: number): void;
  estimate(messages: readonly ChatMessage[]): number;
  usage(messages: readonly ChatMessage[]): ContextUsage;
  isNearLimit(messages: readonly ChatMessage[]): boolean;
}

export interface PreparedModel {
  readonly budget: ModelBudget | null;
  // false = el catalogo dice que no admite herramientas: no se mandan (modo solo chat, con aviso).
  readonly supportsTools: boolean | null;
  readonly warning: LocalizedText | null;
}

// D1 de P-033: Auto en el runtime es una lista blanca, no el sandbox de Codex. Se dice al entrar.
export const AUTO_MODE_NOTICE: LocalizedText = localized('prompt.providers.runtimeAutoModeNote');
const TOOL_CALL_AS_TEXT = /<tool_call>|\[TOOL_REQUEST\]|^\s*```(?:json)?\s*\{\s*"(?:name|tool)"/m;
// Sin herramientas nativas, las que se entienden las ejecuta el bucle (R9); con ellas, una llamada
// escrita nunca se ejecuta (A1 de la revision). Su aviso sale con la que se quedo sin ejecutar.

interface PendingPermission {
  readonly toolUseId: string;
  readonly sessionKey: string | null; // null = no se puede recordar
  readonly resolve: (decision: Authorization) => void;
}

const SESSION_ONLY: readonly PermissionScope[] = ['session'];

// Clave de «esta sesión»: la herramienta, salvo Bash, que se recuerda por comando EXACTO (una regla por herramienta le
// abriría paso a cualquier comando, también a `git push` o `git commit`).
function sessionKeyOf(call: PreparedCall): string {
  return call.name === 'Bash' ? `Bash\u0000${String(call.input.command ?? '')}` : call.name;
}

const CLEAR_COMMAND = '/clear';
const COMPACT_COMMAND = '/compact';
const RENAME_COMMAND = /^\/rename\s+(\S.*)$/s;

export class RuntimeSession implements ManagedSession {
  private sessionId: string;
  private model: string;
  private mode: RuntimePermissionMode;
  private toolsEnabled: boolean;
  private history: ChatMessage[];
  private readonly queue: string[] = [];
  private readonly pending = new Map<string, PendingPermission>();
  // «Permitir en esta sesión» (0.1.4): lo concedido mientras viva la sesión. Bash, por comando exacto.
  private readonly sessionAllowed = new Set<string>();
  private turn: AbortController | null = null;
  private budget: ModelBudget | null = null;
  private preparedFor: string | null = null;
  private warnedNearLimit = false;
  private lastSystem = '';
  private draining = false;
  private started = false;
  private stopped = false;

  constructor(private readonly deps: RuntimeSessionDeps) {
    this.sessionId = deps.sessionId;
    this.model = deps.model;
    this.mode = deps.permissionMode;
    this.toolsEnabled = deps.toolsEnabled;
    this.history = [...(deps.history ?? [])];
  }

  get currentModel(): string {
    return this.model;
  }

  start(): void {
    if (this.started) throw new Error(`La sesion del runtime ${this.sessionId} ya estaba arrancada`);
    this.started = true;
    this.emitInit();
    this.deps.emit({ kind: 'session_state', state: 'idle' });
    if (this.mode === 'auto') this.deps.emit({ kind: 'notice', localized: AUTO_MODE_NOTICE });
  }

  sendUserMessage(text: string, attachments: readonly ImageAttachment[] = []): void {
    if (this.stopped) throw new UserFacingError(localized('errors.runtime.sessionStopped', { sessionId: this.sessionId }));
    if (attachments.length > 0) {
      throw new UserFacingError(localized('errors.runtime.imagesUnsupported', { count: String(attachments.length) }));
    }
    this.queue.push(text);
    if (!this.draining) void this.drain();
  }

  answerPermission(requestId: string, decision: PermissionDecision): void {
    const entry = this.pending.get(requestId);
    if (entry === undefined) throw new UserFacingError(localized('errors.runtime.permissionUnknown', { requestId }));
    if (decision.behavior === 'allow' && decision.scope === 'always') throw new Error(`El runtime no admite «permitir siempre» (${requestId})`);
    this.pending.delete(requestId);
    if (decision.behavior === 'allow' && decision.scope === 'session' && entry.sessionKey !== null) this.sessionAllowed.add(entry.sessionKey);
    entry.resolve(decision.behavior === 'allow' ? decision : { behavior: 'deny', message: decision.message, byUser: true });
  }

  interrupt(): void {
    this.turn?.abort();
    this.cancelPermissions();
  }

  setModel(model: string): void {
    const trimmed = model.trim();
    if (trimmed.length === 0) throw new Error(`Modelo vacio para la sesion ${this.sessionId}`);
    this.model = trimmed; // aplica al siguiente turno
  }

  setPermissionMode(mode: string): void {
    if (!isRuntimePermissionMode(mode)) {
      throw new Error(`Modo de permiso invalido para el runtime: ${JSON.stringify(mode)} (validos: ${RUNTIME_PERMISSION_MODES.join(', ')})`);
    }
    const entering = mode === 'auto' && this.mode !== 'auto';
    this.mode = mode;
    this.deps.emit({ kind: 'permission_mode', mode });
    if (entering) this.deps.emit({ kind: 'notice', localized: AUTO_MODE_NOTICE });
  }

  stopTask(taskId: string): void {
    throw new Error(`El runtime propio no tiene subagentes que parar (tarea ${JSON.stringify(taskId)})`);
  }

  // Peticiones de Mage al motor con respuesta. El runtime solo atiende `rename_session`: el `custom-title` va directo a
  // la transcripción, también con un turno en marcha y sin escribir nada en el hilo. Si el grabador falla, lanza.
  engineRequest(requestId: string, request: EngineRequest): void {
    if (request.kind === 'rename_session') {
      this.deps.recorder?.rename(request.title);
      this.deps.emit({ kind: 'engine_response', requestId, ok: true, result: null, error: null });
      return;
    }
    this.deps.emit({ kind: 'engine_response', requestId, ok: false, result: null, error: `El runtime propio no atiende "${request.kind}"` });
  }

  // Idempotente: abortar, vaciar la cola y retirar los permisos pendientes.
  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.deps.elicitation?.cancelAll();
    this.queue.length = 0;
    this.interrupt();
    this.deps.mcp?.close().catch((err: unknown) => this.deps.log?.('warn', 'No se pudieron cerrar los MCP del runtime', { message: String(err) }));
  }

  answerElicitation(answer: ElicitationAnswer): void {
    this.deps.elicitation?.answer(answer);
  }

  // Vuelve a anunciar la sesion (herramientas y estado de los MCP han cambiado al conectar).
  announce(): void {
    if (this.started && !this.stopped) this.emitInit();
  }

  // Aviso al hilo desde fuera del turno (p.ej. un servidor MCP que no conecta).
  notice(text: LocalizedText): void {
    if (!this.stopped) this.deps.emit({ kind: 'notice', localized: text });
  }

  // Un servidor MCP remoto pide iniciar sesion: linea en el hilo y, en el renderer, aviso con boton.
  loginRequired(server: string, loginId: string): void {
    if (this.stopped) return;
    this.deps.emit({ kind: 'notice', localized: localized('events.mcp.loginRequired', { server }) });
    this.deps.emit({ kind: 'mcp_login_required', server, loginId });
  }

  private async drain(): Promise<void> {
    this.draining = true;
    try {
      for (let text = this.queue.shift(); text !== undefined && !this.stopped; text = this.queue.shift()) {
        const rename = RENAME_COMMAND.exec(text.trim());
        if (text.trim() === CLEAR_COMMAND) this.resetConversation();
        else if (text.trim() === COMPACT_COMMAND) await this.compactNow();
        else if (rename !== null) this.rename(rename[1]!.trim());
        else await this.runOne(text);
      }
    } finally {
      this.draining = false;
    }
  }

  private async runOne(text: string): Promise<void> {
    const controller = new AbortController();
    this.turn = controller;
    this.deps.emit({ kind: 'session_state', state: 'running' });
    // B4: lo añadido se cuenta desde el mensaje del usuario por IDENTIDAD, no por posicion: una
    // compactacion a mitad de turno reescribe el principio del historial, pero la cola (que siempre
    // empieza en o antes de este mensaje) conserva los mismos objetos.
    const userMessage: ChatMessage = { role: 'user', content: text };
    try {
      await this.prepare(controller.signal);
      if (controller.signal.aborted) {
        // Cortado mientras conectaban los MCP: el turno no llegó a empezar.
        this.deps.emit({ kind: 'result', result: { isError: false, subtype: 'interrupted', numTurns: 0 } });
        return;
      }
      this.history.push(userMessage);
      this.deps.recorder?.user(text);
      this.lastSystem = this.deps.systemPrompt(this.toolsEnabled);
      const outcome = await runTurn(
        { model: this.model, system: this.lastSystem, history: this.history, signal: controller.signal, toolsEnabled: this.toolsEnabled },
        this.loopDeps(),
      );
      this.toolsEnabled = outcome.toolsEnabled;
      const added = this.history.slice(Math.max(0, this.history.lastIndexOf(userMessage)));
      this.deps.recorder?.turnEnd(added, outcome);
      this.finishTurn(outcome, added);
    } catch (err) {
      // Un fallo inesperado (no del modelo: del registro, del escritor…) no mata la sesion.
      const message = err instanceof Error ? err.message : String(err);
      this.deps.log?.('error', 'Fallo inesperado en un turno del runtime', { sessionId: this.sessionId, message });
      this.deps.emit({ kind: 'error', localized: wrapError('events.runtime.unexpectedFailure', {}, err) });
      this.deps.emit({ kind: 'result', result: { isError: true, subtype: 'error_during_execution', numTurns: null } });
    } finally {
      this.turn = null;
      this.cancelPermissions();
      this.deps.emit({ kind: 'session_state', state: 'idle' });
    }
  }

  // Una vez por modelo: ventana y herramientas del catalogo, con sus avisos.
  private async prepare(signal: AbortSignal): Promise<void> {
    if (this.deps.mcp !== undefined) await untilReadyOrAborted(this.deps.mcp.ready, signal);
    if (signal.aborted) return;
    if (this.deps.prepareModel === undefined || this.preparedFor === this.model) return;
    const prepared = await this.deps.prepareModel(this.model);
    this.preparedFor = this.model;
    this.budget = prepared.budget;
    this.warnedNearLimit = false;
    if (prepared.warning !== null) this.deps.emit({ kind: 'notice', localized: prepared.warning });
    // La degradación del modelo anterior no se hereda por otro que sí anuncia herramientas.
    if (prepared.supportsTools === true) this.toolsEnabled = true;
    if (prepared.supportsTools === false && this.toolsEnabled) {
      this.toolsEnabled = false;
      this.deps.emit({ kind: 'notice', localized: localized('events.runtime.noTools') });
    }
  }

  private finishTurn(outcome: TurnOutcome, added: readonly ChatMessage[]): void {
    if (outcome.error !== null) this.deps.emit({ kind: 'error', localized: outcome.error });
    if (outcome.status === 'success' && writesCallAsText(added)) this.deps.emit({ kind: 'notice', localized: localized('events.runtime.toolCallAsText') });
    const usage = toTurnUsage(outcome) ?? this.estimatedUsage(added);
    this.deps.emit({
      kind: 'result',
      result: {
        isError: outcome.status === 'error',
        subtype: outcome.status === 'error' ? 'error_during_execution' : outcome.status,
        numTurns: outcome.rounds,
        ...(usage === null ? {} : { usage }),
      },
    });
    this.emitContextUsage();
  }

  // Lo que cabe; si no cabe, se RESUME lo antiguo con el propio modelo (§8.1 D8) y se reintenta. Si ni
  // asi cabe, el error explicado de `ContextBudget`.
  private async fit(messages: readonly ChatMessage[]): Promise<readonly ChatMessage[]> {
    const budget = this.budget;
    if (budget === null) return messages;
    try {
      return budget.fit(messages);
    } catch (err) {
      if (!(err instanceof ContextOverflowError)) throw err;
      const signal = this.turn?.signal ?? new AbortController().signal;
      if (!(await this.compact('auto', signal))) throw err;
      return budget.fit([messages[0] ?? { role: 'system', content: this.lastSystem }, ...this.history]);
    }
  }

  // Resume lo antiguo con el modelo de la sesion. false = no habia nada que resumir o salio vacio.
  private async compact(trigger: 'auto' | 'manual', signal: AbortSignal): Promise<boolean> {
    const budget = this.budget;
    if (budget === null) return false;
    const split = splitForCompaction(this.history, Math.floor(budget.limit * KEEP_RECENT_RATIO), (messages) => budget.estimate(messages));
    if (split === null) return false;
    let summary = '';
    for await (const part of this.deps.client.streamChat({ model: this.model, messages: summaryRequest(split.head, budget.limit) }, signal)) {
      if (part.kind === 'text') summary += part.text;
    }
    if (summary.trim().length === 0) return false;
    this.history.splice(0, this.history.length, ...compactedHistory(summary, split.tail));
    this.deps.recorder?.compact(summary, split.tail, trigger);
    this.deps.emit({ kind: 'compacted', trigger });
    return true;
  }

  // `/compact` del usuario: lo mismo que la automatica, a demanda y sin turno.
  private async compactNow(): Promise<void> {
    const controller = new AbortController();
    this.turn = controller;
    this.deps.emit({ kind: 'session_state', state: 'running' });
    try {
      await this.prepare(controller.signal);
      if (controller.signal.aborted) return;
      if (!(await this.compact('manual', controller.signal))) this.deps.emit({ kind: 'notice', localized: localized('events.runtime.nothingToCompact') });
      this.emitContextUsage();
    } catch (err) {
      if (!controller.signal.aborted) this.deps.emit({ kind: 'error', localized: wrapError('events.runtime.compactFailed', {}, err) });
    } finally {
      this.turn = null;
      this.deps.emit({ kind: 'session_state', state: 'idle' });
    }
  }

  // Sin `usage` del servidor (Ollama sin trozo de uso), una estimacion marcada como tal (ficha D14).
  private estimatedUsage(added: readonly ChatMessage[]): TurnUsage | null {
    if (this.budget === null) return null;
    const outputs: readonly ChatMessage[] = added.filter((message) => message.role === 'assistant');
    const inputTokens = this.budget.estimate([{ role: 'system', content: this.lastSystem }, ...this.history.filter((message) => !outputs.includes(message))]);
    const outputTokens = this.budget.estimate(outputs);
    return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, thinkingTokens: null, cacheReadTokens: null, estimated: true };
  }

  private emitContextUsage(): void {
    if (this.budget === null) return;
    const messages: ChatMessage[] = [{ role: 'system', content: this.lastSystem }, ...this.history];
    this.deps.emit({ kind: 'context_usage', usage: this.budget.usage(messages) });
    if (this.warnedNearLimit || !this.budget.isNearLimit(messages)) return;
    this.warnedNearLimit = true;
    this.deps.emit({ kind: 'notice', localized: localized('events.runtime.nearContextLimit', { window: String(this.budget.window), model: this.model }) });
  }

  private loopDeps() {
    return {
      client: this.deps.client,
      tools: this.deps.tools,
      authorize: (call: PreparedCall, signal: AbortSignal) => this.authorize(call, signal),
      fit: (messages: readonly ChatMessage[]) => this.fit(messages),
      emit: (event: LoopEvent) => {
        if (event.kind === 'round_done' && event.usage !== null) this.budget?.recalibrate(event.usage.inputTokens);
        this.deps.recorder?.loop(event);
        for (const mage of loopToMageEvents(event)) this.deps.emit(mage);
      },
      now: this.deps.now,
      newId: this.deps.newId,
    };
  }

  private authorize(call: PreparedCall, signal: AbortSignal): Promise<Authorization> {
    const gate = this.deps.gate(call, this.mode);
    if (gate.verdict === 'allow') return Promise.resolve({ behavior: 'allow' });
    if (gate.verdict === 'deny') return Promise.resolve({ behavior: 'deny', message: gate.reason, byUser: false });
    if (signal.aborted) return Promise.resolve({ behavior: 'deny', message: 'turno interrumpido', byUser: false });
    const outside = gate.outside;
    const sessionKey = outside === undefined ? sessionKeyOf(call) : null;
    if (sessionKey !== null && this.sessionAllowed.has(sessionKey)) return Promise.resolve({ behavior: 'allow' });
    const requestId = this.deps.newId();
    return new Promise<Authorization>((resolve) => {
      this.pending.set(requestId, {
        toolUseId: call.id,
        sessionKey,
        resolve: (decision) => {
          if (!this.stopped) this.deps.emit({ kind: 'session_state', state: 'running' });
          resolve(decision);
        },
      });
      this.deps.emit({
        kind: 'permission_request',
        request: {
          requestId,
          toolUseId: call.id,
          toolName: call.name,
          input: call.input,
          description: outside ?? null,
          requiresUserInteraction: false,
          displayName: null,
          ...(outside === undefined ? {} : { outsideProject: true }),
          ...(sessionKey === null ? {} : { allowScopes: SESSION_ONLY }),
          ...(gate.outsideTarget === undefined ? {} : { outsideTarget: gate.outsideTarget }),
        },
      });
      this.deps.emit({ kind: 'session_state', state: 'requires_action' });
    });
  }

  // Al interrumpir o parar: cada permiso pendiente se retira (la tarjeta pasa a cancelada) y el bucle
  // recibe un «deny» que no llega a ejecutar nada (el turno ya esta abortado).
  private cancelPermissions(): void {
    for (const [requestId, entry] of [...this.pending]) {
      this.pending.delete(requestId);
      this.deps.emit({ kind: 'permission_cancelled', requestId });
      entry.resolve({ behavior: 'deny', message: 'turno interrumpido', byUser: false });
    }
  }

  // `/rename <titulo>`: el `custom-title` va a la transcripcion, como lo hace el CLI. Sin turno.
  private rename(title: string): void {
    this.deps.recorder?.rename(title);
    this.deps.emit({ kind: 'local_command_output', command: 'rename', args: title, text: '' });
  }

  // `/clear`: conversacion nueva en la misma sesion, sin gastar nada.
  private resetConversation(): void {
    const newSessionId = this.deps.newId();
    this.history = [];
    this.sessionId = newSessionId;
    this.deps.recorder?.reset(newSessionId);
    this.deps.emit({ kind: 'conversation_reset', newSessionId });
    this.emitInit();
  }

  private emitInit(): void {
    this.deps.emit({
      kind: 'session_init',
      sessionId: this.sessionId,
      model: this.model,
      tools: this.toolsEnabled ? this.deps.tools.names() : [],
      mcpServers: [...(this.deps.mcp?.statuses() ?? [])],
      slashCommands: ['clear', 'compact', 'rename'],
      skills: [],
      plugins: [],
      pluginErrors: [],
    });
  }
}

// ¿Escribio el modelo una llamada a herramienta en su texto final en vez de hacerla?
function writesCallAsText(added: readonly ChatMessage[]): boolean {
  const last = added.at(-1);
  return last !== undefined && last.role === 'assistant' && last.tool_calls === undefined && TOOL_CALL_AS_TEXT.test(last.content ?? '');
}

function toTurnUsage(outcome: TurnOutcome): TurnUsage | null {
  if (outcome.usage === null) return null;
  const { inputTokens, outputTokens } = outcome.usage;
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens, thinkingTokens: null, cacheReadTokens: null };
}
