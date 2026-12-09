import type { LogEntry } from '@shared/debug';
import { REDACTED } from './redact';

// Log de main en disco (`<userData>/logs/main.log`): lo que pasó antes de un fallo cuando no hay ventana de depuración
// (solo existe en desarrollo) y el `LogBus` ya murió con el proceso. Lo escribe un `AuthLog` aparte, con su rotación y
// su `scrubAuthLine`. Recibe las entradas `info`, `warn` y `error` ya redactadas por el `LogBus`.
//
// SEGURIDAD: además de lo que redacta el `LogBus` (por nombre de campo) y `scrubAuthLine` (por forma), aquí se quita el
// contenido del usuario: los campos de texto de un mensaje y los valores de los argumentos de un CLI, que llevan las
// instrucciones del proyecto (`--append-system-prompt`), el nombre de la conversación (`-n`) o los ajustes.
export const MAIN_LOG_FILE = 'main.log';
export const MAIN_LOG_DATA_MAX_CHARS = 2_000;
const TRUNCATED_MARK = '…';
const LINE_BREAKS = /\r?\n/g;
const LINE_BREAK_MARK = ' ⏎ ';
// Campos cuyo valor es texto escrito por el usuario o por el modelo.
const CONTENT_KEYS: ReadonlySet<string> = new Set(['text', 'prompt', 'content']);
const ARGS_KEY = 'args';
const MAX_DEPTH = 8;

// Una línea por entrada: origen, mensaje y, si hay, los datos serializados y recortados. Un mensaje con saltos de línea
// (la salida de git, un stack) se junta en una: cada línea del fichero empieza por su fecha y su nivel.
export function formatMainLogLine(entry: Pick<LogEntry, 'source' | 'message' | 'data'>): string {
  const head = `[${entry.source}] ${entry.message.replace(LINE_BREAKS, LINE_BREAK_MARK)}`;
  if (entry.data === undefined) return head;
  return `${head} ${truncate(serialize(withoutContent(entry.data, 0)))}`;
}

function withoutContent(value: unknown, depth: number): unknown {
  if (value === null || typeof value !== 'object' || depth >= MAX_DEPTH) return value;
  if (Array.isArray(value)) return value.map((item) => withoutContent(item, depth + 1));
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value)) result[key] = contentFree(key, item, depth);
  return result;
}

function contentFree(key: string, value: unknown, depth: number): unknown {
  if (CONTENT_KEYS.has(key)) return REDACTED;
  // De los argumentos de un CLI solo quedan los flags (`--resume`, `--session-id`): bastan para saber cómo se lanzó.
  if (key === ARGS_KEY && Array.isArray(value)) return value.filter((arg) => typeof arg === 'string' && arg.startsWith('-'));
  return withoutContent(value, depth + 1);
}

function serialize(value: unknown): string {
  if (typeof value === 'string') return value;
  return JSON.stringify(value) ?? String(value);
}

function truncate(text: string): string {
  return text.length <= MAIN_LOG_DATA_MAX_CHARS ? text : `${text.slice(0, MAIN_LOG_DATA_MAX_CHARS)}${TRUNCATED_MARK}`;
}
