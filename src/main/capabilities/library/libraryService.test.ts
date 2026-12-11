import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCapabilityPackage, type CapabilityEngine } from '../capabilityPackage';
import { sha256Hex } from '../legacyOwnedFiles';
import { createMemoryCapabilityFs } from '../memoryCapabilityFs';
import { ownershipRegistryPath, saveOwnershipRegistry, OWNERSHIP_SCHEMA_VERSION, type OwnershipEntry } from '../ownershipRegistry';
import { LibraryService, type LibraryTarget } from './libraryService';
import { EMPTY_LIBRARY_STATE, libraryStatePath, loadLibraryState, saveLibraryState, type LibraryInstallRecord } from './libraryState';

const ROOT = resolve('/mage-test');
const USER_DATA = join(ROOT, 'userData');
const CLAUDE_A = join(ROOT, '.claude');
const CLAUDE_B = join(ROOT, '.claude-b');
const CODEX_A = join(ROOT, '.codex');
const SKILL = 'legacy-skill';
const SKILL_FILES: Readonly<Record<string, string>> = { 'SKILL.md': '---\nname: legacy-skill\ndescription: Copia de antes\n---\n', LICENSE: 'MIT License\n' };

function setup(caseInsensitivePaths = false) {
  const mem = createMemoryCapabilityFs();
  const service = new LibraryService({ fs: mem.fs, userDataDir: USER_DATA, caseInsensitivePaths });
  const installs = (): readonly LibraryInstallRecord[] => loadLibraryState(mem.fs, libraryStatePath(USER_DATA)).installs;
  return { service, mem, installs };
}

type Harness = ReturnType<typeof setup>;

const target = (packageId: string, accountDir: string, engine: CapabilityEngine = 'claude'): LibraryTarget => ({ packageId, engine, accountDir });
const skillPath = (dir: string, file: string): string => resolve(join(dir, 'skills', SKILL, file));

interface LegacyInstall {
  readonly dir: string;
  readonly engine: CapabilityEngine;
  readonly enabled?: boolean;
}

// Lo que dejó una versión anterior al copiar una skill de su catálogo: sus ficheros, su registro de propiedad y su
// instalación en library.json, con el paquete copiado.
function seedLegacySkill(h: Harness, installs: readonly LegacyInstall[], extra: readonly LibraryInstallRecord[] = []): void {
  const files = Object.entries(SKILL_FILES).map(([relPath, text]) => ({ relPath, sha256: sha256Hex(Buffer.from(text)) }));
  const pkg = parseCapabilityPackage({
    id: SKILL,
    version: '1.0.0',
    source: { url: 'https://example.com/legacy', sha256: files[0]!.sha256 },
    license: 'MIT',
    kind: 'skill',
    engines: ['claude', 'codex'],
    files,
    requires: {},
  });
  const entries: OwnershipEntry[] = [];
  for (const { dir, engine, enabled } of installs) {
    if (enabled === false) continue;
    for (const { relPath, sha256 } of files) {
      h.mem.put(skillPath(dir, relPath), SKILL_FILES[relPath]!);
      entries.push({ packageId: SKILL, engine, scope: 'user', absPath: skillPath(dir, relPath), sha256 });
    }
  }
  saveOwnershipRegistry(h.mem.fs, ownershipRegistryPath(USER_DATA), { version: OWNERSHIP_SCHEMA_VERSION, entries });
  const records = installs.map(({ dir, engine, enabled }): LibraryInstallRecord => ({ packageId: SKILL, engine, accountDir: dir, version: '1.0.0', enabled: enabled ?? true, package: pkg }));
  saveLibraryState(h.mem.fs, libraryStatePath(USER_DATA), { ...EMPTY_LIBRARY_STATE, installs: [...records, ...extra] });
}

// Un MCP nativo que instaló una versión anterior, con el mismo id que una carpeta de skills.
function nativeMcpRecord(packageId: string, accountDir: string): LibraryInstallRecord {
  const pkg = parseCapabilityPackage({
    id: packageId,
    version: '1.0.0',
    source: { url: 'https://example.com/mcp', sha256: '0'.repeat(64) },
    license: 'MIT',
    kind: 'mcp',
    engines: ['claude'],
    files: [],
    requires: {},
    native: { type: 'mcpStdio', name: packageId, command: 'npx', args: ['-y', 'x'] },
  });
  return { packageId, engine: 'claude', accountDir, version: '1.0.0', enabled: true, package: pkg };
}

