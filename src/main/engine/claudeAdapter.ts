import { randomUUID } from 'node:crypto';
import type { ImageAttachment } from '@shared/ipc';
import { base64ByteLength, ERROR_FORMAT_LOCALE, validateMessageAttachments } from '@shared/attachments';
import { buildUserContentBlocks } from '@shared/imageRefs';
import type { MageEvent, PermissionDecision, PermissionScope } from '@shared/events';
import { localized } from '@shared/i18n/localizedText';
import { isUuid } from '@shared/sessionInput';
import { withExternalActionAsk } from '@shared/externalActionAsk';
import { parseElicitationRequest, type ElicitationAnswer } from '@shared/elicitation';
import { claudeResolverDeps, resolveClaudeBinary } from '../os/claudeBinaryResolver';
import { EXECUTION_ERROR_SUBTYPE, INTERRUPTED_SUBTYPE, normalizeRawEvent } from './normalize';
import { allowRulesOf, allowScopesFor, formatRule, updatedPermissionsFor, type ClaudeRule } from './claudePermissionRules';
import { CommandLifecycleSchema } from './schemas';
import type { AuthModel, EngineRequest, LaunchParams, PermissionRef, ProviderAdapter, SpawnPlan, SteerEncoding } from './providerAdapter';
import { MAGE_MCP_CALLER_ENV } from '../host/mcpCallers';
import { decideTestAnthropicBaseUrl, scrubAgentEnv, TEST_ANTHROPIC_BASE_URL_ENV } from '../os/agentEnv';
import { claudeSharedLaunch, refuseClaudeMcpConfig, type ClaudeMcpConfigWriter } from '../config/mcpProviderTranslate';

// Argumentos fijos del CLI headless stream-json: `--output-format stream-json` exige `--verbose` y
// `--permission-prompt-tool stdio` activa el round-trip de permisos por stdin/stdout. Se exportan porque el sondeo
// de modelos debe lanzar el CLI exactamente como una sesion.
export const BASE_ARGS = [
  '-p',
  '--input-format',
  'stream-json',
  '--output-format',
  'stream-json',
  '--verbose',
  '--permission-prompt-tool',
  'stdio',
  '--include-partial-messages',
  // Sin este flag el CLI rechaza `set_permission_mode bypassPermissions` (medido en 2.1.283). Solo habilita el modo
  // «Omitir permisos» del ciclo: la sesion sigue arrancando en el modo que toque.
  '--allow-dangerously-skip-permissions',
] as const;

// Hooks que Mage registra al arrancar: solo de observacion del ciclo de vida. Quedan fuera PreToolUse y PostToolUse
// (ruta critica de cada tool, ya cubierta por el stream) y todo lo que pueda alterar decisiones.
const OBSERVED_HOOK_EVENTS = [
  'UserPromptSubmit',
  'Notification',
  'Stop',
  'SubagentStop',
  'PreCompact',
  'SessionEnd',
] as const;

// Un solo callback id: el evento ya viene identificado en `input.hook_event_name`.
const HOOK_CALLBACK_ID = 'mage-observer';

// Tope que el CLI espera la respuesta antes de seguir; corto a proposito: un hook de observacion no debe retrasar la conversacion.
const HOOK_TIMEOUT_SECONDS = 5;

