// Opciones de la app instalada que ofrece la bienvenida y aplica main: el comando `mage` en el PATH del usuario, el
// acceso del escritorio y abrir Mage al iniciar sesión. Ver docs/arquitectura/interfaz.md#bienvenida.

export type InstallOptionId = 'path' | 'desktopShortcut' | 'openAtLogin';

export const INSTALL_OPTION_IDS: readonly InstallOptionId[] = ['path', 'desktopShortcut', 'openAtLogin'];

export interface InstallOption {
  readonly id: InstallOptionId;
  readonly checked: boolean;
}

export interface InstallOptionsInfo {
  // La carpeta de la app: se enseña, no se cambia (para otra, el .msi).
  readonly folder: string;
  // Solo las que se ofrecen en esta instalación, en orden; vacía sin empaquetar.
  readonly options: readonly InstallOption[];
}

// `enable`: añadir o quitar del PATH, conservar o borrar el acceso, activar o quitar el inicio con sesión.
export interface InstallTask {
  readonly id: InstallOptionId;
  readonly enable: boolean;
}

export interface InstallTaskResult extends InstallTask {
  readonly ok: boolean;
  readonly ms: number;
  readonly error?: string;
}

// El acceso del escritorio lo crea el instalador: marcado no hay nada que hacer (uno borrado a mano no se recrea).
export function installTasksFor(choices: readonly InstallOption[]): readonly InstallTask[] {
  return choices.filter((choice) => !(choice.id === 'desktopShortcut' && choice.checked)).map((choice) => ({ id: choice.id, enable: choice.checked }));
}

// Frontera IPC: una tarea que no tiene esta forma se rechaza con lo recibido.
export function parseInstallTask(raw: unknown): InstallTask {
  const candidate = raw as Partial<InstallTask> | null;
  if (typeof candidate !== 'object' || candidate === null || !INSTALL_OPTION_IDS.includes(candidate.id as InstallOptionId) || typeof candidate.enable !== 'boolean') {
    throw new Error(`Tarea de instalación no válida: ${JSON.stringify(raw)}`);
  }
  return { id: candidate.id as InstallOptionId, enable: candidate.enable };
}
