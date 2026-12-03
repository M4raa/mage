import type { GitFileDiff, GitSnapshot, LineDelta } from '@shared/git';
import type { ProjectFileContent, ProjectFileMedia, ProjectFileSheet } from '@shared/ipc';
import { fileDocId, relativeDocumentPath, touchesOf, type PanelEntry } from './planReferences';
import type { IconName } from './components/Icon';
import type { Block } from './types';

// Modelo de vista del panel Ficheros: lo que se decide sin React ni disco.

export type FileState = 'created' | 'edited' | 'read' | 'cited' | 'attached' | 'plan';
export type ViewerKind = 'image' | 'pdf' | 'csv' | 'xlsx' | 'markdown' | 'text';

// Icono y color de cada estado: lo que antes decian los titulos de grupo. Los comparten la lista de Ficheros y la ficha del chat.
export const STATE_ICON: Readonly<Record<FileState, { readonly icon: IconName; readonly className: string }>> = {
  created: { icon: 'plus', className: 'bg-mg-diff-add-bg text-mg-diff-add' },
  edited: { icon: 'pencil', className: 'text-mg-wait' },
  read: { icon: 'search', className: 'text-mg-muted' },
  cited: { icon: 'search', className: 'text-mg-muted' },
  attached: { icon: 'paperclip', className: 'text-mg-muted' },
  plan: { icon: 'note', className: 'text-mg-muted' },
};

// Lo que se leyó del fichero según su visor: texto (con su aviso de binario o de fuera), un medio que se enseña por su
// URL, o una hoja de un libro XLSX.
export type FileLoad =
  | { readonly kind: 'text'; readonly content: ProjectFileContent }
  | { readonly kind: 'media'; readonly media: ProjectFileMedia }
  | { readonly kind: 'sheet'; readonly sheet: ProjectFileSheet };

// Texto que se puede enseñar o editar: lo leído como texto, con contenido y dentro de lo que el panel puede abrir.
export function readableText(loaded: FileLoad | null): string | null {
  if (loaded === null || loaded.kind !== 'text') return null;
  const { content, outsideCwd, binary, tooLarge } = loaded.content;
  return content === null || outsideCwd === true || binary === true || tooLarge ? null : content;
}

// El fichero está fuera de la carpeta de la conversación y sin aprobar: el panel ofrece abrirlo con un diálogo.
export function isOutsideLoad(loaded: FileLoad | null): boolean {
  if (loaded === null) return false;
  if (loaded.kind === 'text') return loaded.content.outsideCwd === true;
  if (loaded.kind === 'media') return loaded.media.kind === 'outside';
  return loaded.sheet.kind === 'outside';
}

const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);
const CSV_EXTENSIONS: ReadonlySet<string> = new Set(['csv', 'tsv']);
const XLSX_EXTENSIONS: ReadonlySet<string> = new Set(['xlsx', 'xlsm']);
const MARKDOWN_EXTENSIONS: ReadonlySet<string> = new Set(['md', 'markdown', 'mdx']);
const EDITABLE_KINDS: ReadonlySet<ViewerKind> = new Set<ViewerKind>(['markdown', 'text', 'csv']);
const DRIVE_PREFIX = /^[A-Za-z]:/;

export function fileStateOf(entry: PanelEntry): FileState {
  if (entry.kind === 'plan') return 'plan';
  return entry.section === 'mentioned' ? 'cited' : entry.section;
}

// Por la extensión, sin mirar el contenido: lo binario lo dice main al leer. Un nombre que empieza por el punto
// (`.png`) es un fichero oculto sin extensión.
export function viewerKindOf(name: string): ViewerKind {
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
  if (IMAGE_EXTENSIONS.has(extension)) return 'image';
  if (extension === 'pdf') return 'pdf';
  if (CSV_EXTENSIONS.has(extension)) return 'csv';
  if (XLSX_EXTENSIONS.has(extension)) return 'xlsx';
  return MARKDOWN_EXTENSIONS.has(extension) ? 'markdown' : 'text';
}

export function canEdit(kind: ViewerKind): boolean {
  return EDITABLE_KINDS.has(kind);
}

const LETTERS_IN_ALPHABET = 26;
const FIRST_LETTER_CODE = 'A'.charCodeAt(0);
const NUMERIC_CELL = /^-?\d+(?:[.,]\d+)?$/;

// Nombre de columna de una hoja: A…Z, AA, AB… (índice desde 0).
export function columnLabel(index: number): string {
  if (!Number.isInteger(index) || index < 0) throw new Error(`Índice de columna no válido: ${JSON.stringify(index)}`);
  let label = '';
  for (let rest = index + 1; rest > 0; rest = Math.floor((rest - 1) / LETTERS_IN_ALPHABET)) {
    label = String.fromCharCode(FIRST_LETTER_CODE + ((rest - 1) % LETTERS_IN_ALPHABET)) + label;
  }
  return label;
}

