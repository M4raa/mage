import { Readable } from 'node:stream';
import { TRANSCRIPT_TAIL_START, type TranscriptBatch, type TranscriptEntry } from '@shared/transcripts';
import { computeActiveBranch } from './activeBranch';
import { readTranscriptLines } from './transcriptReader';

// Cómo llega al renderer la lectura ENTERA de una conversación grande: primero su cola, para pintar el final cuanto
// antes, y después la rama entera, que la sustituye (`reset`). Ver docs/arquitectura/conversaciones.md#cómo-funciona.
//
// Medido con una conversación sintética de 12 000 líneas (14 MB): leerla y calcular su rama en main eran ~184 ms, el
// lote entero 18,6 MB y ~200 ms más hasta tenerlo en el renderer, y convertirlo y pintarlo ~160 ms (primer pintado:
// 728 ms). La cola se lee del FINAL del fichero y cruza en milisegundos.

// Entradas de la cola: sobran para llenar la vista y para el primer tramo del hilo.
export const TRANSCRIPT_TAIL_ENTRIES = 300;
// Bytes del final que se leen para la cola. Una línea con un resultado de herramienta grande puede ocupar cientos de KB:
// con menos de 300 entradas en este tramo la cola sale más corta, nunca se lee más.
export const TRANSCRIPT_TAIL_BYTES = 2 * 1024 * 1024;
// Trozo con el que se cuentan los saltos de línea del resto del fichero.
const LINE_COUNT_CHUNK_BYTES = 1024 * 1024;
const LF = 0x0a;

export interface TailReadDeps {
  // Tamaño en bytes, o -1 si no existe.
  readonly sizeOf: (filePath: string) => number;
  // Bytes [start, end) del fichero.
  readonly readRange: (filePath: string, start: number, end: number) => Buffer;
}

export interface TailReadOptions {
  readonly tailBytes?: number;
  readonly pendingCutUuid?: string;
}

// Lote con la posición de partida: si la lectura se cancela antes del lote entero, la siguiente apertura relee desde el
// principio en vez de dar por leído lo que nunca llegó.
function tailBatch(entries: readonly TranscriptEntry[]): TranscriptBatch {
  return {
    entries,
    errors: [],
    isFinal: false,
    reset: true,
    tail: true,
    totalLinesSoFar: TRANSCRIPT_TAIL_START.totalLinesSoFar,
    bytesReadSoFar: TRANSCRIPT_TAIL_START.bytesRead,
    rawLineNumber: TRANSCRIPT_TAIL_START.rawLineNumber,
  };
}

function countLineFeeds(deps: TailReadDeps, filePath: string, end: number): number {
  let count = 0;
  for (let start = 0; start < end; start += LINE_COUNT_CHUNK_BYTES) {
    const chunk = deps.readRange(filePath, start, Math.min(end, start + LINE_COUNT_CHUNK_BYTES));
    for (let at = chunk.indexOf(LF); at !== -1; at = chunk.indexOf(LF, at + 1)) count += 1;
  }
  return count;
}

// La cola de la rama activa leyendo solo el final del fichero; null si el fichero cabe en el tramo (leerlo entero ya es
// rápido) o si el tramo no tiene ni una línea completa. Los índices son los de la lectura entera (se cuentan los saltos
// de línea anteriores), así que los bloques que salgan de la cola tienen los mismos ids que los de la rama entera. La rama
// se calcula sobre el tramo: su primer padre falta a propósito, y si el tramo no basta (un rebobinado que la cola no
// ve), el lote entero que llega después la corrige.
export async function readTranscriptTail(deps: TailReadDeps, filePath: string, options: TailReadOptions = {}): Promise<TranscriptBatch | null> {
  const tailBytes = options.tailBytes ?? TRANSCRIPT_TAIL_BYTES;
  const size = deps.sizeOf(filePath);
  if (size <= tailBytes) return null;
  const start = size - tailBytes;
  const buffer = deps.readRange(filePath, start, size);
  const cut = buffer.indexOf(LF);
  if (cut < 0) return null;
  const linesBefore = countLineFeeds(deps, filePath, start + cut + 1);
  const entries: TranscriptEntry[] = [];
  for await (const line of readTranscriptLines(Readable.from([buffer.subarray(cut + 1).toString('utf8')]), undefined, linesBefore)) {
    if (line.ok) entries.push(line.entry);
  }
  const branch = computeActiveBranch(entries, { ...(options.pendingCutUuid === undefined ? {} : { pendingCutUuid: options.pendingCutUuid }), onMissingParent: () => {} });
  const tail = branch.entries.slice(-TRANSCRIPT_TAIL_ENTRIES);
  return tail.length === 0 ? null : tailBatch(tail);
}

// `wholeContent`: el lote es la transcripción ENTERA (único lote, final, leído desde el principio o con `reset`). Un lote
// incremental no se parte: su cola sustituiría lo ya leído. La rama entera va después de la cola y la sustituye.
export function deliveryBatches(batch: TranscriptBatch, wholeContent: boolean): TranscriptBatch[] {
  if (!wholeContent || batch.entries.length <= TRANSCRIPT_TAIL_ENTRIES) return [batch];
  return [tailBatch(batch.entries.slice(-TRANSCRIPT_TAIL_ENTRIES)), { ...batch, reset: true }];
}
