import type { BackgroundTaskInfo, MageEvent, PermissionReason, ToolFileInfo, ToolUse } from '@shared/events';
import type { UsageWindowInfo } from '@shared/usage';
import { localized } from '@shared/i18n/localizedText';
// Se reutiliza el conversor de fechas del panel de Uso, el unico que distingue epoch en segundos de epoch en ms: el
// `resetsAt` del stream viene en segundos.
import { parseEpochMs } from '../usage/schemas';
import { parseMicroUsd } from '../usage/apiUsage';
import { countOrNull, parseSubagentRunInfo } from '@shared/subagentRun';
import {
  CanUseToolSchema,
  CancelSchema,
  CompactBoundarySchema,
  ContextUsageSchema,
  ConversationResetSchema,
  HookCallbackSchema,
  InitializeResponseSchema,
  InitSchema,
  LocalCommandRunSchema,
  RateLimitEventSchema,
  ResultSchema,
  SessionStateSchema,
  BackgroundTasksChangedSchema,
  ToolResultBlockSchema,
  ToolResultUserSchema,
  type CanUseToolEvent,
} from './schemas';

// Normaliza una linea cruda del stdout del CLI (ya parseada) a eventos de Mage. Devuelve [] para un tipo que no
// interesa (hay muchos subtypes de `system` ignorados) y lanza si un mensaje reconocido llega con forma invalida
// (AgentSession lo convierte en un evento `error` sin matar el proceso).
export function normalizeRawEvent(raw: unknown): MageEvent[] {
  if (!isRecord(raw) || typeof raw.type !== 'string') return [];
  switch (raw.type) {
    case 'system':
      return normalizeSystem(raw);
    case 'stream_event':
      return normalizeStreamDelta(raw);
    case 'assistant':
      return normalizeAssistant(raw);
    case 'user':
      return normalizeUserToolResults(raw);
    case 'control_request':
      return normalizeControlRequest(raw);
    case 'control_cancel_request':
      return [{ kind: 'permission_cancelled', requestId: CancelSchema.parse(raw).request_id }];
    case 'control_response':
      return normalizeControlResponse(raw);
    // Forma medida en `normalizeRateLimitEvent`.
    case 'rate_limit_event':
      return normalizeRateLimitEvent(raw);
    case 'result':
      return normalizeResult(raw);
    case 'conversation_reset':
      return [{ kind: 'conversation_reset', newSessionId: ConversationResetSchema.parse(raw).new_conversation_id }];
    default:
      return [];
  }
}

// Nombres de herramientas de lo que venga en `tools`: en Claude Code es un array de strings (medido); en `agy` no
// esta medido, asi que tambien se acepta `{ name }` y se descarta lo que no encaje. Se resuelve aqui y no en el
// esquema porque una lista rara debe degradar un panel y no tumbar el arranque.
export function toolNames(tools: readonly unknown[] | undefined): readonly string[] {
  if (tools === undefined) return [];
  return tools
    .map((tool) => {
      if (typeof tool === 'string') return tool;
      if (typeof tool === 'object' && tool !== null && 'name' in tool) {
        const { name } = tool as { name: unknown };
        return typeof name === 'string' ? name : null;
      }
      return null;
    })
    .filter((name): name is string => name !== null && name.length > 0);
}

// Texto de un error de plugin. La forma no esta medida (sin errores no llega el campo): se usa lo que parezca un
// mensaje y, si no hay, el elemento entero en JSON, recortado.
const MAX_PLUGIN_ERROR_CHARS = 200;
function pluginErrorText(error: unknown): string {
  if (typeof error === 'string') return error;
  if (isRecord(error)) {
    const message = [error.message, error.error, error.plugin].find((value): value is string => typeof value === 'string');
    if (message !== undefined) return message;
  }
  return JSON.stringify(error).slice(0, MAX_PLUGIN_ERROR_CHARS);
}