// Dependencias inyectables del adapter, para probar el plan de spawn sin tocar el FS ni el entorno.
export interface ClaudeAdapterDeps {
  readonly resolveBinary?: () => string; // por defecto resolveClaudeBinary, con MAGE_CLAUDE_BIN solo si `isPackaged` es falso
  // Escribe el fichero de `--mcp-config` de la cuenta (con los secretos, en la carpeta de Mage): lo pone main.
  readonly writeMcpConfig?: ClaudeMcpConfigWriter; // por defecto refuseClaudeMcpConfig
  // Clave de API de la cuenta solo si es una cuenta de Claude por API; null para las de suscripcion. La lee main de su
  // boveda, nunca viene del renderer.
  readonly resolveApiKey?: (accountDir: string) => string | null; // por defecto () => null
  // Instrucciones globales que el CLI no lee en esta cuenta (el CLAUDE.md global de la principal, en una cuenta
  // alternativa); null = nada que añadir. Por defecto () => null.
  readonly resolveGlobalInstructions?: (accountDir: string) => string | null;
  // Valor crudo de MAGE_TEST_ANTHROPIC_BASE_URL y si la app esta empaquetada. Por defecto sin variable y empaquetada:
  // lo seguro, nunca redirige.
  readonly testBaseUrl?: () => string | undefined;
  readonly isPackaged?: () => boolean;
  readonly log?: (level: 'warn', message: string, data?: unknown) => void;
}

// Adapter de Claude: conoce el comando, sus flags, el NDJSON de entrada y el protocolo de permisos; nada de esto
// escapa de aqui. ver docs/arquitectura/motor.md#cada-adapter-en-una-línea
export class ClaudeAdapter implements ProviderAdapter {
  // El login lo hace el propio CLI: Mage orquesta `claude auth login` y nunca ve el token. `loginArgs` esta medido
  // contra el binario 2.1.270 (`spike/cli-login-spike.mjs`), no leido del `--help`.
  readonly auth: AuthModel = {
    kind: 'cli-oauth',
    login: {
      accounts: {
        configDirEnvVar: 'CLAUDE_CONFIG_DIR',
        mainDirName: '.claude',
        stateFileName: '.claude.json',
      },
      loginArgs: ['auth', 'login', '--claudeai'],
    },
  };

  private readonly resolveBinary: () => string;
  private readonly writeMcpConfig: ClaudeMcpConfigWriter;
  private readonly resolveApiKey: (accountDir: string) => string | null;
  private readonly resolveGlobalInstructions: (accountDir: string) => string | null;
  private readonly testBaseUrl: () => string | undefined;
  private readonly isPackaged: () => boolean;
  private readonly log: ClaudeAdapterDeps['log'];

  constructor(deps: ClaudeAdapterDeps = {}) {
    this.resolveBinary = deps.resolveBinary ?? (() => resolveClaudeBinary(claudeResolverDeps(this.isPackaged())));
    this.writeMcpConfig = deps.writeMcpConfig ?? refuseClaudeMcpConfig;
    this.resolveApiKey = deps.resolveApiKey ?? (() => null);
    this.resolveGlobalInstructions = deps.resolveGlobalInstructions ?? (() => null);
    this.testBaseUrl = deps.testBaseUrl ?? (() => undefined);
    this.isPackaged = deps.isPackaged ?? (() => true);
    this.log = deps.log;
  }

