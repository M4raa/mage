import { describe, expect, it, vi } from 'vitest';
import { EMPTY_CACHE, UsageHistoryService, type TranscriptFile, type UsageHistoryCache, type UsageHistoryDeps } from './usageHistoryService';

const NOW = Date.parse('2026-11-09T12:00:00.000Z');
const OWNER_UUID = '11111111-2222-4333-8444-555555555555';
// La clave real es un HMAC con la sal local; aquí basta una función reconocible que no contiene el uuid entero.
const OWNER_KEYER = (accountUuid: string): string => `key-${accountUuid.slice(0, 4)}`;
const ownerLine = (accountUuid: string): string => `${JSON.stringify({ type: 'session-owner', accountUuid, organizationUuid: '99999999-8888-4777-8666-555555555555', sessionId: 's1' })}\n`;
const line = (id: string, at: string, input = 10): string =>
  `${JSON.stringify({ type: 'assistant', timestamp: at, message: { id, model: 'claude-opus-5-5', usage: { input_tokens: input, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })}\n`;

function setup(initial: Record<string, string>, options: { mtimeMs?: number; accountOf?: (id: string) => string | undefined } = {}) {
  const files = new Map(Object.entries(initial));
  let saved: UsageHistoryCache = EMPTY_CACHE;
  const keyId = { current: 'id-actual' };
  const reads: { path: string; start: number; end: number }[] = [];
  const deps: UsageHistoryDeps = {
    roots: () => [{ dir: 'projects' }],
    listTranscripts: async () =>
      [...files.entries()].map(([path, text]): TranscriptFile => ({ path, sessionId: path.replace(/\.jsonl$/, ''), sizeBytes: Buffer.byteLength(text), mtimeMs: options.mtimeMs ?? NOW })),
    readAgySteps: () => [],
    readRange: async (path, start, end) => {
      reads.push({ path, start, end });
      return Buffer.from(files.get(path) ?? '').subarray(start, end);
    },
    loadCache: () => saved,
    saveCache: (cache) => {
      saved = cache;
    },
    accountIds: () => ['a'],
    accountOf: options.accountOf ?? (() => 'a'),
    accountsByOwnerKey: () => new Map([[OWNER_KEYER(OWNER_UUID), 'a']]),
    ownerKeyOf: OWNER_KEYER,
    ownerKeyId: () => keyId.current,
    now: () => NOW,
    offsetMinutes: () => 0,
    log: vi.fn(),
  };
  return { service: new UsageHistoryService(deps), files, reads, saved: () => saved, deps, keyId };
}