function normalizeSystem(raw: Record<string, unknown>): MageEvent[] {
  if (raw.subtype === 'init') {
    const init = InitSchema.parse(raw);
    const events: MageEvent[] = [
      {
        kind: 'session_init',
        sessionId: init.session_id,
        model: init.model,
        tools: toolNames(init.tools),
        // Ausentes dan colecciones vacias, nunca undefined: el consumidor no distingue «no lo reporto» de «no hay».
        mcpServers: init.mcp_servers ?? [],
        slashCommands: init.slash_commands ?? [],
        skills: init.skills ?? [],
        plugins: (init.plugins ?? []).map((plugin) => ({ name: plugin.name, source: plugin.source ?? null })),
        pluginErrors: (init.plugin_errors ?? []).map(pluginErrorText),
      },
    ];
    // El modo con el que arranco la sesion: la pestaña enseña el del CLI, no uno supuesto.
    if (init.permissionMode !== undefined && init.permissionMode.length > 0) events.push({ kind: 'permission_mode', mode: init.permissionMode });
    return events;
  }
  if (raw.subtype === 'session_state_changed') {
    return [{ kind: 'session_state', state: SessionStateSchema.parse(raw).state }];
  }
  if (raw.subtype === 'compact_boundary') {
    // Compactacion: trigger 'manual' o 'auto' con valor por defecto (mensaje laxo, render best-effort).
    const parsed = CompactBoundarySchema.parse(raw);
    return [{ kind: 'compacted', trigger: parsed.compact_metadata?.trigger ?? 'manual' }];
  }
  if (raw.subtype === 'status') return normalizeStatus(raw);
  if (raw.subtype === 'task_progress' || raw.subtype === 'task_notification') return normalizeTaskUpdate(raw);
  if (raw.subtype === 'background_tasks_changed') return [{ kind: 'background_tasks', tasks: backgroundTasksOf(raw) }];
  return [];
}

// Subagente = `task_type: 'local_agent'` o con `subagent_type` (medido en 2.1.319): esos van al dock de agentes.
const AGENT_TASK_TYPE = 'local_agent';

function backgroundTasksOf(raw: Record<string, unknown>): readonly BackgroundTaskInfo[] {
  const tasks: BackgroundTaskInfo[] = [];
  for (const entry of BackgroundTasksChangedSchema.parse(raw).tasks) {
    if (entry === null || entry.task_type === AGENT_TASK_TYPE || entry.subagent_type !== undefined) continue;
    tasks.push({ taskId: entry.task_id, type: entry.task_type, description: entry.description });
  }
  return tasks;
}

function normalizeStatus(raw: Record<string, unknown>): MageEvent[] {
  const events: MageEvent[] = [];
  // Modo de permiso: el CLI emite system/status con permissionMode ante cualquier cambio.
  if (typeof raw.permissionMode === 'string') events.push({ kind: 'permission_mode', mode: raw.permissionMode });
  if (raw.status === 'requesting') events.push({ kind: 'request_started' });
  return events;
}

// `system/task_progress` y `system/task_notification` de un subagente en segundo plano (medido en 2.1.284). Sin
// `tool_use_id` no hay bloque al que atribuirlo: se ignora.
function normalizeTaskUpdate(raw: Record<string, unknown>): MageEvent[] {
  const toolUseId = typeof raw.tool_use_id === 'string' && raw.tool_use_id.length > 0 ? raw.tool_use_id : null;
  if (toolUseId === null) return [];
  const status = raw.subtype === 'task_progress' ? 'running' : typeof raw.status === 'string' ? raw.status : 'completed';
  const usage = isRecord(raw.usage) ? raw.usage : {};
  return [
    {
      kind: 'subagent_update',
      toolUseId,
      status,
      tokens: countOrNull(usage.total_tokens),
      toolUses: countOrNull(usage.tool_uses),
      durationMs: countOrNull(usage.duration_ms),
    },
  ];
}

