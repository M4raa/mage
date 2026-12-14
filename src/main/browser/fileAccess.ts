// Qué ficheros locales puede abrir el navegador de Mage: los de la carpeta de trabajo de la conversación, los del scratchpad
// del CLI y las páginas de una carpeta de confianza. Como página, solo .html/.htm; como subrecurso (css, js, imágenes…),
// cualquiera de la carpeta, del scratchpad o del árbol de la carpeta de una página ya admitida. Sin Electron.
// Lo que se sirve es lo que el JS de una página local puede leer: ver docs/arquitectura/artifacts-y-navegador.md#ficheros-locales.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export interface FileAccessDeps {
  /** `fs.realpathSync.native`: resuelve enlaces, junctions y nombres 8.3 (medido: el temporal sale como DMARAT~1). Lanza si no existe. */
  readonly realpath: (target: string) => string;
  /** Segunda raíz: true si una ruta REAL de fuera de la carpeta también se puede abrir (el scratchpad del CLI). Opcional: sin ella, solo la carpeta. */
  readonly isAllowedOutsideRoot?: (realPath: string) => boolean;
  /** true si el usuario confía en esta carpeta REAL (la de una página de fuera). Opcional: sin ella, no se abre ninguna de fuera. */
  readonly isTrustedFolder?: (realDir: string) => boolean;
}

export interface FileAccess {
  /** La raíz tal como llegó (para los mensajes). */
  readonly root: string;
  /** Ruta real del fichero si está dentro de la raíz; null si está fuera, no existe o la URL no es de fichero. */
  resolve(fileUrl: string): string | null;
  /** Si la URL puede abrirse como página: .html/.htm que exista dentro de la raíz o del scratchpad, o en una carpeta de confianza. */
  allowsPage(fileUrl: string): boolean;
  /** `allowsPage` y, si es de una carpeta de confianza, su carpeta (y lo de debajo) pasa a servir subrecursos. */
  admitPage(fileUrl: string): boolean;
}

const PAGE_EXTENSIONS: ReadonlySet<string> = new Set(['.html', '.htm']);

function realOrNull(deps: FileAccessDeps, target: string): string | null {
  try {
    return deps.realpath(target);
  } catch {
    // No existe o no se puede leer: para el navegador es lo mismo que estar fuera (se deniega).
    return null;
  }
}

function filePathOf(fileUrl: string): string | null {
  if (!URL.canParse(fileUrl) || new URL(fileUrl).protocol !== 'file:') return null;
  try {
    return fileURLToPath(fileUrl);
  } catch {
    // `file://host/…` en POSIX: no es un fichero local.
    return null;
  }
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target);
  // Por segmento, no por prefijo: «..notas.html» es un fichero de dentro.
  return !path.isAbsolute(relative) && relative.split(path.sep)[0] !== '..';
}

/** null si la conversación no tiene carpeta (o no existe): entonces no se abre ningún fichero. */
export function createFileAccess(root: string | null, deps: FileAccessDeps): FileAccess | null {
  if (root === null || root.trim().length === 0) return null;
  const realRoot = realOrNull(deps, root);
  if (realRoot === null) return null;
  // Carpetas de las páginas de confianza ya admitidas: solo crecen, una por carpeta distinta que se abre.
  const admittedDirs = new Set<string>();
  const realOf = (fileUrl: string): string | null => {
    const filePath = filePathOf(fileUrl);
    return filePath === null ? null : realOrNull(deps, filePath);
  };
  const isBase = (real: string): boolean => isInside(realRoot, real) || deps.isAllowedOutsideRoot?.(real) === true;
  const isAdmitted = (real: string): boolean => [...admittedDirs].some((dir) => isInside(dir, real));
  // Página de fuera de la base: .html/.htm cuya carpeta es de confianza.
  const trustedPageDir = (real: string): string | null => {
    const dir = path.dirname(real);
    return deps.isTrustedFolder?.(dir) === true ? dir : null;
  };
  const allowsPage = (fileUrl: string): boolean => {
    const real = realOf(fileUrl);
    if (real === null || !isPageFile(real)) return false;
    return isBase(real) || isAdmitted(real) || trustedPageDir(real) !== null;
  };
  return {
    root,
    resolve: (fileUrl) => {
      const real = realOf(fileUrl);
      return real !== null && (isBase(real) || isAdmitted(real)) ? real : null;
    },
    allowsPage,
    admitPage: (fileUrl) => {
      const real = realOf(fileUrl);
      if (real === null || !isPageFile(real)) return false;
      if (isBase(real) || isAdmitted(real)) return true;
      const dir = trustedPageDir(real);
      if (dir !== null) admittedDirs.add(dir);
      return dir !== null;
    },
  };
}

function isPageFile(real: string): boolean {
  return PAGE_EXTENSIONS.has(path.extname(real).toLowerCase());
}
