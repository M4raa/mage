// Cuentas de PRUEBA (una de Claude y una de Codex) para verify:gui: el harness aísla el userData pero no el HOME, y la
// biblioteca no puede escribir en las cuentas reales de la máquina. Solo sin empaquetar y solo DENTRO del userData. Instalar una skill en la de Codex copia ficheros bajo su CODEX_HOME: no lanza ningún CLI.
import { isAbsolute, relative, resolve } from 'node:path';
import type { LibraryAccount } from './libraryService';

export const TEST_LIBRARY_CLAUDE_DIR_ENV = 'MAGE_TEST_LIBRARY_CLAUDE_DIR';
export const TEST_LIBRARY_CODEX_DIR_ENV = 'MAGE_TEST_LIBRARY_CODEX_DIR';
export const TEST_LIBRARY_CATALOG_ENV = 'MAGE_TEST_LIBRARY_CATALOG';

export interface TestLibraryDirInput {
  readonly env: NodeJS.ProcessEnv;
  readonly isPackaged: boolean;
  readonly userDataDir: string;
}

function isStrictlyInside(parent: string, child: string): boolean {
  const rel = relative(resolve(parent), resolve(child));
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
}

// null no es un error: es «no hay cuenta de prueba».
function decideTestDir(envName: string, input: TestLibraryDirInput): string | null {
  const value = input.env[envName];
  if (input.isPackaged || value === undefined || value === '' || !isAbsolute(value)) return null;
  return isStrictlyInside(input.userDataDir, value) ? resolve(value) : null;
}

export const decideTestLibraryClaudeDir = (input: TestLibraryDirInput): string | null => decideTestDir(TEST_LIBRARY_CLAUDE_DIR_ENV, input);
export const decideTestLibraryCatalogFile = (input: TestLibraryDirInput): string | null => decideTestDir(TEST_LIBRARY_CATALOG_ENV, input);
export const decideTestLibraryCodexDir = (input: TestLibraryDirInput): string | null => decideTestDir(TEST_LIBRARY_CODEX_DIR_ENV, input);

export interface TestLibraryDirs {
  readonly claude: string | null;
  readonly codex: string | null;
}

export function testLibraryAccounts(dirs: TestLibraryDirs): readonly LibraryAccount[] {
  const accounts: LibraryAccount[] = [];
  if (dirs.claude !== null) accounts.push({ configDir: dirs.claude, engine: 'claude' });
  if (dirs.codex !== null) accounts.push({ configDir: dirs.codex, engine: 'codex' });
  return accounts;
}