// control_response: la respuesta del CLI a un control_request de Mage. No lleva el subtype de la peticion (solo
// `request_id`), asi que se discrimina por forma: con el desglose de contexto es la de `get_context_usage`. Las demas
// (set_model, interrupt…) no producen evento: su efecto se ve en otros mensajes. Un error del CLI se propaga.
function normalizeControlResponse(raw: Record<string, unknown>): MageEvent[] {
  const response = raw.response;
  if (!isRecord(response)) return [];
  if (response.subtype === 'error') {
    const detail = typeof response.error === 'string' ? response.error : JSON.stringify(response.error);
    // Se propaga con el request_id: AgentSession, que sabe que peticiones son suyas, decide si el usuario debe verlo.
    const requestId = typeof response.request_id === 'string' ? response.request_id : '';
    return [{ kind: 'control_error', requestId, message: detail }];
  }
  const payload = response.response;
  if (!isRecord(payload)) return [];
  // Respuesta al `initialize`: se reconoce por traer el catalogo de comandos, con descripcion (el system/init solo da
  // los nombres). El `control_response` de exito no trae el `subtype`, asi que el despacho es por forma (contexto:
  // `categories` y `totalTokens`): una tercera peticion propia con forma parecida obligaria a llevar un
  // `Map<requestId, subtype>` en AgentSession en lugar del `Set` actual.
  if (Array.isArray(payload.commands)) {
    const parsed = InitializeResponseSchema.parse(payload);
    const commands = parsed.commands.map((command) => ({
      name: command.name,
      description: command.description ?? '',
      argumentHint: command.argumentHint ?? null,
      aliases: command.aliases ?? [],
    }));
    const subagents = parsed.agents.map((agent) => ({
      name: agent.name,
      description: agent.description ?? '',
      model: agent.model ?? null,
    }));
    // Dos eventos y no uno ampliado: `commands_available` conserva su forma y su reducer.
    const events: MageEvent[] = [];
    if (commands.length > 0) events.push({ kind: 'commands_available', commands });
    if (subagents.length > 0) events.push({ kind: 'subagents_available', subagents });
    const models = parsed.models.map((model) => ({ id: model.value, label: model.displayName ?? model.value }));
    if (models.length > 0) events.push({ kind: 'models_available', models });
    // Modo real de la sesion antes del primer turno: una conversacion nueva se lanza sin `--permission-mode` y adopta
    // el de la cuenta.
    const mode = parsed.current_permission_mode;
    if (mode !== undefined && mode.length > 0) events.push({ kind: 'permission_mode', mode });
    return events;
  }
  if (!Array.isArray(payload.categories) || typeof payload.totalTokens !== 'number') return [];
  const usage = ContextUsageSchema.parse(payload);
  return [
    {
      kind: 'context_usage',
      usage: {
        totalTokens: usage.totalTokens,
        maxTokens: usage.maxTokens,
        percentage: usage.percentage,
        ...(usage.autocompactSource === undefined ? {} : { autocompactSource: usage.autocompactSource }),
        ...(usage.model === undefined ? {} : { model: usage.model }),
        categories: usage.categories.map((category) => ({
          name: category.name,
          tokens: category.tokens,
          isDeferred: category.isDeferred ?? false,
        })),
      },
    },
  ];
}

// Deltas de contenido: texto del asistente y texto del pensamiento, dos eventos porque se pintan en sitios distintos.
// El resto (json del input de una tool, firmas) se ignora; los stream_event son muy variables, asi que se extrae a la
// defensiva. El campo del delta de pensamiento se lee tolerante (`thinking` o `text`, lo que venga como string): su
// forma no esta medida y con otro nombre no se emite nada, nunca se inventa texto.
function normalizeStreamDelta(raw: Record<string, unknown>): MageEvent[] {
  const event = raw.event;
  if (!isRecord(event) || event.type !== 'content_block_delta') return [];
  const delta = event.delta;
  if (!isRecord(delta)) return [];
  if (delta.type === 'text_delta' && typeof delta.text === 'string') {
    return [{ kind: 'stream_delta', text: delta.text }];
  }
  if (delta.type === 'thinking_delta') {
    const text = typeof delta.thinking === 'string' ? delta.thinking : typeof delta.text === 'string' ? delta.text : null;
    return text === null ? [] : [{ kind: 'thinking_delta', text }];
  }
  return [];
}

const MEDIA_REMOVED = 'media_removed';

// Un mensaje assistant trae su texto completo y 0..n bloques tool_use. El texto se emite como `assistant_text`, que el
// reducer del chat ignora a proposito (con `--include-partial-messages` ya se pinto por deltas y se duplicaria); existe
// para las reglas de notificacion por regex, que necesitan el mensaje entero.
function normalizeAssistant(raw: Record<string, unknown>): MageEvent[] {
  const message = raw.message;
  if (!isRecord(message) || !Array.isArray(message.content)) return [];
  // Limite de uso (medido en una transcripcion real): un `assistant` con `error: "rate_limit"` y `apiErrorStatus: 429`
  // y el texto ya redactado. No es texto del modelo: es un aviso y va al hilo como linea de sistema.
  if (raw.error === 'rate_limit') {
    return [{ kind: 'rate_limit', summary: assistantTextOf(message.content), resetsAtMs: null }];
  }
  // Error de la API (medido en 2.1.314 y 2.1.318 con un 401): `assistant` sintético con `is_api_error_message: true` y
  // el texto del error; el `result` posterior dice `subtype: "success"` con `is_error: true`. Salvo `api_error:
  // "media_removed"` (un documento que la API no proceso, medido): el CLI lo quita y el turno sigue, asi que es un
  // aviso y no un bloque rojo.
  if (raw.is_api_error_message === true && raw.api_error === MEDIA_REMOVED) {
    return [{ kind: 'notice', localized: localized('events.cli.mediaRemoved') }];
  }
  if (raw.is_api_error_message === true) {
    return [{ kind: 'error', localized: localized('events.cli.apiError', { detail: assistantTextOf(message.content) }) }];
  }
  const events: MageEvent[] = [];
  const text = assistantTextOf(message.content);
  if (text.length > 0) events.push({ kind: 'assistant_text', text });
  const local = localCommandOutput(raw, message, text);
  if (local !== null) events.push(local);
  const parent = typeof raw.parent_tool_use_id === 'string' && raw.parent_tool_use_id.length > 0 ? raw.parent_tool_use_id : null;
  for (const block of message.content) {
    const tool = toToolUse(block, parent);
    if (tool !== null) events.push({ kind: 'tool_use', tool });
  }
  return events;
}

