// Terminacion de un proceso hijo y de sus descendientes. En Windows `kill()` solo termina el hijo directo
// (los servidores MCP, `Bash` y hooks del CLI sobreviven), asi que se usa `taskkill /PID <pid> /T /F`; en POSIX
// basta la señal de siempre. ver docs/arquitectura/sistema.md#terminar-procesos-processtree

import { spawn as nodeSpawn } from 'node:child_process';

const TREE_KILL_COMMAND = 'taskkill';
const DEFAULT_SIGNAL: NodeJS.Signals = 'SIGTERM';

// Subconjunto de ChildProcess necesario aqui, para inyectar un doble en los tests.
export interface KillableChild {
  readonly pid?: number | undefined;
  kill(signal?: NodeJS.Signals): boolean;
}

// Handle minimo del proceso que mata el arbol: solo interesa si falla.
export interface KillerHandle {
  on(event: 'error', listener: (err: Error) => void): unknown;
}

export interface KillTreeDeps {
  readonly platform: NodeJS.Platform;
  // Lanzador del comando de terminacion (Windows): argumentos en array y sin shell, para que el pid nunca llegue a un parser.
  readonly spawnKiller: (command: string, args: readonly string[]) => KillerHandle;
}

// Plan puro: que hay que hacer para matar el arbol de este pid en este SO.
export type KillPlan =
  | { readonly strategy: 'none'; readonly reason: string }
  | { readonly strategy: 'signal'; readonly signal: NodeJS.Signals }
  | {
      readonly strategy: 'tree';
      readonly command: string;
      readonly args: readonly string[];
      readonly fallbackSignal: NodeJS.Signals;
    };

// Decide la estrategia. Un `pid` invalido da 'none': ausente es que nunca arranco o ya murio, y <= 0 es
// peligroso en POSIX (`kill(0, sig)` señaliza a todo el grupo del llamante, Mage incluido).
export function planKillProcessTree(
  platform: NodeJS.Platform,
  pid: number | undefined | null,
  signal: NodeJS.Signals = DEFAULT_SIGNAL,
): KillPlan {
  if (pid === undefined || pid === null) return { strategy: 'none', reason: 'sin pid' };
  if (!Number.isInteger(pid) || pid <= 0) {
    return { strategy: 'none', reason: `pid invalido: ${JSON.stringify(pid)}` };
  }
  if (platform !== 'win32') return { strategy: 'signal', signal };
  return {
    strategy: 'tree',
    command: TREE_KILL_COMMAND,
    args: ['/PID', String(pid), '/T', '/F'],
    fallbackSignal: signal,
  };
}

export type KillOutcome = 'skipped' | 'tree' | 'signal';

// Mata el proceso y sus descendientes. Nunca lanza: se llama desde rutas de cierre donde un throw dejaria
// a medias la limpieza; un proceso que ya murio no es un error.
export function killProcessTree(
  child: KillableChild | null | undefined,
  deps: KillTreeDeps,
  signal: NodeJS.Signals = DEFAULT_SIGNAL,
): KillOutcome {
  if (child === null || child === undefined) return 'skipped';
  const plan = planKillProcessTree(deps.platform, child.pid, signal);
  if (plan.strategy === 'none') return 'skipped';
  if (plan.strategy === 'signal') {
    sendSignal(child, plan.signal);
    return 'signal';
  }
  try {
    const killer = deps.spawnKiller(plan.command, plan.args);
    // `taskkill` puede no existir o fallar al lanzarse; el error llega asincrono por 'error', no por el try/catch.
    killer.on('error', () => sendSignal(child, plan.fallbackSignal));
    return 'tree';
  } catch {
    // Fallo sincrono al lanzar taskkill: al menos se mata el hijo directo.
    sendSignal(child, plan.fallbackSignal);
    return 'signal';
  }
}

// Señal al hijo directo, tolerando que ya haya muerto (ESRCH).
function sendSignal(child: KillableChild, signal: NodeJS.Signals): void {
  try {
    child.kill(signal);
  } catch {
    // Ya no existe: es el resultado buscado.
  }
}

// Dependencias reales; `windowsHide` evita abrir una consola al llamar a taskkill.
export function defaultKillTreeDeps(): KillTreeDeps {
  return {
    platform: process.platform,
    spawnKiller: (command, args) => nodeSpawn(command, [...args], { windowsHide: true, stdio: 'ignore' }),
  };
}
