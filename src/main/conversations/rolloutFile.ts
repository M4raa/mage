import { closeSync, fstatSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { Readable } from 'node:stream';
import { zstdDecompressSync } from 'node:zlib';

// Lectura de los rollouts de Codex (`rollout-….jsonl`). Codex Desktop comprime a `.jsonl.zst` los que llevan días sin
// escribirse (zstd, medido); Mage los lee igual que un `.jsonl` y NUNCA los reescribe, comprime ni descomprime en disco.
// Es el único punto de lectura: un `.zst` no se puede leer por trozos, así que se descomprime entero en memoria.

const COMPRESSED_EXT = '.zst';
// Tope del tamaño DESCOMPRIMIDO: por encima, el rollout no se lee (lanza con la ruta) en vez de comerse la memoria de main.
export const MAX_DECOMPRESSED_BYTES = 64 * 1024 * 1024;

export function isCompressedRollout(path: string): boolean {
  return path.endsWith(COMPRESSED_EXT);
}

// Un escritor de Mage nunca debe recibir la ruta de un rollout comprimido: lanza con ella.
export function assertNotCompressedRollout(path: string): void {
  if (isCompressedRollout(path)) throw new Error(`Mage no escribe en un rollout comprimido (.zst): ${path}`);
}

// Lo último descomprimido, con la huella del fichero que lo produjo. Un `.zst` no cambia una vez escrito, y una sola
// apertura lo pide varias veces (cabeza, cola, tamaño, trozos). ponytail: una sola entrada (hasta 64 MiB retenidos);
// una caché por ruta si algún día se abren varios a la vez.
let lastDecompressed: { readonly path: string; readonly mtimeMs: number; readonly sizeBytes: number; readonly bytes: Buffer } | null = null;

function decompressRollout(path: string): Buffer {
  const { mtimeMs, size } = statSync(path);
  if (lastDecompressed?.path === path && lastDecompressed.mtimeMs === mtimeMs && lastDecompressed.sizeBytes === size) return lastDecompressed.bytes;
  let bytes: Buffer;
  try {
    bytes = zstdDecompressSync(readFileSync(path), { maxOutputLength: MAX_DECOMPRESSED_BYTES });
  } catch (error) {
    const reason = (error as NodeJS.ErrnoException).code === 'ERR_BUFFER_TOO_LARGE' ? `más de ${MAX_DECOMPRESSED_BYTES} bytes descomprimido` : (error as Error).message;
    throw new Error(`No se pudo leer el rollout comprimido ${path}: ${reason}`, { cause: error });
  }
  lastDecompressed = { path, mtimeMs, sizeBytes: size, bytes };
  return bytes;
}

// Los bytes del rollout tal como los escribió Codex (descomprimidos si acaba en `.zst`).
function readRolloutBytes(path: string): Buffer {
  return isCompressedRollout(path) ? decompressRollout(path) : readFileSync(path);
}

// El texto completo del rollout.
export function readRolloutText(path: string): string {
  return isCompressedRollout(path) ? decompressRollout(path).toString('utf8') : readFileSync(path, 'utf8');
}

// Tamaño del contenido (descomprimido): el que cuentan los desplazamientos de lectura.
export function rolloutSizeBytes(path: string): number {
  return isCompressedRollout(path) ? decompressRollout(path).length : statSync(path).size;
}

// Lectura de un rango de bytes del contenido, `[start, end)`.
export function readRolloutRange(path: string, start: number, end: number): Buffer {
  return readRolloutBytes(path).subarray(start, end);
}

// Flujo del contenido desde `start` (los bytes de un `.zst` se sirven de la memoria).
export function createRolloutStream(path: string, start?: number): NodeJS.ReadableStream {
  return Readable.from([readRolloutBytes(path).subarray(start ?? 0)]);
}

// Los primeros `maxBytes` del contenido, para derivar cwd/título sin cargar 9 MB.
export function readHeadText(path: string, maxBytes: number): string {
  if (isCompressedRollout(path)) return decompressRollout(path).toString('utf8', 0, maxBytes);
  const fd = openSync(path, 'r');
  try {
    const buffer = Buffer.alloc(maxBytes);
    const bytesRead = readSync(fd, buffer, 0, maxBytes, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    closeSync(fd);
  }
}

// Los últimos `maxBytes` del contenido (o todo si es más pequeño). La primera línea suele venir partida: el parser de
// metadatos la ignora por ser JSON inválido.
export function readTailText(path: string, maxBytes: number): string {
  if (isCompressedRollout(path)) {
    const bytes = decompressRollout(path);
    return bytes.toString('utf8', Math.max(0, bytes.length - maxBytes));
  }
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    const length = Math.min(size, maxBytes);
    const buffer = Buffer.alloc(length);
    const bytesRead = readSync(fd, buffer, 0, length, size - length);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    closeSync(fd);
  }
}