  buildSpawnPlan(params: LaunchParams): SpawnPlan {
    // Proceso nuevo: los directos, las peticiones al motor y los permisos del anterior murieron con el.
    this.steers.clear();
    this.awaitingSubmit.clear();
    this.engineRequests.clear();
    this.permissionRules.clear();
    // Reanudar (`--resume <id>`) continua la conversacion y escribe en su misma transcripcion; arrancar
    // (`--session-id <id>`) crea una nueva con ese id. Son excluyentes.
    const args = [...BASE_ARGS, ...sessionArgsOf(params)];
    // Modelo vacío = sin `--model`: el CLI elige el suyo (una delegada sin modelo conocido).
    if (params.model.length > 0) args.push('--model', params.model);
    // Nombre de la conversación (medido en 2.1.319): `custom-title` antes del primer mensaje, sin modelo.
    if (params.title !== undefined) args.push('-n', params.title);
    // Esfuerzo opcional, ya validado en la frontera; sin el, el del CLI.
    if (params.effort !== undefined && params.effort.length > 0) args.push('--effort', params.effort);
    // Tope de gasto opcional: centavos enteros, convertidos a dolares con 2 decimales solo para el argumento.
    if (params.maxBudgetUsdCents !== undefined) args.push('--max-budget-usd', centsToUsd(params.maxBudgetUsdCents));
    // Modo de permiso inicial opcional. Sin el, el CLI arranca en el de la cuenta y Mage lo adopta; con el, incluido
    // `default`, el `defaultMode` de la cuenta no puede cambiar un Manual elegido a mano.
    if (params.permissionMode !== undefined && params.permissionMode.length > 0) {
      args.push('--permission-mode', params.permissionMode);
    }
    // Un solo `--append-system-prompt`: las instrucciones globales que el CLI no lee en esta cuenta, las del proyecto y
    // el aviso de Mage, juntos y de lo general a lo particular.
    const appended = [this.resolveGlobalInstructions(params.accountDir) ?? '', params.projectInstructions ?? '', params.shared?.systemNotice ?? ''].filter((text) => text.length > 0).join('\n\n');
    if (appended.length > 0) args.push('--append-system-prompt', appended);
    // Lo comun (MCP compartidos y extensiones, hooks y permisos) traducido a flags de Claude.
    // Ultracode (medido en 2.1.319: `--settings {"ultracode":true}` hace que el CLI inyecte `ultra_effort_enter`).
    // Acciones externas (publicar, push, escribir en GitHub): reglas `ask` en todos los modos salvo «Omitir permisos».
    const launchSettings = withExternalActionAsk(params.ultracode === true ? { ultracode: true } : {}, params.permissionMode);
    const shared = claudeSharedLaunch(params.shared, params.accountDir, this.writeMcpConfig, launchSettings);
    args.push(...shared.args);
    // Entorno del hijo: se fija la cuenta y se sanea con `scrubAgentEnv` (ver os/agentEnv.ts). La clave de una cuenta
    // por API se pone despues del saneado y solo en el hijo de esa cuenta; las de suscripcion no reciben ninguna.
    const apiKey = this.resolveApiKey(params.accountDir);
    const testEndpoint = decideTestAnthropicBaseUrl({ value: this.testBaseUrl(), isPackaged: this.isPackaged(), isApiKeyAccount: apiKey !== null });
    if (testEndpoint.kind === 'ignored') this.log?.('warn', `${TEST_ANTHROPIC_BASE_URL_ENV} ignorada`, { reason: testEndpoint.reason });
    const env: NodeJS.ProcessEnv = {
      ...scrubAgentEnv(process.env),
      [FILE_CHECKPOINTING_ENV]: 'true',
      // La herramienta Artifact: en modo SDK el CLI la apaga salvo con este valor (medido en 2.1.309). Va despues del
      // entorno heredado: manda esto.
      CLAUDE_CODE_ARTIFACT: '1',
      CLAUDE_CONFIG_DIR: params.accountDir,
      ...shared.env,
      ...(apiKey === null ? {} : { [ANTHROPIC_API_KEY_ENV]: apiKey }),
      // Identidad de esta sesion ante `mage mcp`, tambien despues del saneado.
      ...(params.shared?.mageCaller === undefined ? {} : { [MAGE_MCP_CALLER_ENV]: params.shared.mageCaller.credential }),
      ...(testEndpoint.kind === 'use' ? { ANTHROPIC_BASE_URL: testEndpoint.url } : {}),
    };
    return { command: this.resolveBinary(), args, env };
  }

  // Sin adjuntos el `content` es un string; con adjuntos, un array de bloques (`{type:'text'}` e
  // `{type:'image', source:{type:'base64', media_type, data}}`). `parent_tool_use_id` es clave requerida, nullable.
  // Con `messageId` (un UUID) el mensaje lleva `uuid`: el CLI lo usa como id propio (rewind, directos).
  encodeUserMessage(text: string, attachments: readonly ImageAttachment[] = [], messageId?: string): unknown {
    this.interruptSent = false;
    if (messageId === undefined) return this.encodeUserPayload(text, attachments);
    if (!isUuid(messageId)) throw new Error(`El id de un mensaje de Claude tiene que ser un UUID: ${JSON.stringify(messageId)}`);
    return { ...this.encodeUserPayload(text, attachments), uuid: messageId };
  }