// Una celda que es solo un número (con coma o punto decimal) se alinea a la derecha.
export function isNumericCell(cell: string): boolean {
  return NUMERIC_CELL.test(cell.trim());
}

// Zoom del visor de imágenes: de 25 a 400 % en pasos de 25.
export const ZOOM_DEFAULT_PERCENT = 100;
const ZOOM_MIN_PERCENT = 25;
const ZOOM_MAX_PERCENT = 400;
const ZOOM_STEP_PERCENT = 25;

export function stepZoom(percent: number, direction: 1 | -1): number {
  return Math.min(ZOOM_MAX_PERCENT, Math.max(ZOOM_MIN_PERCENT, percent + direction * ZOOM_STEP_PERCENT));
}

export function canZoom(percent: number, direction: 1 | -1): boolean {
  return stepZoom(percent, direction) !== percent;
}

// Relativa a la carpeta con `/` si el fichero está dentro; tal cual llegó si está fuera.
export function displayPath(path: string, cwd: string): string {
  return relativeDocumentPath(path, cwd) ?? path;
}

// Las claves de `fileStats` van tal cual las escribe git; en una unidad de Windows (que no distingue mayúsculas) se
// indexan en minúsculas, una sola vez por instantánea.
const statsIndexByStats = new WeakMap<object, ReadonlyMap<string, LineDelta>>();

function indexedStats(fileStats: Readonly<Record<string, LineDelta>>, caseless: boolean): ReadonlyMap<string, LineDelta> {
  const cached = statsIndexByStats.get(fileStats);
  if (cached !== undefined) return cached;
  const index = new Map(Object.entries(fileStats).map(([path, delta]) => [caseless ? path.toLowerCase() : path, delta] as const));
  statsIndexByStats.set(fileStats, index);
  return index;
}

// Líneas añadidas y borradas del fichero respecto a HEAD, o null si git no lo sabe (sin repo, sin confianza, fuera del
// repo o sin cambios).
export function lineDeltaOf(docId: string, git: GitSnapshot | undefined): LineDelta | null {
  if (git === undefined || git.kind !== 'repo') return null;
  const relative = relativeDocumentPath(docId, git.repoRoot);
  if (relative === null) return null;
  const caseless = DRIVE_PREFIX.test(git.repoRoot);
  return indexedStats(git.fileStats, caseless).get(caseless ? relative.toLowerCase() : relative) ?? null;
}

// Qué enseña el visor de texto de un fichero EDITADO: `marked` = el fichero entero con las líneas cambiadas marcadas (git
// dijo qué cambió), `noGit` = el texto normal y una línea que dice que sin git no se marca, `plain` = el texto normal
// (no se edita, no es texto, o git no tiene nada que marcar: creado sin seguir, sin cambios o binario).
export type MarksView = 'marked' | 'noGit' | 'plain';

const MARKABLE_KINDS: ReadonlySet<ViewerKind> = new Set<ViewerKind>(['markdown', 'text']);
const NO_GIT_KINDS: ReadonlySet<GitFileDiff['kind']> = new Set<GitFileDiff['kind']>(['unavailable', 'no-repo', 'untrusted']);

// ¿Tiene sentido pedirle a git las marcas de este fichero? Solo el texto que la conversación editó.
export function marksApply(kind: ViewerKind, state: FileState): boolean {
  return state === 'edited' && MARKABLE_KINDS.has(kind);
}

export function marksViewOf(kind: ViewerKind, state: FileState, diff: GitFileDiff | null): MarksView {
  if (!marksApply(kind, state) || diff === null) return 'plain';
  if (diff.kind === 'changes') return 'marked';
  return NO_GIT_KINDS.has(diff.kind) ? 'noGit' : 'plain';
}

// ¿Se le puede preguntar ya a main por el diff de este fichero? No mientras no se sepa el estado de git de la carpeta
// (la respuesta sería la misma que dará su instantánea) y no si el fichero cae fuera de la raíz del repo (main lanza).
export function canAskFileDiff(docId: string, git: GitSnapshot | undefined): boolean {
  if (git === undefined) return false;
  return git.kind !== 'repo' || relativeDocumentPath(docId, git.repoRoot) !== null;
}

// Cambia cuando termina una herramienta que toca ESTE fichero (su `meta` pasa de vacío a lleno) o cuando otra lo
// vuelve a tocar: es la señal para releerlo del disco. Una herramienta de otro fichero no la mueve.
export function fileRevisionOf(blocks: readonly Block[], docId: string, cwd: string): string {
  for (let i = blocks.length - 1; i >= 0; i -= 1) {
    const block = blocks[i];
    if (block === undefined || block.kind !== 'tool') continue;
    if (touchesOf(block).some((touch) => fileDocId(touch.path, cwd) === docId)) return `${block.id}:${block.meta}`;
  }
  return '';
}
