import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_DECOMPRESSED_BYTES,
  assertNotCompressedRollout,
  createRolloutStream,
  readHeadText,
  readRolloutRange,
  readRolloutText,
  readTailText,
  rolloutSizeBytes,
} from './rolloutFile';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// Un `.jsonl.zst` generado aquí con `zstdCompressSync` (nunca un rollout real del usuario).
function writeZst(name: string, content: string | Buffer): string {
  const dir = mkdtempSync(join(tmpdir(), 'mage-rollout-'));
  dirs.push(dir);
  const path = join(dir, name);
  writeFileSync(path, zstdCompressSync(Buffer.from(content)));
  return path;
}

const LINES = '{"a":1}\n{"b":"ñ"}\n{"c":3}\n';

describe('readRolloutText', () => {
  it('readRolloutText_jsonl_tal_cual', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mage-rollout-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'rollout-x.jsonl'), LINES);

    expect(readRolloutText(join(dir, 'rollout-x.jsonl'))).toBe(LINES);
  });

  it('readRolloutText_zst_descomprimido', () => {
    expect(readRolloutText(writeZst('rollout-x.jsonl.zst', LINES))).toBe(LINES);
  });

  it('readRolloutText_zstPorEncimaDelTope_lanzaConLaRuta', () => {
    const path = writeZst('rollout-grande.jsonl.zst', Buffer.alloc(MAX_DECOMPRESSED_BYTES + 1, 'a'));

    expect(() => readRolloutText(path)).toThrow(path);
    expect(() => readRolloutText(path)).toThrow('descomprimido');
  });

  it('readRolloutText_zstCorrupto_lanzaConLaRuta', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mage-rollout-'));
    dirs.push(dir);
    const path = join(dir, 'rollout-roto.jsonl.zst');
    writeFileSync(path, 'esto no es zstd');

    expect(() => readRolloutText(path)).toThrow(path);
  });

  it('readRolloutText_zstReescritoConOtroContenido_noServiraLoViejo', () => {
    const path = writeZst('rollout-x.jsonl.zst', 'uno\n');
    expect(readRolloutText(path)).toBe('uno\n');

    writeFileSync(path, zstdCompressSync(Buffer.from('dos distinto\n')));
    utimesSync(path, new Date(Date.now() + 60_000), new Date(Date.now() + 60_000));

    expect(readRolloutText(path)).toBe('dos distinto\n');
  });
});

describe('lectura por trozos de un rollout comprimido', () => {
  let path = '';
  beforeEach(() => {
    path = writeZst('rollout-trozos.jsonl.zst', LINES);
  });

  it('rolloutSizeBytes_zst_esElTamañoDescomprimido', () => {
    expect(rolloutSizeBytes(path)).toBe(Buffer.byteLength(LINES));
  });

  it('readRolloutRange_zst_devuelveEsosBytesDelContenido', () => {
    expect(readRolloutRange(path, 8, 16).toString()).toBe('{"b":"ñ');
  });

  it('readHeadText_zst_losPrimerosBytes', () => {
    expect(readHeadText(path, 7)).toBe('{"a":1}');
  });

  it('readTailText_zst_losUltimosBytes', () => {
    expect(readTailText(path, 8)).toBe('{"c":3}\n');
  });

  it('readTailText_zstMasCortoQueLaVentana_todoElContenido', () => {
    expect(readTailText(path, 10_000)).toBe(LINES);
  });

  it('createRolloutStream_zstDesdeUnByte_sirveElResto', async () => {
    const chunks: Buffer[] = [];
    for await (const chunk of createRolloutStream(path, 8)) chunks.push(chunk as Buffer);

    expect(Buffer.concat(chunks).toString()).toBe(LINES.slice(8));
  });
});

describe('assertNotCompressedRollout', () => {
  it('assertNotCompressedRollout_zst_lanzaConLaRuta', () => {
    expect(() => assertNotCompressedRollout('C:\\x\\rollout-a.jsonl.zst')).toThrow('C:\\x\\rollout-a.jsonl.zst');
  });

  it('assertNotCompressedRollout_jsonl_noLanza', () => {
    expect(() => assertNotCompressedRollout('C:\\x\\rollout-a.jsonl')).not.toThrow();
  });
});
