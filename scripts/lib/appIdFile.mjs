// El `appId` con el que se empaqueta, escrito junto a los recursos: main saca de él su AppUserModelID en Windows (las
// notificaciones y el inicio con sesión van a su nombre). Así una build con otro `appId` (la app de la prueba de
// actualización) no se registra con el de Mage. Ver docs/arquitectura/sistema.md#instalador-de-windows.
import fs from 'node:fs';
import path from 'node:path';

export const APP_ID_FILE_NAME = 'app-id';
// Lo que admite Windows en un AppUserModelID (y lo que usa un appId de electron-builder): sin espacios.
export const APP_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9.-]{0,127}$/;

export function writeAppIdFile(resourcesDir, appId) {
  if (typeof appId !== 'string' || !APP_ID_PATTERN.test(appId)) throw new Error(`appId no válido para el AppUserModelID: ${JSON.stringify(appId)}`);
  const file = path.join(resourcesDir, APP_ID_FILE_NAME);
  fs.writeFileSync(file, appId, 'utf8');
  return file;
}
