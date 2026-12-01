import { join, resolve, sep } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { SkillFileParams } from '@shared/capabilities';
import type { LibraryActionResult, LibraryTarget } from '@shared/ipc';
import type { OverviewFs } from './capabilitiesOverview';
import { readSkillFile, SKILL_MAX_BYTES, skillFileCandidates, splitSkillName, uninstallSkill, type SkillUninstallDeps } from './skillFiles';

function memoryFs(files: ReadonlyMap<string, string>): OverviewFs {
  return {
    exists: (path) => files.has(path),
    readFile: (path) => Buffer.from(files.get(path) ?? ''),
    listFiles: (dir) => [...files.keys()].filter((key) => key.startsWith(dir + sep)),
  };
}

const ACCOUNT = resolve('home', '.claude');
const PROJECT = resolve('work', 'repo');
const skill = (name: string, origin: SkillFileParams['origin']): SkillFileParams => ({ accountDir: ACCOUNT, name, origin });

describe('skillFileCandidates', () => {
  it('skillFileCandidates_conCarpeta_buscaLaCarpetaNoElNombre', () => {
    const fs = memoryFs(new Map());

    const result = skillFileCandidates({ fs, projectDir: null }, { ...skill('tdd-workflow', 'user'), folder: 'ecc-tdd-workflow' });

    expect(result).toEqual([join(ACCOUNT, 'skills', 'ecc-tdd-workflow', 'SKILL.md')]);
  });

  it('skillFileCandidates_sinCarpeta_comoHoy', () => {
    const fs = memoryFs(new Map());

    const result = skillFileCandidates({ fs, projectDir: null }, skill('tdd-workflow', 'user'));

    expect(result).toEqual([join(ACCOUNT, 'skills', 'tdd-workflow', 'SKILL.md')]);
  });
});

describe('readSkillFile', () => {
  it('readSkillFile_usuario_leeSuSkillMd', () => {
    const file = join(ACCOUNT, 'skills', 'caveman', 'SKILL.md');
    const fs = memoryFs(new Map([[file, '# caveman']]));

    const result = readSkillFile({ fs, projectDir: null }, skill('caveman', 'user'));

    expect(result).toEqual({ state: 'ok', path: file, content: '# caveman' });
  });

  it('readSkillFile_proyectoSinCarpeta_missing', () => {
    const fs = memoryFs(new Map([[join(PROJECT, '.claude', 'skills', 'x', 'SKILL.md'), 'x']]));

    const result = readSkillFile({ fs, projectDir: null }, skill('x', 'project'));

    expect(result).toEqual({ state: 'missing' });
  });

  it('readSkillFile_proyectoConCarpeta_leeElDeLaCarpeta', () => {
    const file = join(PROJECT, '.claude', 'skills', 'tocar-main', 'SKILL.md');
    const fs = memoryFs(new Map([[file, 'main']]));

    const result = readSkillFile({ fs, projectDir: PROJECT }, skill('tocar-main', 'project'));

    expect(result).toEqual({ state: 'ok', path: file, content: 'main' });
  });

  it('readSkillFile_organizacionConPrefijo_buscaEnSynced', () => {
    const file = join(ACCOUNT, 'skills', 'synced', 'o_u', 'docx', 'SKILL.md');
    const fs = memoryFs(new Map([[file, 'docx']]));

    const result = readSkillFile({ fs, projectDir: null }, skill('anthropic-skills:docx', 'organization'));

    expect(result).toEqual({ state: 'ok', path: file, content: 'docx' });
  });

  it('readSkillFile_plugin_usaElInstallPath', () => {
    const install = join(ACCOUNT, 'plugins', 'cache', 'mk', 'figma', '1.0.0');
    const file = join(install, 'skills', 'figma-use', 'SKILL.md');
    const installed = JSON.stringify({ version: 2, plugins: { 'figma@mk': [{ scope: 'user', installPath: install }] } });
    const fs = memoryFs(new Map([[join(ACCOUNT, 'plugins', 'installed_plugins.json'), installed], [file, 'figma']]));

    const result = readSkillFile({ fs, projectDir: null }, skill('figma:figma-use', 'plugin'));

    expect(result).toEqual({ state: 'ok', path: file, content: 'figma' });
  });

  it('readSkillFile_pluginConInstallPathFueraDePlugins_missing', () => {
    const install = resolve('elsewhere', 'figma');
    const installed = JSON.stringify({ version: 2, plugins: { 'figma@mk': [{ scope: 'user', installPath: install }] } });
    const fs = memoryFs(new Map([[join(ACCOUNT, 'plugins', 'installed_plugins.json'), installed], [join(install, 'skills', 'figma-use', 'SKILL.md'), 'x']]));

    const result = readSkillFile({ fs, projectDir: null }, skill('figma:figma-use', 'plugin'));

    expect(result).toEqual({ state: 'missing' });
  });

  it('readSkillFile_masDelTope_tooLarge', () => {
    const file = join(ACCOUNT, 'skills', 'big', 'SKILL.md');
    const fs = memoryFs(new Map([[file, 'a'.repeat(SKILL_MAX_BYTES + 1)]]));

    const result = readSkillFile({ fs, projectDir: null }, skill('big', 'user'));

    expect(result).toEqual({ state: 'too_large', path: file, sizeBytes: SKILL_MAX_BYTES + 1 });
  });
});

