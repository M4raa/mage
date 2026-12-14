import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createMemoryCapabilityFs } from './memoryCapabilityFs';
import { sha256Hex, uninstallOwnedFiles, type OwnedFilesContext, type OwnedFilesRef } from './legacyOwnedFiles';
import { loadOwnershipRegistry, saveOwnershipRegistry, OWNERSHIP_SCHEMA_VERSION, type OwnershipEntry } from './ownershipRegistry';

const ROOT = resolve('/fake');
const REGISTRY_PATH = join(ROOT, 'userData', 'capabilities', 'ownership.json');
const TARGET_ROOT = join(ROOT, 'cfg', 'skills', 'demo-skill');
const ROOT_A = join(ROOT, 'cfgA', 'skills', 'demo-skill');
const ROOT_B = join(ROOT, 'cfgB', 'skills', 'demo-skill');
const FILES: Readonly<Record<string, string>> = { 'SKILL.md': 'hola v1', 'scripts/run.sh': 'echo v1' };
const refFor = (targetRoot: string): OwnedFilesRef => ({ packageId: 'demo-skill', engine: 'claude', scope: 'user', targetRoot });
const REF = refFor(TARGET_ROOT);

function setup(caseInsensitivePaths = false) {
  const mem = createMemoryCapabilityFs();
  const ctx: OwnedFilesContext = { fs: mem.fs, registryPath: REGISTRY_PATH, caseInsensitivePaths };
  const text = (path: string): string => mem.fs.readFile(path).toString('utf8');
  // Lo que dejó una versión anterior al copiar la skill: sus ficheros y su registro de propiedad.
  const seedCopy = (targetRoot: string): void => {
    const entries: OwnershipEntry[] = Object.entries(FILES).map(([relPath, body]) => {
      const absPath = join(targetRoot, relPath);
      mem.put(absPath, body);
      return { packageId: 'demo-skill', engine: 'claude', scope: 'user', absPath, sha256: sha256Hex(Buffer.from(body)) };
    });
    const registry = loadOwnershipRegistry(mem.fs, REGISTRY_PATH);
    saveOwnershipRegistry(mem.fs, REGISTRY_PATH, { version: OWNERSHIP_SCHEMA_VERSION, entries: [...registry.entries, ...entries] });
  };
  return { ...mem, ctx, text, seedCopy };
}

