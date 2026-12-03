import type { TranscriptEntry } from './transcripts';

// Las llamadas a herramientas de una línea de transcripción, leídas de `raw.message.content`. Lo comparten el renderer
// (que pinta las herramientas) y main (que registra qué ficheros tocó la conversación). Codex llega con esta misma forma
// (`shared/codexTranscript.ts`).

export interface ToolUseInput {
  readonly toolUseId: string;
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// `message.content` como array, o null (user con content string / línea sin message válido).
export function messageContentArray(raw: unknown): readonly unknown[] | null {
  if (!isRecord(raw)) return null;
  const message = raw.message;
  if (!isRecord(message) || !Array.isArray(message.content)) return null;
  return message.content;
}

// Los bloques tool_use de una línea assistant. [] si no es assistant o no tiene ninguno.
export function toolUseInputsOf(entry: TranscriptEntry): readonly ToolUseInput[] {
  if (entry.kind !== 'assistant') return [];
  const content = messageContentArray(entry.raw);
  if (content === null) return [];

  const uses: ToolUseInput[] = [];
  for (const block of content) {
    if (!isRecord(block) || block.type !== 'tool_use') continue;
    if (typeof block.id !== 'string' || typeof block.name !== 'string') continue;
    uses.push({ toolUseId: block.id, toolName: block.name, input: isRecord(block.input) ? block.input : {} });
  }
  return uses;
}
