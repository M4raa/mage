import { createdFilesOf, listedFile, type CreatedFile } from './createdFilesView';
import type { FileTouch, FileTouchAction } from '@shared/fileTouches';
import { splitSentAttachments } from './sentAttachments';
import type { Block } from './types';

// Referencias del chat a un documento: módulo PURO. Una referencia del texto de un mensaje (`§3.4`, `#20`, `F0.4`)
// se enlaza solo si resuelve a UN único encabezado o elemento de lista de los documentos asociados de la
// conversación. Aquí vive todo lo que no necesita React ni disco: tokenizar un texto, indexar las anclas de un
// documento, resolver y decidir qué documentos cuentan.

export interface ReferenceToken {
  readonly start: number;
  readonly end: number;
  readonly key: string;
}

export interface DocAnchor {
  readonly docId: string;
  readonly key: string;
  readonly line: number;
  readonly label: string;
}

export interface PlanDocument {
  readonly docId: string;
  readonly title: string;
  readonly text: string;
}

export const PLAN_DOC_PREFIX = 'plan:';
const LABEL_MAX_LENGTH = 80;
const SECTION_MARK = '§';

// Las tres formas. `(?<![...])`: no casa dentro de una palabra ni pegado a otra marca; `(?![\p{L}\p{N}_])`
// corta el final (una coma o un punto de cierre quedan fuera porque `\.\d+` exige un digito detras).
const TOKEN_SOURCE = '§\\d+(?:\\.\\d+)*|#\\d+|[A-Z]{1,3}\\d+(?:\\.\\d+)*[a-z]?';
const TOKEN_RE = new RegExp(`(?<![\\p{L}\\p{N}_§#])(?:${TOKEN_SOURCE})(?![\\p{L}\\p{N}_])`, 'gu');
// Identificador al principio del texto de un encabezado o elemento, seguido de un cierre valido.
const LEADING_ID_RE = new RegExp(`^(${TOKEN_SOURCE}|\\d+(?:\\.\\d+)*)(?=$|[\\s.:)—-])`, 'u');
const HEADING_LINE_RE = /^ {0,3}#{1,6}[ \t]+(.*?)[ \t]*$/;
const LIST_ITEM_LINE_RE = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+(.*?)[ \t]*$/;
const FENCE_LINE_RE = /^\s*(`{3,}|~{3,})/;
const EMPHASIS_MARKS_RE = /\*\*|__|`/g;
const PLAIN_NUMBER_RE = /^\d+(?:\.\d+)*$/;
// Una ruta citada en un texto: tras un separador (o un `@`), sin espacios ni comillas y acabada en una de las extensiones.
const CITED_PATH_START = '(?<=^|[\\s"\'(\\[`@])@?((?:[A-Za-z]:[\\\\/])?[^\\s"\'`<>|*?()[\\]]+?\\.(?:';
const CITED_PATH_END = '))(?![\\p{L}\\p{N}_-])';
const citedPathRegex = (extensions: string): RegExp => new RegExp(`${CITED_PATH_START}${extensions}${CITED_PATH_END}`, 'giu');
const MARKDOWN_PATH_RE = citedPathRegex('md|markdown|mdx');
const MEDIA_PATH_RE = citedPathRegex('png|jpe?g|webp|gif|svg|pdf');
const DRIVE_PREFIX_RE = /^[A-Za-z]:/;
const MARKDOWN_EXTENSION_RE = /\.(?:md|markdown|mdx)$/i;
const EXIT_PLAN_MODE = 'ExitPlanMode';

// `aF0.4` no; `F0.4,` si (sin la coma); numeros sueltos, nunca.
export function extractReferenceTokens(text: string): readonly ReferenceToken[] {
  return [...text.matchAll(TOKEN_RE)].map((match) => ({
    start: match.index,
    end: match.index + match[0].length,
    key: match[0],
  }));
}

function stripMarks(text: string): string {
  return text.replace(EMPHASIS_MARKS_RE, '').trim();
}

// Clave de la ancla de una linea, o null. El encabezado admite la forma de seccion; el elemento de
// lista NUNCA (un «1.» de lista es un ordinal, no una seccion).
function anchorKeyOf(text: string, isHeading: boolean): string | null {
  const id = LEADING_ID_RE.exec(text)?.[1];
  if (id === undefined) return null;
  if (PLAIN_NUMBER_RE.test(id)) return isHeading ? `${SECTION_MARK}${id}` : null;
  if (id.startsWith(SECTION_MARK)) return isHeading ? id : null;
  return id;
}

function anchorTextOf(line: string): { readonly text: string; readonly isHeading: boolean } | null {
  const heading = HEADING_LINE_RE.exec(line);
  if (heading !== null) return { text: stripMarks(heading[1] ?? ''), isHeading: true };
  const item = LIST_ITEM_LINE_RE.exec(line);
  if (item !== null) return { text: stripMarks(item[1] ?? ''), isHeading: false };
  return null;
}

// Devuelve el estado de valla tras la linea: marcador abierto o null.
function nextFence(line: string, open: string | null): string | null {
  const marker = FENCE_LINE_RE.exec(line)?.[1];
  if (marker === undefined) return open;
  if (open === null) return marker;
  const closes = marker[0] === open[0] && marker.length >= open.length;
  return closes ? null : open;
}

export function indexDocumentAnchors(docId: string, text: string): readonly DocAnchor[] {
  const anchors: DocAnchor[] = [];
  let fence: string | null = null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  lines.forEach((line, index) => {
    const wasOpen = fence !== null;
    fence = nextFence(line, fence);
    if (wasOpen || fence !== null) return; // dentro de la valla o la linea que la abre/cierra
    const parsed = anchorTextOf(line);
    if (parsed === null) return;
    const key = anchorKeyOf(parsed.text, parsed.isHeading);
    if (key === null) return;
    anchors.push({ docId, key, line: index, label: parsed.text.slice(0, LABEL_MAX_LENGTH) });
  });
  return anchors;
}

export function buildReferenceIndex(anchors: readonly DocAnchor[]): ReadonlyMap<string, readonly DocAnchor[]> {
  const index = new Map<string, DocAnchor[]>();
  for (const anchor of anchors) {
    const bucket = index.get(anchor.key);
    if (bucket === undefined) index.set(anchor.key, [anchor]);
    else bucket.push(anchor);
  }
  return index;
}

// Exactamente uno: una clave repetida (en un documento o entre dos) es ambigua y no se enlaza.
export function resolveReference(index: ReadonlyMap<string, readonly DocAnchor[]>, key: string): DocAnchor | null {
  const found = index.get(key);
  return found !== undefined && found.length === 1 ? (found[0] ?? null) : null;
}

// ---- Documentos asociados ----

// Segmentos de una ruta con `/` y `\` unificados, resolviendo `.` y `..` (sin `node:path`: esto corre
// en el renderer y la ruta puede venir de cualquiera de los tres SO).
function normalizeSegments(path: string): string {
  const out: string[] = [];
  for (const segment of path.replace(/\\/g, '/').split('/')) {
    if (segment === '..') out.pop();
    else if (segment !== '.' && segment.length > 0) out.push(segment);
  }
  return out.join('/');
}

function isAbsolutePath(path: string): boolean {
  return DRIVE_PREFIX_RE.test(path) || path.startsWith('/') || path.startsWith('\\');
}

// Ruta absoluta con `/`, o null si no es una ruta de documento dentro de `cwd`.
export function resolveDocumentPath(rawPath: string, cwd: string): string | null {
  return resolveInside(rawPath, cwd);
}

// Clave de un fichero en Ficheros: su ruta resuelta dentro de la carpeta, o la que llegó.
export function fileDocId(path: string, cwd: string): string {
  return resolveInside(path, cwd) ?? path;
}

// La carpeta y la ruta, ya sin `.`/`..`, si la ruta cae dentro de la carpeta; null si no.
function insideParts(rawPath: string, cwd: string): { readonly root: string; readonly body: string } | null {
  const root = normalizeSegments(cwd);
  const body = normalizeSegments(isAbsolutePath(rawPath) ? rawPath : `${cwd}/${rawPath}`);
  const caseless = DRIVE_PREFIX_RE.test(cwd);
  const [rootCmp, bodyCmp] = caseless ? [root.toLowerCase(), body.toLowerCase()] : [root, body];
  return bodyCmp.startsWith(`${rootCmp}/`) ? { root, body } : null;
}

// Ruta de un fichero relativa a `cwd` (con `/`), o null si cae fuera de la carpeta.
export function relativeDocumentPath(rawPath: string, cwd: string): string | null {
  const parts = insideParts(rawPath, cwd);
  return parts === null ? null : parts.body.slice(parts.root.length + 1);
}

function resolveInside(rawPath: string, cwd: string): string | null {
  const parts = insideParts(rawPath, cwd);
  if (parts === null) return null;
  const prefix = cwd.startsWith('/') ? '/' : '';
  return `${prefix}${parts.body}`;
}

function citedPaths(text: string, pattern: RegExp): readonly string[] {
  return [...text.matchAll(pattern)]
    .map((match) => match[1] ?? '')
    .filter((path) => path.length > 0 && !path.includes('://'));
}

// Rutas de imágenes y PDF citadas en `text` y resueltas dentro de `cwd` (absolutas con `/`), en orden de aparición y sin
// duplicados (en una unidad de Windows, sin distinguir mayúsculas). Lo citado fuera de la carpeta no cuenta.
export function citedMediaPaths(text: string, cwd: string): readonly string[] {
  const caseless = DRIVE_PREFIX_RE.test(cwd);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of citedPaths(text, MEDIA_PATH_RE)) {
    const resolved = resolveInside(raw, cwd);
    if (resolved === null) continue;
    const dedupeKey = caseless ? resolved.toLowerCase() : resolved;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push(resolved);
  }
  return result;
}

