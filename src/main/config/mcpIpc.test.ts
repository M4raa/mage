import { describe, expect, it, vi } from 'vitest';
import { IpcChannel } from '@shared/ipc';
import { localized } from '@shared/i18n/localizedText';
import type { McpImportPreview, McpInventory, McpWriteResult } from '@shared/mcp';
import { esText } from '@testing/localizedText';
import { registerMcpIpc, type McpIpcDeps } from './mcpIpc';
import { mcpCommonVersion } from './mcpInventory';
import { SharedConfigService, type SharedConfigDeps } from './sharedConfigService';

const COMMON_PATH = '/userData/shared-config/mcp-common.json';

type Handler = (event: unknown, ...args: never[]) => unknown;

interface Harness {
  readonly handlers: Map<string, Handler>;
  readonly files: Map<string, string>;
  readonly vault: Map<string, string>;
}

interface RegisterOptions {
  readonly vault?: Record<string, string>;
  readonly usable?: boolean;
  // Otros ficheros del FS en memoria (p. ej. una fuente de importación).
  readonly files?: Record<string, string>;
  readonly agyCleanup?: Partial<McpIpcDeps['agyCleanup']>;
  // Un borrado de la bóveda que falla (p. ej. `secrets.json` corrupto).
  readonly failingDelete?: boolean;
  // Un valor que está pero no se descifra (fichero copiado de otro usuario).
  readonly failingGet?: boolean;
}

// FS y bóveda en memoria: lo que se guarda se puede volver a leer. El resto de deps no se tocan en estos canales.
function register(commonText: string | null, options: RegisterOptions = {}): Harness {
  const handlers = new Map<string, Handler>();
  const files = new Map<string, string>([...(commonText === null ? [] : [[COMMON_PATH, commonText] as const]), ...Object.entries(options.files ?? {})]);
  const vault = new Map(Object.entries(options.vault ?? {}));
  const deleteSecret = (id: string): void => {
    if (options.failingDelete === true) throw new Error('La bóveda no es JSON válido');
    vault.delete(id);
  };
  const getSecret = (id: string): string | null => {
    if (options.failingGet === true) throw new Error('No se puede descifrar');
    return vault.get(id) ?? null;
  };
  const fsDeps: SharedConfigDeps = {
    exists: (path) => files.has(path),
    readFile: (path) => files.get(path) ?? '',
    writeFile: (path, data) => void files.set(path, data),
    rename: (from, to) => {
      files.set(to, files.get(from) ?? '');
      files.delete(from);
    },
    removeFile: (path) => void files.delete(path),
    tempSuffix: () => 'tmp',
    ensureDir: vi.fn(),
    log: vi.fn(),
  };
  let n = 0;
  registerMcpIpc({
    handle: ((channel, listener) => void handlers.set(channel, listener)) satisfies McpIpcDeps['handle'],
    service: new SharedConfigService(fsDeps),
    fs: { exists: (path: string) => files.has(path), readFile: (path: string) => files.get(path) ?? '', listDir: () => [] },
    commonPath: () => COMMON_PATH,
    accounts: () => [],
    legacySharedPath: () => '/legacy/mcp-shared.json',
    desktopDirs: () => [],
    agyConfigPath: () => '/agy/mcp_config.json',
    agyCleanup: { pending: () => null, answer: vi.fn(), ...options.agyCleanup },
    commonSecrets: {
      vault: { set: (id: string, value: string) => void vault.set(id, value), get: getSecret, delete: deleteSecret },
      usable: () => options.usable ?? true,
      newId: () => `nuevo${++n}`,
    },
  } as unknown as McpIpcDeps);
  return { handlers, files, vault };
}

function mutate(harness: Harness, mutation: unknown): McpWriteResult {
  const handler = harness.handlers.get(IpcChannel.McpCommonMutate) as (event: unknown, params: unknown) => McpWriteResult;
  return handler(null, { expected: mcpCommonVersion(harness.files.get(COMMON_PATH) ?? null), mutation });
}

function commonOnDisk(harness: Harness): Record<string, Record<string, Record<string, unknown>>> {
  return JSON.parse(harness.files.get(COMMON_PATH) ?? '{}') as Record<string, Record<string, Record<string, unknown>>>;
}

const WITH_REF = JSON.stringify({ mcpServers: { a: { type: 'stdio', command: 'x', env: { A: { $secret: 'mcp-common:viejo' } } } } });

