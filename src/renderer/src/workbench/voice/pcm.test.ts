import { describe, expect, it } from 'vitest';
import { Chunker, CHUNK_BYTES, resampleTo16k, toInt16LE } from './pcm';

const samplesOf = (bytes: Uint8Array): number[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Array.from({ length: bytes.length / 2 }, (_, i) => view.getInt16(i * 2, true));
};

describe('toInt16LE', () => {
  it('toInt16LE_recortaFueraDeRango', () => {
    const bytes = toInt16LE(new Float32Array([1.5, -2, 100, -100]));

    expect(samplesOf(bytes)).toEqual([32767, -32768, 32767, -32768]);
  });

  it('toInt16LE_ceroYExtremos', () => {
    const bytes = toInt16LE(new Float32Array([0, 1, -1, 0.5, -0.5]));

    expect(samplesOf(bytes)).toEqual([0, 32767, -32768, 16384, -16384]);
  });

  it('toInt16LE_escribeLittleEndian', () => {
    const bytes = toInt16LE(new Float32Array([1]));

    expect(Array.from(bytes)).toEqual([0xff, 0x7f]);
  });

  it('toInt16LE_nanYVacio_cerosYVacio', () => {
    expect(samplesOf(toInt16LE(new Float32Array([Number.NaN])))).toEqual([0]);
    expect(toInt16LE(new Float32Array(0)).length).toBe(0);
  });
});

describe('resampleTo16k', () => {
  it('resampleTo16k_48k_mediaPorBloques', () => {
    const input = new Float32Array([1, 1, 1, 0, 0, 0, 0.3, 0.6, 0.9]);

    const out = resampleTo16k(input, 48_000);

    expect(Array.from(out)).toEqual([1, 0, expect.closeTo(0.6, 5)]);
  });

  it('resampleTo16k_48k_descartaElRestoIncompleto', () => {
    expect(resampleTo16k(new Float32Array(4096), 48_000).length).toBe(1365);
  });

  it('resampleTo16k_44100_longitudEsperada', () => {
    expect(resampleTo16k(new Float32Array(44_100), 44_100).length).toBe(16_000);
  });

  it('resampleTo16k_44100_interpolaEntreMuestras', () => {
    const ramp = Float32Array.from({ length: 441 }, (_, i) => i);

    const out = resampleTo16k(ramp, 44_100);

    expect(out[0]).toBe(0);
    expect(out[1]).toBeCloseTo(2.75625, 4);
    expect(out[2]).toBeCloseTo(5.5125, 4);
  });

  it('resampleTo16k_16k_identidad', () => {
    const input = new Float32Array([0.1, -0.2, 0.3]);

    expect(resampleTo16k(input, 16_000)).toBe(input);
  });

  it('resampleTo16k_entradaVacia_vacia', () => {
    expect(resampleTo16k(new Float32Array(0), 48_000).length).toBe(0);
    expect(resampleTo16k(new Float32Array(0), 44_100).length).toBe(0);
  });

  it.each([0, -48_000, Number.NaN, Number.POSITIVE_INFINITY])('resampleTo16k_frecuenciaInvalida_lanzaConElValor (%s)', (rate) => {
    expect(() => resampleTo16k(new Float32Array(10), rate)).toThrow(String(rate));
  });
});

describe('Chunker', () => {
  it('chunker_junta3200Bytes', () => {
    const chunker = new Chunker();

    const out = chunker.push(new Uint8Array(CHUNK_BYTES * 2));

    expect(CHUNK_BYTES).toBe(3200);
    expect(out.map((chunk) => chunk.length)).toEqual([3200, 3200]);
  });

  it('chunker_restoSeQuedaParaElSiguiente', () => {
    const chunker = new Chunker();
    const first = chunker.push(new Uint8Array(3000).fill(1));

    const second = chunker.push(new Uint8Array(400).fill(2));

    expect(first).toEqual([]);
    expect(second).toHaveLength(1);
    expect(second[0]?.[2999]).toBe(1);
    expect(second[0]?.[3000]).toBe(2);
    expect(chunker.flush()?.length).toBe(200);
  });

  it('chunker_cadaTrozoEsUnBufferPropio', () => {
    const out = new Chunker().push(new Uint8Array(CHUNK_BYTES * 2));

    expect(out.map((chunk) => chunk.buffer.byteLength)).toEqual([3200, 3200]);
  });

  it('chunker_flushSinResto_null', () => {
    const chunker = new Chunker();
    chunker.push(new Uint8Array(CHUNK_BYTES));

    expect(chunker.flush()).toBeNull();
  });

  it('chunker_flushVacia_elResto', () => {
    const chunker = new Chunker();
    chunker.push(new Uint8Array(10));

    expect(chunker.flush()?.length).toBe(10);
    expect(chunker.flush()).toBeNull();
  });

  it('chunker_bytesImpares_lanzaConLaLongitud', () => {
    expect(() => new Chunker().push(new Uint8Array(3))).toThrow('3');
  });
});
