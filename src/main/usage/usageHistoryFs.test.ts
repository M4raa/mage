import { describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { zstdCompressSync } from 'node:zlib';
import { listCodexRollouts, listTranscripts, parseUsageHistoryCache, readRange } from './usageHistoryFs';
import { EMPTY_CACHE } from './usageHistoryService';

describe('listTranscripts', () => {
  it('listTranscripts_sesionesYSubagentes_lasDosConElIdDeLaSesion', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mage-usage-'));
    mkdirSync(join(root, 'proyecto', 's1', 'subagents'), { recursive: true });
    writeFileSync(join(root, 'proyecto', 's1.jsonl'), 'a\n');
    writeFileSync(join(root, 'proyecto', 's1', 'subagents', 'agent-x.jsonl'), 'b\n');
    writeFileSync(join(root, 'proyecto', 'notas.txt'), 'c');

    const files = await listTranscripts(root);

    expect(files.map((f) => f.sessionId).sort()).toEqual(['s1', 's1']);
  });

  it('listTranscripts_carpetaQueNoExiste_vacio', async () => {
    expect(await listTranscripts(join(tmpdir(), 'no-existe-mage-usage'))).toEqual([]);
  });
});

// Rollouts de Codex comprimidos a `.jsonl.zst` (fixtures generados aquí con `zstdCompressSync`).
describe('listCodexRollouts — .jsonl.zst', () => {
  const NAME = 'rollout-2026-10-05T08-00-00-11111111-2222-3333-4444-555555555555';
  const CONTENT = '{"a":1}\n{"b":2}\n';
  const dayDir = (): string => {
    const root = mkdtempSync(join(tmpdir(), 'mage-usage-zst-'));
    const day = join(root, '2026', '10', '05');
    mkdirSync(day, { recursive: true });
    return root;
  };
  const dayOf = (root: string): string => join(root, '2026', '10', '05');
  const touch = (path: string, iso: string): void => utimesSync(path, new Date(iso), new Date(iso));

  it('listCodexRollouts_zst_seListaConElTamañoDescomprimidoYElIdDelHilo', async () => {
    const root = dayDir();
    writeFileSync(join(dayOf(root), `${NAME}.jsonl.zst`), zstdCompressSync(Buffer.from(CONTENT)));

    const files = await listCodexRollouts(root);

    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ sessionId: NAME, sizeBytes: Buffer.byteLength(CONTENT) });
  });

  it('listCodexRollouts_jsonlYZstDelMismoHilo_unoSoloElMasReciente', async () => {
    const root = dayDir();
    writeFileSync(join(dayOf(root), `${NAME}.jsonl.zst`), zstdCompressSync(Buffer.from(CONTENT)));
    writeFileSync(join(dayOf(root), `${NAME}.jsonl`), CONTENT + CONTENT);
    touch(join(dayOf(root), `${NAME}.jsonl.zst`), '2026-10-10T00:00:00.000Z');
    touch(join(dayOf(root), `${NAME}.jsonl`), '2026-10-20T00:00:00.000Z');

    const files = await listCodexRollouts(root);

    expect(files.map((f) => f.path)).toEqual([join(dayOf(root), `${NAME}.jsonl`)]);
  });

  it('listCodexRollouts_zstCorrupto_noCuentaYAvisaConLaRuta', async () => {
    const root = dayDir();
    writeFileSync(join(dayOf(root), `${NAME}.jsonl.zst`), 'esto no es zstd');
    const onUnreadable = vi.fn();

    const files = await listCodexRollouts(root, onUnreadable);

    expect(files).toEqual([]);
    expect(onUnreadable).toHaveBeenCalledWith(join(dayOf(root), `${NAME}.jsonl.zst`), expect.any(Error));
  });

  it('readRange_zst_leeEsosBytesDelContenidoDescomprimido', async () => {
    const root = dayDir();
    const path = join(dayOf(root), `${NAME}.jsonl.zst`);
    writeFileSync(path, zstdCompressSync(Buffer.from(CONTENT)));

    expect((await readRange(path, 8, 15)).toString()).toBe('{"b":2}');
  });
});

describe('readRange', () => {
  it('readRange_rango_leeEsosBytes', async () => {
    const root = mkdtempSync(join(tmpdir(), 'mage-usage-'));
    writeFileSync(join(root, 'f'), 'abcdef');

    expect((await readRange(join(root, 'f'), 2, 4)).toString()).toBe('cd');
  });

  it('readRange_rangoInvertido_lanza', async () => {
    await expect(readRange('x', 4, 2)).rejects.toThrow(/4\.\.2/);
  });
});

describe('parseUsageHistoryCache', () => {
  it('parseUsageHistoryCache_sinFichero_vacia', () => {
    expect(parseUsageHistoryCache(null, vi.fn())).toBe(EMPTY_CACHE);
  });

  it('parseUsageHistoryCache_rotaOConOtraForma_vaciaYAvisa', () => {
    const warn = vi.fn();

    expect(parseUsageHistoryCache('{', warn)).toBe(EMPTY_CACHE);
    expect(parseUsageHistoryCache('{"version":4}', warn)).toBe(EMPTY_CACHE);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('parseUsageHistoryCache_valida_laDevuelve', () => {
    const cache = { version: 4, ownerKeyId: 'abcd', files: {}, windows: { a: { '2026-11-09': { fiveHourMax: 30, sevenDayMax: null } } } };

    expect(parseUsageHistoryCache(JSON.stringify(cache), vi.fn())).toEqual(cache);
  });

  it('parseUsageHistoryCache_versionConClavesDeDueñoSinSal_releeLasTranscripcionesYConservaLasVentanas', () => {
    // La v3 guardaba las claves de dueño como SHA-256 sin sal: no valen, pero la foto de ventanas se conserva.
    const windows = { a: { '2026-11-09': { fiveHourMax: 30, sevenDayMax: null } } };
    const v3 = { version: 3, files: { f: { offset: 9, sessionId: 's', state: { recentIds: [], ownerKey: 'sin-sal' }, days: {} } }, windows };
    const warn = vi.fn();

    expect(parseUsageHistoryCache(JSON.stringify(v3), warn)).toEqual({ version: 4, files: {}, windows });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('parseUsageHistoryCache_versionDeLos40Dias_releeLasTranscripcionesYConservaLasVentanas', () => {
    // La v2 guardaba solo 40 días: se relee todo una vez, pero la foto de ventanas no se puede releer y se conserva.
    const windows = { a: { '2026-11-09': { fiveHourMax: 30, sevenDayMax: null } } };
    const v2 = { version: 2, files: { f: { offset: 9, sessionId: 's', state: { recentIds: [] }, days: {} } }, windows };
    const warn = vi.fn();

    expect(parseUsageHistoryCache(JSON.stringify(v2), warn)).toEqual({ version: 4, files: {}, windows });
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('parseUsageHistoryCache_versionAnteriorAlDetalle_seReconstruye', () => {
    // La v1 guardaba solo totales por día: no casa y se relee todo una vez.
    const v1 = { version: 1, files: { f: { offset: 1, sessionId: 's', state: { recentIds: [] }, days: { d: { inputTokens: 1, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 1 } } } }, windows: {} };

    expect(parseUsageHistoryCache(JSON.stringify(v1), vi.fn())).toBe(EMPTY_CACHE);
  });
});
