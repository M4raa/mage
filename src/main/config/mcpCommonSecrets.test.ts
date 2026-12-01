import { describe, expect, it, vi } from 'vitest';
import { localized, localizedFromError, renderForLog, type LocalizedText } from '@shared/i18n/localizedText';
import type { FileSnapshot } from '../os/atomicFile';
import type { SaveTextOutcome } from './sharedConfigService';
import {
  commonSecretIds,
  countPlainCommonValues,
  migrateMcpCommonFile,
  migrateMcpCommonText,
  orphanedSecretIds,
  resolveCommonSecretRefs,
  storeCommonValues,
  type CommonSecretVault,
} from './mcpCommonSecrets';

const ref = (id: string): { readonly $secret: string } => ({ $secret: id });
const text = (root: Record<string, unknown>): string => JSON.stringify(root);
const parse = (raw: string | null): Record<string, Record<string, Record<string, unknown>>> => JSON.parse(raw ?? 'null') as Record<string, Record<string, Record<string, unknown>>>;

interface MemoryVault extends CommonSecretVault {
  readonly map: Map<string, string>;
}

function memoryVault(initial: Record<string, string> = {}): MemoryVault {
  const map = new Map(Object.entries(initial));
  return { map, set: (id, value) => void map.set(id, value), get: (id) => map.get(id) ?? null, delete: (id) => void map.delete(id) };
}

function counter(): () => string {
  let n = 0;
  return () => `id${++n}`;
}

const LOCAL = { type: 'stdio', command: 'npx', env: { A_TOKEN: 'valor-a' } };
const REMOTE_WITH_REF = { type: 'http', url: 'https://r.invalid/mcp', headers: { Authorization: ref('mcp-common:viejo') } };

describe('commonSecretIds + countPlainCommonValues', () => {
  it('commonSecretIds_valoresEnClaroYReferencias_devuelveSoloLasReferencias', () => {
    const raw = text({ mcpServers: { a: LOCAL, r: REMOTE_WITH_REF }, mageDisabledServers: { d: { command: 'x', env: { D: ref('mcp-common:d') } } } });

    expect([...commonSecretIds(raw)].sort()).toEqual(['mcp-common:d', 'mcp-common:viejo']);
  });

  it('countPlainCommonValues_valoresEnClaroYReferencias_cuentaSoloLosDeEnClaro', () => {
    const raw = text({ mcpServers: { a: LOCAL, r: REMOTE_WITH_REF, vacio: { command: 'x', env: { E: '' } } } });

    expect(countPlainCommonValues(raw)).toBe(1);
  });

  it('commonSecretIds_sinFichero_vacio', () => {
    expect(commonSecretIds(null).size).toBe(0);
  });
});

