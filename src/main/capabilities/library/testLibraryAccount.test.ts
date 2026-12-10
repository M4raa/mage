import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  decideTestLibraryCatalogFile,
  decideTestLibraryClaudeDir,
  decideTestLibraryCodexDir,
  TEST_LIBRARY_CATALOG_ENV,
  TEST_LIBRARY_CLAUDE_DIR_ENV,
  TEST_LIBRARY_CODEX_DIR_ENV,
  testLibraryAccounts,
} from './testLibraryAccount';

const USER_DATA = resolve('/mage-test/userData');

function decide(value: string | undefined, isPackaged = false): string | null {
  const env = value === undefined ? {} : { [TEST_LIBRARY_CLAUDE_DIR_ENV]: value };
  return decideTestLibraryClaudeDir({ env, isPackaged, userDataDir: USER_DATA });
}

function decideCodex(value: string | undefined, isPackaged = false): string | null {
  const env = value === undefined ? {} : { [TEST_LIBRARY_CODEX_DIR_ENV]: value };
  return decideTestLibraryCodexDir({ env, isPackaged, userDataDir: USER_DATA });
}

describe('decideTestLibraryClaudeDir', () => {
  it('decideTestLibraryClaudeDir_unpackagedInsideUserData_returnsDir', () => {
    const dir = join(USER_DATA, 'test-claude');

    expect(decide(dir)).toBe(dir);
  });

  it('decideTestLibraryClaudeDir_packaged_returnsNull', () => {
    expect(decide(join(USER_DATA, 'test-claude'), true)).toBeNull();
  });

  it('decideTestLibraryClaudeDir_outsideUserData_returnsNull', () => {
    expect(decide(join(USER_DATA, '..', '.claude'))).toBeNull();
  });

  it('decideTestLibraryClaudeDir_userDataItself_returnsNull', () => {
    expect(decide(USER_DATA)).toBeNull();
  });

  it('decideTestLibraryClaudeDir_relative_returnsNull', () => {
    expect(decide('test-claude')).toBeNull();
  });

  it('decideTestLibraryClaudeDir_unset_returnsNull', () => {
    expect(decide(undefined)).toBeNull();
  });
});

describe('decideTestLibraryCodexDir', () => {
  it('decideTestLibraryCodexDir_unpackagedInsideUserData_returnsDir', () => {
    const dir = join(USER_DATA, 'test-codex');

    expect(decideCodex(dir)).toBe(dir);
  });

  it('decideTestLibraryCodexDir_outsideUserData_returnsNull', () => {
    expect(decideCodex(join(USER_DATA, '..', '.codex'))).toBeNull();
  });

  it('decideTestLibraryCodexDir_packaged_returnsNull', () => {
    expect(decideCodex(join(USER_DATA, 'test-codex'), true)).toBeNull();
  });

  it('decideTestLibraryCodexDir_relativeOrUnset_returnsNull', () => {
    expect(decideCodex('test-codex')).toBeNull();
    expect(decideCodex(undefined)).toBeNull();
  });

  it('decideTestLibraryClaudeDir_codexVariableOnly_returnsNull', () => {
    const env = { [TEST_LIBRARY_CODEX_DIR_ENV]: join(USER_DATA, 'test-codex') };

    expect(decideTestLibraryClaudeDir({ env, isPackaged: false, userDataDir: USER_DATA })).toBeNull();
  });
});

describe('testLibraryAccounts', () => {
  it('testLibraryAccounts_noDirs_returnsEmpty', () => {
    expect(testLibraryAccounts({ claude: null, codex: null })).toEqual([]);
  });

  it('testLibraryAccounts_claudeOnly_returnsClaudeAccount', () => {
    expect(testLibraryAccounts({ claude: '/x', codex: null })).toEqual([{ configDir: '/x', engine: 'claude' }]);
  });

  it('testLibraryAccounts_bothDirs_returnsClaudeAndCodex', () => {
    expect(testLibraryAccounts({ claude: '/x', codex: '/y' })).toEqual([
      { configDir: '/x', engine: 'claude' },
      { configDir: '/y', engine: 'codex' },
    ]);
  });
});

describe('decideTestLibraryCatalogFile', () => {
  const decideCatalog = (value: string | undefined, isPackaged = false): string | null =>
    decideTestLibraryCatalogFile({ env: value === undefined ? {} : { [TEST_LIBRARY_CATALOG_ENV]: value }, isPackaged, userDataDir: USER_DATA });

  it('decideTestLibraryCatalogFile_unpackagedInsideUserData_returnsFile', () => {
    const file = join(USER_DATA, 'seed', 'catalog.json');

    expect(decideCatalog(file)).toBe(file);
  });

  it('decideTestLibraryCatalogFile_packagedOutsideOrUnset_returnsNull', () => {
    expect(decideCatalog(join(USER_DATA, 'seed.json'), true)).toBeNull();
    expect(decideCatalog(join(USER_DATA, '..', 'seed.json'))).toBeNull();
    expect(decideCatalog(undefined)).toBeNull();
  });
});
