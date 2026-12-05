import { existsSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { win32 } from 'node:path';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { LogFn } from '../debug/logBus';
import { firstExistingPath, spawnWithScriptOverride, type AgentSpawnCommand } from './agentBinaryResolver';
import { isCommandOnPath } from './commandOnPath';

// Localizacion del binario `agy` (CLI de Antigravity). A diferencia de Claude, `agy` no tiene shims .cmd y su
// instalador configura el PATH: el PATH es fuente legitima y hace falta poder responder «no esta instalado».

// Dependencias inyectables para probar sin tocar el FS ni el SO.
export interface AgyResolverDeps {
  readonly platform: NodeJS.Platform;
  readonly homedir: string;
  readonly fileExists: (path: string) => boolean;
  // ¿El comando esta en el PATH? (`where`/`which`). Aparte de fileExists: son dos preguntas distintas.
  readonly commandInPath: (bin: string) => boolean;
  readonly binOverride?: string | undefined; // MAGE_AGY_BIN
  readonly localAppData?: string | undefined; // %LOCALAPPDATA% (Windows; puede estar redirigido)
}

// Ruta medida en Windows (`where agy`: %LOCALAPPDATA%\agy\bin\agy.exe). En POSIX se resuelve por PATH.
const WINDOWS_LOCAL_APPDATA_PARTS = ['agy', 'bin', 'agy.exe'];
const WINDOWS_HOME_PARTS = ['AppData', 'Local', ...WINDOWS_LOCAL_APPDATA_PARTS];

export function agyCommandName(osPlatform: NodeJS.Platform): string {
  return osPlatform === 'win32' ? 'agy.exe' : 'agy';
}

// Ruta con la que spawnear `agy`, o null. Prioridad: override -> candidato por SO -> comando en el PATH.
export function findAgyBinary(deps: AgyResolverDeps): string | null {
  if (deps.binOverride !== undefined && deps.binOverride.length > 0) return deps.binOverride;

  const found = firstExistingPath(platformCandidates(deps), deps.fileExists);
  if (found !== null) return found;

  const command = agyCommandName(deps.platform);
  return deps.commandInPath(command) ? command : null;
}

// Como findAgyBinary, pero lanza con el motivo: un `spawn ENOENT` a secas no explica que hay que instalar `agy`.
export function resolveAgyBinary(deps: AgyResolverDeps): string {
  const found = findAgyBinary(deps);
  if (found !== null) return found;
  throw new UserFacingError(localized('errors.os.agyNotFound', { command: agyCommandName(deps.platform) }));
}

export interface AgySpawnDeps {
  readonly isPackaged: boolean; // app.isPackaged
  readonly execPath: string; // process.execPath: el binario de Electron
  readonly log: LogFn;
  readonly resolver?: AgyResolverDeps; // por defecto, el entorno real
}

// Cómo lanzar `agy <args>`. Con la app SIN empaquetar, un MAGE_AGY_BIN que es un script de Node se lanza con el Node de
// Electron (el servidor ACP falso de los tests y de verify:gui); empaquetada se ignora con aviso (`spawnWithScriptOverride`).
export function agySpawnCommand(args: readonly string[], deps: AgySpawnDeps): AgentSpawnCommand {
  const resolver = deps.resolver ?? agyResolverDeps(deps.isPackaged);
  return spawnWithScriptOverride({
    override: resolver.binOverride ?? '',
    envName: 'MAGE_AGY_BIN',
    args,
    isPackaged: deps.isPackaged,
    execPath: deps.execPath,
    log: deps.log,
    resolve: (binOverride) => resolveAgyBinary({ ...resolver, binOverride }),
  });
}

// Candidatos de instalacion por SO: %LOCALAPPDATA%\agy\bin y su equivalente bajo HOME en Windows; ninguno en POSIX.
function platformCandidates(deps: AgyResolverDeps): readonly string[] {
  if (deps.platform !== 'win32') return [];
  const candidates: string[] = [];
  if (deps.localAppData !== undefined && deps.localAppData.length > 0) {
    candidates.push(win32.join(deps.localAppData, ...WINDOWS_LOCAL_APPDATA_PARTS));
  }
  candidates.push(win32.join(deps.homedir, ...WINDOWS_HOME_PARTS));
  return candidates;
}

// El entorno real. MAGE_AGY_BIN es una variable de prueba y, como las demás, solo vale sin empaquetar: con la app instalada
// se ignora y una variable de entorno nunca cambia el agy que lanza Mage (ni para la cuota, el login o borrar).
export function agyResolverDeps(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): AgyResolverDeps {
  return {
    platform: platform(),
    homedir: homedir(),
    fileExists: existsSync,
    commandInPath: isCommandOnPath,
    binOverride: isPackaged ? undefined : env.MAGE_AGY_BIN,
    localAppData: env.LOCALAPPDATA,
  };
}