// Imágenes y PDF que el agente cita en sus mensajes (los que escribe con un script de Bash no pasan por `fileTouches`).
function citedMediaEntries(blocks: readonly Block[], cwd: string, listed: ReadonlySet<string>): readonly PanelEntry[] {
  const seen = new Set(listed);
  const entries: PanelEntry[] = [];
  for (const block of blocks) {
    if (block.kind !== 'agent') continue;
    for (const path of citedMediaPaths(block.runs.map((run) => run.text).join(''), cwd)) {
      if (seen.has(path)) continue;
      seen.add(path);
      entries.push({ kind: 'file', docId: path, file: citedFile(path), section: 'mentioned', cited: true });
    }
  }
  return entries;
}

function messageTexts(blocks: readonly Block[]): readonly string[] {
  const texts: string[] = [];
  for (const block of blocks) {
    if (block.kind === 'user') texts.push(block.text);
    else if (block.kind === 'agent') texts.push(block.runs.map((run) => run.text).join(''));
  }
  return texts;
}

// Rutas absolutas, sin duplicados, dentro de `cwd`: los .md creados por el agente (no fallidos) y los
// citados en los mensajes del usuario y del agente (con o sin `@`).
export function associatedDocumentPaths(blocks: readonly Block[], cwd: string): readonly string[] {
  const caseless = DRIVE_PREFIX_RE.test(cwd);
  const seen = new Set<string>();
  const result: string[] = [];
  const add = (rawPath: string): void => {
    if (!MARKDOWN_EXTENSION_RE.test(rawPath)) return;
    const resolved = resolveInside(rawPath, cwd);
    if (resolved === null) return;
    const dedupeKey = caseless ? resolved.toLowerCase() : resolved;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    result.push(resolved);
  };
  for (const file of createdFilesOf(blocks)) {
    if (!file.failed) add(file.path);
  }
  for (const text of messageTexts(blocks)) citedPaths(text, MARKDOWN_PATH_RE).forEach(add);
  return result;
}

