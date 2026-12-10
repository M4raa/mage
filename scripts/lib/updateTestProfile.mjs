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

// El instalador de la actualización relanza la app con `explorer.exe` y el entorno REAL aunque falte `runAfterFinish`:
// Mage llama a `quitAndInstall(…, true)` y electron-updater le pasa `--force-run`, que la plantilla de un clic respeta
// siempre. Para la app de prueba, el `installer.nsh` de Mage con un `quitSuccess` al final de `customInstall`: termina
// donde terminaría la plantilla, pero sin abrir la app.
const CUSTOM_INSTALL_BLOCK = /(^!macro customInstall\r?\n[\s\S]*?)(^!macroend)/m;

export function installerWithoutRelaunch(nsh) {
  if (typeof nsh !== 'string' || !CUSTOM_INSTALL_BLOCK.test(nsh)) throw new Error(`installer.nsh sin el bloque \`!macro customInstall\` esperado (recibido: ${JSON.stringify(String(nsh).slice(0, 80))})`);
  return nsh.replace(CUSTOM_INSTALL_BLOCK, '$1  !insertmacro quitSuccess\n$2');
}

// Lo único que el instalador `from` (se ejecuta fuera de `launch`, con el entorno real) deja en el perfil real (medido):
// el idioma del instalador y la copia de sí mismo que la plantilla NSIS guarda para las actualizaciones diferenciales.
const FROM_INSTALLER_LEFTOVERS = [
  { root: 'APPDATA', dir: 'MageUpdateTest', file: 'installer-language' },
  { root: 'LOCALAPPDATA', dir: 'mage-update-test-updater', file: 'installer.exe' },
];

// `readDir(dir)`: sus entradas, o null si no existe. `remove`: carpetas con solo lo del `from`; `unexpected`: lo demás.
export function realProfileLeftovers(env, readDir) {
  const remove = [];
  const unexpected = [];
  for (const leftover of FROM_INSTALLER_LEFTOVERS) {
    if (typeof env[leftover.root] !== 'string' || env[leftover.root] === '') throw new Error(`Falta la variable ${leftover.root} del perfil real`);
    const dir = path.join(env[leftover.root], leftover.dir);
    const entries = readDir(dir);
    if (entries === null) continue;
    const others = entries.filter((entry) => entry !== leftover.file);
    if (others.length === 0) remove.push(dir);
    else unexpected.push(...others.map((entry) => path.join(dir, entry)));
  }
  return { remove, unexpected };
}
