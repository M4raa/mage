import type { TranscriptEntry } from '@shared/transcripts';
import type { Block, ImageAttachment } from './types';
import { SUPPORTED_IMAGE_MEDIA_TYPES } from './types';
import { extractToolResult, extractToolUses } from './toolView';
import { classifyTool } from './toolClassify';
import { completeArtifactPublication, parseArtifactDraft } from '@shared/artifacts';
import { completeDelegation, parseDelegationDraft } from '@shared/delegationCards';
import { planTextField, SUBAGENT_TOOL_NAMES } from './toolSummary';
import { noticeTextFor } from './cliNotices';
import { fileTouchesField } from '@shared/fileTouches';
import { rateLimitLine } from './rateLimit';
import { t } from '../i18n/uiLanguage';
import { classifySystemWrapper } from '@shared/systemWrappers';
import { EMPTY_SUBAGENT_RUN, withSubagentRun, withSubagentUpdate } from './engineBlocks';
import { formatClockTime } from '../i18n/format';
import { countThinkingEntries, hasThinkingBlock } from '@shared/thinkingBlocks';

// Reconstruye los bloques del chat a partir de una transcripción persistida ya cargada, para que una conversación
// REANUDADA no arranque con el panel principal vacío. PURO (datos → datos): recorre las entradas en orden emitiendo
// bloques user, agent y tool, y rellena cada tool con su tool_result (emparejado por tool_use_id). Reutiliza los
// helpers de toolView. Los ids son DETERMINISTAS (derivados del índice de la entrada): sin Date.now ni random.

export function transcriptToBlocks(entries: readonly TranscriptEntry[], thinking: readonly string[] = []): readonly Block[] {
  const blocks: Block[] = [];
  const toolIndexById = new Map<string, number>(); // tool_use_id -> indice de su bloque en `blocks`
  // Cursor sobre los pensamientos que guarda Mage (el CLI los persiste vacios). Casan POR LA COLA con los bloques de
  // `entries` (`@shared/thinkingBlocks`): el indice arranca en `textos - bloques`; uno negativo da `undefined` y el bloque
  // queda sin texto. Por defecto vacio, y entonces todo queda como estaba.
  const thinkingCursor: ThinkingCursor = { texts: thinking, index: thinking.length - countThinkingEntries(entries) };

  for (const entry of entries) {
    // Entradas inyectadas por el CLI para su contabilidad (aviso de imagen pegada, <system-reminder>): no son
    // conversación y no se pintan como burbujas del usuario. `=== true` a propósito: el campo también viene como
    // false, y tratar su ausencia como meta escondería la mayoría de los mensajes reales.
    if (entry.isMeta) continue;
    if (entry.kind === 'user') {
      appendUserOrResult(entry, blocks, toolIndexById);
    } else if (entry.kind === 'assistant') {
      appendAssistant(entry, blocks, toolIndexById, thinkingCursor);
    } else if (entry.kind === 'system') {
      // Las líneas `system` del CLI que son avisos vuelven al hilo como línea de sistema (si no, un `/compact`
      // desaparecería al reanudar la conversación).
      appendSystemNotice(entry, blocks);
    } else if (entry.kind === 'attachment') {
      closeSubagentFromQueuedNotice(entry.raw, blocks, toolIndexById);
    }
    // metadata/unknown: no aportan al hilo de conversación y se ignoran.
  }
  return blocks;
}

// Una linea `user` es O BIEN un eco de tool_result (rellena un bloque tool ya emitido) O BIEN un
// mensaje real del usuario (nuevo bloque). Nunca ambas.
function appendUserOrResult(entry: TranscriptEntry, blocks: Block[], toolIndexById: Map<string, number>): void {
  const result = extractToolResult(entry);
  if (result !== null) {
    const index = toolIndexById.get(result.toolUseId);
    if (index === undefined) return; // tool_result sin su tool_use previo (raro): se ignora
    const current = blocks[index];
    if (current === undefined) return;
    if (current.kind === 'subagent') {
      // Sin `durationMs`: la transcripcion no dice cuanto tardo la llamada (el CLI si, en el resultado).
      blocks[index] = withSubagentRun({ ...current, agentId: result.agentId ?? current.agentId }, result.subagent, { isError: result.isError, durationMs: null });
      return;
    }
    if (current.kind !== 'tool') return;
    blocks[index] = {
      ...current,
      meta: result.isError ? 'error' : 'ok',
      isError: result.isError,
      output: result.output.length > 0 ? [{ code: false, text: result.output }] : current.output,
      filePath: result.filePath ?? current.filePath,
      diff: result.diff ?? current.diff,
      writtenContent: result.writtenContent?.split('\n') ?? current.writtenContent,
      artifact:
        current.artifactDraft === null ? current.artifact : completeArtifactPublication(current.artifactDraft, result.output),
      delegation: current.delegationDraft == null ? (current.delegation ?? null) : completeDelegation(current.delegationDraft, result.output),
    };
    return;
  }
  const { text, attachments } = userMessageContent(entry.raw);
  // Un mensaje que era SOLO una imagen tambien es un mensaje: con la condicion antigua (solo texto)
  // desaparecia del hilo.
  if (text.length === 0 && attachments.length === 0) return;
  if (attachments.length === 0 && appendWrapperNotice(entry, text, blocks, toolIndexById)) return;
  blocks.push({ kind: 'user', id: blockId(entry.index, 0), text, time: formatTime(entry.timestampMs), ...atMsOf(entry), attachments, nativeId: nativeIdOf(entry.uuid) });
}