describe('UsageHistoryService', () => {
  it('history_ficheroQueCrece_soloLeeLoNuevo', async () => {
    const h = setup({ 's1.jsonl': line('m1', '2026-11-09T10:00:00.000Z') });
    await h.service.history();
    const firstEnd = h.reads.at(-1)?.end ?? 0;
    h.files.set('s1.jsonl', `${h.files.get('s1.jsonl')}${line('m2', '2026-11-09T11:00:00.000Z', 5)}`);

    const history = await h.service.history();

    expect(h.reads.at(-1)?.start).toBe(firstEnd);
    expect(history.accounts[0]?.days).toEqual([{ day: '2026-11-09', inputTokens: 15, outputTokens: 0, cacheReadTokens: 0, cacheCreationTokens: 0, turns: 2 }]);
  });

  it('history_ficheroQueEncoge_seReleeDesdeElPrincipio', async () => {
    const h = setup({ 's1.jsonl': `${line('m1', '2026-11-09T10:00:00.000Z')}${line('m2', '2026-11-09T10:01:00.000Z')}` });
    await h.service.history();
    h.files.set('s1.jsonl', line('m3', '2026-11-09T10:02:00.000Z', 7));

    const history = await h.service.history();

    expect(history.accounts[0]?.days[0]).toMatchObject({ inputTokens: 7, turns: 1 });
  });

  it('history_lineaAMedioEscribir_seCuentaAlCompletarse', async () => {
    const full = line('m1', '2026-11-09T10:00:00.000Z');
    const h = setup({ 's1.jsonl': full.slice(0, 40) });
    const before = await h.service.history();
    h.files.set('s1.jsonl', full);

    const after = await h.service.history();

    expect(before.accounts[0]?.days).toEqual([]);
    expect(after.accounts[0]?.days[0]?.turns).toBe(1);
  });

  it('history_ficheroAntiguo_seLeeYSusDiasEntran', async () => {
    const h = setup({ 'viejo.jsonl': line('m1', '2026-01-01T10:00:00.000Z') }, { mtimeMs: NOW - 300 * 86_400_000 });

    const history = await h.service.history();

    expect(history.fromDay).toBe('2026-01-01');
    expect(history.accounts[0]?.days.map((day) => day.day)).toEqual(['2026-01-01']);
  });

  it('history_diasDeHaceMeses_seQuedanEnLaCacheSoloLosDiasConActividad', async () => {
    const h = setup({ 's1.jsonl': `${line('m1', '2026-08-19T10:00:00.000Z')}${line('m2', '2026-11-09T10:00:00.000Z')}` });
    await h.service.history();

    const history = await h.service.history();

    expect(Object.keys(h.saved().files['s1.jsonl']?.days ?? {})).toEqual(['2026-08-19', '2026-11-09']);
    expect(history.fromDay).toBe('2026-08-19');
    expect(history.accounts[0]?.days.map((day) => day.day)).toEqual(['2026-08-19', '2026-11-09']);
  });

  it('history_sinActividad_cubreSoloHoy', async () => {
    const history = await setup({}).service.history();

    expect(history.fromDay).toBe('2026-11-09');
    expect(history.accounts[0]?.days).toEqual([]);
  });

  it('history_lanzadaFueraDeMage_seAtribuyeASuCuentaSinGuardarElUuid', async () => {
    const h = setup(
      {
        'terminal.jsonl': `${ownerLine(OWNER_UUID)}${line('m1', '2026-11-09T10:00:00.000Z')}`,
        'otra.jsonl': `${ownerLine('66666666-7777-4888-9999-000000000000')}${line('m2', '2026-11-09T10:00:00.000Z', 3)}`,
      },
      { accountOf: () => undefined },
    );

    const history = await h.service.history();

    expect(history.accounts[0]?.days[0]?.inputTokens).toBe(10);
    expect(history.unattributed[0]?.inputTokens).toBe(3);
    const persisted = JSON.stringify(h.saved());
    expect(persisted).toContain(OWNER_KEYER(OWNER_UUID));
    for (const secret of [OWNER_UUID, '66666666', '99999999']) {
      expect(persisted).not.toContain(secret);
      expect(JSON.stringify(history)).not.toContain(secret);
    }
  });

  it('history_cacheHechaConOtraClaveDeDueño_seReleeConservandoLasVentanas', async () => {
    const text = `${ownerLine(OWNER_UUID)}${line('m1', '2026-11-09T10:00:00.000Z')}`;
    const h = setup({ 's1.jsonl': text });
    const windows = { a: { '2026-08-19': { fiveHourMax: 50, sevenDayMax: 20 } } };
    const stale = { offset: Buffer.byteLength(text), sessionId: 's1', state: { recentIds: [], ownerKey: 'clave-con-la-sal-vieja' }, days: {} };
    h.deps.saveCache({ ...EMPTY_CACHE, ownerKeyId: 'id-viejo', files: { 's1.jsonl': stale }, windows });

    const history = await h.service.history();

    expect(h.reads).toHaveLength(1);
    expect(h.saved().files['s1.jsonl']?.state.ownerKey).toBe(OWNER_KEYER(OWNER_UUID));
    expect(h.saved().ownerKeyId).toBe('id-actual');
    expect(h.saved().windows).toEqual(windows);
    expect(history.accounts[0]?.days[0]?.inputTokens).toBe(10);
  });

  it('history_cacheSinIdentificadorDeClave_seReleeComoLaDeUnaClaveDistinta', async () => {
    const text = `${ownerLine(OWNER_UUID)}${line('m1', '2026-11-09T10:00:00.000Z')}`;
    const h = setup({ 's1.jsonl': text });
    h.deps.saveCache({ ...EMPTY_CACHE, files: { 's1.jsonl': { offset: Buffer.byteLength(text), sessionId: 's1', state: { recentIds: [] }, days: {} } } });

    await h.service.history();

    expect(h.reads).toHaveLength(1);
  });

  it('history_cacheDeLaMismaClaveDeDueño_noSeRelee', async () => {
    const h = setup({ 's1.jsonl': `${ownerLine(OWNER_UUID)}${line('m1', '2026-11-09T10:00:00.000Z')}` });
    await h.service.history();
    h.reads.length = 0;

    await new UsageHistoryService(h.deps).history();

    expect(h.reads).toHaveLength(0);
  });

  it('history_laClaveCambiaEntrePasadas_seReleeEnLaSiguiente', async () => {
    const h = setup({ 's1.jsonl': `${ownerLine(OWNER_UUID)}${line('m1', '2026-11-09T10:00:00.000Z')}` });
    await h.service.history();
    h.reads.length = 0;
    h.keyId.current = 'id-nuevo';

    await new UsageHistoryService(h.deps).history();

    expect(h.reads).toHaveLength(1);
    expect(h.saved().ownerKeyId).toBe('id-nuevo');
  });

  it('history_dosLlamadasSeguidas_unaSolaPasada', async () => {
    const h = setup({ 's1.jsonl': line('m1', '2026-11-09T10:00:00.000Z') });

    const [a, b] = await Promise.all([h.service.history(), h.service.history()]);

    expect(a).toBe(b);
    expect(h.reads).toHaveLength(1);
  });

  it('recordWindows_guardaLaFotoDelDiaYLaDevuelveElHistorial', async () => {
    const h = setup({});
    h.service.recordWindows('a', { fiveHourMax: 30, sevenDayMax: 12 });

    const history = await h.service.history();

    expect(history.accounts[0]?.windows).toEqual([{ day: '2026-11-09', fiveHourMax: 30, sevenDayMax: 12 }]);
    expect(h.saved().windows.a?.['2026-11-09']).toEqual({ fiveHourMax: 30, sevenDayMax: 12 });
  });

  it('recordWindows_fotoDeHaceMeses_seConserva', () => {
    const h = setup({});
    h.deps.saveCache({ ...EMPTY_CACHE, windows: { a: { '2026-08-19': { fiveHourMax: 50, sevenDayMax: 20 } } } });

    h.service.recordWindows('a', { fiveHourMax: 30, sevenDayMax: 12 });

    expect(Object.keys(h.saved().windows.a ?? {})).toEqual(['2026-08-19', '2026-11-09']);
  });

  it('recordWindows_cuentaVacia_lanza', () => {
    expect(() => setup({}).service.recordWindows(' ', { fiveHourMax: 1, sevenDayMax: 1 })).toThrow(/accountId/);
  });
});
