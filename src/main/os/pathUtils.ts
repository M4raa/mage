import { normalize, sep } from 'node:path';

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
