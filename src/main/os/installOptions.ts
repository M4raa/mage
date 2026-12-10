import { dirname, join } from 'node:path';
import type { InstallOption, InstallOptionsInfo, InstallTask, InstallTaskResult } from '@shared/installOptions';

// Las opciones de la app instalada que antes ponía el asistente NSIS: qué se ofrece en esta instalación y cómo se
// aplica. Los efectos llegan inyectados; aquí solo se decide. Ver docs/arquitectura/interfaz.md#bienvenida.

// Lo pone el inicio con sesión en Windows: Mage arranca en la bandeja, sin ventana.
export const START_HIDDEN_ARG = '--hidden';

export interface InstallContext {
  readonly platform: NodeJS.Platform;
  readonly isPackaged: boolean;
  readonly execPath: string;
  // También el nombre del acceso directo y del desinstalador (`shortcutName` = productName).
  readonly productName: string;
  // null si el sistema no resuelve el Escritorio (redirigido o inaccesible): entonces no se ofrece su acceso.
  readonly desktopDir: string | null;
  readonly openAtLogin: boolean;
  readonly exists: (path: string) => boolean;
}

export function desktopShortcutPath(ctx: { readonly desktopDir: string; readonly productName: string }): string {
  return join(ctx.desktopDir, `${ctx.productName}.lnk`);
}

// Solo el NSIS deja su desinstalador junto al ejecutable, y solo él quita la carpeta del PATH al desinstalar: el .msi
// no tiene ese enganche, así que con él no se ofrece.
function nsisUninstallerPath(ctx: InstallContext): string {
  return join(dirname(ctx.execPath), `Uninstall ${ctx.productName}.exe`);
}

// Sin empaquetar no se ofrece nada: una prueba nunca toca el PATH ni el inicio de sesión de la máquina.
export function installOptionsAvailability(ctx: InstallContext): InstallOptionsInfo {
  const folder = dirname(ctx.execPath);
  if (!ctx.isPackaged) return { folder, options: [] };
  const options: InstallOption[] = [];
  if (ctx.platform === 'win32' && ctx.exists(nsisUninstallerPath(ctx))) options.push({ id: 'path', checked: true });
  if (ctx.platform === 'win32' && ctx.desktopDir !== null) {
    options.push({ id: 'desktopShortcut', checked: ctx.exists(desktopShortcutPath({ desktopDir: ctx.desktopDir, productName: ctx.productName })) });
  }
  if (ctx.platform === 'win32' || ctx.platform === 'darwin') options.push({ id: 'openAtLogin', checked: ctx.openAtLogin });
  return { folder, options };
}

export interface InstallApplyDeps {
  readonly runPathScript: (action: 'add' | 'remove') => Promise<void>;
  // null sin Escritorio resoluble: esa tarea se salta y las demás se aplican igual.
  readonly desktopShortcut: string | null;
  readonly exists: (path: string) => boolean;
  readonly removeFile: (path: string) => Promise<void>;
  readonly setOpenAtLogin: (on: boolean) => void;
  readonly now: () => number;
}

const TASK_RUNNERS: Readonly<Record<InstallTask['id'], (enable: boolean, deps: InstallApplyDeps) => Promise<void>>> = {
  path: (enable, deps) => deps.runPathScript(enable ? 'add' : 'remove'),
  desktopShortcut: async (enable, deps) => {
    const shortcut = deps.desktopShortcut;
    if (enable || shortcut === null || !deps.exists(shortcut)) return;
    await deps.removeFile(shortcut);
  },
  openAtLogin: async (enable, deps) => deps.setOpenAtLogin(enable),
};

// En orden y sin cortar al primer fallo: cada tarea dice si salió, cuánto tardó y, si no, por qué.
export async function applyInstallOptions(tasks: readonly InstallTask[], deps: InstallApplyDeps): Promise<readonly InstallTaskResult[]> {
  const results: InstallTaskResult[] = [];
  for (const task of tasks) results.push(await runTask(task, deps));
  return results;
}

async function runTask(task: InstallTask, deps: InstallApplyDeps): Promise<InstallTaskResult> {
  const start = deps.now();
  try {
    await TASK_RUNNERS[task.id](task.enable, deps);
    return { ...task, ok: true, ms: deps.now() - start };
  } catch (err) {
    return { ...task, ok: false, ms: deps.now() - start, error: err instanceof Error ? err.message : String(err) };
  }
}

// Una tarea solo se aplica si esta instalación la ofrece: sin empaquetar, ninguna.
export function assertOffered(task: InstallTask, info: InstallOptionsInfo): void {
  if (!info.options.some((option) => option.id === task.id)) throw new Error(`Opción de instalación no disponible aquí: ${task.id}`);
}

// Los argumentos del inicio con sesión: en Windows arranca en la bandeja; en macOS abre normal.
export function loginItemSettings(platform: NodeJS.Platform, openAtLogin: boolean): { openAtLogin: boolean; args?: string[] } {
  return platform === 'win32' ? { openAtLogin, args: [START_HIDDEN_ARG] } : { openAtLogin };
}

// Sin bandeja no hay forma de llegar a la ventana: entonces se enseña.
export function startHidden(input: { readonly platform: NodeJS.Platform; readonly argv: readonly string[]; readonly trayAvailable: boolean }): boolean {
  return input.platform === 'win32' && input.argv.includes(START_HIDDEN_ARG) && input.trayAvailable;
}