describe('LibraryService.skillInstallOf', () => {
  it('skillInstallOf_legacySkill_returnsItsTarget', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude' }]);

    expect(h.service.skillInstallOf('claude', CLAUDE_A, SKILL)).toEqual(target(SKILL, CLAUDE_A));
  });

  it('skillInstallOf_otherAccountOrEngine_returnsNull', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude' }]);

    expect(h.service.skillInstallOf('claude', CLAUDE_B, SKILL)).toBeNull();
    expect(h.service.skillInstallOf('codex', CLAUDE_A, SKILL)).toBeNull();
  });

  it('skillInstallOf_accountDirInOtherCase_matchesWhenCaseInsensitive', () => {
    const h = setup(true);
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude' }]);

    expect(h.service.skillInstallOf('claude', CLAUDE_A.toUpperCase(), SKILL)).toEqual(target(SKILL, CLAUDE_A));
  });

  it('skillInstallOf_nativeRecordWithSameId_returnsNull', () => {
    const h = setup();
    seedLegacySkill(h, [], [nativeMcpRecord('web-mcp', CLAUDE_A)]);

    expect(h.service.skillInstallOf('claude', CLAUDE_A, 'web-mcp')).toBeNull();
  });

  it('skillInstallOf_withoutLibraryState_returnsNull', () => {
    const h = setup();

    expect(h.service.skillInstallOf('claude', CLAUDE_A, SKILL)).toBeNull();
  });
});

describe('LibraryService.removeSkill', () => {
  it('removeSkill_intact_removesFilesAndRecord', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude' }]);

    const result = h.service.removeSkill(target(SKILL, CLAUDE_A));

    expect(result).toEqual({ status: 'done' });
    expect(h.mem.files.has(skillPath(CLAUDE_A, 'SKILL.md'))).toBe(false);
    expect(h.mem.files.has(skillPath(CLAUDE_A, 'LICENSE'))).toBe(false);
    expect(h.installs()).toEqual([]);
  });

  it('removeSkill_codexInstall_removesItsFolderOnly', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CODEX_A, engine: 'codex' }, { dir: CLAUDE_A, engine: 'claude' }]);

    h.service.removeSkill(target(SKILL, CODEX_A, 'codex'));

    expect(h.mem.files.has(skillPath(CODEX_A, 'SKILL.md'))).toBe(false);
    expect(h.mem.files.has(skillPath(CLAUDE_A, 'SKILL.md'))).toBe(true);
    expect(h.installs().map((i) => i.engine)).toEqual(['claude']);
  });

  it('removeSkill_twoAccounts_removesOneKeepsOther', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude' }, { dir: CLAUDE_B, engine: 'claude' }]);

    h.service.removeSkill(target(SKILL, CLAUDE_B));

    expect(h.mem.files.has(skillPath(CLAUDE_A, 'SKILL.md'))).toBe(true);
    expect(h.mem.files.has(skillPath(CLAUDE_B, 'SKILL.md'))).toBe(false);
    expect(h.installs().map((i) => i.accountDir)).toEqual([CLAUDE_A]);
  });

  it('removeSkill_disabledRecord_onlyDropsTheRecord', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude', enabled: false }]);

    expect(h.service.removeSkill(target(SKILL, CLAUDE_A))).toEqual({ status: 'done' });
    expect(h.installs()).toEqual([]);
  });

  it('removeSkill_modifiedByUser_returnsModifiedAndKeepsRecord', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude' }]);
    h.mem.put(skillPath(CLAUDE_A, 'SKILL.md'), 'cambiado por el usuario');

    const result = h.service.removeSkill(target(SKILL, CLAUDE_A));

    expect(result).toEqual({ status: 'modifiedByUser', items: [skillPath(CLAUDE_A, 'SKILL.md')] });
    expect(h.installs()).toHaveLength(1);
  });

  it('removeSkill_modifiedByUserDiscardingChanges_removesFilesAndRecord', () => {
    const h = setup();
    seedLegacySkill(h, [{ dir: CLAUDE_A, engine: 'claude' }]);
    h.mem.put(skillPath(CLAUDE_A, 'SKILL.md'), 'cambiado por el usuario');

    const result = h.service.removeSkill(target(SKILL, CLAUDE_A), true);

    expect(result).toEqual({ status: 'done' });
    expect(h.mem.files.has(skillPath(CLAUDE_A, 'SKILL.md'))).toBe(false);
    expect(h.installs()).toEqual([]);
  });

  it('removeSkill_notInstalled_throwsWithPackageId', () => {
    const h = setup();

    expect(() => h.service.removeSkill(target(SKILL, CLAUDE_A))).toThrow(SKILL);
  });

  it('removeSkill_nativeRecord_throwsAndKeepsState', () => {
    const h = setup();
    seedLegacySkill(h, [], [nativeMcpRecord('web-mcp', CLAUDE_A)]);

    expect(() => h.service.removeSkill(target('web-mcp', CLAUDE_A))).toThrow(/no es una skill copiada/);
    expect(h.installs()).toHaveLength(1);
  });
});
