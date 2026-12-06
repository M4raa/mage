import { basename, dirname, join, normalize, sep } from 'node:path';
import { normalizeRulePath, type PathPlatform } from '@shared/alwaysRules';

// Cómo compara rutas el modelo de reglas de «Siempre» (alwaysRules.ts) en este sistema: sin mayúsculas solo en Windows.
export const RULE_PATH_PLATFORM: PathPlatform = process.platform === 'win32' ? 'win32' : 'posix';

// Ruta real (enlaces resueltos) de una ruta absoluta; null = no se pudo resolver, y entonces no casa ninguna regla.
export type RealPathOf = (path: string) => string | null;

// Una ruta de una petición de permiso lista para el modelo de reglas: absoluta (una relativa cuelga de `base`), sin `..`
// ANTES de resolver (un `..` tras un enlace sube desde su destino, no desde la carpeta) y con sus enlaces resueltos.
// null = no puede casar ninguna regla de carpeta.
export function rulePathOf(raw: string, base: string, realPathOf: RealPathOf): string | null {
  const normalized = normalizeRulePath(raw, RULE_PATH_PLATFORM, base);
  return normalized === null ? null : realPathOf(normalized);
}

// La ruta con sus enlaces resueltos, aunque todavía no exista (un fichero nuevo): se resuelve el antepasado más cercano
// que existe y se le añade el resto. `realpath` lanza si la ruta no existe (`realpathSync.native`). Un error que no es
// «no existe» se propaga.
export function realPathOfMaybeMissing(path: string, realpath: (path: string) => string): string {
  const rest: string[] = [];
  let current = path;
  for (;;) {
    try {
      return join(realpath(current), ...rest.reverse());
    } catch (error) {
      if (!isMissing(error)) throw error;
      const parent = dirname(current);
      if (parent === current) return path;
      rest.push(basename(current));
      current = parent;
    }
  }
}

function isMissing(error: unknown): boolean {
  const code = error instanceof Error && 'code' in error ? (error as NodeJS.ErrnoException).code : undefined;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

// Compara dos rutas: normaliza separadores y '..'/'.', ignora la barra final (`normalize` la conserva) y,
// solo en Windows, las mayusculas. De ella cuelgan las guardas de cuenta (`isMainDir`, `isManagedAccountDir`)
// y `classifyLink`: un falso negativo da «ruta de cuenta no valida» o un enlace tomado por dir real.
export function pathEquals(a: string, b: string): boolean {
  return normalizeForCompare(a) === normalizeForCompare(b);
}

function normalizeForCompare(path: string): string {
  // Minusculas solo en Windows: en POSIX `Projects` y `projects` son directorios distintos y
  // `LinkService.warnIfWrongTarget` se callaria justo cuando debe avisar.
  const normalized = stripTrailingSeparator(normalize(path));
  return process.platform === 'win32' ? normalized.toLowerCase() : normalized;
}

// Quita la barra final sin tocar las raices: "/" y "C:\" quedarian en "" y "C:", que es relativa a la unidad.
function stripTrailingSeparator(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, '');
  if (trimmed.length === 0) return path;
  if (/^[A-Za-z]:$/.test(trimmed)) return path;
  return trimmed;
}

// ¿Cae `target` DENTRO de `root` (no en `root` mismo)? Con la misma normalizacion que `pathEquals`.
export function isPathUnder(root: string, target: string): boolean {
  const base = normalizeForCompare(root);
  const candidate = normalizeForCompare(target);
  return candidate.length > base.length + 1 && candidate.startsWith(base) && (candidate[base.length] === sep || candidate[base.length] === '/');
}