  private encodeUserPayload(text: string, attachments: readonly ImageAttachment[]): Record<string, unknown> {
    if (attachments.length === 0) {
      return { type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null };
    }
    // Segunda validacion, la de verdad: cada adjunto con el tope de su tipo (imagen 5 MiB, PDF 20 MiB), el numero y el
    // peso total. `data.length` no es el tamaño (base64 abulta ~4/3): se decodifica el tamaño real.
    validateMessageAttachments(attachments.map((attachment) => ({ mediaType: attachment.mediaType, byteLength: base64ByteLength(attachment.data) })), ERROR_FORMAT_LOCALE);
    // Cada imagen justo detras de su token `[Imagen N]` (el CLI respeta el orden intercalado, medido). Nunca un bloque
    // de texto vacio: un mensaje de solo imagen tambien vale.
    const content = buildUserContentBlocks(text, attachments);
    return { type: 'user', message: { role: 'user', content }, parent_tool_use_id: null };
  }

  // Directo: el mensaje normal con `uuid`; el CLI lo mete en el turno en marcha o abre uno propio y lo cuenta con
  // `command_lifecycle` (ver normalizeSteer).
  encodeSteer(messageId: string, text: string, attachments: readonly ImageAttachment[] = []): SteerEncoding {
    if (!isUuid(messageId)) throw new Error(`El id de un directo de Claude tiene que ser un UUID: ${JSON.stringify(messageId)}`);
    const payload = this.encodeUserMessage(text, attachments, messageId);
    this.steers.set(messageId, false);
    return { kind: 'write', payload };
  }

  // `updatedInput` reescribe el input de la tool (por ahi viajan las respuestas de AskUserQuestion); `{}` significa
  // «usa el input original», no es un bug. El campo del payload es `toolUseID` (la D y la ID en mayusculas): con
  // `toolUseId` compila igual y el CLI no lo reconoce. Con alcance («esta sesión» o «siempre») van ademas las reglas
  // que el CLI sugirio para esta llamada (ver claudePermissionRules.ts); el destino lo pone el alcance.
  encodePermissionResponse(ref: PermissionRef, decision: PermissionDecision): unknown {
    const open = this.permissionRules.get(ref.requestId);
    this.permissionRules.delete(ref.requestId);
    if (decision.behavior === 'deny') {
      return this.permissionResponse(ref, { behavior: 'deny', message: decision.message, toolUseID: ref.toolUseId });
    }
    const allow = { behavior: 'allow', updatedInput: decision.updatedInput ?? {}, toolUseID: ref.toolUseId };
    if (decision.scope === undefined) return this.permissionResponse(ref, allow);
    if (open === undefined || !open.scopes.includes(decision.scope)) {
      throw new Error(`La petición de permiso ${ref.requestId} no admite el alcance ${decision.scope}`);
    }
    return this.permissionResponse(ref, { ...allow, updatedPermissions: updatedPermissionsFor(open.rules, decision.scope) });
  }

  private permissionResponse(ref: PermissionRef, payload: Record<string, unknown>): unknown {
    return { type: 'control_response', response: { subtype: 'success', request_id: ref.requestId, response: payload } };
  }

  encodeInterrupt(): unknown {
    this.interruptSent = true;
    return { type: 'control_request', request_id: randomUUID(), request: { subtype: 'interrupt' } };
  }

  // Cambio de modelo en caliente: el CLI responde success y el modelo nuevo aplica al siguiente turno.
  encodeSetModel(model: string): unknown {
    if (model.trim().length === 0) throw new Error(`Modelo vacio para set_model: ${JSON.stringify(model)}`);
    return { type: 'control_request', request_id: randomUUID(), request: { subtype: 'set_model', model } };
  }

