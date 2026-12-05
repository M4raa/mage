import { z } from 'zod';
import type { ContextUsage, MageEvent, PermissionDecision, PermissionRequest, PermissionScope, ResultInfo, ToolResult, ToolUse, TurnUsage } from '@shared/events';
import { validateAgyCommand } from '@shared/agyRules';
import { localized } from '@shared/i18n/localizedText';
import type { ProviderModel } from '@shared/providers';
import { isRecord, type RpcId } from './jsonRpc';

// Traduccion PURA del protocolo ACP de `agy acp` (JSON-RPC 2.0, una linea por mensaje) al modelo de eventos de Mage.
// Esquemas PROPIOS y tolerantes (`.passthrough()`/`.catch()`): agy se auto-actualiza y el protocolo no es nuestro.
// Medido en agy 1.5.19 (protocolVersion 1); proyecciones redactadas de los mensajes en __fixtures__/acp/ y medicion
// reproducible en spike/agy-acp-spike.mjs. En 1.5.24 siguen igual `initialize` (protocolVersion 1), `session/new`, la
// peticion de permiso (solo `allow_once`/`reject_once`) y la forma de `tool_call`. Sin estado: el adapter guarda ids,
// cola y fase.

// Una `session/update` (`params.update`): lo unico que se exige es su discriminante.
export const AcpUpdateSchema = z.object({ sessionUpdate: z.string() }).passthrough();

const ChunkSchema = z.object({ content: z.object({ text: z.string().catch('') }).passthrough().catch({ text: '' }) }).passthrough();

const ToolCallSchema = z
  .object({
    toolCallId: z.string().catch(''),
    name: z.string().catch(''),
    kind: z.string().catch(''),
    title: z.string().catch(''),
    status: z.string().catch(''),
    args: z.record(z.string(), z.unknown()).catch({}),
    // El campo ESTANDAR de ACP; `args` es propio de agy (medido en 1.5.19 y 1.5.24 con los dos iguales).
    rawInput: z.record(z.string(), z.unknown()).catch({}),
    locations: z.array(z.unknown()).catch([]),
    content: z.array(z.unknown()).catch([]),
    rawOutput: z.unknown().optional(),
  })
  .passthrough();
type ToolCall = z.infer<typeof ToolCallSchema>;

const LocationSchema = z.object({ path: z.string().min(1) }).passthrough();
const DiffSchema = z
  .object({ type: z.literal('diff'), path: z.string(), newText: z.string().catch(''), oldText: z.string().optional().catch(undefined) })
  .passthrough();
const TextItemSchema = z.object({ type: z.literal('content'), content: z.object({ type: z.literal('text'), text: z.string() }).passthrough() }).passthrough();

const TokenCount = z.number().int().nonnegative().optional();
const PromptUsageSchema = z
  .object({ inputTokens: TokenCount, outputTokens: TokenCount, totalTokens: TokenCount, thoughtTokens: TokenCount, cachedReadTokens: TokenCount })
  .passthrough();
const PromptResponseSchema = z.object({ stopReason: z.string().catch('unknown'), usage: z.unknown().optional() }).passthrough();

const UsageUpdateSchema = z.object({ used: z.number().int().nonnegative(), size: z.number().int().positive() }).passthrough();
const ModeUpdateSchema = z.object({ currentModeId: z.string().min(1) }).passthrough();
const CommandListSchema = z.object({ availableCommands: z.array(z.unknown()) }).passthrough();
const CommandSchema = z
  .object({
    name: z.string().min(1),
    description: z.string().catch(''),
    input: z.object({ hint: z.string().optional().catch(undefined) }).passthrough().optional().catch(undefined),
  })
  .passthrough();
const OptionSchema = z.object({ optionId: z.string().min(1), kind: z.string() }).passthrough();

const ConfigOptionSchema = z.object({ id: z.string(), options: z.array(z.unknown()).catch([]) }).passthrough();
const ConfigValueSchema = z.object({ value: z.string().min(1) }).passthrough();
const SessionModelsSchema = z
  .object({ availableModels: z.array(z.unknown()).catch([]), currentModelId: z.string().min(1).optional().catch(undefined) })
  .passthrough();
