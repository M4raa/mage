import { isInside } from '../../chatInfoView';

// Lógica pura de Carpetas de confianza: qué carpetas se listan, cómo se resume cada una y cómo se llega a la carpeta de
// usuario. El renderer no tiene `node:path`: las rutas se parten a mano, con `\` y `/` por igual.

export interface FolderRowView {
  readonly name: string;
  // La ruta del padre, sin la barra final (salvo la raíz). Vacía si la ruta no tiene separadores.
  readonly parent: string;
  // Autorizarla autoriza todo lo que cuelga de ella: la carpeta de usuario entera o la raíz de una unidad (`C:\`, `/`).
  readonly risk: FolderRisk | null;
}

export type FolderRisk = 'home' | 'root';

const TRAILING_SEPARATORS = /[\\/]+$/;
const DRIVE_ONLY = /^[A-Za-z]:$/;
const FILESYSTEM_ROOT = /^(?:[A-Za-z]:)?[\\/]*$/;
// Absoluta en Windows (`C:\…`, `\\servidor\…`) o en POSIX (`/…`).
const ABSOLUTE_PATH = /^(?:[A-Za-z]:[\\/]|[\\/])/;

function sameFolder(a: string, b: string, caseInsensitive: boolean): boolean {
  return isInside(a, b, caseInsensitive) && isInside(b, a, caseInsensitive);
}

// Las carpetas que se enseñan: las autorizadas menos las temporales de Mage. Estas siguen siendo de confianza (main las
// admite por su raíz), pero las crea cada conversación sin carpeta y no son decisión del usuario.
export function visibleTrustedFolders(folders: readonly string[], scratchRoots: readonly string[], caseInsensitive: boolean): readonly string[] {
  const roots = scratchRoots.filter((root) => root.length > 0);
  return folders.filter((folder) => !roots.some((root) => isInside(folder, root, caseInsensitive)));
}

// ¿Ya está esa carpeta entre las autorizadas (la misma, aunque venga con otras barras o mayúsculas)?
export function isTrustedFolderListed(folders: readonly string[], candidate: string, caseInsensitive: boolean): boolean {
  return folders.some((folder) => sameFolder(folder, candidate, caseInsensitive));
}

interface SplitFolder {
  readonly name: string;
  readonly parent: string;
}

function splitFolder(path: string): SplitFolder {
  const trimmed = path.replace(TRAILING_SEPARATORS, '');
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (cut < 0) return { name: trimmed.length > 0 ? trimmed : path, parent: '' };
  const parent = trimmed.slice(0, cut);
  // `/srv` cuelga de la raíz y `D:\datos` de `D:\`: sin la barra, el padre sería «» o «D:».
  const parentIsRoot = parent === '' || DRIVE_ONLY.test(parent);
  return { name: trimmed.slice(cut + 1), parent: parentIsRoot ? `${parent}${trimmed[cut]}` : parent };
}

function folderRisk(path: string, home: string | null): FolderRisk | null {
  if (path.length > 0 && FILESYSTEM_ROOT.test(path)) return 'root';
  return home !== null && sameFolder(path, home, true) ? 'home' : null;
}

// Lo que pinta la fila de una carpeta: su nombre, el padre debajo y la marca de riesgo si es la carpeta de usuario o una
// raíz. `home` llega por parámetro (null = aún no se sabe cuál es y no hay marca de carpeta de usuario).
export function folderRowView(path: string, home: string | null): FolderRowView {
  const { name, parent } = splitFolder(path);
  return { name, parent, risk: folderRisk(path, home) };
}

// La carpeta de usuario que da main (`homeDir`), validada en la frontera: una ruta absoluta o un error con lo recibido.
export function parseHomeDir(raw: unknown): string {
  if (typeof raw !== 'string' || !ABSOLUTE_PATH.test(raw.trim())) {
    throw new Error(`Carpeta de usuario inválida: ${JSON.stringify(raw) ?? String(raw)}`);
  }
  return raw.trim();
}
