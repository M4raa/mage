import { normalize, resolve, win32, posix } from 'node:path';

// Confianza por carpeta antes de lanzar un agente en ella. Modulo puro; solo `readCliTrustedFolders`
// toca disco, con sus deps inyectadas. ver docs/arquitectura/sistema.md#ficheros-y-rutas

// Clave canonica de una carpeta, con la misma forma que usa el CLI en su config (`normalizePathForConfigKey`)
// para poder leer lo que el usuario ya autorizo alli. En Windows se compara sin distinguir mayusculas.
export function trustKey(folder: string, platform: NodeJS.Platform = process.platform): string {
  if (folder.trim().length === 0) throw new Error(`Carpeta vacia: ${JSON.stringify(folder)}`);
  const normalized = (platform === 'win32' ? win32 : posix).normalize(folder);
  // En POSIX una barra invertida puede formar parte del nombre de una carpeta.
  const forward = platform === 'win32' ? normalized.replace(/\\/g, '/') : normalized;
  const trimmed = forward.replace(/\/+$/, '');
  // La barra final se quita salvo en una raiz: `C:` seria relativa a la unidad y `` dejaria la raiz POSIX sin clave.
  return trimmed.length === 0 || trimmed.endsWith(':') ? forward : trimmed;
}

// La carpeta y todos sus padres hasta la raiz, en claves canonicas: confiar en una carpeta vale para las que cuelgan de ella.
export function ancestorKeys(folder: string, platform: NodeJS.Platform = process.platform): readonly string[] {
  const keys: string[] = [];
  // Se sube por la ruta nativa y solo se convierte a clave al emitir: `resolve` interpreta `C:` (sin barra)
  // como el cwd de esa unidad y el ascenso saltaria fuera de la raiz.
  const paths = platform === 'win32' ? win32 : posix;
  let current = paths.normalize(folder);
  // Tope duro: una ruta con un ciclo de enlaces no puede colgar el proceso principal.
  for (let i = 0; i < 64; i += 1) {
    keys.push(trustKey(current, platform));
    const parent = paths.resolve(current, '..');
    if (parent === current) break;
    current = parent;
  }
  return keys;
}

// Windows ignora mayusculas; en POSIX autorizar Repo nunca debe autorizar tambien repo.
function sameKey(a: string, b: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// ¿Confia `trusted` en esta carpeta o en alguno de sus padres? Las entradas guardadas se normalizan aqui:
// vienen de los ajustes (ruta tal cual la dio el selector) y del config del CLI, que no comparten formato.
export function isTrusted(folder: string, trusted: readonly string[], platform: NodeJS.Platform = process.platform): boolean {
  const keys = ancestorKeys(folder, platform);
  return trusted.some((entry) => entry.trim().length > 0 && keys.some((key) => sameKey(key, trustKey(entry, platform), platform)));
}

export interface CliTrustDeps {
  readonly readFile: (path: string) => string;
  readonly exists: (path: string) => boolean;
}

// Carpetas que el usuario ya autorizo en el CLI (`<configDir>/.claude.json`, `projects[<ruta>].hasTrustDialogAccepted`).
// Solo lectura: ese fichero lo reescribe el CLI y guarda `oauthAccount`; de aqui salen claves de carpeta y nada mas.
// Sin fichero, con JSON roto o con otra forma devuelve [] y se pregunta (el lado seguro).
export function readCliTrustedFolders(configDir: string, deps: CliTrustDeps): readonly string[] {
  const path = `${configDir.replace(/[\\/]+$/, '')}/.claude.json`;
  if (!deps.exists(path)) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(deps.readFile(path));
  } catch {
    // Un `.claude.json` a medio escribir es normal (el CLI lo reescribe entero); fallar solo cuesta preguntar de mas.
    return [];
  }
  return trustedProjectKeys(parsed);
}

// Claves de `projects` cuya `hasTrustDialogAccepted` es exactamente `true`; ningun otro campo se mira.
export function trustedProjectKeys(config: unknown): readonly string[] {
  if (!isRecord(config)) return [];
  const projects = config.projects;
  if (!isRecord(projects)) return [];
  return Object.entries(projects)
    .filter(([, value]) => isRecord(value) && value.hasTrustDialogAccepted === true)
    .map(([key]) => trustKey(key));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