describe('registerMcpIpc McpCommonMutate', () => {
  it('McpCommonMutate_huellaDistintaALaDeDisco_staleConLaFraseDeMage', () => {
    const handler = register('{"mcpServers": {}}').handlers.get(IpcChannel.McpCommonMutate)!;

    const result = (handler as (event: unknown, params: unknown) => McpWriteResult)(null, { expected: 'huella-vieja', mutation: { op: 'remove', name: 'a' } });

    expect(result).toEqual({ status: 'stale', message: localized('mcp.main.commonChangedOutside') });
    expect(result.status === 'stale' && esText(result.message)).toBe('mcp-common.json ha cambiado fuera de esta pantalla. Se ha recargado: revisa la lista y repite el cambio.');
  });

  it('McpCommonMutate_quitarUnComun_borraSuSecretoDeLaBoveda', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo', otro: 'otro' } });

    const result = mutate(harness, { op: 'remove', name: 'a' });

    expect(result.status).toBe('saved');
    expect(commonOnDisk(harness).mcpServers).toEqual({});
    expect([...harness.vault.keys()]).toEqual(['otro']);
  });

  it('McpCommonMutate_valorNuevo_vaALaBovedaYElViejoSeBorra', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' } });
    const draft = { name: 'a', transport: 'stdio', command: 'x', argsText: '', url: '', env: [{ key: 'A', value: 'valor-nuevo' }], headers: [] };

    mutate(harness, { op: 'upsert', originalName: 'a', draft });

    expect(commonOnDisk(harness).mcpServers!.a!.env).toEqual({ A: { $secret: 'mcp-common:nuevo1' } });
    expect(Object.fromEntries(harness.vault)).toEqual({ 'mcp-common:nuevo1': 'valor-nuevo' });
    expect(harness.files.get(COMMON_PATH)).not.toContain('valor-nuevo');
  });

  it('McpCommonMutate_valorSinTocarYRenombrado_conservaLaReferencia', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' } });
    const draft = { name: 'b', transport: 'stdio', command: 'x', argsText: '', url: '', env: [{ key: 'A', value: null }], headers: [] };

    mutate(harness, { op: 'upsert', originalName: 'a', draft });

    expect(commonOnDisk(harness).mcpServers!.b!.env).toEqual({ A: { $secret: 'mcp-common:viejo' } });
    expect(harness.vault.get('mcp-common:viejo')).toBe('valor-viejo');
  });

  it('McpCommonMutate_cambiarYGuardarSinEscribir_conservaElSecretoAnterior', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' } });
    const draft = { name: 'a', transport: 'stdio', command: 'x', argsText: '', url: '', env: [{ key: 'A', value: '' }], headers: [] };

    expect(mutate(harness, { op: 'upsert', originalName: 'a', draft }).status).toBe('saved');

    expect(commonOnDisk(harness).mcpServers!.a!.env).toEqual({ A: { $secret: 'mcp-common:viejo' } });
    expect(harness.vault.get('mcp-common:viejo')).toBe('valor-viejo');
  });

  it('McpCommonMutate_quitarComunConBovedaNoUsable_dejaSuBorradoPendiente', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' }, usable: false });

    expect(mutate(harness, { op: 'remove', name: 'a' }).status).toBe('saved');

    expect(commonOnDisk(harness).mcpServers).toEqual({});
    expect(JSON.parse(harness.files.get(COMMON_PATH)!).magePendingSecretDeletes).toEqual(['mcp-common:viejo']);
    expect(harness.vault.has('mcp-common:viejo')).toBe(true);
  });

  it('McpCommonMutate_quitarComunYFallaElBorradoDeLaBoveda_seGuardaYElBorradoQuedaPendiente', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' }, failingDelete: true });

    const result = mutate(harness, { op: 'remove', name: 'a' });

    expect(result.status).toBe('saved');
    expect(result.status === 'saved' && result.notes.map((note) => note.key)).toEqual(['mcp.main.commonSecretForgetDeferred']);
    expect(JSON.parse(harness.files.get(COMMON_PATH)!).magePendingSecretDeletes).toEqual(['mcp-common:viejo']);
  });

  it('McpCommonMutate_quitarComunConBoveda_loBorraYLaListaDePendientesQuedaParaElArranque', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' } });

    mutate(harness, { op: 'remove', name: 'a' });

    expect(harness.vault.has('mcp-common:viejo')).toBe(false);
    expect(JSON.parse(harness.files.get(COMMON_PATH)!).magePendingSecretDeletes).toEqual(['mcp-common:viejo']);
  });

  it('McpCommonMutate_bovedaNoDisponible_elValorSeQuedaEnElFichero', () => {
    const harness = register('{"mcpServers": {}}', { usable: false });
    const draft = { name: 'a', transport: 'stdio', command: 'x', argsText: '', url: '', env: [{ key: 'A', value: 'valor-a' }], headers: [] };

    mutate(harness, { op: 'upsert', originalName: null, draft });

    expect(commonOnDisk(harness).mcpServers!.a!.env).toEqual({ A: 'valor-a' });
    expect(harness.vault.size).toBe(0);
  });
});