  // Cambio de modo de permiso en caliente: el CLI responde success `{mode}` y emite system/status con el nuevo permissionMode.
  encodeSetPermissionMode(mode: string): unknown {
    if (mode.trim().length === 0) throw new Error(`Modo de permiso vacio para set_permission_mode: ${JSON.stringify(mode)}`);
    return { type: 'control_request', request_id: randomUUID(), request: { subtype: 'set_permission_mode', mode } };
  }

  // Para un subagente: `stop_task {task_id}` con el `agentId` del lanzamiento (el `task_id` de `system/task_started`)
  // contesta success y el CLI emite `task_updated killed` y `task_notification stopped` de ese; los demas siguen y el
  // hilo principal no se corta (medido en 2.1.285, `engine-spike --subagent-bg --stop-task`).
  encodeStopTask(taskId: string): unknown {
    if (taskId.trim().length === 0) throw new Error(`task_id vacio para stop_task: ${JSON.stringify(taskId)}`);
    return { type: 'control_request', request_id: randomUUID(), request: { subtype: 'stop_task', task_id: taskId } };
  }

  // Desglose de la ventana de contexto: el request no lleva campos y el CLI contesta success con `{categories,
  // totalTokens, maxTokens, percentage, …}`. Se puede pedir sin ningun turno (no gasta suscripcion).
  encodeGetContextUsage(): unknown {
    return { type: 'control_request', request_id: randomUUID(), request: { subtype: 'get_context_usage' } };
  }

  // Registro de hooks al arrancar: el CLI responde success (con el catalogo de comandos, ver normalize) y manda un
  // control_request hook_callback por cada disparo. Solo hooks de observacion (ver OBSERVED_HOOK_EVENTS) y con
  // `timeout` explicito por matcher: si Mage no contestara, el CLI espera ese tiempo y sigue.
  encodeInitialize(): unknown {
    const matchers = OBSERVED_HOOK_EVENTS.map(() => [
      { hookCallbackIds: [HOOK_CALLBACK_ID], timeout: HOOK_TIMEOUT_SECONDS },
    ]);
    const hooks = Object.fromEntries(OBSERVED_HOOK_EVENTS.map((event, index) => [event, matchers[index]]));
    return { type: 'control_request', request_id: randomUUID(), request: { subtype: 'initialize', hooks } };
  }

  // Respuesta a un hook_callback: `continue: true` es solo observar (no se deniega, ni se reescribe input, ni se corta el turno).
  encodeHookResponse(requestId: string): unknown {
    if (requestId.trim().length === 0) {
      throw new Error(`requestId vacio al responder a un hook: ${JSON.stringify(requestId)}`);
    }
    return {
      type: 'control_response',
      response: { subtype: 'success', request_id: requestId, response: { continue: true } },
    };
  }

  // Peticiones de rewind (medido en 2.1.311, sin cambios en 2.1.318): `rewind_conversation` contesta `{ rewound,
  // targetMessageUuid, prefillText, precedingAssistantUuid }` y rechaza con `stale_target`, `target_not_found` y
  // `turn_running`; `rewind_files` con `dry_run` contesta `{ canRewind, filesChanged, insertions, deletions }`. El
  // resto de `kind` son de Codex.
  encodeEngineRequest(requestId: string, request: EngineRequest): unknown {
    const body = this.engineRequestBody(request);
    this.engineRequests.add(requestId);
    return { type: 'control_request', request_id: requestId, request: body };
  }

  private engineRequestBody(request: EngineRequest): Record<string, unknown> {
    switch (request.kind) {
      case 'rewind_conversation':
        return {
          subtype: 'rewind_conversation',
          target_message_uuid: requireUuid(request.targetUuid),
          last_seen_user_message_uuid: requireUuid(request.lastSeenUuid),
        };
      case 'rewind_files':
        return { subtype: 'rewind_files', user_message_id: requireUuid(request.userMessageUuid), dry_run: request.dryRun };
      // Escribe `custom-title` y emite `system/session_title_changed`, sin modelo (medido en 2.1.319).
      case 'rename_session':
        return { subtype: 'rename_session', title: request.title, source: 'host', session_id: request.nativeSessionId };
      // Llamada al modelo pequeño (~0,5 s) que guarda `ai-title` y responde `{ title }` (medido en 2.1.319).
      case 'generate_session_title':
        return { subtype: 'generate_session_title', description: request.description, persist: true };
      default:
        throw new Error(`Claude no admite la peticion al motor: ${request.kind}`);
    }
  }

