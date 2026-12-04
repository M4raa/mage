import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isMageMigratedMeta, repairMigratedCodexRollouts, type CodexRepairDeps } from './codexRolloutRepair';
import { codexRolloutRelativePath, codexRolloutText } from './nativeWriters';

const BASE_MS = Date.UTC(2026, 11, 4, 10, 0, 0);
const CONVERSATION = { cwd: 'C:\\proyecto', title: 'migrada', items: [{ kind: 'user', text: 'hola', atMs: null }, { kind: 'assistant', text: 'qué tal', atMs: null }] } as const;

describe('repairMigratedCodexRollouts', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function codexHome(): string {
    const dir = mkdtempSync(join(tmpdir(), 'mage-codex-repair-'));
    dirs.push(dir);
    return dir;
  }

  // Un rollout como lo escribe la migración de Mage, con el proveedor que se pida.
  function migratedRollout(home: string, threadId: string, provider: string): string {
    const path = join(home, ...codexRolloutRelativePath(threadId, BASE_MS));
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, codexRolloutText(CONVERSATION as never, { threadId, modelProvider: provider, clock: { baseMs: BASE_MS } }));
    return path;
  }

  // Un rollout que escribe Codex: su `session_meta` lleva las instrucciones base (miles de caracteres) y su propio origen.
  function codexRollout(home: string, threadId: string, meta: Record<string, unknown>): string {
    const path = join(home, ...codexRolloutRelativePath(threadId, BASE_MS));
    mkdirSync(dirname(path), { recursive: true });
    const payload = { id: threadId, cwd: 'C:\\proyecto', cli_version: '0.164.0', model_provider: 'openai', base_instructions: { text: 'x'.repeat(9000) }, ...meta };
    writeFileSync(path, `${JSON.stringify({ timestamp: new Date(BASE_MS).toISOString(), ordinal: 0, type: 'session_meta', payload })}\n{"type":"response_item","payload":{}}\n`);
    return path;
  }

  const providerOf = (path: string): unknown => (JSON.parse(readFileSync(path, 'utf8').split('\n')[0]!) as { payload: { model_provider: unknown } }).payload.model_provider;
  const target = (home: string, provider: string) => [{ sessionsDir: join(home, 'sessions'), provider }];

  it('repairMigratedCodexRollouts_migradaPorMageConOpenaiYCuentaDeOtroProveedor_reescribeSoloElProveedor', async () => {
    const home = codexHome();
    const path = migratedRollout(home, 'a1', 'openai');
    const before = readFileSync(path, 'utf8');
    const log = vi.fn();

    const result = await repairMigratedCodexRollouts(target(home, 'mage-openai'), log);

    expect(result).toEqual({ repaired: 1, failed: 0 });
    expect(providerOf(path)).toBe('mage-openai');
    expect(readFileSync(path, 'utf8')).toBe(before.replace('"model_provider":"openai"', '"model_provider":"mage-openai"'));
    expect(log).not.toHaveBeenCalled();
    expect(readdirSync(dirname(path)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });

  it('repairMigratedCodexRollouts_yaConLoDeLaCuenta_noLoToca', async () => {
    const home = codexHome();
    const path = migratedRollout(home, 'b1', 'mage-openai');
    const past = new Date(BASE_MS);
    utimesSync(path, past, past);

    const result = await repairMigratedCodexRollouts(target(home, 'mage-openai'), vi.fn());

    expect(result).toEqual({ repaired: 0, failed: 0 });
    expect(statSync(path).mtimeMs).toBe(past.getTime());
  });

  it('repairMigratedCodexRollouts_despuesDeReparar_laSegundaPasadaNoHaceNada', async () => {
    const home = codexHome();
    migratedRollout(home, 'c1', 'openai');
    await repairMigratedCodexRollouts(target(home, 'mage-openai'), vi.fn());

    const second = await repairMigratedCodexRollouts(target(home, 'mage-openai'), vi.fn());

    expect(second).toEqual({ repaired: 0, failed: 0 });
  });

  it.each([
    ['rolloutDelCliDeCodex', { originator: 'codex_cli_rs', source: 'cli', cli_version: '0.160.0' }],
    ['hiloNativoDeUnaCuentaDeMage', { originator: 'mage', source: 'vscode' }],
    ['hiloNativoConLaVersionDelEscritor', { originator: 'mage', source: 'cli', cli_version: '0.160.0' }],
  ])('repairMigratedCodexRollouts_%s_sinMarcaDeLaMigracion_noLoToca', async (_name, meta) => {
    const home = codexHome();
    const path = codexRollout(home, 'd1', meta);
    const before = readFileSync(path, 'utf8');
    const log = vi.fn();

    const result = await repairMigratedCodexRollouts(target(home, 'mage-openai'), log);

    expect(result).toEqual({ repaired: 0, failed: 0 });
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(log).not.toHaveBeenCalled();
  });

  it('repairMigratedCodexRollouts_rolloutComprimido_noLoToca', async () => {
    const home = codexHome();
    const path = `${migratedRollout(home, 'e1', 'openai')}.zst`;
    writeFileSync(path, Buffer.from([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3]));
    rmSync(path.slice(0, -'.zst'.length));

    const result = await repairMigratedCodexRollouts(target(home, 'mage-openai'), vi.fn());

    expect(result).toEqual({ repaired: 0, failed: 0 });
    expect([...readFileSync(path)]).toEqual([0x28, 0xb5, 0x2f, 0xfd, 1, 2, 3]);
  });

  it('repairMigratedCodexRollouts_variasCuentasYRollouts_cadaUnaConElProveedorDeSuCuenta', async () => {
    const homeA = codexHome();
    const homeB = codexHome();
    const a = migratedRollout(homeA, 'f1', 'openai');
    const b = migratedRollout(homeB, 'f2', 'openai');
    const nativeInB = codexRollout(homeB, 'f3', { originator: 'codex_cli_rs', source: 'cli' });

    const result = await repairMigratedCodexRollouts([...target(homeA, 'mage-openai'), ...target(homeB, 'openai')], vi.fn());

    expect(result).toEqual({ repaired: 1, failed: 0 });
    expect(providerOf(a)).toBe('mage-openai');
    expect(providerOf(b)).toBe('openai');
    expect(providerOf(nativeInB)).toBe('openai');
  });

  it('repairMigratedCodexRollouts_sinCarpetaDeSesiones_noHaceNadaNiAvisa', async () => {
    const log = vi.fn();

    const result = await repairMigratedCodexRollouts(target(codexHome(), 'mage-openai'), log);

    expect(result).toEqual({ repaired: 0, failed: 0 });
    expect(log).not.toHaveBeenCalled();
  });

  it('repairMigratedCodexRollouts_primeraLineaDanadaYCorta_avisaConLaRutaYSigueConLasDemas', async () => {
    const home = codexHome();
    const broken = join(home, 'sessions', '2026', '12', '04', 'rollout-2026-12-04T10-00-00-g1.jsonl');
    mkdirSync(dirname(broken), { recursive: true });
    writeFileSync(broken, '{"type":"session_meta","payload":{\n');
    const good = migratedRollout(home, 'g2', 'openai');
    const log = vi.fn();

    const result = await repairMigratedCodexRollouts(target(home, 'mage-openai'), log);

    expect(result).toEqual({ repaired: 1, failed: 1 });
    expect(providerOf(good)).toBe('mage-openai');
    expect(log).toHaveBeenCalledWith(expect.stringContaining('rollout'), expect.objectContaining({ path: broken }));
  });

  it('repairMigratedCodexRollouts_fallaElRenombrado_avisaDejaElOriginalYBorraLaCopia', async () => {
    const home = codexHome();
    const path = migratedRollout(home, 'h1', 'openai');
    const before = readFileSync(path, 'utf8');
    const log = vi.fn();
    const deps: CodexRepairDeps = { rename: () => { throw new Error('EBUSY: resource busy or locked'); }, stat: (file) => statSync(file) };

    const result = await repairMigratedCodexRollouts(target(home, 'mage-openai'), log, deps);

    expect(result).toEqual({ repaired: 0, failed: 1 });
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(readdirSync(dirname(path)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
    expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ path, error: expect.stringContaining('EBUSY') }));
  });

  it('repairMigratedCodexRollouts_elRolloutCambiaMientrasSeCopia_noLoSustituyeYAvisa', async () => {
    const home = codexHome();
    const path = migratedRollout(home, 'i1', 'openai');
    const before = readFileSync(path, 'utf8');
    const rename = vi.fn();
    let calls = 0;
    const deps: CodexRepairDeps = { rename, stat: (file) => { calls += 1; const real = statSync(file); return { size: calls === 1 ? real.size : real.size + 1, mtimeMs: real.mtimeMs }; } };
    const log = vi.fn();

    const result = await repairMigratedCodexRollouts(target(home, 'mage-openai'), log, deps);

    expect(result).toEqual({ repaired: 0, failed: 1 });
    expect(rename).not.toHaveBeenCalled();
    expect(readFileSync(path, 'utf8')).toBe(before);
    expect(log).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ path, error: expect.stringContaining('cambió') }));
  });

  it('repairMigratedCodexRollouts_copiaTemporalHuerfanaDeUnaPasadaAnterior_laBorra', async () => {
    const home = codexHome();
    const path = migratedRollout(home, 'j1', 'mage-openai');
    const orphan = `${path}.mage-repair.tmp`;
    writeFileSync(orphan, 'a medias');

    await repairMigratedCodexRollouts(target(home, 'mage-openai'), vi.fn());

    expect(readdirSync(dirname(path)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
  });
});

describe('isMageMigratedMeta', () => {
  const sessionMeta = (payload: Record<string, unknown>): unknown => ({ type: 'session_meta', payload });
  const written = JSON.parse(codexRolloutText(CONVERSATION as never, { threadId: 't', modelProvider: 'openai', clock: { baseMs: BASE_MS } }).split('\n')[0]!) as unknown;

  it('isMageMigratedMeta_laPrimeraLineaQueEscribeElEscritor_esDeLaMigracion', () => {
    expect(isMageMigratedMeta(written)).toBe(true);
  });

  it.each([null, undefined, 'texto', [], {}, { type: 'response_item', payload: {} }, sessionMeta({}), { type: 'session_meta', payload: null }])('isMageMigratedMeta_%j_noEs', (value) => {
    expect(isMageMigratedMeta(value)).toBe(false);
  });

  it('isMageMigratedMeta_conInstruccionesBase_noEs', () => {
    const payload = { ...(written as { payload: Record<string, unknown> }).payload, base_instructions: { text: 'x' } };

    expect(isMageMigratedMeta(sessionMeta(payload))).toBe(false);
  });
});
