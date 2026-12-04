import { describe, expect, it } from 'vitest';
import type { TranscriptBatch } from '@shared/transcripts';
import { makeEntry } from '@testing/transcriptEntry';
import { deliveryBatches, readTranscriptTail, TRANSCRIPT_TAIL_ENTRIES } from './transcriptDelivery';
import { parseTranscriptLine } from './normalize';
import { computeActiveBranch } from './activeBranch';

// Conversación encadenada de `count` mensajes; `blankEvery` mete una línea en blanco cada tantas (cuentan como línea física).
function chainText(count: number, { blankEvery = 0, eol = '\n' } = {}): string {
  const lines: string[] = [];
  for (let i = 0; i < count; i++) {
    if (blankEvery > 0 && i > 0 && i % blankEvery === 0) lines.push('');
    lines.push(JSON.stringify({ type: i % 2 === 0 ? 'user' : 'assistant', uuid: `n${i}`, parentUuid: i === 0 ? null : `n${i - 1}`, isSidechain: false, message: { role: i % 2 === 0 ? 'user' : 'assistant', content: [{ type: 'text', text: `texto ${i}` }] } }));
  }
  return lines.join(eol) + eol;
}

function depsOf(text: string): Parameters<typeof readTranscriptTail>[0] {
  const buffer = Buffer.from(text, 'utf8');
  return { sizeOf: () => buffer.length, readRange: (_path, start, end) => buffer.subarray(start, end) };
}

// La rama de la lectura entera, para comparar índices y uuids con la cola.
function fullBranch(text: string): { index: number; uuid: string | null }[] {
  const entries = text.split('\n').flatMap((line, i) => {
    if (line.trim().length === 0) return [];
    const parsed = parseTranscriptLine(JSON.parse(line), i + 1);
    return parsed.ok ? [parsed.entry] : [];
  });
  return computeActiveBranch(entries, { onMissingParent: () => {} }).entries.map((e) => ({ index: e.index, uuid: e.uuid }));
}

describe('readTranscriptTail', () => {
  it('readTranscriptTail_ficheroMayorQueElTramo_colaConLosMismosIndicesQueLaLecturaEntera', async () => {
    const text = chainText(400, { blankEvery: 7 });

    const tail = await readTranscriptTail(depsOf(text), 'f', { tailBytes: 6_000 });

    expect(tail).not.toBeNull();
    const got = tail!.entries.map((e) => ({ index: e.index, uuid: e.uuid }));
    expect(got.length).toBeGreaterThan(10);
    expect(got).toEqual(fullBranch(text).slice(-got.length));
    expect({ tail: tail!.tail, reset: tail!.reset, isFinal: tail!.isFinal, bytes: tail!.bytesReadSoFar }).toEqual({ tail: true, reset: true, isFinal: false, bytes: 0 });
  });

  it('readTranscriptTail_finDeLineaCrlf_mismosIndices', async () => {
    const text = chainText(200, { eol: '\r\n' });

    const tail = await readTranscriptTail(depsOf(text), 'f', { tailBytes: 4_000 });

    expect(tail!.entries.at(-1)!.index).toBe(199);
    expect(tail!.entries.at(-1)!.uuid).toBe('n199');
  });

  it('readTranscriptTail_ultimaLineaAMedias_laDescartaSinFallar', async () => {
    const text = chainText(200) + '{"type":"user","uuid":"rota"';

    const tail = await readTranscriptTail(depsOf(text), 'f', { tailBytes: 4_000 });

    expect(tail!.entries.at(-1)!.uuid).toBe('n199');
  });

  it('readTranscriptTail_masEntradasQueLaCola_seQuedaConLasUltimas', async () => {
    const text = chainText(TRANSCRIPT_TAIL_ENTRIES + 100);

    const tail = await readTranscriptTail(depsOf(text), 'f', { tailBytes: Buffer.byteLength(text) - 10 });

    expect(tail!.entries).toHaveLength(TRANSCRIPT_TAIL_ENTRIES);
    expect(tail!.entries.at(-1)!.uuid).toBe(`n${TRANSCRIPT_TAIL_ENTRIES + 99}`);
  });

  it('readTranscriptTail_ficheroQueCabeEnElTramo_null', async () => {
    const text = chainText(10);

    expect(await readTranscriptTail(depsOf(text), 'f', { tailBytes: Buffer.byteLength(text) })).toBeNull();
  });

  it('readTranscriptTail_unaSolaLineaMasLargaQueElTramo_null', async () => {
    const text = JSON.stringify({ type: 'user', uuid: 'a', message: { role: 'user', content: 'x'.repeat(5_000) } }) + '\n';

    expect(await readTranscriptTail(depsOf(text), 'f', { tailBytes: 1_000 })).toBeNull();
  });
});

function finalBatch(count: number, overrides: Partial<TranscriptBatch> = {}): TranscriptBatch {
  const entries = Array.from({ length: count }, (_, index) => makeEntry({ index }));
  return { entries, errors: [{ lineNumber: 3, message: 'rota' }], isFinal: true, totalLinesSoFar: count, bytesReadSoFar: 999, rawLineNumber: count, ...overrides };
}

describe('deliveryBatches', () => {
  it('deliveryBatches_lecturaEnteraMayorQueLaCola_primeroLaColaYDespuesTodaQueLaSustituye', () => {
    const total = TRANSCRIPT_TAIL_ENTRIES + 50;

    const [cola, entera, ...resto] = deliveryBatches(finalBatch(total), true);

    expect(resto).toHaveLength(0);
    expect({ tail: cola!.tail, reset: cola!.reset, isFinal: cola!.isFinal, bytes: cola!.bytesReadSoFar, n: cola!.entries.length, errores: cola!.errors.length })
      .toEqual({ tail: true, reset: true, isFinal: false, bytes: 0, n: TRANSCRIPT_TAIL_ENTRIES, errores: 0 });
    expect(cola!.entries.at(-1)!.index).toBe(total - 1);
    expect({ reset: entera!.reset, isFinal: entera!.isFinal, bytes: entera!.bytesReadSoFar, n: entera!.entries.length, errores: entera!.errors.length })
      .toEqual({ reset: true, isFinal: true, bytes: 999, n: total, errores: 1 });
  });

  it('deliveryBatches_lecturaEnteraDelTamanoDeLaCola_talCual', () => {
    const batch = finalBatch(TRANSCRIPT_TAIL_ENTRIES);

    expect(deliveryBatches(batch, true)).toEqual([batch]);
  });

  it('deliveryBatches_loteQueNoEsLaLecturaEntera_talCualAunqueSeaGrande', () => {
    const batch = finalBatch(TRANSCRIPT_TAIL_ENTRIES * 3);

    expect(deliveryBatches(batch, false)).toEqual([batch]);
  });

  it('deliveryBatches_vacio_talCual', () => {
    const batch = finalBatch(0);

    expect(deliveryBatches(batch, true)).toEqual([batch]);
  });
});