const ModelEntrySchema = z.object({ modelId: z.string().min(1), name: z.string().min(1).optional().catch(undefined) }).passthrough();
export const THOUGHT_LEVEL_CONFIG = 'thought_level';

export const MAX_DESCRIBED_CHARS = 300;
const PERMISSION_ID_PREFIX = 'agy-';
const SESSION_ONLY: readonly PermissionScope[] = ['session'];
const SESSION_AND_ALWAYS: readonly PermissionScope[] = ['session', 'always'];
const NO_SCOPES: readonly PermissionScope[] = [];
const EXECUTE_KIND = 'execute';
const BASH_TOOL = 'Bash';
const ALLOW_ONCE = 'allow_once';
const REJECT_ONCE = 'reject_once';
const STOP_END_TURN = 'end_turn';
const STOP_CANCELLED = 'cancelled';

// El valor recibido para un mensaje de error: acotado, porque un `args` puede traer el contenido de un fichero (y una
// respuesta, el catalogo entero).
export function describeValue(value: unknown): string {
  return (JSON.stringify(value) ?? String(value)).slice(0, MAX_DESCRIBED_CHARS);
}

function nonEmpty(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

// --- Rutas y modos ---

// agy da la MISMA ruta de Windows en tres formas dentro de un `toolCallId` (`C:\x`, `C:/x` y `/C:/x`). Solo se toca el
// patron de unidad de Windows: una ruta POSIX se queda como esta.
const WINDOWS_DRIVE_PATH = /^\/?[A-Za-z]:[\\/]/;

export function normalizeAcpPath(path: string): string {
  if (!WINDOWS_DRIVE_PATH.test(path)) return path;
  return path.replace(/^\//, '').replace(/\//g, '\\');
}

// `bypassPermissions` no existe en ACP (medido: «Unknown mode») y Mage no lo ofrece en agy.
const ACP_MODE_BY_MAGE_MODE: ReadonlyMap<string, string> = new Map([
  ['default', 'default'],
  ['acceptEdits', 'accept-edits'],
  ['auto', 'auto'],
  ['plan', 'plan'],
]);
const MAGE_MODE_BY_ACP_MODE: ReadonlyMap<string, string> = new Map([...ACP_MODE_BY_MAGE_MODE].map(([mage, acp]) => [acp, mage]));

export function toAcpMode(mageMode: string): string {
  const acpMode = ACP_MODE_BY_MAGE_MODE.get(mageMode);
  if (acpMode === undefined) throw new Error(`agy no admite el modo de permisos ${JSON.stringify(mageMode)}`);
  return acpMode;
}

// Un modo que Mage no conoce se deja tal cual: es un dato de agy, no un error.
export function fromAcpMode(acpMode: string): string {
  return MAGE_MODE_BY_ACP_MODE.get(acpMode) ?? acpMode;
}

// --- Herramientas ---

function parseToolCall(raw: unknown): ToolCall {
  const parsed = ToolCallSchema.safeParse(raw);
  if (!parsed.success || parsed.data.toolCallId.length === 0) throw new Error(`ACP: tool_call sin toolCallId: ${describeValue(raw)}`);
  return parsed.data;
}

function diffsOf(call: ToolCall): z.infer<typeof DiffSchema>[] {
  return call.content.flatMap((item) => {
    const diff = DiffSchema.safeParse(item);
    return diff.success ? [diff.data] : [];
  });
}

function textsOf(call: ToolCall): string[] {
  return call.content.flatMap((item) => {
    const text = TextItemSchema.safeParse(item);
    return text.success ? [text.data.content.text] : [];
  });
}

function pathOf(call: ToolCall): string | null {
  const location = LocationSchema.safeParse(call.locations[0]);
  const found = nonEmpty(call.args.Path) ?? (location.success ? location.data.path : null) ?? diffsOf(call)[0]?.path ?? null;
  return found === null ? null : normalizeAcpPath(found);
}

type MappedTool = Pick<ToolUse, 'toolName' | 'input'>;

// El comando sale de `args` (agy) o de `rawInput` (ACP), nunca del `title`: un titulo generico («Run command») haria
// que dos comandos distintos compartieran la clave de «esta sesion».
function bashOf(call: ToolCall): MappedTool | null {
  const command = nonEmpty(call.args.CommandLine) ?? nonEmpty(call.rawInput.CommandLine) ?? nonEmpty(call.rawInput.command);
  if (command === null) return null;
  const description = nonEmpty(call.args.toolSummary);
  return { toolName: BASH_TOOL, input: { command, ...(description === null ? {} : { description }) } };
}

// Un diff con `oldText` es una edicion; sin el (la peticion de permiso no lo trae) es una escritura con el texto nuevo.
function editOf(call: ToolCall): MappedTool | null {
  const filePath = pathOf(call);
  if (filePath === null) return null;
  const diff = diffsOf(call)[0];
  if (diff?.oldText !== undefined) return { toolName: 'Edit', input: { file_path: filePath, old_string: diff.oldText, new_string: diff.newText } };
  const content = nonEmpty(call.args.Content) ?? diff?.newText ?? null;
  return { toolName: 'Write', input: { file_path: filePath, ...(content === null ? {} : { content }) } };
}

function readOf(call: ToolCall): MappedTool | null {
  const filePath = pathOf(call);
  return filePath === null ? null : { toolName: 'Read', input: { file_path: filePath } };
}

// La herramienta de agy se pinta como la de Claude segun su `kind`, para que la tarjeta de comando y el diff del
// renderer funcionen sin tocarlo. Cualquier otro `kind` (o uno al que le falten datos) conserva su nombre y `args`.
function mappedTool(call: ToolCall): MappedTool {
  return knownTool(call) ?? { toolName: nonEmpty(call.name) ?? nonEmpty(call.kind) ?? 'tool', input: call.args };
}

function knownTool(call: ToolCall): MappedTool | null {
  switch (call.kind) {
    case EXECUTE_KIND:
      return bashOf(call);
    case 'edit':
      return editOf(call);
    case 'read':
      return readOf(call);
    default:
      return null;
  }
}

export function toolFromAcp(toolCall: unknown): ToolUse {
  const call = parseToolCall(toolCall);
  return { toolUseId: call.toolCallId, ...mappedTool(call) };
}

function diffSummary(diff: z.infer<typeof DiffSchema>): string {
  const lines = (text: string): number => (text.length === 0 ? 0 : text.split('\n').length - (text.endsWith('\n') ? 1 : 0));
  return `${normalizeAcpPath(diff.path)}: ${lines(diff.oldText ?? '')} líneas → ${lines(diff.newText)} líneas`;
}

// Salida de una herramienta: el `rawOutput` de agy (texto, o un objeto con `output`); si no, el texto de `content[]`; si
// no, un resumen de sus diffs.
function outputOf(call: ToolCall): string {
  const raw = call.rawOutput;
  if (typeof raw === 'string' && raw.length > 0) return raw;
  if (isRecord(raw) && typeof raw.output === 'string') return raw.output;
  const texts = textsOf(call);
  if (texts.length > 0) return texts.join('\n');
  return diffsOf(call).map(diffSummary).join('\n');
}

function toolResultEvent(call: ToolCall, isError: boolean): MageEvent {
  const result: ToolResult = { toolUseId: call.toolCallId, isError, output: outputOf(call), durationMs: null };
  return { kind: 'tool_result', result };
}

// `pending`/`in_progress` no dicen nada (el permiso llega aparte, como peticion).
function toolCallUpdate(update: unknown): MageEvent[] {
  const call = parseToolCall(update);
  if (call.status === 'completed') return [toolResultEvent(call, false)];
  return call.status === 'failed' ? [toolResultEvent(call, true)] : [];
}

// --- Permisos ---

// Peticion `session/request_permission` (el `id` llega como CADENA y se contesta con el mismo valor) -> tarjeta de Mage.
// ACP solo ofrece «esta vez»: «esta sesion» y «siempre» los aplica el adapter, por comando EXACTO. «Siempre» solo para
// un `Bash` cuya linea vale como regla de los «Comandos de agy» (la regla es la linea, que se enseña en el aviso); el de
// una herramienta MCP lo añade el adapter, que es quien conoce los servidores de la sesion. Un
// `execute` sin comando no tiene clave exacta: no ofrece «esta sesion» (abriria paso a cualquier comando).
export function permissionRequestOf(rawId: RpcId, params: unknown): PermissionRequest {
  if (!isRecord(params)) throw new Error(`ACP: session/request_permission sin params: ${describeValue(params)}`);
  const call = parseToolCall(params.toolCall);
  const tool = { toolUseId: call.toolCallId, ...mappedTool(call) };
  const rule = alwaysRuleOf(tool);
  return {
    requestId: `${PERMISSION_ID_PREFIX}${rawId}`,
    toolUseId: tool.toolUseId,
    toolName: tool.toolName,
    input: tool.input,
    description: nonEmpty(call.title),
    displayName: null,
    requiresUserInteraction: false,
    allowScopes: permissionScopesOf(call, tool, rule),
    ...(rule === null ? {} : { rule }),
  };
}

function permissionScopesOf(call: ToolCall, tool: MappedTool, rule: string | null): readonly PermissionScope[] {
  if (rule !== null) return SESSION_AND_ALWAYS;
  return call.kind === EXECUTE_KIND && tool.toolName !== BASH_TOOL ? NO_SCOPES : SESSION_ONLY;
}

// La linea exacta que «Siempre» guardaria en los «Comandos de agy», o null si la peticion no la admite.
function alwaysRuleOf(tool: MappedTool): string | null {
  if (tool.toolName !== BASH_TOOL || typeof tool.input.command !== 'string') return null;
  const checked = validateAgyCommand(tool.input.command);
  return checked.ok && checked.command === tool.input.command ? checked.command : null;
}

// Nombre con que agy pide permiso para una herramienta MCP (medido en 1.5.25: `mcp_<servidor>_<herramienta>`, `kind`
// `other`, y en `args` los argumentos de la herramienta más un `toolSummary`).
export function acpMcpToolName(server: string, tool: string): string {
  return `mcp_${server}_${tool}`;
}

// Servidor y herramienta de ese nombre, solo entre los servidores de la sesión: un servidor con `_` lo hace ambiguo
// (`mcp_a_b_c` con `a` y `a_b`), y entonces no se decide (null), como con un servidor que no es de la sesión.
export function acpMcpToolOf(name: string, servers: readonly string[]): { readonly server: string; readonly tool: string } | null {
  const prefixOf = (server: string): string => acpMcpToolName(server, '');
  const matches = servers.filter((server) => name.length > prefixOf(server).length && name.startsWith(prefixOf(server)));
  const server = matches.length === 1 ? matches[0] : undefined;
  return server === undefined ? null : { server, tool: name.slice(prefixOf(server).length) };
}

export interface AcpPermissionOutcome {
  readonly outcome: { readonly outcome: 'selected'; readonly optionId: string };
}

// Decision de Mage -> `result` de la peticion. «Esta sesion» y «siempre» tambien son `allow_once` hacia agy: los
// aplica el adapter (y «siempre» lo guarda main en los «Comandos de agy»).
export function permissionOutcome(options: unknown, decision: PermissionDecision): AcpPermissionOutcome {
  const wanted = decision.behavior === 'allow' ? ALLOW_ONCE : REJECT_ONCE;
  const outcome = selectedOption(options, wanted);
  if (outcome === null) throw new Error(`ACP no ofrece la opcion ${wanted}; opciones recibidas: ${describeValue(options)}`);
  return outcome;
}

// Para contestar solo a lo ya permitido en la sesion: su `allow_once`, o null si agy no lo ofrece (entonces se pregunta).
export function allowOnceOutcome(options: unknown): AcpPermissionOutcome | null {
  return selectedOption(options, ALLOW_ONCE);
}

// Para rechazar una peticion que Mage no pudo traducir: su `reject_once`, o null si agy no lo ofrece.
export function rejectOnceOutcome(options: unknown): AcpPermissionOutcome | null {
  return selectedOption(options, REJECT_ONCE);
}

function selectedOption(options: unknown, wanted: string): AcpPermissionOutcome | null {
  const offered = Array.isArray(options) ? options : [];
  const option = offered.map((candidate) => OptionSchema.safeParse(candidate)).find((parsed) => parsed.success && parsed.data.kind === wanted);
  return option === undefined || !option.success ? null : { outcome: { outcome: 'selected', optionId: option.data.optionId } };
}

// --- Fin de turno y uso ---

// El uso de agy es POR TURNO (medido), no acumulado: se traduce tal cual, sin restar. Un contador ausente es null.
function turnUsageOf(raw: unknown): TurnUsage | null {
  if (raw === undefined || raw === null) return null;
  const parsed = PromptUsageSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`ACP: usage con tokens invalidos: ${describeValue(raw)}`);
  const { inputTokens, outputTokens, totalTokens, thoughtTokens, cachedReadTokens } = parsed.data;
  return {
    inputTokens: inputTokens ?? null,
    outputTokens: outputTokens ?? null,
    totalTokens: totalTokens ?? null,
    thinkingTokens: thoughtTokens ?? null,
    cacheReadTokens: cachedReadTokens ?? null,
  };
}

function subtypeOf(stopReason: string): string {
  if (stopReason === STOP_END_TURN) return 'success';
  return stopReason === STOP_CANCELLED ? 'interrupted' : stopReason;
}

// Respuesta de `session/prompt` -> eventos. `end_turn` es un exito y `cancelled` una interrupcion; cualquier otra razon
// (`max_tokens`, `refusal`…) es un error, con un aviso visible antes del `result`.
export function turnResultOf(response: unknown): MageEvent[] {
  const parsed = PromptResponseSchema.safeParse(response);
  if (!parsed.success) throw new Error(`ACP: respuesta de session/prompt invalida: ${describeValue(response)}`);
  const reason = parsed.data.stopReason;
  const usage = turnUsageOf(parsed.data.usage);
  const stopped = reason !== STOP_END_TURN && reason !== STOP_CANCELLED;
  const result: ResultInfo = { isError: stopped, subtype: subtypeOf(reason), numTurns: null, ...(usage === null ? {} : { usage }) };
  const notice: MageEvent[] = stopped ? [{ kind: 'error', localized: localized('events.agy.turnStopped', { reason }) }] : [];
  return [...notice, { kind: 'result', result }];
}

// `usage_update` es la OCUPACION del contexto tras la ultima llamada (no un acumulado). El `0` del principio del turno
// llega antes de llamar al modelo y no dice nada.
export function contextUsageOf(update: unknown): ContextUsage | null {
  const parsed = UsageUpdateSchema.safeParse(update);
  if (!parsed.success || parsed.data.used === 0) return null;
  const { used, size } = parsed.data;
  return { totalTokens: used, maxTokens: size, percentage: Math.min(100, (used / size) * 100), categories: [] };
}

// --- Apertura de sesion y opciones ---

// Niveles de `thought_level` que ofrece el modelo actual, de los `configOptions` de `session/new`/`load` o de un
// `config_option_update` (con Flash no aparece `xhigh`, medido). null si agy no los da.
export function thoughtLevelsOf(configOptions: unknown): string[] | null {
  if (!Array.isArray(configOptions)) return null;
  const option = configOptions.map((raw) => ConfigOptionSchema.safeParse(raw)).find((parsed) => parsed.success && parsed.data.id === THOUGHT_LEVEL_CONFIG);
  if (option === undefined || !option.success) return null;
  return option.data.options.flatMap((raw) => {
    const value = ConfigValueSchema.safeParse(raw);
    return value.success ? [value.data.value] : [];
  });
}

export interface AcpSessionSetup {
  readonly models: ProviderModel[];
  readonly currentModelId: string | null;
  readonly thoughtLevels: string[] | null;
  // Los modos que ofrece agy (`modes.availableModes`), con los ids de Mage y en su orden; null = no los dijo.
  readonly permissionModes: string[] | null;
}

const ModesSchema = z.object({ availableModes: z.array(z.unknown()) }).passthrough();
const ModeEntrySchema = z.object({ id: z.string().min(1) }).passthrough();

// Solo los que Mage sabe mandar (`toAcpMode`): uno nuevo de agy se descarta en vez de ofrecer algo que no se puede elegir.
function permissionModesOf(raw: unknown): string[] | null {
  const parsed = ModesSchema.safeParse(raw);
  if (!parsed.success) return null;
  return parsed.data.availableModes.flatMap((entry) => {
    const mode = ModeEntrySchema.safeParse(entry);
    const mageMode = mode.success ? fromAcpMode(mode.data.id) : null;
    return mageMode !== null && ACP_MODE_BY_MAGE_MODE.has(mageMode) ? [mageMode] : [];
  });
}

// Lo que responden `session/new` y `session/load`: el catalogo de modelos (`{modelId, name}`, el id con sufijo de
// esfuerzo como en `agy models`), el modelo actual y los niveles de esfuerzo. Una entrada invalida se descarta.
export function sessionSetupOf(result: unknown): AcpSessionSetup {
  const record = isRecord(result) ? result : {};
  const parsed = SessionModelsSchema.safeParse(record.models);
  const entries = parsed.success ? parsed.data.availableModels : [];
  const models = entries.flatMap((raw) => {
    const entry = ModelEntrySchema.safeParse(raw);
    return entry.success ? [{ id: entry.data.modelId, label: entry.data.name ?? entry.data.modelId }] : [];
  });
  const currentModelId = parsed.success ? (parsed.data.currentModelId ?? null) : null;
  return { models, currentModelId, thoughtLevels: thoughtLevelsOf(record.configOptions), permissionModes: permissionModesOf(record.modes) };
}

// --- Actualizaciones de sesion ---

function chunkEvent(kind: 'stream_delta' | 'thinking_delta', update: unknown): MageEvent[] {
  const text = ChunkSchema.parse(update).content.text;
  return text.length > 0 ? [{ kind, text }] : [];
}

function contextUsageEvent(update: unknown): MageEvent[] {
  const usage = contextUsageOf(update);
  return usage === null ? [] : [{ kind: 'context_usage', usage }];
}

function modeEvent(update: unknown): MageEvent[] {
  const parsed = ModeUpdateSchema.safeParse(update);
  return parsed.success ? [{ kind: 'permission_mode', mode: fromAcpMode(parsed.data.currentModeId) }] : [];
}

// La forma de cada entrada no esta medida (la lista llega omitida en las evidencias): una entrada invalida se descarta.
// Llega varias veces por sesion; vale la ultima.
function commandsEvent(update: unknown): MageEvent[] {
  const list = CommandListSchema.safeParse(update);
  if (!list.success) return [];
  const commands = list.data.availableCommands.flatMap((raw) => {
    const command = CommandSchema.safeParse(raw);
    if (!command.success) return [];
    return [{ name: command.data.name, description: command.data.description, argumentHint: command.data.input?.hint ?? null, aliases: [] }];
  });
  return [{ kind: 'commands_available', commands }];
}

// `update` es el `params.update` de una `session/update`. Sin estado: lo que necesita estado (juntar el texto del turno
// para `assistant_text`, ignorar el historial que reemite `session/load`) es del adapter. `session_info_update`,
// `user_message_chunk`, `config_option_update`, `plan` y lo desconocido no dan eventos.
export function normalizeAcpUpdate(update: unknown): MageEvent[] {
  const head = AcpUpdateSchema.safeParse(update);
  if (!head.success) return [];
  switch (head.data.sessionUpdate) {
    case 'agent_message_chunk':
      return chunkEvent('stream_delta', update);
    case 'agent_thought_chunk':
      return chunkEvent('thinking_delta', update);
    case 'tool_call':
      return [{ kind: 'tool_use', tool: toolFromAcp(update) }];
    case 'tool_call_update':
      return toolCallUpdate(update);
    case 'usage_update':
      return contextUsageEvent(update);
    case 'current_mode_update':
      return modeEvent(update);
    case 'available_commands_update':
      return commandsEvent(update);
    default:
      return [];
  }
}
