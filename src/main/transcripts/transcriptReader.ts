import { createInterface } from 'node:readline';
import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { TranscriptBatch, TranscriptEntry, TranscriptParseError } from '@shared/transcripts';
import { parseTranscriptLine, type ParsedLineResult } from './normalize';

// Traduce una línea ya parseada de otro CLI (Codex) a la forma de línea de transcripción de Claude. Una línea
// entra, una sale: los índices por línea física no cambian. Para Claude no hay traducción.
export type LineAdapter = (parsed: unknown) => unknown;
const IDENTITY_ADAPTER: LineAdapter = (parsed) => parsed;

// Tamaño de lote por numero de lineas: ~2000-2500 lineas (un caso real de 7-9 MB) producen 10-13 lotes.
export const BATCH_SIZE = 200;
// Tamaño de lote por tiempo (~1 frame): una linea `attachment` gigante no debe retener el lote esperando BATCH_SIZE.
export const BATCH_FLUSH_MS = 16;

// Cede el control al event loop entre lotes, para que un archivo con muchas lineas cortas no sature main antes del siguiente flush.
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

// readline corta también en U+2028 y U+2029, y el CLI los escribe sin escapar dentro de las cadenas JSON: la línea
// salía partida en dos trozos ilegibles y la cuenta de líneas dejaba de casar con la de LF. Fuera de una cadena no son
// JSON válido, así que cambiarlos por su secuencia de escape da el mismo valor al parsear.
const LINE_SEPARATOR = String.fromCharCode(0x2028);
const PARAGRAPH_SEPARATOR = String.fromCharCode(0x2029);
const UNICODE_LINE_SEPARATORS = new RegExp(`[${LINE_SEPARATOR}${PARAGRAPH_SEPARATOR}]`, 'g');
const escapeSeparator = (char: string): string => (char === LINE_SEPARATOR ? '\\u2028' : '\\u2029');

function escapingUnicodeLineSeparators(input: NodeJS.ReadableStream): NodeJS.ReadableStream {
  const decoder = new StringDecoder('utf8');
  const escape = new Transform({
    decodeStrings: false,
    transform(chunk: Buffer | string, _encoding, done) {
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
      done(null, text.replace(UNICODE_LINE_SEPARATORS, escapeSeparator));
    },
    flush(done) {
      done(null, decoder.end().replace(UNICODE_LINE_SEPARATORS, escapeSeparator));
    },
  });
  // `pipe` no reenvía errores: sin esto readline esperaría para siempre a un fichero que ya falló.
  input.once('error', (err: Error) => escape.destroy(err));
  return input.pipe(escape);
}

// Numero de linea fisica (desde 1) de un resultado parseado: directo en los que fallaron, derivado de `index` en los demas.
function lineNumberOf(line: ParsedLineResult): number {
  return line.ok ? line.entry.index + 1 : line.lineNumber;
}

// Trocea un flujo de lineas ya parseadas en TranscriptBatch, por tamaño o por tiempo (lo que ocurra antes). Es pura
// respecto a la fuente (recibe un AsyncIterable). En una reanudacion (tail), `startingTotalLines` y `startingLineNumber`
// hacen que los recuentos sigan desde ahi: sin ellos un refresco mostraria menos lineas de las que tiene el fichero y
// `rawLineNumber` quedaria mal si la pasada no procesa ninguna linea. `bytesReadSoFar` lo rellena TranscriptService.
export async function* groupIntoBatches(
  lines: AsyncIterable<ParsedLineResult>,
  batchSize: number,
  startingTotalLines = 0,
  startingLineNumber = 0,
): AsyncGenerator<Omit<TranscriptBatch, 'bytesReadSoFar'>> {
  let entries: TranscriptEntry[] = [];
  let errors: TranscriptParseError[] = [];
  let totalLinesSoFar = startingTotalLines;
  let rawLineNumber = startingLineNumber;
  let batchStartedAt = Date.now();

  for await (const line of lines) {
    totalLinesSoFar += 1;
    rawLineNumber = lineNumberOf(line);
    if (line.ok) entries.push(line.entry);
    else errors.push({ lineNumber: line.lineNumber, message: line.error });

    const dueBySize = entries.length + errors.length >= batchSize;
    const dueByTime = Date.now() - batchStartedAt >= BATCH_FLUSH_MS;
    if (dueBySize || dueByTime) {
      yield { entries, errors, isFinal: false, totalLinesSoFar, rawLineNumber };
      entries = [];
      errors = [];
      batchStartedAt = Date.now();
      await yieldToEventLoop();
    }
  }

  yield { entries, errors, isFinal: true, totalLinesSoFar, rawLineNumber };
}

// Lee un archivo NDJSON de transcripcion linea a linea (nunca `readFileSync`: no se carga el archivo entero ni se
// bloquea el event loop con un JSON.parse monolitico). `readStream` es inyectable. Si `signal` se aborta se cierra
// readline directamente (`rl.close()`): destruir solo el stream no basta, el iterador puede quedar esperando un 'end'.
// Al reanudar por bytes (tail), la primera linea nueva no es la 1 sino la siguiente a la ultima consumida, de lo que
// depende `TranscriptEntry.index` (clave estable de la virtualizacion): sin `startingLineNumber` las entradas nuevas
// reusarian indices ya ocupados en el renderer.
export async function* readTranscriptLines(
  readStream: NodeJS.ReadableStream,
  signal?: AbortSignal,
  startingLineNumber = 0,
  adapt: LineAdapter = IDENTITY_ADAPTER,
  onPhysicalLine?: () => boolean | void | Promise<boolean | void>,
): AsyncGenerator<ParsedLineResult> {
  const rl = createInterface({ input: escapingUnicodeLineSeparators(readStream), crlfDelay: Infinity });
  const onAbort = (): void => rl.close();
  signal?.addEventListener('abort', onAbort);
  try {
    let lineNumber = startingLineNumber;
    for await (const rawLine of rl) {
      // El tail solo publica líneas terminadas: una cola sin LF se releerá al completarse.
      if (await onPhysicalLine?.() === false) continue;
      lineNumber += 1;
      if (rawLine.trim().length === 0) continue; // linea en blanco (p.ej. fichero vacio): se ignora
      yield parseJsonLine(rawLine, lineNumber, adapt);
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    rl.close();
  }
}

function parseJsonLine(rawLine: string, lineNumber: number, adapt: LineAdapter): ParsedLineResult {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawLine);
  } catch {
    return { ok: false, error: 'JSON invalido (linea corrupta o truncada)', lineNumber };
  }
  return parseTranscriptLine(adapt(parsedJson), lineNumber);
}

// Orquesta lectura y troceo para un stream ya abierto (punto de entrada de TranscriptService). `signal` cancela una
// lectura en curso; `startingLineNumber` y `startingTotalLines` son la posicion desde la que continuar en una reanudacion.
export function readTranscriptBatches(
  readStream: NodeJS.ReadableStream,
  signal?: AbortSignal,
  startingLineNumber = 0,
  startingTotalLines = 0,
  adapt: LineAdapter = IDENTITY_ADAPTER,
  onPhysicalLine?: () => boolean | void | Promise<boolean | void>,
): AsyncGenerator<Omit<TranscriptBatch, 'bytesReadSoFar'>> {
  return groupIntoBatches(readTranscriptLines(readStream, signal, startingLineNumber, adapt, onPhysicalLine), BATCH_SIZE, startingTotalLines, startingLineNumber);
}