describe('migrateMcpCommonText', () => {
  it('migrateMcpCommonText_valoresEnClaro_vanALaBovedaYQuedaLaReferencia', () => {
    const vault = memoryVault();
    const raw = text({ mcpServers: { a: LOCAL, r: REMOTE_WITH_REF }, mageDisabledServers: { d: { command: 'x', env: { D: 'valor-d' } } } });

    const result = migrateMcpCommonText(raw, { vault, newId: counter(), codexAccountDirs: [] });

    const root = parse(result.text);
    expect(root.mcpServers!.a!.env).toEqual({ A_TOKEN: ref('mcp-common:id1') });
    expect(root.mcpServers!.r!.headers).toEqual({ Authorization: ref('mcp-common:viejo') });
    expect(root.mageDisabledServers!.d!.env).toEqual({ D: ref('mcp-common:id2') });
    expect(Object.fromEntries(vault.map)).toEqual({ 'mcp-common:id1': 'valor-a', 'mcp-common:id2': 'valor-d' });
    expect(result.created).toEqual(['mcp-common:id1', 'mcp-common:id2']);
    expect(result.text).not.toContain('valor-');
    expect(result.plainLeft).toBe(0);
  });

  it('migrateMcpCommonText_ficheroYaMigrado_noCambiaNada', () => {
    const vault = memoryVault();
    const first = migrateMcpCommonText(text({ mcpServers: { a: LOCAL } }), { vault, newId: counter(), codexAccountDirs: [] });

    const second = migrateMcpCommonText(first.text!, { vault, newId: counter(), codexAccountDirs: [] });

    expect(second).toEqual({ text: null, created: [], plainLeft: 0 });
    expect(vault.map.size).toBe(1);
  });

  it('migrateMcpCommonText_bovedaNoDisponible_dejaLosValoresYLosCuenta', () => {
    const result = migrateMcpCommonText(text({ mcpServers: { a: LOCAL, b: { command: 'y', env: { B: 'valor-b' } } } }), { vault: null, newId: counter(), codexAccountDirs: [] });

    expect(result).toEqual({ text: null, created: [], plainLeft: 2 });
  });

  it('migrateMcpCommonText_destinoClaudeDeUnaCuentaDeCodex_pasaAlDestinoDeCodex', () => {
    const raw = text({ mcpServers: { a: { command: 'x' } }, mageOnlyIn: { a: ['claude|/h/.codex-w', 'claude|/h/.claude-p', 'agy', 'codex|/h/.codex-w'] } });

    const result = migrateMcpCommonText(raw, { vault: memoryVault(), newId: counter(), codexAccountDirs: ['/h/.codex-w'] });

    expect(parse(result.text).mageOnlyIn).toEqual({ a: ['codex|/h/.codex-w', 'claude|/h/.claude-p', 'agy'] });
  });

  it('migrateMcpCommonText_destinoCorregido_esIdempotente', () => {
    const ctx = { vault: memoryVault(), newId: counter(), codexAccountDirs: ['/h/.codex-w'] };
    const first = migrateMcpCommonText(text({ mcpServers: { a: { command: 'x' } }, mageOnlyIn: { a: ['claude|/h/.codex-w'] } }), ctx);

    expect(migrateMcpCommonText(first.text!, ctx).text).toBeNull();
  });

  it('migrateMcpCommonText_carpetaQueNoEsDeCodex_seQuedaComoEsta', () => {
    const raw = text({ mcpServers: { a: { command: 'x' } }, mageOnlyIn: { a: ['claude|/h/.otra'] } });

    expect(migrateMcpCommonText(raw, { vault: memoryVault(), newId: counter(), codexAccountDirs: ['/h/.codex-w'] }).text).toBeNull();
  });

  it('migrateMcpCommonText_bovedaFallaAMitad_borraLoQueYaHabiaGuardadoYLanza', () => {
    const vault = memoryVault();
    let calls = 0;
    const failing: CommonSecretVault = { ...vault, set: (id, value) => (++calls === 2 ? failSet() : vault.set(id, value)) };

    expect(() => migrateMcpCommonText(text({ mcpServers: { a: LOCAL, b: { command: 'y', env: { B: 'valor-b' } } } }), { vault: failing, newId: counter(), codexAccountDirs: [] })).toThrow('llavero');
    expect(vault.map.size).toBe(0);
  });
});

function failSet(): never {
  throw new Error('llavero bloqueado');
}

describe('resolveCommonSecretRefs', () => {
  it('resolveCommonSecretRefs_referencia_devuelveLaDeclaracionConElValor', () => {
    const vault = memoryVault({ 'mcp-common:id1': 'valor-a' });

    const resolved = resolveCommonSecretRefs('a', { command: 'npx', env: { A_TOKEN: ref('mcp-common:id1'), PLANO: 'p' } }, vault.get);

    expect(resolved).toEqual({ command: 'npx', env: { A_TOKEN: 'valor-a', PLANO: 'p' } });
  });

  it('resolveCommonSecretRefs_referenciaQueFaltaEnLaBoveda_lanzaConElNombreDeLaVariableSinValor', () => {
    const run = (): unknown => resolveCommonSecretRefs('r', { url: 'https://r.invalid', headers: { Authorization: ref('mcp-common:falta'), X: 'otro-valor' } }, memoryVault().get);

    expect(run).toThrow(/Authorization.*"r"/);
    expect(run).not.toThrow(/otro-valor|mcp-common:falta/);
  });
});

