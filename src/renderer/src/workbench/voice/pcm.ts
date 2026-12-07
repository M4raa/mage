// Conversión del audio del micrófono al formato que espera el servidor de dictado: PCM de 16 bits little-endian, 16 kHz,
// un canal, en trozos de 100 ms. Todo puro: sin Web Audio ni IPC.

export const VOICE_SAMPLE_RATE = 16_000;
const BYTES_PER_SAMPLE = 2;
// 100 ms de audio: 1600 muestras, 3200 bytes.
const CHUNK_SAMPLES = 1600;
export const CHUNK_BYTES = CHUNK_SAMPLES * BYTES_PER_SAMPLE;

const INT16_MAX = 0x7fff;
const INT16_MIN_MAGNITUDE = 0x8000;

function toInt16(sample: number): number {
  if (Number.isNaN(sample)) return 0;
  const clipped = Math.max(-1, Math.min(1, sample));
  return Math.round(clipped < 0 ? clipped * INT16_MIN_MAGNITUDE : clipped * INT16_MAX);
}

// Float32 (-1..1) → bytes de Int16 little-endian, con recorte a ±1. Los bytes se escriben con `DataView` y no con un
// `Int16Array` para no depender del orden de bytes de la máquina.
export function toInt16LE(samples: Float32Array): Uint8Array {
  const out = new Uint8Array(samples.length * BYTES_PER_SAMPLE);
  const view = new DataView(out.buffer);
  samples.forEach((sample, index) => view.setInt16(index * BYTES_PER_SAMPLE, toInt16(sample), true));
  return out;
}

function averageBlocks(input: Float32Array, blockSize: number): Float32Array {
  const out = new Float32Array(Math.floor(input.length / blockSize));
  for (let i = 0; i < out.length; i += 1) {
    let sum = 0;
    for (let j = 0; j < blockSize; j += 1) sum += input[i * blockSize + j] ?? 0;
    out[i] = sum / blockSize;
  }
  return out;
}

function interpolate(input: Float32Array, inRate: number): Float32Array {
  const out = new Float32Array(Math.floor((input.length * VOICE_SAMPLE_RATE) / inRate));
  const last = input.length - 1;
  for (let i = 0; i < out.length; i += 1) {
    const position = (i * inRate) / VOICE_SAMPLE_RATE;
    const before = Math.floor(position);
    const from = input[before] ?? 0;
    const to = input[Math.min(before + 1, last)] ?? from;
    out[i] = from + (to - from) * (position - before);
  }
  return out;
}

// A 16 kHz: media por bloques si la frecuencia es múltiplo entero (48 k → 3 a 1), interpolación lineal si no (44,1 k). A
// 16 kHz devuelve la misma entrada. Cada llamada es independiente: el resto de muestras que no completa un bloque se
// descarta (menos de una muestra por llamada, inaudible para el reconocimiento).
export function resampleTo16k(input: Float32Array, inRate: number): Float32Array {
  if (!Number.isFinite(inRate) || inRate <= 0) throw new Error(`resampleTo16k: frecuencia de entrada no válida (${inRate})`);
  if (inRate === VOICE_SAMPLE_RATE) return input;
  const ratio = inRate / VOICE_SAMPLE_RATE;
  return Number.isInteger(ratio) ? averageBlocks(input, ratio) : interpolate(input, inRate);
}

// Junta bytes de PCM en trozos de tamaño fijo. Cada trozo es un buffer propio (no una vista de uno mayor): al cruzar el
// IPC se copia el buffer entero, y main limita el tamaño de lo que recibe.
export class Chunker {
  private pending: Uint8Array = new Uint8Array(0);

  constructor(private readonly chunkBytes: number = CHUNK_BYTES) {
    if (!Number.isInteger(chunkBytes) || chunkBytes <= 0 || chunkBytes % BYTES_PER_SAMPLE !== 0) {
      throw new Error(`Chunker: el tamaño del trozo debe ser un número par de bytes mayor que 0 (${chunkBytes})`);
    }
  }

  push(bytes: Uint8Array): Uint8Array[] {
    if (bytes.length % BYTES_PER_SAMPLE !== 0) throw new Error(`Chunker.push: longitud impar de PCM de 16 bits (${bytes.length})`);
    const all = new Uint8Array(this.pending.length + bytes.length);
    all.set(this.pending);
    all.set(bytes, this.pending.length);
    const chunks: Uint8Array[] = [];
    let offset = 0;
    for (; all.length - offset >= this.chunkBytes; offset += this.chunkBytes) chunks.push(all.slice(offset, offset + this.chunkBytes));
    this.pending = all.slice(offset);
    return chunks;
  }

  // Lo que no llegó a completar un trozo (para no perder el final de lo dicho al parar); null si no queda nada.
  flush(): Uint8Array | null {
    if (this.pending.length === 0) return null;
    const rest = this.pending;
    this.pending = new Uint8Array(0);
    return rest;
  }
}