// FS en memoria para desinstalar: `links` son carpetas que son enlaces (junction o symlink) y `real` dice a dónde
// resuelve cada ruta que no es ella misma. Quitar un enlace NUNCA toca lo que hay bajo su destino.
interface UninstallHarness {
  readonly deps: SkillUninstallDeps;
  readonly files: Map<string, string>;
  readonly removedLinks: string[];
  readonly libraryRemove: ReturnType<typeof vi.fn<(target: LibraryTarget, discard: boolean) => Promise<LibraryActionResult>>>;
}

function uninstallHarness(options: {
  readonly files: ReadonlyMap<string, string>;
  readonly links?: readonly string[];
  readonly real?: ReadonlyMap<string, string>;
  readonly projectDir?: string | null;
  readonly library?: LibraryTarget | null;
}): UninstallHarness {
  const files = new Map(options.files);
  const links = new Set(options.links ?? []);
  const removedLinks: string[] = [];
  const libraryRemove = vi.fn(async (_target: LibraryTarget, _discard: boolean): Promise<LibraryActionResult> => ({ status: 'done', appliesOnNextSession: true }));
  const under = (dir: string): string[] => [...files.keys()].filter((key) => key.startsWith(dir + sep));
  const deps: SkillUninstallDeps = {
    fs: {
      exists: (path) => files.has(path) || under(path).length > 0 || links.has(path),
      readFile: (path) => Buffer.from(files.get(path) ?? ''),
      listFiles: under,
      realpath: (path) => options.real?.get(path) ?? path,
      isLink: (path) => links.has(path),
      removeLink: (path) => void removedLinks.push(path),
      removeTree: (path) => void under(path).forEach((key) => files.delete(key)),
    },
    projectDir: options.projectDir ?? null,
    libraryTarget: () => options.library ?? null,
    libraryRemove,
  };
  return { deps, files, removedLinks, libraryRemove };
}