// Comando local: `local_command_run` es la marca medida y `model: "<synthetic>"` el respaldo, con `command: null`,
// para un sintetico que no sea comando. Se emite ademas de `assistant_text`, que las reglas de notificacion siguen necesitando.
const SYNTHETIC_MODEL = '<synthetic>';

function localCommandOutput(raw: Record<string, unknown>, message: Record<string, unknown>, text: string): MageEvent | null {
  if (isRecord(raw.local_command_run)) {
    const run = LocalCommandRunSchema.parse(raw.local_command_run);
    return { kind: 'local_command_output', command: run.command.length > 0 ? run.command : null, args: run.args, text };
  }
  if (message.model !== SYNTHETIC_MODEL || text.length === 0) return null;
  return { kind: 'local_command_output', command: null, args: '', text };
}

// Concatena los bloques `text` de un mensaje del asistente (se ignoran `thinking` y `tool_use`).
function assistantTextOf(content: readonly unknown[]): string {
  return content
    .filter((block): block is { type: string; text: string } => isRecord(block) && block.type === 'text' && typeof block.text === 'string')
    .map((block) => block.text)
    .join('');
}

// Un mensaje `user` de stdout puede ser el eco de uno o varios tool_result o un user normal. Solo interesan los
// tool_result y su content es variable, asi que cada bloque se filtra a la defensiva. `durationMs` lo rellena AgentSession.
function normalizeUserToolResults(raw: Record<string, unknown>): MageEvent[] {
  // safeParse: un `user` es render best-effort y si no encaja se ignora; solo se lanza con los mensajes de los que
  // depende Mage (permisos, result).
  const parsed = ToolResultUserSchema.safeParse(raw);
  if (!parsed.success) return [];
  const content = parsed.data.message.content;
  if (!Array.isArray(content)) return []; // user normal (content string): nada que pintar
  // El `tool_use_result` estructurado es hermano del message y se cuelga de cada bloque `tool_result`: solo es correcto
  // si un mensaje trae como mucho un `tool_result`. Medido el 2026-09-16 sobre 486 transcripciones reales (20.382
  // mensajes con `tool_result`, ninguno con mas de uno): este CLI reparte las tools en mensajes distintos. El dia que
  // cambie hay que emparejar por `tool_use_id`.
  const file = extractFileInfo(raw);
  const subagent = parseSubagentRunInfo(raw.tool_use_result);
  const events: MageEvent[] = [];
  for (const block of content) {
    const result = ToolResultBlockSchema.safeParse(block);
    if (!result.success) continue;
    const { tool_use_id, content: blockContent, is_error } = result.data;
    events.push({
      kind: 'tool_result',
      result: {
        toolUseId: tool_use_id,
        isError: is_error ?? false,
        output: flattenToolContent(blockContent),
        durationMs: null,
        ...(file === undefined ? {} : { file }),
        ...(subagent === null ? {} : { subagent }),
      },
    });
  }
  return events;
}

// Extrae la info del archivo del `tool_use_result` (best-effort; el campo es z.unknown en el
// protocolo). Write trae `content`; Edit trae `structuredPatch`. Sin filePath -> undefined.
function extractFileInfo(raw: Record<string, unknown>): ToolFileInfo | undefined {
  const tur = raw.tool_use_result;
  if (!isRecord(tur)) return undefined;
  // La ruta puede venir en la raiz (Write y Edit) o dentro de `file` (Read). Del `file` anidado solo se toma la
  // ruta: su `content` ya viene en la salida de la tool y se pintaria dos veces.
  const path = filePathOf(tur);
  if (path === null) return undefined;
  return {
    path,
    content: typeof tur.content === 'string' ? tur.content : null,
    structuredPatch: tur.structuredPatch ?? null,
  };
}


