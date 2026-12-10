// El perfil de usuario temporal con el que se lanza la app de la prueba de actualización: con HOME, USERPROFILE, APPDATA y
// LOCALAPPDATA dentro de él, `os.homedir()` y las carpetas de las cuentas resuelven ahí y la app no ve las cuentas reales.
import path from 'node:path';

export const PROFILE_VARS = ['USERPROFILE', 'HOME', 'APPDATA', 'LOCALAPPDATA'];

export function testProfileEnv(baseEnv, profileDir) {
  if (typeof profileDir !== 'string' || !path.isAbsolute(profileDir)) throw new Error(`Perfil de prueba no absoluto: ${JSON.stringify(profileDir)}`);
  return {
    ...baseEnv,
    USERPROFILE: profileDir,
    HOME: profileDir,
    APPDATA: path.join(profileDir, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(profileDir, 'AppData', 'Local'),
  };
}

// Las rutas que NO cuelgan de `root` (sin distinguir mayúsculas: Windows).
export function pathsOutside(paths, root) {
  const prefix = path.resolve(root).toLowerCase() + path.sep;
  return paths.filter((p) => !(path.resolve(p).toLowerCase() + path.sep).startsWith(prefix));
}
