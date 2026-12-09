import { sidebarRowId, type ProjectGroup, type SidebarGroups, type SidebarRow } from './sidebarModel';

export type SidebarBlockKind = 'tray' | 'pinned' | 'project' | 'loose' | 'archived';

export interface SidebarEntry {
  readonly rows: number;
  readonly snippets: number;
}

export interface SidebarBlock {
  readonly key: string;
  readonly kind: SidebarBlockKind;
  readonly open: boolean;
  readonly entries: readonly SidebarEntry[];
}

export interface PageSegment {
  readonly blockKey: string;
  readonly from: number;
  readonly to: number;
  readonly continued: boolean;
}

export type SidebarPage = readonly PageSegment[];

export interface EntryLocation {
  readonly blockKey: string;
  readonly index: number | null;
}

// Altos con los que se reparte la lista en páginas. Las filas, cabeceras y etiquetas los llevan puestos (`style`), y el
// resto refleja las clases de `SidebarGroups.tsx`: borde de 1 px de las tarjetas, cuerpo con borde superior y 4 px de
// relleno arriba y abajo, caja de la bandeja con borde y 4 px, `gap-px` entre filas, `gap-[6px]` entre bloques y el
// relleno vertical de la lista. Ver docs/arquitectura/interfaz-paneles.md#conversaciones-lateral.
export const SIDEBAR_METRICS = {
  rowPx: 30,
  snippetPx: 17,
  rowGapPx: 1,
  headerPx: 30,
  cardBorderPx: 2,
  cardBodyPx: 9,
  trayBoxPx: 10,
  blockGapPx: 6,
  listPaddingPx: 10,
} as const;

function headPx(kind: SidebarBlockKind): number {
  const m = SIDEBAR_METRICS;
  if (kind === 'project' || kind === 'loose') return m.cardBorderPx + m.headerPx;
  if (kind === 'tray') return m.headerPx + m.rowGapPx;
  return m.headerPx;
}

function bodyPx(kind: SidebarBlockKind): number {
  const m = SIDEBAR_METRICS;
  if (kind === 'project' || kind === 'loose') return m.cardBodyPx;
  if (kind === 'tray') return m.trayBoxPx;
  return m.rowGapPx;
}

function entryPx(entry: SidebarEntry): number {
  const m = SIDEBAR_METRICS;
  return entry.rows * m.rowPx + (entry.rows - 1) * m.rowGapPx + entry.snippets * m.snippetPx;
}

// Lo que ocupa un bloque sin filas que enseñar: la cabecera de un proyecto plegado, o la de uno abierto y vacío con su aviso.
function bodilessPx(block: SidebarBlock): number {
  if (block.open && block.kind === 'project') return headPx(block.kind) + bodyPx(block.kind) + SIDEBAR_METRICS.rowPx;
  return headPx(block.kind);
}

class PageFiller {
  readonly pages: PageSegment[][] = [];
  private current: PageSegment[] = [];
  private used = SIDEBAR_METRICS.listPaddingPx;

  constructor(private readonly budgetPx: number) {}

  get empty(): boolean {
    return this.current.length === 0;
  }

  // Lo que queda libre si el siguiente trozo empieza en esta página (con su separación del anterior).
  free(): number {
    return this.budgetPx - this.used - (this.empty ? 0 : SIDEBAR_METRICS.blockGapPx);
  }

  add(segment: PageSegment, px: number): void {
    this.used += px + (this.empty ? 0 : SIDEBAR_METRICS.blockGapPx);
    this.current.push(segment);
  }

  breakPage(): void {
    if (this.empty) return;
    this.pages.push(this.current);
    this.current = [];
    this.used = SIDEBAR_METRICS.listPaddingPx;
  }

  finish(): PageSegment[][] {
    this.breakPage();
    return this.pages.length === 0 ? [[]] : this.pages;
  }
}

// Cuántas entradas desde `from` caben en `free` px tras la cabecera y el cuerpo del bloque; al menos una si la página
// está vacía (una entrada más alta que la página va sola en la suya).
function fitEntries(block: SidebarBlock, from: number, free: number, pageEmpty: boolean): { readonly to: number; readonly px: number } {
  let px = headPx(block.kind) + bodyPx(block.kind);
  let to = from;
  while (to < block.entries.length) {
    const next = entryPx(block.entries[to] as SidebarEntry) + (to > from ? SIDEBAR_METRICS.rowGapPx : 0);
    if (px + next > free) break;
    px += next;
    to += 1;
  }
  if (to === from && pageEmpty) return { to: from + 1, px: px + entryPx(block.entries[from] as SidebarEntry) };
  return { to, px };
}