// Ruta del fichero afectado, mirando primero la raiz y luego el `file` anidado. null si no hay ninguna.
function filePathOf(tur: Record<string, unknown>): string | null {
  if (typeof tur.filePath === 'string') return tur.filePath;
  const nested = tur.file;
  if (isRecord(nested) && typeof nested.filePath === 'string') return nested.filePath;
  return null;
}

// Aplana el `content` de un tool_result a texto: un array une los bloques de texto y marca imagenes y otros como [imagen] y [contenido].
function flattenToolContent(content: string | unknown[]): string {
  if (typeof content === 'string') return content;
  return content
    .map((block) => {
      if (!isRecord(block)) return '';
      if (block.type === 'text' && typeof block.text === 'string') return block.text;
      if (block.type === 'image') return '[imagen]';
      return '[contenido]';
    })
    .join('');
}

function normalizeControlRequest(raw: Record<string, unknown>): MageEvent[] {
  const request = raw.request;
  if (!isRecord(request)) return [];
  // hook_callback: solo llega si Mage registro hooks en el `initialize`; el CLI espera respuesta.
  if (request.subtype === 'hook_callback') return [toHookFired(raw)];
  // Del resto solo can_use_tool nos concierne (la elicitation de MCP la traduce `ClaudeAdapter`, que necesita responder al CLI).
  if (request.subtype !== 'can_use_tool') return [];
  const parsed = CanUseToolSchema.parse(raw);
  return [
    {
      kind: 'permission_request',
      request: {
        requestId: parsed.request_id,
        toolUseId: parsed.request.tool_use_id,
        toolName: parsed.request.tool_name,
        input: parsed.request.input,
        description: parsed.request.description ?? null,
        // La mayoria de las tools no traen estos campos: su ausencia significa «permiso normal», no «dato desconocido».
        requiresUserInteraction: parsed.request.requires_user_interaction ?? false,
        displayName: parsed.request.display_name ?? null,
        ...permissionReasonOf(parsed.request),
      },
    },
  ];
}

// El motivo del CLI, solo si dice al menos su tipo.
function permissionReasonOf(request: CanUseToolEvent['request']): { readonly reason?: PermissionReason } {
  const type = request.decision_reason_type;
  if (type === undefined) return {};
  const { decision_reason_rule_source: ruleSource, decision_reason: text } = request;
  return { reason: { type, ...(ruleSource === undefined ? {} : { ruleSource }), ...(text === undefined ? {} : { text }) } };
}

// Traduce un hook_callback a evento de seguimiento. `detail` recoge el dato util (mensaje de la Notification, tool);
// el resto del input no se propaga: puede traer rutas y el ultimo mensaje del modelo y esto es telemetria.
function toHookFired(raw: Record<string, unknown>): MageEvent {
  const parsed = HookCallbackSchema.parse(raw);
  const { input } = parsed.request;
  return {
    kind: 'hook_fired',
    requestId: parsed.request_id,
    event: input.hook_event_name,
    detail: input.message ?? input.tool_name ?? null,
  };
}

// `rate_limit_event` del stream (medido en 2.1.270). Payload: `{status, resetsAt, rateLimitType, overageStatus,
// isUsingOverage, unifiedWindows: {five_hour: {utilization, resetsAt}, seven_day: {…}}}`. `utilization` no esta en la
// raiz sino en `unifiedWindows`, es una fraccion (0,36, no 36) y `resetsAt` va en segundos. Emite la foto de consumo
// (`usage_limits`, cada turno) y, solo si el CLI rechazo el turno, el aviso (`rate_limit`): con `status: "allowed"`
// encenderia el banner de «limite alcanzado» en cada turno.
function normalizeRateLimitEvent(raw: Record<string, unknown>): MageEvent[] {
  const info = RateLimitEventSchema.safeParse(raw).data?.rate_limit_info;
  const events: MageEvent[] = [];

  const fiveHour = toStreamWindow(info?.unifiedWindows?.five_hour);
  const sevenDay = toStreamWindow(info?.unifiedWindows?.seven_day);
  if (fiveHour !== null || sevenDay !== null) events.push({ kind: 'usage_limits', fiveHour, sevenDay });

  // Si el CLI manda un texto es un mensaje para el usuario y no se reescribe; sin texto, un `rejected` basta.
  const candidates = [raw.message, raw.text, raw.summary, isRecord(raw.rate_limit) ? raw.rate_limit.message : undefined];
  const summary = candidates.find((value): value is string => typeof value === 'string' && value.trim().length > 0);
  const rejected = info?.status === 'rejected';
  if (summary !== undefined || rejected) {
    events.push({ kind: 'rate_limit', summary: summary ?? '', resetsAtMs: parseEpochMs(info?.resetsAt) });
  }
  return events;
}