describe('registerMcpIpc McpInventoryLoad', () => {
  const load = (harness: Harness): McpInventory => (harness.handlers.get(IpcChannel.McpInventoryLoad) as (event: unknown, params: unknown) => McpInventory)(null, { projectDirs: [] });

  it('McpInventoryLoad_comunConValores_elRendererSoloRecibeLosNombres', () => {
    const harness = register(JSON.stringify({ mcpServers: { a: { command: 'x', env: { A: { $secret: 'mcp-common:viejo' }, B: 'valor-b' } } } }), { vault: { 'mcp-common:viejo': 'valor-viejo' } });

    const inventory = load(harness);

    expect(inventory.rows.find((row) => row.name === 'a')?.envKeys).toEqual(['A', 'B']);
    expect(JSON.stringify(inventory)).not.toMatch(/valor-|mcp-common:viejo/);
    expect(inventory.warnings).toEqual([]);
  });

  it('McpInventoryLoad_bovedaNoDisponibleConValoresEnClaro_avisaEnLaSeccion', () => {
    const harness = register(JSON.stringify({ mcpServers: { a: { command: 'x', env: { A: 'valor-a' } } } }), { usable: false });

    expect(load(harness).warnings).toEqual([localized('mcp.main.commonSecretsInClear', { count: '1' })]);
  });

  it('McpInventoryLoad_referenciaQueFaltaEnLaBoveda_marcaSoloLaVariableQueFalta', () => {
    const declared = { a: { command: 'x', env: { A: { $secret: 'mcp-common:viejo' }, B: { $secret: 'mcp-common:b' }, C: 'en-claro' } } };
    const harness = register(JSON.stringify({ mcpServers: declared }), { vault: { 'mcp-common:b': 'valor-b' } });

    const inventory = load(harness);

    expect(inventory.rows.find((row) => row.name === 'a')?.missingValues).toEqual(['A']);
    expect(JSON.stringify(inventory)).not.toMatch(/valor-|mcp-common:/);
  });

  it('McpInventoryLoad_valorQueNoSeDescifra_cuentaComoQueFalta', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' }, failingGet: true });

    expect(load(harness).rows.find((row) => row.name === 'a')?.missingValues).toEqual(['A']);
  });

  // agy recibe los valores de la bóveda por sesión: ya no hay copia sin confirmar de la que avisar.
  it('McpInventoryLoad_comunConValoresDeLaBoveda_noAvisaDeAgy', () => {
    const harness = register(WITH_REF, { vault: { 'mcp-common:viejo': 'valor-viejo' } });

    expect(load(harness).warnings).toEqual([]);
  });

  it('McpAgyCleanupAnswer_respuestaValida_laPasaTalCual', () => {
    const answer = vi.fn(() => ({ status: 'done' as const, backupPath: null }));
    const harness = register(WITH_REF, { agyCleanup: { answer } });

    const result = (harness.handlers.get(IpcChannel.McpAgyCleanupAnswer) as (event: unknown, raw: unknown) => unknown)(null, { remove: true, expected: 'h' });

    expect(result).toEqual({ status: 'done', backupPath: null });
    expect(answer).toHaveBeenCalledWith({ remove: true, expected: 'h' });
  });

  it('McpAgyCleanupAnswer_sinDecision_lanzaConElValorSinTocarNada', () => {
    const answer = vi.fn();
    const harness = register(WITH_REF, { agyCleanup: { answer } });
    const handler = harness.handlers.get(IpcChannel.McpAgyCleanupAnswer) as (event: unknown, raw: unknown) => unknown;

    expect(() => handler(null, { expected: 'h' })).toThrow('{"expected":"h"}');
    expect(answer).not.toHaveBeenCalled();
  });

  it('McpAgyCleanupLoad_devuelveLoPendiente', () => {
    const pending = { path: '/agy/mcp_config.json', names: ['db'], expected: 'h' };
    const harness = register(WITH_REF, { agyCleanup: { pending: () => pending } });

    expect((harness.handlers.get(IpcChannel.McpAgyCleanupLoad) as () => unknown)()).toEqual(pending);
  });

  it('registerMcpIpc_ningunCanalDevuelveLosValoresGuardados', () => {
    expect([...register(WITH_REF).handlers.keys()]).not.toContain('mcp:commonReveal');
  });
});

describe('registerMcpIpc McpImportPreview', () => {
  const LEGACY_PATH = '/legacy/mcp-shared.json';
  const ORIGIN = { type: 'stdio', command: 'x', env: { A: 'valor-a' } };
  const preview = (harness: Harness): McpImportPreview => (harness.handlers.get(IpcChannel.McpImportPreview) as (event: unknown, params: unknown) => McpImportPreview)(null, { projectDirs: [] });
  const migrated = JSON.stringify({ mcpServers: { a: { ...ORIGIN, env: { A: { $secret: 'mcp-common:viejo' } } } } });

  it('McpImportPreview_comunMigradoIgualASuOrigen_saleIgual', () => {
    const harness = register(migrated, { vault: { 'mcp-common:viejo': 'valor-a' }, files: { [LEGACY_PATH]: JSON.stringify({ mcpServers: { a: ORIGIN } }) } });

    const result = preview(harness);

    expect(result.candidates.map((candidate) => candidate.status)).toEqual(['same']);
    expect(JSON.stringify(result)).not.toContain('valor-a');
  });

  it('McpImportPreview_comunMigradoConOtroValor_saleDiferente', () => {
    const harness = register(migrated, { vault: { 'mcp-common:viejo': 'otro-valor' }, files: { [LEGACY_PATH]: JSON.stringify({ mcpServers: { a: ORIGIN } }) } });

    expect(preview(harness).candidates.map((candidate) => candidate.status)).toEqual(['different']);
  });
});