  // Mage mandó la interrupción desde el último mensaje y el `result` que la cierra aún no ha llegado.
  private interruptSent = false;
  // Cancelaciones que hay que mandar al CLI por una elicitation que Mage no sabe mostrar.
  private outgoing: unknown[] = [];
  // Directos en vuelo: uuid -> true si ya paso un `result` desde que se escribio (su `started` abrira turno propio).
  private readonly steers = new Map<string, boolean>();
  // Directos con `started` tras el `result` que aun no consta que el CLI haya enviado (ver normalizePromptSubmit).
  private readonly awaitingSubmit = new Set<string>();
  // request_id de las peticiones al motor sin respuesta (`encodeEngineRequest`).
  private readonly engineRequests = new Set<string>();
  // Peticiones de permiso abiertas: request_id -> reglas del CLI y alcances ofrecidos. Viven en main: el renderer
  // solo elige el alcance, nunca la regla.
  private readonly permissionRules = new Map<string, { readonly rules: readonly ClaudeRule[]; readonly scopes: readonly PermissionScope[] }>();

  takeOutgoing(): readonly unknown[] {
    const taken = this.outgoing;
    this.outgoing = [];
    return taken;
  }

  // El CLI manda un control_request `elicitation` y espera un control_response `{action, content}` (medido en 2.1.292,
  // `spike/claude-elicitation-spike.mjs`).
  encodeElicitationResponse(answer: ElicitationAnswer): unknown {
    const payload = answer.action === 'accept' ? { action: 'accept', content: answer.content ?? {} } : { action: answer.action };
    return { type: 'control_response', response: { subtype: 'success', request_id: answer.requestId, response: payload } };
  }

  normalize(raw: unknown): MageEvent[] {
    const elicitation = this.normalizeElicitation(raw);
    if (elicitation !== null) return elicitation;
    const engine = this.normalizeEngineResponse(raw);
    if (engine !== null) return engine;
    const type = (raw as { type?: unknown } | null)?.type;
    if (type === 'command_lifecycle') return this.normalizeSteer(raw);
    const submit = this.normalizePromptSubmit(raw);
    if (submit !== null) return submit;
    const events = normalizeRawEvent(raw);
    if (type === 'control_cancel_request') this.forgetPermission(raw);
    const decorated = type === 'control_request' ? this.withPermissionScopes(raw, events) : events;
    return type === 'result' ? [...this.settleInterrupt(decorated), ...this.afterResult()] : decorated;
  }

  // Un turno interrumpido por Mage acaba en `error_during_execution`: si la interrupción salió en este turno, es la
  // parada y no un fallo. Cualquier otro error del CLI sigue siéndolo. El `result` cierra el turno y la olvida.
  private settleInterrupt(events: MageEvent[]): MageEvent[] {
    const interrupted = this.interruptSent;
    this.interruptSent = false;
    if (!interrupted) return events;
    return events.map((event) => {
      if (event.kind !== 'result' || event.result.subtype !== EXECUTION_ERROR_SUBTYPE) return event;
      return { ...event, result: { ...event.result, isError: false, subtype: INTERRUPTED_SUBTYPE } };
    });
  }

