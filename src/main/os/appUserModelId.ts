// AppUserModelID de Windows: las notificaciones y el inicio con sesión van a su nombre. Empaquetada, es el `appId` con
// el que se construyó (lo deja el hook `afterPack` en `resources/app-id`): la app de la prueba de actualización lleva
// otro y no pisa lo que tenga registrado Mage. En desarrollo no hay acceso directo con ese id y se usa el ejecutable.
import { join } from 'node:path';

export const APP_ID_FILE_NAME = 'app-id';
const APP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;

export interface AppUserModelIdInput {
  readonly isPackaged: boolean;
  readonly execPath: string;
  readonly resourcesPath: string;
  readonly readFile: (path: string) => string;
}

// Lanza si una app empaquetada no trae su fichero o este no vale: con otro id las notificaciones salen como
// «electron.app.Mage» y el inicio con sesión se registraría con otro nombre.
export function resolveAppUserModelId(input: AppUserModelIdInput): string {
  if (!input.isPackaged) return input.execPath;
  const file = join(input.resourcesPath, APP_ID_FILE_NAME);
  const appId = input.readFile(file).trim();
  if (!APP_ID_PATTERN.test(appId)) throw new Error(`AppUserModelID no válido en ${file}: ${JSON.stringify(appId)}`);
  return appId;
}