function placeBlock(filler: PageFiller, block: SidebarBlock): void {
  if (!block.open || block.entries.length === 0) {
    const px = bodilessPx(block);
    if (px > filler.free()) filler.breakPage();
    filler.add({ blockKey: block.key, from: 0, to: 0, continued: false }, px);
    return;
  }
  let from = 0;
  while (from < block.entries.length) {
    const { to, px } = fitEntries(block, from, filler.free(), filler.empty);
    if (to === from) {
      filler.breakPage();
      continue;
    }
    filler.add({ blockKey: block.key, from, to, continued: from > 0 }, px);
    from = to;
    if (from < block.entries.length) filler.breakPage();
  }
}

// Reparte los bloques en tramos (páginas) que caben en `budgetPx` (el alto de la lista): la lista los carga uno a uno al
// bajar (`mergeLoadedPages`). Un bloque que no cabe entero sigue en el tramo siguiente. Una sola pasada sobre las
// entradas ya ordenadas.
export function paginateBlocks(blocks: readonly SidebarBlock[], budgetPx: number): SidebarPage[] {
  if (!Number.isFinite(budgetPx) || budgetPx <= 0) throw new Error(`El alto de la lista debe ser positivo; llegó ${budgetPx}`);
  const filler = new PageFiller(budgetPx);
  for (const block of blocks) placeBlock(filler, block);
  return filler.finish();
}

// Primera entrada para la que `holds` dice que sí; de un bloque sin cuerpo se pregunta por su cabecera (`index` null).
// La bandeja repite filas de las tarjetas: la buena es la de su tarjeta, así que la bandeja no cuenta.
export function locateEntry(blocks: readonly SidebarBlock[], holds: (blockKey: string, index: number | null) => boolean): EntryLocation | null {
  for (const block of blocks) {
    if (block.kind === 'tray') continue;
    if (!block.open || block.entries.length === 0) {
      if (holds(block.key, null)) return { blockKey: block.key, index: null };
      continue;
    }
    for (let index = 0; index < block.entries.length; index += 1) {
      if (holds(block.key, index)) return { blockKey: block.key, index };
    }
  }
  return null;
}

export function pageOfLocation(pages: readonly SidebarPage[], location: EntryLocation | null): number {
  if (location === null) return -1;
  const { blockKey, index } = location;
  return pages.findIndex((page) => page.some((s) => s.blockKey === blockKey && (index === null || (index >= s.from && index < s.to))));
}

function clampLoaded(pages: readonly SidebarPage[], count: number): number {
  return Math.max(1, Math.min(count, pages.length));
}

// Los segmentos de los `count` primeros tramos en una sola lista. Un segmento que sigue al anterior en el mismo bloque
// (empieza donde acabó) se une a él: un bloque partido entre tramos sale una vez, sin repetir su cabecera.
export function mergeLoadedPages(pages: readonly SidebarPage[], count: number): PageSegment[] {
  if (!Number.isInteger(count) || count < 1) throw new Error(`Los tramos cargados deben ser un entero positivo; llegó ${count}`);
  const merged: PageSegment[] = [];
  for (const segment of pages.slice(0, clampLoaded(pages, count)).flat()) {
    const prev = merged.at(-1);
    if (prev !== undefined && prev.blockKey === segment.blockKey && prev.to === segment.from) merged[merged.length - 1] = { ...prev, to: segment.to };
    else merged.push(segment);
  }
  return merged;
}

// Tramos que hay que tener cargados: lo pedido, o hasta el que contiene `target` si queda más abajo. Nunca menos de lo
// pedido (cambiar de conversación no pliega la lista) ni fuera de [1, tramos].
export function loadedCountFor(pages: readonly SidebarPage[], target: EntryLocation | null, requested: number): number {
  return clampLoaded(pages, Math.max(requested, pageOfLocation(pages, target) + 1));
}

// Un bloque sin cuerpo cuenta como una entrada (su cabecera).
function entriesOfPage(page: SidebarPage): number {
  return page.reduce((sum, segment) => sum + Math.max(1, segment.to - segment.from), 0);
}