  // can_use_tool: guarda las reglas y anuncia en la petición los alcances que se pueden aplicar y la regla que se guardaría.
  private withPermissionScopes(raw: unknown, events: MageEvent[]): MageEvent[] {
    const message = raw as { request_id?: unknown; request?: Record<string, unknown> };
    const request = message.request;
    if (typeof message.request_id !== 'string' || request?.subtype !== 'can_use_tool') return events;
    const requestId = message.request_id;
    return events.map((event) => {
      if (event.kind !== 'permission_request' || event.request.requestId !== requestId) return event;
      const rules = allowRulesOf(request.permission_suggestions, event.request.toolName);
      const scopes = allowScopesFor({ toolName: event.request.toolName, input: event.request.input, requiresUserInteraction: event.request.requiresUserInteraction, suppressAlwaysAllow: request.suppress_always_allow_rule === true });
      this.permissionRules.set(requestId, { rules, scopes });
      if (scopes.length === 0) return event;
      return { ...event, request: { ...event.request, allowScopes: scopes, rule: rules.map(formatRule).join(', ') } };
    });
  }

  private forgetPermission(raw: unknown): void {
    const requestId = (raw as { request_id?: unknown }).request_id;
    if (typeof requestId === 'string') this.permissionRules.delete(requestId);
  }

  // La respuesta a una peticion al motor sale como `engine_response` (exito o rechazo); un rechazo no pasa ademas por
  // `control_error`. La respuesta de otra peticion sigue su camino.
  private normalizeEngineResponse(raw: unknown): MageEvent[] | null {
    if ((raw as { type?: unknown } | null)?.type !== 'control_response') return null;
    const response = (raw as { response?: Record<string, unknown> }).response;
    const requestId = response?.request_id;
    if (response === undefined || response === null || typeof requestId !== 'string' || !this.engineRequests.delete(requestId)) return null;
    const ok = response.subtype === 'success';
    const error = typeof response.error === 'string' ? response.error : JSON.stringify(response.error);
    return [{ kind: 'engine_response', requestId, ok, result: ok ? (response.response ?? null) : null, error: ok ? null : error }];
  }

  // `started` antes de un `result` = absorbido en el turno; despues = turno propio, que aun puede no enviarse (ver
  // normalizePromptSubmit). `cancelled` = no llego. Un uuid ajeno o una linea malformada no emite nada.
  private normalizeSteer(raw: unknown): MageEvent[] {
    const parsed = CommandLifecycleSchema.safeParse(raw);
    if (!parsed.success) return [];
    const { command_uuid: messageId, state } = parsed.data;
    const afterResult = this.steers.get(messageId);
    if (afterResult === undefined || (state !== 'started' && state !== 'cancelled')) return [];
    this.steers.delete(messageId);
    if (state === 'cancelled') return [{ kind: 'steer_result', messageId, outcome: 'failed' }];
    if (!afterResult) return [{ kind: 'steer_result', messageId, outcome: 'active_turn' }];
    this.awaitingSubmit.add(messageId);
    return [];
  }

  // Un directo que abre turno propio tras el `result` se envia de verdad cuando llega `system/status requesting` con
  // su uuid en `user_message_uuids`. Si su hook UserPromptSubmit se cancela, el CLI no lo envia y lo dice con
  // `system/informational` y `prompt_submit_outcome {prompt_kept:false}` sin uuid: se atribuye al directo que esperaba
  // envio; sin ninguno, error visible (medido en 2.1.319). null = la linea no es de esto.
  private normalizePromptSubmit(raw: unknown): MageEvent[] | null {
    const line = raw as { type?: unknown; subtype?: unknown; user_message_uuids?: unknown; prompt_submit_outcome?: { prompt_kept?: unknown } } | null;
    if (line?.type !== 'system') return null;
    if (line.subtype === 'status' && Array.isArray(line.user_message_uuids)) {
      const submitted = line.user_message_uuids.filter((id): id is string => typeof id === 'string' && this.awaitingSubmit.delete(id));
      const steers = submitted.map((messageId): MageEvent => ({ kind: 'steer_result', messageId, outcome: 'new_turn' }));
      return [...steers, ...normalizeRawEvent(raw)];
    }
    if (line.subtype !== 'informational' || line.prompt_submit_outcome?.prompt_kept !== false) return null;
    const notSubmitted = localized('i5.chat.promptNotSubmitted');
    const [messageId] = this.awaitingSubmit;
    if (messageId === undefined) return [{ kind: 'error', localized: notSubmitted }];
    this.awaitingSubmit.delete(messageId);
    return [{ kind: 'steer_result', messageId, outcome: 'failed', localized: notSubmitted }];
  }