describe('storeCommonValues + orphanedSecretIds', () => {
  it('storeCommonValues_valorNuevoEnClaro_loGuardaYDevuelveSuId', () => {
    const vault = memoryVault();

    const plan = storeCommonValues(text({ mcpServers: { a: LOCAL } }), vault, counter());

    expect(parse(plan.text).mcpServers!.a!.env).toEqual({ A_TOKEN: ref('mcp-common:id1') });
    expect(plan.created).toEqual(['mcp-common:id1']);
    expect(vault.get('mcp-common:id1')).toBe('valor-a');
  });

  it('storeCommonValues_sinBoveda_dejaElTextoTalCual', () => {
    const raw = text({ mcpServers: { a: LOCAL } });

    expect(storeCommonValues(raw, null, counter())).toEqual({ text: raw, created: [] });
  });

  it('storeCommonValues_fallaLaBovedaYTambienLaVueltaAtras_elErrorConservaLasDosCausas', () => {
    let calls = 0;
    const broken: CommonSecretVault = {
      set: () => {
        calls += 1;
        if (calls === 2) throw new Error('fallo-original');
      },
      get: () => null,
      delete: () => {
        throw new Error('fallo-al-borrar');
      },
    };
    let caught: unknown = null;

    try {
      storeCommonValues(text({ mcpServers: { a: { command: 'x', env: { A: '1', B: '2' } } } }), broken, counter());
    } catch (error) {
      caught = error;
    }

    const message = renderForLog(localizedFromError(caught));
    expect(message).toContain('fallo-original');
    expect(message).toContain('fallo-al-borrar');
    expect((caught as Error).cause).toMatchObject({ message: 'fallo-original' });
  });

  it('orphanedSecretIds_referenciaQueYaNoEsta_laDevuelve', () => {
    const before = text({ mcpServers: { a: { command: 'x', env: { A: ref('s1'), B: ref('s2') } } } });
    const after = text({ mcpServers: { b: { command: 'x', env: { A: ref('s1') } } } });

    expect(orphanedSecretIds(before, after)).toEqual(['s2']);
    expect(orphanedSecretIds(null, after)).toEqual([]);
  });
});

