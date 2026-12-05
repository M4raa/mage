import { existsSync } from 'node:fs';
import { platform } from 'node:os';
import { join } from 'node:path';
import { firstExistingPath } from './agentBinaryResolver';
import { isCommandOnPath } from './commandOnPath';
import { testOnlyEnv } from './testOnlyEnv';

// Localizacion del binario `gh` (GitHub CLI); `null` cuando no esta, que decide el aviso «instala gh».
// El instalador deja `<ProgramFiles>\GitHub CLI\gh.exe` y un proceso ya abierto no lo ve en su PATH (medido con
// gh 2.102.0): por eso la ruta de Program Files va antes que el PATH.

export interface GhResolverDeps {
  readonly platform: NodeJS.Platform;
  readonly fileExists: (path: string) => boolean;
  readonly commandInPath: (bin: string) => boolean;
  readonly binOverride?: string | undefined; // MAGE_GH_BIN
  readonly programFiles?: string | undefined; // %ProgramFiles% (Windows)
  readonly localAppData?: string | undefined; // %LOCALAPPDATA% (instalacion por usuario)
}

const WINDOWS_PROGRAM_FILES_PARTS = ['GitHub CLI', 'gh.exe'];
const WINDOWS_LOCAL_APPDATA_PARTS = ['Programs', 'GitHub CLI', 'gh.exe'];

export function ghCommandName(osPlatform: NodeJS.Platform): string {
  return osPlatform === 'win32' ? 'gh.exe' : 'gh';
}

// Prioridad: override -> candidatos por SO -> comando en el PATH -> null.
export function findGhBinary(deps: GhResolverDeps): string | null {
  if (deps.binOverride !== undefined && deps.binOverride.length > 0) return deps.binOverride;
  const found = firstExistingPath(platformCandidates(deps), deps.fileExists);
  if (found !== null) return found;
  const command = ghCommandName(deps.platform);
  return deps.commandInPath(command) ? command : null;
}

function platformCandidates(deps: GhResolverDeps): readonly string[] {
  if (deps.platform !== 'win32') return [];
  const candidates: string[] = [];
  if (deps.programFiles !== undefined && deps.programFiles.length > 0) candidates.push(join(deps.programFiles, ...WINDOWS_PROGRAM_FILES_PARTS));
  if (deps.localAppData !== undefined && deps.localAppData.length > 0) candidates.push(join(deps.localAppData, ...WINDOWS_LOCAL_APPDATA_PARTS));
  return candidates;
}

// El entorno real; MAGE_GH_BIN solo sin empaquetar (`testOnlyEnv`).
export function ghResolverDeps(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): GhResolverDeps {
  return {
    platform: platform(),
    fileExists: existsSync,
    commandInPath: isCommandOnPath,
    binOverride: testOnlyEnv(isPackaged, env.MAGE_GH_BIN),
    programFiles: env.ProgramFiles,
    localAppData: env.LOCALAPPDATA,
  };
}
