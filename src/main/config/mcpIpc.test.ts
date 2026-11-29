import { describe, expect, it, vi } from 'vitest';
import { IpcChannel } from '@shared/ipc';
import { localized } from '@shared/i18n/localizedText';
import type { McpInventory, McpWriteResult } from '@shared/mcp';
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

// FS y bóveda en memoria: lo que se guarda se puede volver a leer. El resto de deps no se tocan en estos canales.
function register(commonText: string | null, options: { readonly vault?: Record<string, string>; readonly usable?: boolean } = {}): Harness {
  const handlers = new Map<string, Handler>();
  const files = new Map<string, string>(commonText === null ? [] : [[COMMON_PATH, commonText]]);
  const vault = new Map(Object.entries(options.vault ?? {}));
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
    agySync: { state: () => ({ auto: false, exported: [], secretsConfirmed: [], lastSyncAt: null, lastError: null }) },
    commonSecrets: {
      vault: { set: (id: string, value: string) => void vault.set(id, value), get: (id: string) => vault.get(id) ?? null, delete: (id: string) => void vault.delete(id) },
      usable: () => options.usable ?? true,
      newId: () => `nuevo${++n}`,
    },
    onSharedChanged: vi.fn(),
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

  it('registerMcpIpc_ningunCanalDevuelveLosValoresGuardados', () => {
    expect([...register(WITH_REF).handlers.keys()]).not.toContain('mcp:commonReveal');
  });
});