const CODEX_UUID_PREFIX = 'codex-';

// Id del mensaje ante su CLI a partir del uuid de la entrada: el uuid tal cual (Claude) o sin el
// prefijo `codex-` con el que la transcripción de Codex lo envuelve; null si no hay.
export function nativeIdOf(uuid: string | null): string | null {
  if (uuid === null) return null;
  return uuid.startsWith(CODEX_UUID_PREFIX) ? uuid.slice(CODEX_UUID_PREFIX.length) : uuid;
}

// Envoltorios de sistema que el CLI guarda como mensaje del usuario: los avisos y los recordatorios no se pintan, y
// la salida de un comando o el aviso de una tarea en segundo plano son una línea de sistema. Devuelve true si la
// entrada ya está resuelta. Un COMANDO y una TAREA PROGRAMADA siguen siendo del usuario: se quedan como bloque
// `user` y `BlockChat` los pinta como chip y tarjeta.
function appendWrapperNotice(entry: TranscriptEntry, text: string, blocks: Block[], toolIndexById: ReadonlyMap<string, number> = NO_TOOL_INDEX): boolean {
  const wrapper = classifySystemWrapper(text);
  switch (wrapper.kind) {
    case 'caveat':
    case 'reminder':
      return true;
    // El MISMO bloque que en directo: al reabrir, `/context` se lee igual que cuando se lanzó.
    case 'command-output':
      if (wrapper.output.length > 0) {
        blocks.push({ kind: 'command-output', id: blockId(entry.index, 0), command: precedingCommandName(blocks), text: wrapper.output });
      }
      return true;
    case 'task-notification':
      closeSubagent(wrapper, blocks, toolIndexById);
      blocks.push({ kind: 'system', id: blockId(entry.index, 0), text: taskNotificationText(wrapper.summary) });
      return true;
    default:
      return false;
  }
}

// El aviso de fin de un subagente en segundo plano CIERRA su bloque. Si llegó con el turno principal en marcha, el
// CLI no lo guarda como mensaje sino como adjunto `queued_command` (medido): se lee de ahí también, sin pintar línea
// (no la hubo en vivo).
const NO_TOOL_INDEX: ReadonlyMap<string, number> = new Map();
type TaskNotice = Extract<ReturnType<typeof classifySystemWrapper>, { kind: 'task-notification' }>;

function closeSubagent(notice: TaskNotice, blocks: Block[], toolIndexById: ReadonlyMap<string, number>): void {
  if (notice.toolUseId === null) return;
  const index = toolIndexById.get(notice.toolUseId);
  const current = index === undefined ? undefined : blocks[index];
  if (index === undefined || current === undefined || current.kind !== 'subagent') return;
  const { toolUseId, tokens, toolUses, durationMs } = notice;
  blocks[index] = withSubagentUpdate(current, { toolUseId, status: notice.status ?? 'completed', tokens, toolUses, durationMs });
}

function closeSubagentFromQueuedNotice(raw: unknown, blocks: Block[], toolIndexById: ReadonlyMap<string, number>): void {
  if (typeof raw !== 'object' || raw === null) return;
  const attachment = (raw as { attachment?: unknown }).attachment;
  if (typeof attachment !== 'object' || attachment === null) return;
  const { type, prompt } = attachment as { type?: unknown; prompt?: unknown };
  if (type !== 'queued_command' || typeof prompt !== 'string') return;
  const wrapper = classifySystemWrapper(prompt);
  if (wrapper.kind === 'task-notification') closeSubagent(wrapper, blocks, toolIndexById);
}

