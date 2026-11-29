import { describe, expect, it } from 'vitest';
import { folderRowView, homeFromAccounts, isTrustedFolderListed, visibleTrustedFolders } from './trustedFoldersModel';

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

  it('folderRowView_homeItself_marksRisk', () => {
    expect(folderRowView('C:\\Users\\ana', HOME).risk).toBe(true);
  });

  it('folderRowView_homeWithOtherSeparatorsAndCase_marksRisk', () => {
    expect(folderRowView('c:/users/ANA/', HOME).risk).toBe(true);
  });

  it('folderRowView_folderInsideHome_noRisk', () => {
    expect(folderRowView('C:\\Users\\ana\\proyectos', HOME).risk).toBe(false);
  });

  it('folderRowView_homeUnknown_noRisk', () => {
    expect(folderRowView('C:\\Users\\ana', null).risk).toBe(false);
  });

  it('folderRowView_windowsPath_splitsNameAndParent', () => {
    const view = folderRowView('C:\\proyectos\\app\\', HOME);

    expect(view).toEqual({ name: 'app', parent: 'C:\\proyectos', risk: false });
  });

  it('folderRowView_posixPath_splitsNameAndParent', () => {
    expect(folderRowView('/home/ana/app', '/home/ana')).toEqual({ name: 'app', parent: '/home/ana', risk: false });
  });

  it('folderRowView_childOfPosixRoot_parentIsRoot', () => {
    expect(folderRowView('/srv', null)).toEqual({ name: 'srv', parent: '/', risk: false });
  });

  it('folderRowView_childOfDriveRoot_parentKeepsSeparator', () => {
    expect(folderRowView('D:\\datos', null)).toEqual({ name: 'datos', parent: 'D:\\', risk: false });
  });

  it('folderRowView_noSeparator_nameIsThePath', () => {
    expect(folderRowView('relativa', null)).toEqual({ name: 'relativa', parent: '', risk: false });
  });
});

describe('homeFromAccounts', () => {
  const account = (id: string, providerId: string, isMain: boolean) => ({ id, providerId, isMain });

  it('homeFromAccounts_mainClaudeAccount_parentOfItsDir', () => {
    const accounts = [account('C:\\Users\\ana\\.claude-p', 'claude', false), account('C:\\Users\\ana\\.claude', 'claude', true)];

    expect(homeFromAccounts(accounts)).toBe('C:\\Users\\ana');
  });

  it('homeFromAccounts_mainIsNotClaude_ignoresIt', () => {
    expect(homeFromAccounts([account('C:\\Users\\ana\\.codex', 'codex', true)])).toBeNull();
  });

  it('homeFromAccounts_noAccounts_null', () => {
    expect(homeFromAccounts([])).toBeNull();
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