describe('uninstallSkill', () => {
  it('uninstallSkill_userSkill_removesFolder', async () => {
    const folder = join(ACCOUNT, 'skills', 'borrar');
    const other = join(ACCOUNT, 'skills', 'otra', 'SKILL.md');
    const h = uninstallHarness({ files: new Map([[join(folder, 'SKILL.md'), 'x'], [join(folder, 'ref', 'a.md'), 'y'], [other, 'z']]) });

    await uninstallSkill(h.deps, skill('borrar', 'user'));

    expect([...h.files.keys()]).toEqual([other]);
    expect(h.libraryRemove).not.toHaveBeenCalled();
  });

  it('uninstallSkill_conCarpeta_quitaEsaCarpeta', async () => {
    const folder = join(ACCOUNT, 'skills', 'ecc-tdd-workflow');
    const other = join(ACCOUNT, 'skills', 'tdd-workflow', 'SKILL.md');
    const h = uninstallHarness({ files: new Map([[join(folder, 'SKILL.md'), 'x'], [other, 'z']]) });

    await uninstallSkill(h.deps, { ...skill('tdd-workflow', 'user'), folder: 'ecc-tdd-workflow' });

    expect([...h.files.keys()]).toEqual([other]);
  });

  it('uninstallSkill_projectSkill_removesFolderUnderProject', async () => {
    const folder = join(PROJECT, '.claude', 'skills', 'local');
    const h = uninstallHarness({ files: new Map([[join(folder, 'SKILL.md'), 'x']]), projectDir: PROJECT });

    await uninstallSkill(h.deps, skill('local', 'project'));

    expect(h.files.size).toBe(0);
  });

  it.each(['organization', 'plugin'] as const)('uninstallSkill_organizationOrigin_throws (%s)', async (origin) => {
    const file = join(ACCOUNT, 'skills', 'synced', 'o_u', 'docx', 'SKILL.md');
    const h = uninstallHarness({ files: new Map([[file, 'x']]) });

    await expect(uninstallSkill(h.deps, skill('anthropic-skills:docx', origin))).rejects.toThrow(JSON.stringify(origin));
    expect(h.files.has(file)).toBe(true);
  });

  it('uninstallSkill_symlinkOutsideRoot_removesLinkOnly', async () => {
    const link = join(ACCOUNT, 'skills', 'enlazada');
    const target = resolve('elsewhere', 'enlazada');
    const targetFile = join(target, 'SKILL.md');
    const h = uninstallHarness({ files: new Map([[targetFile, 'x'], [join(link, 'SKILL.md'), 'x']]), links: [link], real: new Map([[link, target]]) });

    await uninstallSkill(h.deps, skill('enlazada', 'user'));

    expect(h.removedLinks).toEqual([link]);
    expect(h.files.has(targetFile)).toBe(true);
  });

  it('uninstallSkill_pathEscapesRoot_throws', async () => {
    const folder = join(ACCOUNT, 'skills', 'escapa');
    const outside = resolve('elsewhere', 'escapa');
    const h = uninstallHarness({ files: new Map([[join(folder, 'SKILL.md'), 'x']]), real: new Map([[folder, outside]]) });

    await expect(uninstallSkill(h.deps, skill('escapa', 'user'))).rejects.toThrow(outside);
    expect(h.files.has(join(folder, 'SKILL.md'))).toBe(true);
    expect(h.removedLinks).toEqual([]);
  });

  it('uninstallSkill_projectWithoutProjectDir_throws', async () => {
    const h = uninstallHarness({ files: new Map([[join(PROJECT, '.claude', 'skills', 'local', 'SKILL.md'), 'x']]), projectDir: null });

    await expect(uninstallSkill(h.deps, skill('local', 'project'))).rejects.toThrow('"local"');
    expect(h.files.size).toBe(1);
  });

  it('uninstallSkill_missingFolder_throwsWithName', async () => {
    const h = uninstallHarness({ files: new Map() });

    await expect(uninstallSkill(h.deps, skill('fantasma', 'user'))).rejects.toThrow('"fantasma"');
  });

  it('uninstallSkill_installedByLibrary_removesThroughLibrary', async () => {
    const folder = join(ACCOUNT, 'skills', 'ecc-tdd-workflow');
    const target: LibraryTarget = { packageId: 'ecc-tdd-workflow', engine: 'claude', accountDir: ACCOUNT };
    const h = uninstallHarness({ files: new Map([[join(folder, 'SKILL.md'), 'x']]), library: target });

    const result = await uninstallSkill(h.deps, skill('ecc-tdd-workflow', 'user'));

    // La carpeta la quita la biblioteca (que también limpia su registro), no un borrado directo.
    expect(result).toEqual({ status: 'uninstalled' });
    expect(h.libraryRemove).toHaveBeenCalledWith(target, false);
    expect(h.files.has(join(folder, 'SKILL.md'))).toBe(true);
  });

  it('uninstallSkill_libraryModifiedByUser_returnsItsItemsWithoutThrowing', async () => {
    const target: LibraryTarget = { packageId: 'ecc-tdd-workflow', engine: 'claude', accountDir: ACCOUNT };
    const h = uninstallHarness({ files: new Map([[join(ACCOUNT, 'skills', 'ecc-tdd-workflow', 'SKILL.md'), 'x']]), library: target });
    h.libraryRemove.mockResolvedValueOnce({ status: 'modifiedByUser', items: ['SKILL.md'] });

    const result = await uninstallSkill(h.deps, skill('ecc-tdd-workflow', 'user'));

    expect(result).toEqual({ status: 'modifiedByUser', items: ['SKILL.md'] });
  });

  it('uninstallSkill_discardChanges_asksTheLibraryToDiscard', async () => {
    const target: LibraryTarget = { packageId: 'ecc-tdd-workflow', engine: 'claude', accountDir: ACCOUNT };
    const h = uninstallHarness({ files: new Map([[join(ACCOUNT, 'skills', 'ecc-tdd-workflow', 'SKILL.md'), 'x']]), library: target });

    await uninstallSkill(h.deps, { ...skill('ecc-tdd-workflow', 'user'), discardChanges: true });

    expect(h.libraryRemove).toHaveBeenCalledWith(target, true);
  });

  it('uninstallSkill_libraryRefusesWithCollision_throwsWithStatus', async () => {
    const target: LibraryTarget = { packageId: 'ecc-tdd-workflow', engine: 'claude', accountDir: ACCOUNT };
    const h = uninstallHarness({ files: new Map([[join(ACCOUNT, 'skills', 'ecc-tdd-workflow', 'SKILL.md'), 'x']]), library: target });
    h.libraryRemove.mockResolvedValueOnce({ status: 'collision', items: ['x'] });

    await expect(uninstallSkill(h.deps, skill('ecc-tdd-workflow', 'user'))).rejects.toThrow('collision');
  });
});

describe('splitSkillName', () => {
  it.each(['a/b', '..', ':x'])('splitSkillName_conBarraOPuntos_lanza (%s)', (name) => {
    expect(() => splitSkillName(name)).toThrow(JSON.stringify(name));
  });

  it('splitSkillName_conPrefijo_separaPrefijoYBase', () => {
    expect(splitSkillName('p:s')).toEqual({ prefix: 'p', base: 's' });
  });
});
