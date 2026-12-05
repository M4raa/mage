import { existsSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { win32 } from 'node:path';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { LogFn } from '../debug/logBus';
import { firstExistingPath, spawnWithScriptOverride, type AgentSpawnCommand } from './agentBinaryResolver';
import { isCommandOnPath } from './commandOnPath';
import { testOnlyEnv } from './testOnlyEnv';

// Localizacion del binario `codex` (CLI de OpenAI). Responde «no esta instalado» con null, no con una
// excepcion: Proveedores solo lista lo que se puede usar.

export interface CodexResolverDeps {
  readonly platform: NodeJS.Platform;
  readonly homedir: string;
  readonly fileExists: (path: string) => boolean;
  // ¿El comando esta en el PATH? (`where`/`which`). Aparte de fileExists: son dos preguntas distintas.
  readonly commandInPath: (bin: string) => boolean;
  readonly binOverride?: string | undefined; // MAGE_CODEX_BIN
  readonly localAppData?: string | undefined; // %LOCALAPPDATA% (Windows; puede estar redirigido)
}

// Ruta medida en Windows (codex-cli 0.144.4): %LOCALAPPDATA%\Programs\OpenAI\Codex\bin\codex.exe.
// En POSIX el instalador deja el comando en el PATH.
const WINDOWS_LOCAL_APPDATA_PARTS = ['Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe'];
const WINDOWS_HOME_PARTS = ['AppData', 'Local', ...WINDOWS_LOCAL_APPDATA_PARTS];

export function codexCommandName(osPlatform: NodeJS.Platform): string {
  return osPlatform === 'win32' ? 'codex.exe' : 'codex';
}

// Ruta con la que spawnear `codex`, o null. Prioridad: override -> candidato por SO -> comando en el PATH.
export function findCodexBinary(deps: CodexResolverDeps): string | null {
  if (deps.binOverride !== undefined && deps.binOverride.length > 0) return deps.binOverride;

  const found = firstExistingPath(platformCandidates(deps), deps.fileExists);
  if (found !== null) return found;

  const command = codexCommandName(deps.platform);
  return deps.commandInPath(command) ? command : null;
}

// La ruta, o un Error que dice como arreglarlo.
export function resolveCodexBinary(deps: CodexResolverDeps): string {
  const found = findCodexBinary(deps);
  if (found !== null) return found;
  throw new UserFacingError(localized('errors.os.codexNotFound', { command: codexCommandName(deps.platform) }));
}

export type CodexSpawnCommand = AgentSpawnCommand;

export interface CodexSpawnDeps {
  readonly isPackaged: boolean; // app.isPackaged
  readonly execPath: string; // process.execPath: el binario de Electron
  readonly log: LogFn;
  readonly resolver?: CodexResolverDeps; // por defecto, el entorno real
}

// Sin empaquetar, un MAGE_CODEX_BIN que es un script de Node se lanza con el Node de Electron (`spawnWithScriptOverride`).
export function codexSpawnCommand(args: readonly string[], deps: CodexSpawnDeps): CodexSpawnCommand {
  const resolver = deps.resolver ?? codexResolverDeps(deps.isPackaged);
  return spawnWithScriptOverride({
    override: resolver.binOverride ?? '',
    envName: 'MAGE_CODEX_BIN',
    args,
    isPackaged: deps.isPackaged,
    execPath: deps.execPath,
    log: deps.log,
    resolve: (binOverride) => resolveCodexBinary({ ...resolver, binOverride }),
  });
}

// Candidatos de instalacion por SO: %LOCALAPPDATA%\Programs\OpenAI\Codex\bin y su equivalente bajo HOME en Windows.
function platformCandidates(deps: CodexResolverDeps): readonly string[] {
  if (deps.platform !== 'win32') return [];
  const candidates: string[] = [];
  if (deps.localAppData !== undefined && deps.localAppData.length > 0) {
    candidates.push(win32.join(deps.localAppData, ...WINDOWS_LOCAL_APPDATA_PARTS));
  }
  candidates.push(win32.join(deps.homedir, ...WINDOWS_HOME_PARTS));
  return candidates;
}

// El entorno real; MAGE_CODEX_BIN solo sin empaquetar (`testOnlyEnv`).
export function codexResolverDeps(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): CodexResolverDeps {
  return {
    platform: platform(),
    homedir: homedir(),
    fileExists: existsSync,
    commandInPath: isCommandOnPath,
    binOverride: testOnlyEnv(isPackaged, env.MAGE_CODEX_BIN),
    localAppData: env.LOCALAPPDATA,
  };
}
