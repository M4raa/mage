import { describe, expect, it } from 'vitest';
import { folderRowView, isTrustedFolderListed, parseHomeDir, visibleTrustedFolders } from './trustedFoldersModel';

const SCRATCH_ROOT = 'C:\\Users\\ana\\AppData\\Local\\Temp\\mage-scratch';

describe('visibleTrustedFolders', () => {
  it('visibleTrustedFolders_scratchChild_hidden', () => {
    const folders = [`${SCRATCH_ROOT}\\aa69`, 'C:\\proyectos\\app'];

    expect(visibleTrustedFolders(folders, [SCRATCH_ROOT], true)).toEqual(['C:\\proyectos\\app']);
  });

  it('visibleTrustedFolders_scratchRootItself_hidden', () => {
    expect(visibleTrustedFolders([SCRATCH_ROOT], [SCRATCH_ROOT], true)).toEqual([]);
  });

  it('visibleTrustedFolders_caseInsensitiveWindows_hidden', () => {
    const folders = ['c:/users/ANA/appdata/local/temp/Mage-Scratch/aa69'];

    expect(visibleTrustedFolders(folders, [SCRATCH_ROOT], true)).toEqual([]);
  });

  it('visibleTrustedFolders_caseSensitiveDifferentCase_kept', () => {
    expect(visibleTrustedFolders(['/tmp/Mage-Scratch/aa69'], ['/tmp/mage-scratch'], false)).toEqual(['/tmp/Mage-Scratch/aa69']);
  });

  it('visibleTrustedFolders_projectFolder_kept', () => {
    // Un proyecto cuyo nombre empieza igual que la raíz no está dentro de ella.
    const folders = [`${SCRATCH_ROOT}-viejo\\x`, 'C:\\proyectos\\app'];

    expect(visibleTrustedFolders(folders, [SCRATCH_ROOT], true)).toEqual(folders);
  });

  it('visibleTrustedFolders_emptyRoots_keepsAll', () => {
    const folders = [`${SCRATCH_ROOT}\\aa69`, 'C:\\proyectos\\app'];

    expect(visibleTrustedFolders(folders, [], true)).toEqual(folders);
  });

  it('visibleTrustedFolders_blankRoot_doesNotHideEverything', () => {
    expect(visibleTrustedFolders(['C:\\proyectos\\app'], [''], true)).toEqual(['C:\\proyectos\\app']);
  });
});

describe('folderRowView', () => {
  const HOME = 'C:\\Users\\ana';

  it('folderRowView_homeItself_marksHomeRisk', () => {
    expect(folderRowView('C:\\Users\\ana', HOME).risk).toBe('home');
  });

  it('folderRowView_homeWithOtherSeparatorsAndCase_marksHomeRisk', () => {
    expect(folderRowView('c:/users/ANA/', HOME).risk).toBe('home');
  });

  it('folderRowView_folderInsideHome_noRisk', () => {
    expect(folderRowView('C:\\Users\\ana\\proyectos', HOME).risk).toBeNull();
  });

  it('folderRowView_homeUnknown_noHomeRisk', () => {
    expect(folderRowView('C:\\Users\\ana', null).risk).toBeNull();
  });

  it.each(['C:\\', 'd:/', 'C:', '/', '//'])('folderRowView_driveOrFilesystemRoot_marksRootRisk (%s)', (root) => {
    expect(folderRowView(root, HOME).risk).toBe('root');
  });

  it('folderRowView_folderUnderDriveRoot_noRisk', () => {
    expect(folderRowView('C:\\proyectos', HOME).risk).toBeNull();
  });

  it('folderRowView_windowsPath_splitsNameAndParent', () => {
    const view = folderRowView('C:\\proyectos\\app\\', HOME);

    expect(view).toEqual({ name: 'app', parent: 'C:\\proyectos', risk: null });
  });

  it('folderRowView_posixPath_splitsNameAndParent', () => {
    expect(folderRowView('/home/ana/app', '/home/ana')).toEqual({ name: 'app', parent: '/home/ana', risk: null });
  });

  it('folderRowView_childOfPosixRoot_parentIsRoot', () => {
    expect(folderRowView('/srv', null)).toEqual({ name: 'srv', parent: '/', risk: null });
  });

  it('folderRowView_childOfDriveRoot_parentKeepsSeparator', () => {
    expect(folderRowView('D:\\datos', null)).toEqual({ name: 'datos', parent: 'D:\\', risk: null });
  });

  it('folderRowView_noSeparator_nameIsThePath', () => {
    expect(folderRowView('relativa', null)).toEqual({ name: 'relativa', parent: '', risk: null });
  });
});

describe('parseHomeDir', () => {
  it('parseHomeDir_absolutePath_returnsIt', () => {
    expect(parseHomeDir('C:\\Users\\ana')).toBe('C:\\Users\\ana');
    expect(parseHomeDir('/home/ana')).toBe('/home/ana');
  });

  it.each([null, undefined, 42, '', '   ', 'relativa'])('parseHomeDir_notAnAbsolutePath_throwsWithTheValue (%s)', (raw) => {
    expect(() => parseHomeDir(raw)).toThrow(JSON.stringify(raw) ?? 'undefined');
  });
});

describe('isTrustedFolderListed', () => {
  it('isTrustedFolderListed_sameFolderOtherSeparators_true', () => {
    expect(isTrustedFolderListed(['C:\\proyectos\\app'], 'c:/proyectos/app/', true)).toBe(true);
  });

  it('isTrustedFolderListed_childOfListed_false', () => {
    // Una subcarpeta ya está cubierta por la autorizada, pero sigue siendo otra entrada.
    expect(isTrustedFolderListed(['C:\\proyectos'], 'C:\\proyectos\\app', true)).toBe(false);
  });

  it('isTrustedFolderListed_empty_false', () => {
    expect(isTrustedFolderListed([], 'C:\\proyectos', true)).toBe(false);
  });
});
