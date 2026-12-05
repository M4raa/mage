import { existsSync } from 'node:fs';
import { platform } from 'node:os';
import { join } from 'node:path';
import { firstExistingPath } from './agentBinaryResolver';
import { isCommandOnPath } from './commandOnPath';
import { testOnlyEnv } from './testOnlyEnv';

// Localizacion del binario `git`; `null` cuando no hay git, que hace que la fila del chat no enseñe nada de git.

export interface GitResolverDeps {
  readonly platform: NodeJS.Platform;
  readonly fileExists: (path: string) => boolean;
  readonly commandInPath: (bin: string) => boolean;
  readonly binOverride?: string | undefined; // MAGE_GIT_BIN
  readonly programFiles?: string | undefined; // %ProgramFiles% (Windows)
}

// Git for Windows deja su lanzador en `<ProgramFiles>\Git\cmd\git.exe`; en POSIX va en el PATH.
const WINDOWS_PROGRAM_FILES_PARTS = ['Git', 'cmd', 'git.exe'];

export function gitCommandName(osPlatform: NodeJS.Platform): string {
  return osPlatform === 'win32' ? 'git.exe' : 'git';
}

// Prioridad: override -> candidato por SO -> comando en el PATH -> null.
export function findGitBinary(deps: GitResolverDeps): string | null {
  if (deps.binOverride !== undefined && deps.binOverride.length > 0) return deps.binOverride;
  const found = firstExistingPath(platformCandidates(deps), deps.fileExists);
  if (found !== null) return found;
  const command = gitCommandName(deps.platform);
  return deps.commandInPath(command) ? command : null;
}

function platformCandidates(deps: GitResolverDeps): readonly string[] {
  if (deps.platform !== 'win32' || deps.programFiles === undefined || deps.programFiles.length === 0) return [];
  return [join(deps.programFiles, ...WINDOWS_PROGRAM_FILES_PARTS)];
}

// El entorno real; MAGE_GIT_BIN solo sin empaquetar (`testOnlyEnv`).
export function gitResolverDeps(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): GitResolverDeps {
  return {
    platform: platform(),
    fileExists: existsSync,
    commandInPath: isCommandOnPath,
    binOverride: testOnlyEnv(isPackaged, env.MAGE_GIT_BIN),
    programFiles: env.ProgramFiles,
  };
}