describe('uninstallOwnedFiles', () => {
  it('uninstallOwnedFiles_intactFiles_removesFilesAndKeepsOtherEntries', () => {
    // Arrange
    const { ctx, seedCopy, fs } = setup();
    seedCopy(TARGET_ROOT);
    const other = { packageId: 'otro-paquete', engine: 'claude', scope: 'user', absPath: join(ROOT, 'otra', 'x.md'), sha256: 'c'.repeat(64) } as const;
    const registry = loadOwnershipRegistry(ctx.fs, REGISTRY_PATH);
    saveOwnershipRegistry(ctx.fs, REGISTRY_PATH, { ...registry, entries: [...registry.entries, other] });
    // Act
    const result = uninstallOwnedFiles(ctx, REF);
    // Assert
    expect(result).toEqual({
      status: 'uninstalled',
      removed: [join(TARGET_ROOT, 'SKILL.md'), join(TARGET_ROOT, 'scripts/run.sh')],
    });
    expect(fs.exists(join(TARGET_ROOT, 'SKILL.md'))).toBe(false);
    expect(fs.exists(join(TARGET_ROOT, 'scripts/run.sh'))).toBe(false);
    expect(loadOwnershipRegistry(ctx.fs, REGISTRY_PATH).entries).toEqual([other]);
  });

  it('uninstallOwnedFiles_modifiedFile_returnsModifiedByUserAndDeletesNothing', () => {
    // Arrange
    const { ctx, put, text, seedCopy, fs } = setup();
    seedCopy(TARGET_ROOT);
    const script = join(TARGET_ROOT, 'scripts/run.sh');
    put(script, 'echo del usuario');
    const registryBefore = text(REGISTRY_PATH);
    // Act
    const result = uninstallOwnedFiles(ctx, REF);
    // Assert
    expect(result).toEqual({ status: 'modifiedByUser', paths: [script] });
    expect(fs.exists(join(TARGET_ROOT, 'SKILL.md'))).toBe(true);
    expect(fs.exists(script)).toBe(true);
    expect(text(REGISTRY_PATH)).toBe(registryBefore);
  });

  it('uninstallOwnedFiles_modifiedFileWithDiscardChanges_removesItAndTheEntries', () => {
    // Arrange
    const { ctx, put, seedCopy, fs } = setup();
    seedCopy(TARGET_ROOT);
    const script = join(TARGET_ROOT, 'scripts/run.sh');
    put(script, 'echo del usuario');
    const added = join(TARGET_ROOT, 'notas-del-usuario.md');
    put(added, 'mío');
    // Act
    const result = uninstallOwnedFiles(ctx, REF, true);
    // Assert
    expect(result.status).toBe('uninstalled');
    expect(fs.exists(script)).toBe(false);
    expect(fs.exists(join(TARGET_ROOT, 'SKILL.md'))).toBe(false);
    expect(fs.exists(added)).toBe(true);
    expect(loadOwnershipRegistry(ctx.fs, REGISTRY_PATH).entries).toEqual([]);
  });

  it('uninstallOwnedFiles_ownFileAlreadyMissing_removesEntry', () => {
    // Arrange
    const { ctx, seedCopy, fs } = setup();
    seedCopy(TARGET_ROOT);
    fs.removeFile(join(TARGET_ROOT, 'SKILL.md'));
    // Act
    const result = uninstallOwnedFiles(ctx, REF);
    // Assert
    expect(result).toEqual({ status: 'uninstalled', removed: [join(TARGET_ROOT, 'scripts/run.sh')] });
    expect(loadOwnershipRegistry(ctx.fs, REGISTRY_PATH).entries).toEqual([]);
  });

  it('uninstallOwnedFiles_notRegistered_returnsNotInstalled', () => {
    // Arrange
    const { ctx } = setup();
    // Act
    const result = uninstallOwnedFiles(ctx, REF);
    // Assert
    expect(result).toEqual({ status: 'notInstalled' });
  });

  it('uninstallOwnedFiles_otherScope_returnsNotInstalled', () => {
    // Arrange
    const { ctx, seedCopy, fs } = setup();
    seedCopy(TARGET_ROOT);
    // Act
    const result = uninstallOwnedFiles(ctx, { ...REF, scope: 'project' });
    // Assert
    expect(result).toEqual({ status: 'notInstalled' });
    expect(fs.exists(join(TARGET_ROOT, 'SKILL.md'))).toBe(true);
  });

  it('uninstallOwnedFiles_rootDifferingOnlyInCase_caseInsensitive_removesIt', () => {
    // Arrange
    const { ctx, seedCopy, fs } = setup(true);
    seedCopy(TARGET_ROOT);
    // Act
    const result = uninstallOwnedFiles(ctx, refFor(TARGET_ROOT.toUpperCase()));
    // Assert
    expect(result.status).toBe('uninstalled');
    expect(fs.exists(join(TARGET_ROOT, 'SKILL.md'))).toBe(false);
  });

  it('uninstallOwnedFiles_samePackageInTwoAccounts_removesOnlyThatAccountFiles', () => {
    // Arrange
    const { ctx, seedCopy, fs } = setup();
    seedCopy(ROOT_A);
    seedCopy(ROOT_B);
    // Act
    const result = uninstallOwnedFiles(ctx, refFor(ROOT_B));
    // Assert
    expect(result).toEqual({
      status: 'uninstalled',
      removed: [join(ROOT_B, 'SKILL.md'), join(ROOT_B, 'scripts/run.sh')],
    });
    expect(fs.exists(join(ROOT_A, 'SKILL.md'))).toBe(true);
    expect(fs.exists(join(ROOT_A, 'scripts/run.sh'))).toBe(true);
    const paths = loadOwnershipRegistry(ctx.fs, REGISTRY_PATH).entries.map((e) => e.absPath);
    expect(paths).toEqual([join(ROOT_A, 'SKILL.md'), join(ROOT_A, 'scripts/run.sh')]);
  });

  it('uninstallOwnedFiles_otherAccountModified_ignoresIt', () => {
    // Arrange
    const { ctx, seedCopy, put, text } = setup();
    seedCopy(ROOT_A);
    seedCopy(ROOT_B);
    put(join(ROOT_A, 'SKILL.md'), 'texto del usuario');
    // Act
    const result = uninstallOwnedFiles(ctx, refFor(ROOT_B));
    // Assert
    expect(result.status).toBe('uninstalled');
    expect(text(join(ROOT_A, 'SKILL.md'))).toBe('texto del usuario');
  });

  it('uninstallOwnedFiles_corruptRegistry_throwsWithoutDeleting', () => {
    // Arrange
    const { ctx, seedCopy, put, fs } = setup();
    seedCopy(TARGET_ROOT);
    put(REGISTRY_PATH, '{ roto');
    // Act / Assert
    expect(() => uninstallOwnedFiles(ctx, REF)).toThrow(/corrupto/);
    expect(fs.exists(join(TARGET_ROOT, 'SKILL.md'))).toBe(true);
  });
});