// Entradas que hay en los `count` primeros tramos: la medida de lo cargado que no depende del alto de la lista (un tramo
// encoge con el panel; las entradas cargadas, no).
export function entriesInPages(pages: readonly SidebarPage[], count: number): number {
  return pages.slice(0, clampLoaded(pages, count)).reduce((sum, page) => sum + entriesOfPage(page), 0);
}

// Tramos que hacen falta para tener cargadas al menos `entries` entradas, en [1, tramos].
export function pagesForEntries(pages: readonly SidebarPage[], entries: number): number {
  let total = 0;
  for (let index = 0; index < pages.length; index += 1) {
    total += entriesOfPage(pages[index] as SidebarPage);
    if (total >= entries) return index + 1;
  }
  return Math.max(1, pages.length);
}

export interface BlockSource {
  readonly block: SidebarBlock;
  readonly rows: readonly SidebarRow[];
  readonly group?: ProjectGroup;
}

export interface BlockInput {
  readonly groups: SidebarGroups;
  readonly tray: readonly SidebarRow[];
  readonly archived: readonly SidebarRow[];
  readonly filterActive: boolean;
  readonly collapsedProjectKeys: ReadonlySet<string>;
  readonly collapsedBranchIds: ReadonlySet<string>;
  readonly archivedOpen: boolean;
  readonly focusedProjectKey: string | null;
  readonly sessionIdByChat: Readonly<Record<string, string>>;
  readonly hasSnippet: (row: SidebarRow) => boolean;
}

// Filas que ocupa una conversación con sus subsesiones a la vista (una rama plegada solo enseña la suya) y cuántas de
// ellas llevan el trozo del contenido que coincide con la búsqueda. Termina aunque hubiera un ciclo.
function entryOf(row: SidebarRow, input: BlockInput, seen: Set<string> = new Set()): SidebarEntry {
  const own = { rows: 1, snippets: input.hasSnippet(row) ? 1 : 0 };
  const id = sidebarRowId(row, input.sessionIdByChat);
  if (id === undefined || seen.has(id)) return own;
  seen.add(id);
  const kids = input.groups.childrenOf.get(id);
  const open = input.filterActive || !input.collapsedBranchIds.has(id);
  if (kids === undefined || !open) return own;
  return kids.reduce((sum, kid) => {
    const below = entryOf(kid, input, seen);
    return { rows: sum.rows + below.rows, snippets: sum.snippets + below.snippets };
  }, own);
}

function sourceOf(key: string, kind: SidebarBlockKind, open: boolean, rows: readonly SidebarRow[], input: BlockInput): BlockSource {
  return { block: { key, kind, open, entries: open ? rows.map((row) => entryOf(row, input)) : [] }, rows };
}

function projectSource(group: ProjectGroup, open: boolean, input: BlockInput): BlockSource {
  return { ...sourceOf(group.key, 'project', open, group.rows, input), group };
}

// Bloques del lateral en su orden: «Te necesitan» (sin filtro), Fijadas, un bloque por proyecto, «Sin proyecto» y
// Archivadas. Con un filtro activo, un proyecto sin coincidencias no sale (llenaría páginas de tarjetas vacías). Con un
// proyecto enfocado desde los accesos rápidos, solo ese, abierto.
export function buildSidebarBlocks(input: BlockInput): BlockSource[] {
  const { groups, filterActive } = input;
  const focused = groups.projects.find((group) => group.key === input.focusedProjectKey);
  if (focused !== undefined) return [projectSource(focused, true, input)];
  const sources: BlockSource[] = [];
  if (!filterActive && input.tray.length > 0) sources.push(sourceOf('tray', 'tray', true, input.tray, input));
  if (groups.pinned.length > 0) sources.push(sourceOf('pinned', 'pinned', true, groups.pinned, input));
  for (const group of groups.projects) {
    if (filterActive && group.rows.length === 0) continue;
    sources.push(projectSource(group, filterActive || !input.collapsedProjectKeys.has(group.key), input));
  }
  if (groups.unassigned.length > 0) sources.push(sourceOf('unassigned', 'loose', true, groups.unassigned, input));
  if (input.archived.length > 0) sources.push(sourceOf('archived', 'archived', filterActive || input.archivedOpen, input.archived, input));
  return sources;
}