function firstLineTitle(plan: string): string {
  const line = plan.split('\n').find((candidate) => candidate.trim().length > 0) ?? '';
  return line.replace(/^\s*#+\s*/, '').trim().slice(0, LABEL_MAX_LENGTH);
}

// Un documento virtual de solo lectura por cada ExitPlanMode con plan.
export function planDocuments(blocks: readonly Block[]): readonly PlanDocument[] {
  const docs: PlanDocument[] = [];
  for (const block of blocks) {
    if (block.kind !== 'tool' || block.tool !== EXIT_PLAN_MODE) continue;
    if (block.planText === undefined || block.planText.length === 0) continue;
    docs.push({ docId: `${PLAN_DOC_PREFIX}${block.id}`, title: firstLineTitle(block.planText), text: block.planText });
  }
  return docs;
}

// Texto con el que empieza, ya pintado, el encabezado o elemento de una ancla: la forma de seccion
// tambien casa con un encabezado escrito «§3.4». Cierre igual que al indexar.
export function anchorTextMatcher(key: string): RegExp {
  const escape = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const body = key.startsWith(SECTION_MARK) ? `${SECTION_MARK}?${escape(key.slice(SECTION_MARK.length))}` : escape(key);
  return new RegExp(`^${body}(?=$|[\\s.:)—-])`, 'u');
}

// ---- Lista del panel Ficheros ----

export type FileSection = FileTouchAction | 'mentioned' | 'attached';

export type PanelEntry =
  | { readonly kind: 'file'; readonly docId: string; readonly file: CreatedFile; readonly section: FileSection; readonly cited: boolean }
  | { readonly kind: 'plan'; readonly docId: string; readonly title: string; readonly text: string };

// Orden de las secciones y, a la vez, su fuerza: un fichero se queda en la más fuerte en la que aparezca.
const SECTION_RANK: Readonly<Record<FileSection, number>> = { created: 0, edited: 1, read: 2, mentioned: 3, attached: 4 };
// Herramientas que, sin `fileTouches` (bloques viejos o inyectados), se clasifican por su `filePath` como antes.
const LEGACY_ACTION: ReadonlyMap<string, FileTouchAction> = new Map([['Write', 'created'], ['Edit', 'edited'], ['MultiEdit', 'edited'], ['NotebookEdit', 'edited'], ['Read', 'read']]);

interface SectionedFile {
  readonly docId: string;
  readonly file: CreatedFile;
  readonly section: FileSection;
}

export function touchesOf(block: Block): readonly FileTouch[] {
  if (block.kind !== 'tool') return [];
  if (block.fileTouches !== undefined) return block.fileTouches;
  const action = LEGACY_ACTION.get(block.tool);
  // `== null`: un bloque inyectado puede no traer el campo.
  if (action === undefined || block.filePath == null || block.filePath.trim().length === 0) return [];
  return [{ path: block.filePath.trim(), action }];
}

// Una pasada (O(n)) con un Map por `docId`: una acción igual o más fuerte lo pasa a lo más reciente; una más débil no
// lo mueve. Después, por sección y, dentro de cada una, del más reciente al más antiguo.
function touchedSections(blocks: readonly Block[], cwd: string): readonly SectionedFile[] {
  const byDoc = new Map<string, SectionedFile>();
  for (const block of blocks) {
    for (const touch of touchesOf(block)) {
      const docId = fileDocId(touch.path, cwd);
      const previous = byDoc.get(docId);
      if (previous !== undefined && SECTION_RANK[previous.section] < SECTION_RANK[touch.action]) continue;
      byDoc.delete(docId);
      byDoc.set(docId, { docId, file: listedFile(touch.path, block.id, block.kind === 'tool' && block.isError), section: touch.action });
    }
  }
  return [...byDoc.values()].reverse().sort((a, b) => SECTION_RANK[a.section] - SECTION_RANK[b.section]);
}

function citedFile(path: string): CreatedFile {
  const cut = path.lastIndexOf('/');
  return { path, name: path.slice(cut + 1), dir: path.slice(0, Math.max(cut, 0)), blockId: '', failed: false };
}

// Lo que enseña el panel: Creados, Editados y Leídos (cada fichero en la sección más fuerte), los .md citados en el hilo y
// las imágenes y PDF que cita el agente, si no están ya (Mencionados), y los planes del modo plan. Un fichero y un documento citado comparten `docId` (la ruta
// resuelta), que es la clave con la que se indexan sus anclas. `openedFromChat`: los `docId` que se pidieron abrir desde
// el hilo (una ruta en código del modelo); sin ellos en la lista, Ficheros descartaría la petición.
export function panelEntries(blocks: readonly Block[], cwd: string, openedFromChat: readonly string[] = []): readonly PanelEntry[] {
  const touched = touchedSections(blocks, cwd).map((f): PanelEntry => ({ kind: 'file', docId: f.docId, file: f.file, section: f.section, cited: false }));
  const known = new Set(touched.map((entry) => entry.docId));
  const attached = attachedEntries(blocks, cwd, known);
  // Un .md adjunto también aparece citado en el texto del mensaje: manda «Adjuntos», que es lo que fue.
  const attachedIds = new Set(attached.map((entry) => entry.docId));
  const cited = associatedDocumentPaths(blocks, cwd)
    .filter((path) => !known.has(path) && !attachedIds.has(path))
    .map((path): PanelEntry => ({ kind: 'file', docId: path, file: citedFile(path), section: 'mentioned', cited: true }));
  const alreadyListed = new Set([...known, ...attachedIds, ...cited.map((entry) => entry.docId)]);
  const citedMedia = citedMediaEntries(blocks, cwd, alreadyListed);
  const opened = openedEntries(openedFromChat, new Set([...alreadyListed, ...citedMedia.map((entry) => entry.docId)]));
  const plans = planDocuments(blocks).map((doc): PanelEntry => ({ kind: 'plan', docId: doc.docId, title: doc.title, text: doc.text }));
  return [...touched, ...cited, ...citedMedia, ...opened, ...attached, ...plans];
}

function openedEntries(docIds: readonly string[], listed: ReadonlySet<string>): readonly PanelEntry[] {
  const seen = new Set(listed);
  const entries: PanelEntry[] = [];
  for (const docId of docIds) {
    if (seen.has(docId)) continue;
    seen.add(docId);
    entries.push({ kind: 'file', docId, file: citedFile(docId), section: 'mentioned', cited: true });
  }
  return entries;
}

// Los ficheros adjuntos a mensajes del usuario que no estén ya listados, del más reciente al más antiguo.
function attachedEntries(blocks: readonly Block[], cwd: string, listed: ReadonlySet<string>): readonly PanelEntry[] {
  const seen = new Set(listed);
  const entries: PanelEntry[] = [];
  for (const block of [...blocks].reverse()) {
    if (block.kind !== 'user') continue;
    for (const attachment of [...splitSentAttachments(block.text).files].reverse()) {
      const docId = fileDocId(attachment.path, cwd);
      if (seen.has(docId)) continue;
      seen.add(docId);
      entries.push({ kind: 'file', docId, file: listedFile(attachment.path, block.id, false), section: 'attached', cited: false });
    }
  }
  return entries;
}