describe('migrateMcpCommonFile', () => {
  function fakeService(baseline: FileSnapshot, status: 'saved' | 'stale') {
    const outcome: SaveTextOutcome<LocalizedText> = status === 'saved' ? { status, warnings: [] } : { status, message: localized('mcp.main.commonChangedOutside') };
    return { readBaseline: vi.fn(() => baseline), saveMcpCommonText: vi.fn(() => outcome) };
  }

  it('migrateMcpCommonFile_guardado_escribeConLaBaseLeidaYAvisa', () => {
    const baseline = text({ mcpServers: { a: LOCAL } });
    const service = fakeService(baseline, 'saved');
    const log = vi.fn();

    migrateMcpCommonFile({ path: '/p', service, vault: memoryVault(), newId: counter(), codexAccountDirs: [], log });

    expect(service.saveMcpCommonText).toHaveBeenCalledWith('/p', expect.stringContaining('mcp-common:id1'), baseline);
    expect(log).toHaveBeenCalledWith('info', expect.any(String), { count: 1 });
  });

  it('migrateMcpCommonFile_ficheroCambiadoAlEscribir_borraLosSecretosNuevos', () => {
    const vault = memoryVault();

    migrateMcpCommonFile({ path: '/p', service: fakeService(text({ mcpServers: { a: LOCAL } }), 'stale'), vault, newId: counter(), codexAccountDirs: [], log: vi.fn() });

    expect(vault.map.size).toBe(0);
  });

  it('migrateMcpCommonFile_bovedaNoDisponible_noEscribeYAvisaUnaVezConLaCuenta', () => {
    const service = fakeService(text({ mcpServers: { a: LOCAL } }), 'saved');
    const log = vi.fn();

    migrateMcpCommonFile({ path: '/p', service, vault: null, newId: counter(), codexAccountDirs: [], log });

    expect(service.saveMcpCommonText).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), { count: 1 });
  });

  it('migrateMcpCommonFile_ficheroCorrupto_elErrorNoLlevaTrozosDelContenido', () => {
    const corrupt = '{"mcpServers":{"x":{"env":{"TOKEN":valor_sin_comillas_123}}}}';
    let caught: unknown = null;

    try {
      migrateMcpCommonFile({ path: '/p', service: fakeService(corrupt, 'saved'), vault: null, newId: counter(), codexAccountDirs: [], log: vi.fn() });
    } catch (error) {
      caught = error;
    }

    const message = renderForLog(localizedFromError(caught));
    expect(message).toContain(String(corrupt.length));
    expect(message).not.toMatch(/valor_sin|TOKEN|mcpServers/);
  });

  it('migrateMcpCommonFile_borradosPendientesConBoveda_losBorraYQuitaLaLista', () => {
    const vault = memoryVault({ 'mcp-common:huerfano': 'v', 'mcp-common:usado': 'u' });
    const service = fakeService(text({ mcpServers: { a: { command: 'x', env: { A: ref('mcp-common:usado') } } }, magePendingSecretDeletes: ['mcp-common:huerfano', 'mcp-common:usado'] }), 'saved');

    migrateMcpCommonFile({ path: '/p', service, vault, newId: counter(), codexAccountDirs: [], log: vi.fn() });

    expect([...vault.map.keys()]).toEqual(['mcp-common:usado']);
    const [, writtenText] = service.saveMcpCommonText.mock.calls[0] as unknown as [string, string, FileSnapshot];
    const written = parse(writtenText);
    expect(written).not.toHaveProperty('magePendingSecretDeletes');
    expect(written.mcpServers!.a!.env).toEqual({ A: ref('mcp-common:usado') });
  });

  it('migrateMcpCommonFile_borradosPendientesSinBoveda_dejaLaListaParaOtroArranque', () => {
    const service = fakeService(text({ mcpServers: {}, magePendingSecretDeletes: ['mcp-common:huerfano'] }), 'saved');

    migrateMcpCommonFile({ path: '/p', service, vault: null, newId: counter(), codexAccountDirs: [], log: vi.fn() });

    expect(service.saveMcpCommonText).not.toHaveBeenCalled();
  });

  it('migrateMcpCommonFile_borradoPendienteQueFalla_noTocaElFicheroNiCreaSecretos', () => {
    const vault: CommonSecretVault = { set: vi.fn(), get: () => null, delete: () => { throw new Error('La bóveda no es JSON válido'); } };
    const service = fakeService(text({ mcpServers: { a: LOCAL }, magePendingSecretDeletes: ['mcp-common:huerfano'] }), 'saved');

    expect(() => migrateMcpCommonFile({ path: '/p', service, vault, newId: counter(), codexAccountDirs: [], log: vi.fn() })).toThrow('La bóveda no es JSON válido');

    expect(service.saveMcpCommonText).not.toHaveBeenCalled();
    expect(vault.set).not.toHaveBeenCalled();
  });

  it('migrateMcpCommonFile_sinFichero_noHaceNada', () => {
    const service = fakeService(null, 'saved');

    migrateMcpCommonFile({ path: '/p', service, vault: memoryVault(), newId: counter(), codexAccountDirs: [], log: vi.fn() });

    expect(service.saveMcpCommonText).not.toHaveBeenCalled();
  });
});
