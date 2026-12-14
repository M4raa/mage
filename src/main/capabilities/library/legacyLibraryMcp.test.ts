import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCapabilityPackage, type CapabilityEngine } from '../capabilityPackage';
import { migrateLegacyLibraryMcp, type LegacyMcpContext } from './legacyLibraryMcp';
import { librarySecretId } from './librarySecrets';
import type { LibraryInstallRecord } from './libraryState';

const CLAUDE_A = resolve('/u/.claude');
const CLAUDE_B = resolve('/u/.claude-b');
const CODEX_A = resolve('/u/.codex');

interface RecordSpec {
  readonly id?: string;
  readonly engine?: CapabilityEngine;
  readonly accountDir?: string;
  readonly enabled?: boolean;
  readonly secrets?: readonly string[];
}

function mcpRecord({ id = 'exa-mcp', engine = 'claude', accountDir = CLAUDE_A, enabled = true, secrets = ['EXA_API_KEY'] }: RecordSpec = {}): LibraryInstallRecord {
  const pkg = parseCapabilityPackage({
    id,
    version: '3.4.3',
    source: { url: 'https://registry.npmjs.org/x.tgz', sha256: '0'.repeat(64) },
    license: 'MIT',
    kind: 'mcp',
    engines: ['claude', 'codex'],
    files: [],
    requires: { commands: ['npx'], ...(secrets.length > 0 ? { secrets: [...secrets] } : {}) },
    native: { type: 'mcpStdio', name: 'exa', command: 'npx', args: ['-y', 'exa-mcp-server@3.4.3'] },
  });
  return { packageId: id, engine, accountDir, version: '3.4.3', enabled, package: pkg };
}

function context(values: Readonly<Record<string, string>>, platform: NodeJS.Platform = 'linux'): LegacyMcpContext {
  return { lookup: (id) => values[id] ?? null, platform, caseInsensitive: false };
}

const keyOf = (record: LibraryInstallRecord): string => librarySecretId(record, 'EXA_API_KEY', false);
const parsed = (text: string | null): Record<string, Record<string, unknown>> => JSON.parse(text ?? 'null');

describe('migrateLegacyLibraryMcp', () => {
  it('migrateLegacyLibraryMcp_sinMcpConClave_nadaQueHacer', () => {
    // Arrange
    const native = mcpRecord({ id: 'context7', secrets: [] });
    // Act
    const result = migrateLegacyLibraryMcp(null, [native], context({}));
    // Assert
    expect(result).toEqual({ text: null, done: [], secretIds: [], moved: 0, dropped: 0 });
  });

  it('migrateLegacyLibraryMcp_sinFicheroComun_loCreaConLaClaveYSoloEnSuCuenta', () => {
    // Arrange
    const record = mcpRecord();
    // Act
    const result = migrateLegacyLibraryMcp(null, [record], context({ [keyOf(record)]: 'k-1' }));
    // Assert
    expect(parsed(result.text)).toEqual({
      mcpServers: { exa: { type: 'stdio', command: 'npx', args: ['-y', 'exa-mcp-server@3.4.3'], env: { EXA_API_KEY: 'k-1' } } },
      mageOnlyIn: { exa: [`claude|${CLAUDE_A}`] },
    });
    expect(result.done).toEqual([record]);
    expect(result.secretIds).toEqual([keyOf(record)]);
    expect([result.moved, result.dropped]).toEqual([1, 0]);
  });

  it('migrateLegacyLibraryMcp_windows_envuelveNpxEnCmd', () => {
    // Arrange
    const record = mcpRecord();
    // Act
    const result = migrateLegacyLibraryMcp(null, [record], context({ [keyOf(record)]: 'k' }, 'win32'));
    // Assert
    expect(parsed(result.text)['mcpServers']!['exa']).toMatchObject({ command: 'cmd', args: ['/c', 'npx', '-y', 'exa-mcp-server@3.4.3'] });
  });

  it('migrateLegacyLibraryMcp_desactivado_vaADesactivadosYConservaLoDelUsuario', () => {
    // Arrange
    const record = mcpRecord({ enabled: false, engine: 'codex', accountDir: CODEX_A });
    const common = JSON.stringify({ mcpServers: { mio: { command: 'x' } }, otra: 1 });
    // Act
    const result = migrateLegacyLibraryMcp(common, [record], context({ [keyOf(record)]: 'k' }));
    // Assert
    const root = parsed(result.text);
    expect(root['mcpServers']).toEqual({ mio: { command: 'x' } });
    expect(root['mageDisabledServers']!['exa']).toMatchObject({ env: { EXA_API_KEY: 'k' } });
    expect(root['mageOnlyIn']).toEqual({ exa: [`codex|${CODEX_A}`] });
    expect(root['otra']).toBe(1);
  });

  it('migrateLegacyLibraryMcp_mismoNombreQueUnComun_noLoPasaYLoQuita', () => {
    // Arrange
    const record = mcpRecord();
    const common = JSON.stringify({ mageDisabledServers: { exa: { command: 'mio' } } });
    // Act
    const result = migrateLegacyLibraryMcp(common, [record], context({ [keyOf(record)]: 'k' }));
    // Assert
    expect(result.text).toBeNull();
    expect(result.done).toEqual([record]);
    expect(result.secretIds).toEqual([keyOf(record)]);
    expect([result.moved, result.dropped]).toEqual([0, 1]);
  });

  it('migrateLegacyLibraryMcp_sinSuClaveEnLaBoveda_noLoPasaYLoQuita', () => {
    // Arrange
    const record = mcpRecord();
    // Act
    const result = migrateLegacyLibraryMcp(null, [record], context({}));
    // Assert
    expect(result.text).toBeNull();
    expect([result.moved, result.dropped]).toEqual([0, 1]);
  });

  it('migrateLegacyLibraryMcp_dosCuentasMismaClave_unSoloComunEnLasDos', () => {
    // Arrange
    const a = mcpRecord();
    const b = mcpRecord({ accountDir: CLAUDE_B });
    // Act
    const result = migrateLegacyLibraryMcp(null, [a, b], context({ [keyOf(a)]: 'k', [keyOf(b)]: 'k' }));
    // Assert
    const root = parsed(result.text);
    expect(Object.keys(root['mcpServers']!)).toEqual(['exa']);
    expect(root['mageOnlyIn']).toEqual({ exa: [`claude|${CLAUDE_A}`, `claude|${CLAUDE_B}`] });
    expect(result.moved).toBe(2);
  });

  it('migrateLegacyLibraryMcp_dosCuentasClavesDistintas_segundoConSufijo', () => {
    // Arrange
    const a = mcpRecord();
    const b = mcpRecord({ accountDir: CLAUDE_B });
    // Act
    const result = migrateLegacyLibraryMcp(null, [a, b], context({ [keyOf(a)]: 'k-a', [keyOf(b)]: 'k-b' }));
    // Assert
    const root = parsed(result.text);
    expect(root['mcpServers']!['exa-2']).toMatchObject({ env: { EXA_API_KEY: 'k-b' } });
    expect(root['mageOnlyIn']).toEqual({ exa: [`claude|${CLAUDE_A}`], 'exa-2': [`claude|${CLAUDE_B}`] });
  });

  it('migrateLegacyLibraryMcp_comunIlegible_lanza', () => {
    expect(() => migrateLegacyLibraryMcp('{', [mcpRecord()], context({}))).toThrow();
  });
});
