// Nucleo comun de los resolutores de binario. Que hacer si ninguna candidata existe (Claude confia en el
// PATH; `agy` y `codex` lo verifican) lo decide cada resolutor.

import type { LogFn } from '../debug/logBus';

// Primera ruta de la lista que existe, o null.
export function firstExistingPath(candidates: readonly string[], fileExists: (path: string) => boolean): string | null {
  for (const candidate of candidates) {
    if (fileExists(candidate)) return candidate;
  }
  return null;
}

// Las variables MAGE_<CLI>_BIN son de prueba y solo valen sin empaquetar: con la app instalada una variable de entorno
// nunca cambia el binario que lanza Mage, ni para abrir una pestaña, ni para sondear, iniciar sesión o leer el uso.
export function testBinOverride(isPackaged: boolean, value: string | undefined): string | undefined {
  return isPackaged ? undefined : value;
}

// Cómo lanzar `<binario> <args>`: el comando, sus argumentos y lo que se añade al entorno ya saneado.
export interface AgentSpawnCommand {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: Readonly<Record<string, string>>;
}

// Un override de entorno con estas extensiones es un script de Node (un servidor falso de verify:gui o de los tests).
const NODE_SCRIPT_EXTENSIONS: readonly string[] = ['.mjs', '.js'];

export interface ScriptOverrideContext {
  readonly override: string; // el valor de la variable de entorno (MAGE_<CLI>_BIN); vacío si no hay
  readonly envName: string; // el nombre de esa variable, para el aviso del log
  readonly args: readonly string[];
  readonly isPackaged: boolean; // app.isPackaged
  readonly execPath: string; // process.execPath: el binario de Electron
  readonly log: LogFn;
  // Resuelve el binario real del CLI; recibe el override a usar (undefined: sin él).
  readonly resolve: (override: string | undefined) => string;
}

// Sin empaquetar, un override que es un script de Node se lanza con el Node de Electron (`ELECTRON_RUN_AS_NODE`) y
// permite poner un servidor falso en lugar del CLI. Empaquetada se ignora con aviso: una variable de entorno nunca
// hace que el Mage instalado ejecute un script.
export function spawnWithScriptOverride(context: ScriptOverrideContext): AgentSpawnCommand {
  const { override, args } = context;
  if (!isNodeScript(override)) return { command: context.resolve(override), args, env: {} };
  if (context.isPackaged) {
    context.log('warn', `${context.envName} apunta a un script y la app esta empaquetada: se ignora`, { binOverride: override });
    return { command: context.resolve(undefined), args, env: {} };
  }
  return { command: context.execPath, args: [override, ...args], env: { ELECTRON_RUN_AS_NODE: '1' } };
}

function isNodeScript(path: string): boolean {
  const lower = path.toLowerCase();
  return NODE_SCRIPT_EXTENSIONS.some((extension) => lower.endsWith(extension));
}