  // Cierre de turno: los directos sin `started` pasan a «tras result». Salvaguarda: uno que ya lo estaba y ve otro
  // `result` sin `started` (o con `started` y sin `status`) se da por turno propio (inferido), para que la cola no
  // espere una señal que no llega.
  private afterResult(): MageEvent[] {
    const inferred: MageEvent[] = [];
    for (const messageId of this.awaitingSubmit) inferred.push({ kind: 'steer_result', messageId, outcome: 'new_turn', inferred: true });
    this.awaitingSubmit.clear();
    for (const [messageId, afterResult] of this.steers) {
      if (!afterResult) {
        this.steers.set(messageId, true);
        continue;
      }
      this.steers.delete(messageId);
      inferred.push({ kind: 'steer_result', messageId, outcome: 'new_turn', inferred: true });
    }
    return inferred;
  }

  private normalizeElicitation(raw: unknown): MageEvent[] | null {
    const { request_id: requestId, request } = (raw ?? {}) as { request_id?: unknown; request?: Record<string, unknown> };
    if ((raw as { type?: unknown })?.type !== 'control_request' || request?.subtype !== 'elicitation' || typeof requestId !== 'string') return null;
    const server = typeof request.mcp_server_name === 'string' ? request.mcp_server_name : 'MCP';
    const parsed = parseElicitationRequest(requestId, server, {
      mode: request.mode, message: request.message, url: request.url, elicitationId: request.elicitation_id, requestedSchema: request.requested_schema,
    });
    if (parsed !== null) return [{ kind: 'elicitation_request', request: parsed }];
    this.outgoing.push({ type: 'control_response', response: { subtype: 'success', request_id: requestId, response: { action: 'cancel' } } });
    return [{ kind: 'notice', localized: localized('events.mcp.elicitationUnsupported', { server }) }];
  }
}

function requireUuid(value: string): string {
  if (!isUuid(value)) throw new Error(`Se esperaba un UUID: ${JSON.stringify(value)}`);
  return value;
}

// Checkpoints de ficheros: sin esta variable `rewind_files` contesta «File rewinding is not enabled.» (medido en
// 2.1.311). Las copias van al `file-history/` del config dir de la cuenta y no cubren lo escrito con Bash. Va despues
// del saneado del entorno.
const FILE_CHECKPOINTING_ENV = 'CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING';

// Argumentos de sesion. Divergir (medido en 2.1.311) es `--resume <origen> --resume-session-at <at> --fork-session
// --session-id <nuevo>` y el original no cambia; fork y resume son excluyentes.
function sessionArgsOf(params: LaunchParams): string[] {
  const fork = params.forkFrom;
  if (fork === undefined) return params.resume === true ? ['--resume', params.sessionId] : ['--session-id', params.sessionId];
  if (params.resume === true) throw new Error(`forkFrom y resume son excluyentes: sessionId=${JSON.stringify(params.sessionId)}`);
  return [
    '--resume', requireUuid(fork.sessionId),
    '--resume-session-at', requireUuid(fork.atUuid),
    '--fork-session',
    '--session-id', requireUuid(params.sessionId),
  ];
}

// Variable con la que el CLI autentica por clave de API (medido en 2.1.285: con un config dir vacio, `claude auth
// status` da `authMethod: "api_key"`).
const ANTHROPIC_API_KEY_ENV = 'ANTHROPIC_API_KEY';

// Centavos enteros a dolares con 2 decimales (500 -> "5.00"), solo para el argumento del CLI. División entera y resto:
// `(cents/100).toFixed(2)` arrastra el error de coma flotante.
function centsToUsd(cents: number): string {
  const whole = Math.trunc(cents / 100);
  const fraction = Math.abs(cents % 100);
  return `${whole}.${fraction.toString().padStart(2, '0')}`;
}