// Nombre (sin barra) del comando cuya salida es esta: el CLI escribe el `<command-name>` justo antes.
function precedingCommandName(blocks: readonly Block[]): string | null {
  const last = blocks[blocks.length - 1];
  if (last === undefined || last.kind !== 'user') return null;
  const wrapper = classifySystemWrapper(last.text);
  if (wrapper.kind !== 'command') return null;
  const name = wrapper.command.split(/\s/)[0]?.replace(/^\//, '') ?? '';
  return name.length > 0 ? name : null;
}

function taskNotificationText(summary: string): string {
  return summary.length === 0 ? t('chat.notice.backgroundTaskDone') : t('chat.notice.backgroundTask', { summary });
}

// Una linea `assistant` puede traer texto y/o varios tool_use. Emite el bloque de texto (si lo hay) y
// un bloque tool por cada tool_use, registrando su indice para emparejar el tool_result posterior.
// Cursor MUTABLE sobre los pensamientos guardados. Es un objeto y no un numero suelto porque
// `appendAssistant` tiene que poder avanzarlo, y devolverlo por retorno enturbiaria su firma para el
// unico caso en que hay pensamiento.
interface ThinkingCursor {
  readonly texts: readonly string[];
  index: number;
}

function appendAssistant(entry: TranscriptEntry, blocks: Block[], toolIndexById: Map<string, number>, thinking: ThinkingCursor): void {
  // El aviso de limite que el CLI persiste como `assistant` con `error: "rate_limit"` no es una respuesta
  // del agente: se pinta como la misma línea de sistema que en vivo, con su texto en el tooltip.
  if (isRecord(entry.raw) && entry.raw.error === 'rate_limit') {
    const tip = assistantText(entry.raw).trim();
    blocks.push({ kind: 'system', id: blockId(entry.index, 0), text: rateLimitLine(), ...(tip.length === 0 ? {} : { tip }) });
    return;
  }
  // Error de la API (401, 500…): el CLI lo persiste como `assistant` sintético con `isApiErrorMessage: true`. No lo dijo
  // el agente: se pinta como el mismo bloque de error que en vivo. Salvo `media_removed` (el CLI quitó un documento y el turno
  // siguió): línea de aviso, como en vivo. El campo persistido no está medido, por eso se aceptan `apiError` y `api_error`.
  if (isRecord(entry.raw) && entry.raw.isApiErrorMessage === true && isMediaRemoved(entry.raw)) {
    blocks.push({ kind: 'system', id: blockId(entry.index, 0), text: t('events.cli.mediaRemoved') });
    return;
  }
  if (isRecord(entry.raw) && entry.raw.isApiErrorMessage === true) {
    blocks.push({ kind: 'error', id: blockId(entry.index, 0), message: t('events.cli.apiError', { detail: assistantText(entry.raw).trim() }) });
    return;
  }
  let slot = 0;
  // Pensamiento (2.5). MEDIDO: el CLI persiste los bloques `thinking` con texto VACIO (solo su firma),
  // asi que al reanudar se puede decir "pensó" pero no QUE penso. Se pinta igualmente: esconderlo
  // borraria del hilo que el agente estuvo pensando.
  if (hasThinkingBlock(entry.raw)) {
    // El texto lo pone MAGE, no el CLI: sus bloques `thinking` van vacios en disco (medido). Casan por la cola: ver el comentario del cursor.
    const saved = thinking.texts[thinking.index++];
    blocks.push({
      kind: 'thinking',
      id: blockId(entry.index, slot++),
      runs: saved === undefined ? [] : [{ code: false, text: saved }],
      streaming: false,
      elapsedMs: null,
    });
  }
  const text = assistantText(entry.raw);
  if (text.trim().length > 0) {
    blocks.push({ kind: 'agent', id: blockId(entry.index, slot++), runs: [{ code: false, text }], streaming: false, ...atMsOf(entry) });
  }
  for (const use of extractToolUses(entry)) {
    // Un subagente NO es una tool mas: tiene su propio bloque, con su transcripcion aparte.
    if (SUBAGENT_TOOL_NAMES.has(use.toolName)) {
      blocks.push({
        kind: 'subagent',
        id: blockId(entry.index, slot++),
        toolUseId: use.toolUseId,
        agentType: stringOrNull(use.input.subagent_type),
        description: stringOrNull(use.input.description),
        ...EMPTY_SUBAGENT_RUN,
      });
      toolIndexById.set(use.toolUseId, blocks.length - 1);
      continue;
    }
    blocks.push({
      kind: 'tool',
      id: blockId(entry.index, slot++),
      toolUseId: use.toolUseId,
      tool: use.toolName,
      toolClass: classifyTool(use.toolName),
      command: use.summary,
      meta: '',
      isError: false,
      output: [],
      filePath: null,
      diff: null,
      writtenContent: null,
      artifact: null,
      artifactDraft: parseArtifactDraft(use.toolName, use.input),
      delegation: null,
      delegationDraft: parseDelegationDraft(use.toolName, use.input),
      // Los pasos de los subagentes viven en su propio `agent-<id>.jsonl`: en el principal, todo es suyo.
      parentToolUseId: null,
      ...planTextField(use.toolName, use.input),
      ...fileTouchesField(use.toolName, use.input),
    });
    toolIndexById.set(use.toolUseId, blocks.length - 1);
  }
}

// Aviso del CLI persistido como linea `system` (compactacion, sobre todo). Se traduce con el MISMO
// modulo que la ruta en vivo (`cliNotices`), asi el hilo reanudado dice exactamente lo mismo que dijo
// en su momento.
function appendSystemNotice(entry: TranscriptEntry, blocks: Block[]): void {
  const raw = entry.raw;
  if (!isRecord(raw)) return;
  // Comando local del CLI interactivo (`/rename` desde el terminal): el comando y su salida llegan como
  // lineas `system/local_command`, con los MISMOS envoltorios que en una linea de usuario.
  if (raw.subtype === 'local_command' && typeof raw.content === 'string') {
    if (!appendWrapperNotice(entry, raw.content, blocks) && classifySystemWrapper(raw.content).kind === 'command') {
      blocks.push({ kind: 'user', id: blockId(entry.index, 0), text: raw.content, time: formatTime(entry.timestampMs), ...atMsOf(entry), attachments: [], nativeId: null });
    }
    return;
  }
  if (raw.subtype !== 'compact_boundary') return;
  const metadata = isRecord(raw.compact_metadata) ? raw.compact_metadata : null;
  const trigger = typeof metadata?.trigger === 'string' ? metadata.trigger : 'manual';
  const text = noticeTextFor({ kind: 'compacted', trigger });
  if (text === null) return;
  blocks.push({ kind: 'system', id: blockId(entry.index, 0), text });
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

// --- helpers de extraccion de texto -----------------------------------------------------------

interface UserMessageContent {
  readonly text: string;
  readonly attachments: readonly ImageAttachment[];
}

const EMPTY_USER_CONTENT: UserMessageContent = { text: '', attachments: [] };

// Texto Y ADJUNTOS de un mensaje `user`: el `content` es una cadena en la mayoria de los mensajes, o
// un array de bloques cuando el usuario mando una imagen (medido: un solo mensaje con
// [text, image]). Antes solo se miraban los bloques `text`, asi que la imagen se descartaba y el hilo
// perdia lo que el usuario habia enviado.
function userMessageContent(raw: unknown): UserMessageContent {
  const content = messageContent(raw);
  if (typeof content === 'string') return { text: content.trim(), attachments: [] };
  if (!Array.isArray(content)) return EMPTY_USER_CONTENT;

  const texts: string[] = [];
  const attachments: ImageAttachment[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === 'text' && typeof block.text === 'string') texts.push(block.text);
    else if (block.type === 'image') pushImageAttachment(attachments, block.source);
  }
  return { text: texts.join('').trim(), attachments };
}

// Adjunto de un bloque `image` del CLI: `{source:{type:'base64', media_type, data}}`. Una guard clause
// por cada cosa que puede faltar: sin base64 (un `source` de tipo `url`, o `data` ausente) o con un
// media_type que el navegador no pinta, se descarta el ADJUNTO y se conserva el texto — nunca se
// emite un `data:` roto, que en el DOM se ve como una imagen partida y no como "no habia imagen".
function pushImageAttachment(into: ImageAttachment[], source: unknown): void {
  if (!isRecord(source) || typeof source.data !== 'string' || source.data.length === 0) return;
  const mediaType = SUPPORTED_IMAGE_MEDIA_TYPES.find((supported) => supported === source.media_type);
  if (mediaType === undefined) return;
  into.push({ mediaType, data: source.data });
}

// Texto de un mensaje `assistant`: solo bloques `text` (se ignoran `thinking` y `tool_use`).
function assistantText(raw: unknown): string {
  const content = messageContent(raw);
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b): b is { type: string; text: string } => isRecord(b) && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('');
}

function messageContent(raw: unknown): unknown {
  if (!isRecord(raw)) return null;
  const message = raw.message;
  return isRecord(message) ? message.content : null;
}

export const TRANSCRIPT_BLOCK_ID_PREFIX = 'tb-';

function blockId(entryIndex: number, slot: number): string {
  return `${TRANSCRIPT_BLOCK_ID_PREFIX}${entryIndex}-${slot}`;
}

// La marca de la entrada, solo si la trae: un bloque sin hora no pinta nada.
function atMsOf(entry: TranscriptEntry): { readonly atMs?: number } {
  return entry.timestampMs === null ? {} : { atMs: entry.timestampMs };
}

// Hora local HH:MM del bloque de usuario (presentacion). Vacio si la entrada no trae timestamp.
function formatTime(timestampMs: number | null): string {
  if (timestampMs === null) return '';
  return formatClockTime(timestampMs);
}

const MEDIA_REMOVED = 'media_removed';

function isMediaRemoved(raw: Record<string, unknown>): boolean {
  return raw.apiError === MEDIA_REMOVED || raw.api_error === MEDIA_REMOVED;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