// Una ventana del stream al tipo comun del panel de Uso. Una `utilization` fuera de 0..1 no es lo medido: se descarta
// la ventana entera en vez de inventar un porcentaje. Se redondea a entero, como el endpoint de uso.
function toStreamWindow(window: { utilization?: number | null; resetsAt?: number | null } | null | undefined): UsageWindowInfo | null {
  const fraction = window?.utilization;
  if (typeof fraction !== 'number' || !Number.isFinite(fraction) || fraction < 0 || fraction > 1) return null;
  return { utilization: Math.round(fraction * 100), resetsAt: parseEpochMs(window?.resetsAt) };
}

// TTL de la caché según el desglose de `cache_creation`: gana el de 1 h si hubo escritura con él.
const CACHE_TTL_1H_SECONDS = 3600;
const CACHE_TTL_5M_SECONDS = 300;

function cacheTtlSeconds(creation: { ephemeral_1h_input_tokens?: number; ephemeral_5m_input_tokens?: number } | undefined): number | null {
  if ((creation?.ephemeral_1h_input_tokens ?? 0) > 0) return CACHE_TTL_1H_SECONDS;
  if ((creation?.ephemeral_5m_input_tokens ?? 0) > 0) return CACHE_TTL_5M_SECONDS;
  return null;
}

// Una parada pedida por el usuario llega como `error_during_execution` con `is_error: true` y `terminal_reason`
// `aborted_*`, pero no es un fallo: se lee igual que en el resto de motores (`interrupted`, sin error).
const ABORTED_TERMINAL_REASON_PREFIX = 'aborted';
export const INTERRUPTED_SUBTYPE = 'interrupted';
export const EXECUTION_ERROR_SUBTYPE = 'error_during_execution';

function normalizeResult(raw: Record<string, unknown>): MageEvent[] {
  const parsed = ResultSchema.parse(raw);
  const aborted = parsed.terminal_reason?.startsWith(ABORTED_TERMINAL_REASON_PREFIX) === true;
  const isError = !aborted && (parsed.is_error ?? parsed.subtype !== 'success');
  const subtype = aborted ? INTERRUPTED_SUBTYPE : parsed.subtype;
  const origin = isRecord(raw.origin) && typeof raw.origin.kind === 'string' ? raw.origin.kind : undefined;
  const usage = parsed.usage;
  const costMicroUsd = parseMicroUsd(parsed.total_cost_usd);
  return [
    {
      kind: 'result',
      result: {
        isError,
        subtype,
        numTurns: parsed.num_turns ?? null,
        ...(usage === undefined ? {} : { usage: {
          inputTokens: usage.input_tokens,
          outputTokens: usage.output_tokens,
          cacheReadTokens: usage.cache_read_input_tokens ?? null,
          cacheCreationTokens: usage.cache_creation_input_tokens ?? null,
          cacheTtlSeconds: cacheTtlSeconds(usage.cache_creation),
          thinkingTokens: usage.output_tokens_details?.thinking_tokens ?? null,
          totalTokens: usage.input_tokens + usage.output_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
        } }),
        ...(costMicroUsd === null ? {} : { costMicroUsd }),
        ...(origin === undefined ? {} : { origin }),
        ...(parsed.session_id === undefined ? {} : { conversationId: parsed.session_id }),
      },
    },
  ];
}

// Extrae un ToolUse de un bloque de contenido, o null si no es un tool_use valido.
function toToolUse(block: unknown, parentToolUseId: string | null): ToolUse | null {
  if (!isRecord(block) || block.type !== 'tool_use') return null;
  if (typeof block.id !== 'string' || typeof block.name !== 'string') return null;
  const input = isRecord(block.input) ? block.input : {};
  return parentToolUseId === null
    ? { toolUseId: block.id, toolName: block.name, input }
    : { toolUseId: block.id, toolName: block.name, input, parentToolUseId };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
