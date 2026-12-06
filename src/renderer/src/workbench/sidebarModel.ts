// Modelo PURO del lateral de conversaciones de TODAS las cuentas: fusión de los historiales,
// agrupación (Fijadas, Proyectos y Sin proyecto), filtros y glifos de estado de fila. Sin store
// ni IPC: el componente solo pinta lo que sale de aquí.
import { foldForSearch } from '@shared/conversationSearch';
import type { ConversationSummary } from '@shared/conversations';
import type { ChatProject } from '@shared/settings';
import type { Tab, ChatStatus } from './types';
import type { AdoptableSession } from '@shared/ipc';
import type { BackgroundSession, BackgroundState } from './backgroundWork';
import { rowRecency, rowTitle } from './conversationList';
import { conversationIdOfTab } from './conversationId';
import { projectForRow } from './chatProjects';
import { isInside } from './chatInfoView';

const DEFAULT_PROVIDER = 'claude';

export interface AccountConversation {
  readonly item: ConversationSummary;
  // La cuenta con la que se abre: la que la guarda (Codex, agy), con la que se usó por última vez o, si no se sabe,
  // la primera que la listó. Sirve para abrirla; el lateral no la nombra en la fila.
  readonly accountId: string;
}

export interface AccountHistory {
  readonly accountId: string;
  readonly items: readonly ConversationSummary[];
}

function historyKey(item: ConversationSummary): string {
  return `${item.providerId ?? DEFAULT_PROVIDER}:${item.sessionId}`;
}

// Une los historiales de varias cuentas. Una conversación compartida de Claude sale en todas las cuentas de
// Claude (`projects/` está enlazado): queda UNA vez, con la cuenta con la que se usó por última vez o, si no se
// sabe, la primera que la listó.
export function mergeAccountHistories(lists: readonly AccountHistory[]): AccountConversation[] {
  const byKey = new Map<string, AccountConversation>();
  for (const list of lists) {
    for (const item of list.items) {
      const key = historyKey(item);
      const isLastAccount = item.lastAccountId !== undefined && list.accountId === item.lastAccountId;
      if (!byKey.has(key) || isLastAccount) byKey.set(key, { item, accountId: list.accountId });
    }
  }
  return [...byKey.values()].sort((a, b) => b.item.updatedAtMs - a.item.updatedAtMs);
}

export type SidebarRow =
  | { readonly kind: 'tab'; readonly tab: Tab; readonly history?: ConversationSummary; readonly accountId: string }
  | { readonly kind: 'history'; readonly item: ConversationSummary; readonly accountId: string };

// Id de la conversación de una fila (el que lleva el historial), o undefined si la pestaña aún no tiene.
export function sidebarRowId(row: SidebarRow, sessionIdByChat: Readonly<Record<string, string>>): string | undefined {
  if (row.kind === 'history') return row.item.sessionId;
  return conversationIdOfTab(row.tab, sessionIdByChat[row.tab.id]);
}

export function providerOfRow(row: SidebarRow): string {
  return row.kind === 'tab' ? row.tab.provider : (row.item.providerId ?? DEFAULT_PROVIDER);
}

// Pestañas abiertas + historial de todas las cuentas, por recencia. Una conversación abierta se enseña con su
// estado vivo y su entrada de historial se descarta.
export function buildSidebarRows(
  tabs: readonly Tab[],
  history: readonly AccountConversation[],
  sessionIdByChat: Readonly<Record<string, string>>,
): SidebarRow[] {
  const historyById = new Map(history.map((entry) => [entry.item.sessionId, entry.item]));
  const openIds = new Set<string>();
  const tabRows = tabs.flatMap((tab): SidebarRow[] => {
    const id = conversationIdOfTab(tab, sessionIdByChat[tab.id]);
    if (id !== undefined) openIds.add(id);
    const known = id === undefined ? undefined : historyById.get(id);
    // Una conversación lanzada por una tarea se ve desde Tareas, no aquí (la pestaña sigue en la barra de pestañas).
    if (known?.createdByTaskId !== undefined) return [];
    return [known === undefined
      ? { kind: 'tab', tab, accountId: tab.accountId }
      : { kind: 'tab', tab, history: known, accountId: tab.accountId }];
  });
  const historyRows = history
    .filter((entry) => !openIds.has(entry.item.sessionId) && entry.item.createdByTaskId === undefined)
    .map((entry): SidebarRow => ({ kind: 'history', item: entry.item, accountId: entry.accountId }));
  return [...tabRows, ...historyRows].sort((a, b) => rowRecency(b) - rowRecency(a));
}

// Decisión 13-11: subsesiones del MCP sin pestaña cuya transcripción aún no está en el historial. Una fila
// provisional con lo que dio main, para que cuelguen de su creadora desde el primer momento. Sin ninguna,
// devuelve la MISMA lista.
export function withPendingDelegates(
  history: readonly AccountConversation[],
  background: Readonly<Record<string, BackgroundSession>>,
): readonly AccountConversation[] {
  const known = new Set(history.map((entry) => entry.item.sessionId));
  const pending: AccountConversation[] = [];
  for (const entry of Object.values(background)) {
    if (entry.hostSession === undefined || entry.conversationId === undefined || known.has(entry.conversationId)) continue;
    pending.push({ accountId: entry.accountId, item: pendingDelegateItem(entry.conversationId, entry, entry.hostSession) });
  }
  return pending.length === 0 ? history : [...history, ...pending];
}

function pendingDelegateItem(conversationId: string, entry: BackgroundSession, host: AdoptableSession): ConversationSummary {
  return {
    sessionId: conversationId,
    configDir: host.configDir,
    cwd: host.cwd,
    title: entry.title,
    updatedAtMs: entry.sinceMs,
    sizeBytes: 0,
    isScheduled: false,
    ...(host.provider === 'codex' ? { providerId: 'codex' as const } : {}),
    ...(host.createdBy === null ? {} : { createdByConversationId: host.createdBy.conversationId }),
  };
}

export type ProviderMonogram = 'C' | 'X' | 'A' | 'R';

const MONOGRAMS: Readonly<Record<string, ProviderMonogram>> = { claude: 'C', codex: 'X', agy: 'A' };

// Letra del proveedor; cualquier otro es un proveedor del usuario (runtime propio).
export function providerMonogram(providerId: string): ProviderMonogram {
  return MONOGRAMS[providerId] ?? 'R';
}

const SEPARATORS = /[\\/]+/;

// Nombre de un proyecto por carpeta: su último segmento.
export function folderProjectName(cwd: string): string {
  const last = cwd.split(SEPARATORS).filter((segment) => segment.length > 0).at(-1);
  if (last === undefined) throw new Error(`Carpeta sin nombre de proyecto: ${JSON.stringify(cwd)}`);
  return last;
}

// Clave estable de una carpeta: separadores a `/`, sin barra final y, con letra de unidad (Windows), sin
// distinguir mayúsculas.
export function normalizeFolderKey(cwd: string): string {
  const slashed = cwd.replace(/\\/g, '/').replace(/\/+$/, '');
  return /^[a-z]:/i.test(slashed) ? slashed.toLowerCase() : slashed;
}

export interface FolderProject {
  readonly cwd: string;
  readonly name: string;
  readonly count: number;
}

// Proyectos por carpeta del historial de todas las cuentas para la lista compacta del estado vacío: agrupa por
// carpeta (clave normalizada), sin cwd vacíos ni carpetas temporales, quita las ya mostradas (`exclude`, con claves
// normalizadas), ordena por la conversación más reciente y corta en `limit`.
export function recentFolderProjects(
  history: readonly AccountConversation[],
  scratchRoots: readonly string[],
  exclude: ReadonlySet<string>,
  limit: number,
): readonly FolderProject[] {
  const byKey = new Map<string, FolderProject & { latest: number }>();
  for (const { item } of history) {
    const cwd = item.cwd;
    if (cwd.trim().length === 0 || scratchRoots.some((root) => root.length > 0 && isInside(cwd, root))) continue;
    const key = normalizeFolderKey(cwd);
    if (exclude.has(key)) continue;
    const known = byKey.get(key);
    if (known === undefined) byKey.set(key, { cwd, name: folderProjectName(cwd), count: 1, latest: item.updatedAtMs });
    else byKey.set(key, { ...known, count: known.count + 1, latest: Math.max(known.latest, item.updatedAtMs) });
  }
  return [...byKey.values()]
    .sort((a, b) => b.latest - a.latest)
    .slice(0, limit)
    .map(({ cwd, name, count }) => ({ cwd, name, count }));
}

// Un grupo es siempre un proyecto creado a mano: las conversaciones sin proyecto van a `unassigned`.
export interface ProjectGroup {
  readonly key: string;
  readonly project: ChatProject;
  readonly rows: SidebarRow[];
}

export interface SidebarGroups {
  readonly pinned: SidebarRow[];
  readonly projects: ProjectGroup[];
  readonly unassigned: SidebarRow[];
  // Subsesiones por id de su creadora directa (las que cuelgan de ella en el lateral, a cualquier profundidad).
  readonly childrenOf: ReadonlyMap<string, readonly SidebarRow[]>;
}

export interface NestedRows {
  readonly top: readonly SidebarRow[];
  readonly childrenOf: ReadonlyMap<string, readonly SidebarRow[]>;
}

// Quién creó la conversación de una fila con `mage_create_session`. Una pestaña reabierta del historial ya no
// lleva `createdBy`, pero su fila de historial sí: se prueba con las dos.
function creatorOfRow(row: SidebarRow): string | undefined {
  if (row.kind === 'history') return row.item.createdByConversationId;
  return row.tab.createdBy?.conversationId ?? row.history?.createdByConversationId;
}

// Separa las filas en las de primer nivel y las que cuelgan de su creadora (comparando ids de conversación). Una fila
// cuya creadora no está entre `rows` (cerrada y fuera de la lista, archivada, filtrada) queda arriba. El orden relativo
// se conserva; la hija de una hija cuelga de su creadora directa.
export function nestDelegatedRows(rows: readonly SidebarRow[], sessionIdByChat: Readonly<Record<string, string>>): NestedRows {
  const present = new Set<string>();
  for (const row of rows) {
    const id = sidebarRowId(row, sessionIdByChat);
    if (id !== undefined) present.add(id);
  }
  const top: SidebarRow[] = [];
  const childrenOf = new Map<string, SidebarRow[]>();
  for (const row of rows) {
    const creator = creatorOfRow(row);
    if (creator === undefined || creator === sidebarRowId(row, sessionIdByChat) || !present.has(creator)) {
      top.push(row);
      continue;
    }
    const siblings = childrenOf.get(creator);
    if (siblings === undefined) childrenOf.set(creator, [row]);
    else siblings.push(row);
  }
  return { top, childrenOf };
}

export interface GroupContext {
  readonly projects: readonly ChatProject[];
  readonly pinnedIds: ReadonlySet<string>;
  readonly sessionIdByChat: Readonly<Record<string, string>>;
  // Orden manual de los proyectos (claves de grupo).
  readonly projectOrder: readonly string[];
  // Ids de los proyectos fijados (ausente = ninguno).
  readonly pinnedProjectIds?: ReadonlySet<string>;
}

function isPinnedRow(row: SidebarRow, ctx: GroupContext): boolean {
  if (row.kind === 'tab' && row.tab.pinned === true) return true;
  const id = sidebarRowId(row, ctx.sessionIdByChat);
  return id !== undefined && ctx.pinnedIds.has(id);
}

// Los proyectos fijados primero, cada grupo en el orden que ya tenía (el manual).
export function pinProjectsFirst(groups: readonly ProjectGroup[], pinnedProjectIds: ReadonlySet<string> | undefined): ProjectGroup[] {
  if (pinnedProjectIds === undefined || pinnedProjectIds.size === 0) return [...groups];
  return [...groups.filter((group) => pinnedProjectIds.has(group.project.id)), ...groups.filter((group) => !pinnedProjectIds.has(group.project.id))];
}

// Grupo de proyecto de una fila compartida, o null si va a «Sin proyecto». Solo hay grupos de los proyectos que creó
// el usuario: una conversación sin proyecto va suelta, sea cual sea su carpeta.
function projectGroupFor(row: SidebarRow, ctx: GroupContext): Omit<ProjectGroup, 'rows'> | null {
  const project = projectForRow(row, ctx.projects, ctx.sessionIdByChat);
  if (project === undefined) return null;
  return { key: `p:${project.id}`, project };
}

// Nombre del proyecto de una fila, o null si va a «Sin proyecto».
export function projectNameOfRow(row: SidebarRow, ctx: GroupContext): string | null {
  return projectGroupFor(row, ctx)?.project.name ?? null;
}

function groupRecency(group: ProjectGroup): number {
  return Math.max(0, ...group.rows.map(rowRecency));
}

// Las claves `d:<carpeta>` son de cuando cada carpeta con conversaciones salía como proyecto: no casan con ningún
// grupo (se ignoran al leer) y se quitan al escribir. Sin ninguna devuelve la MISMA referencia.
const LEGACY_FOLDER_KEY_PREFIX = 'd:';

export function withoutLegacyFolderKeys(keys: readonly string[]): readonly string[] {
  if (!keys.some((key) => key.startsWith(LEGACY_FOLDER_KEY_PREFIX))) return keys;
  return keys.filter((key) => !key.startsWith(LEGACY_FOLDER_KEY_PREFIX));
}

// Orden de los proyectos: solo lo cambia el usuario al arrastrar. Los grupos cuya clave aún no está en `order`
// (proyectos nuevos, hasta que se guardan) van PRIMERO, por recencia descendente; después los guardados, en el
// orden de `order`.
export function orderProjectGroups(groups: readonly ProjectGroup[], order: readonly string[]): ProjectGroup[] {
  const position = new Map(order.map((key, index) => [key, index]));
  const fresh = groups.filter((group) => !position.has(group.key)).sort((a, b) => groupRecency(b) - groupRecency(a));
  const saved = groups.filter((group) => position.has(group.key)).sort((a, b) => (position.get(a.key) ?? 0) - (position.get(b.key) ?? 0));
  return [...fresh, ...saved];
}

// Accesos rápidos a proyectos: los fijados primero, en su orden, y después los de conversación más reciente (a igual
// recencia, en el orden manual), hasta `limit`.
export function quickProjectGroups(groups: readonly ProjectGroup[], pinnedProjectIds: ReadonlySet<string>, limit: number): ProjectGroup[] {
  if (!Number.isInteger(limit) || limit <= 0) throw new Error(`El tope de accesos a proyectos debe ser un entero positivo; llegó ${limit}`);
  const pinned = groups.filter((group) => pinnedProjectIds.has(group.project.id));
  const recent = groups
    .filter((group) => !pinnedProjectIds.has(group.project.id))
    .map((group, index) => ({ group, index, recency: groupRecency(group) }))
    .sort((a, b) => b.recency - a.recency || a.index - b.index)
    .map(({ group }) => group);
  return [...pinned, ...recent].slice(0, limit);
}

// `order` sin claves heredadas y con las de `keys` que le faltan AÑADIDAS AL PRINCIPIO, en el orden en que llegan. Sin
// nada que cambiar devuelve la MISMA referencia (para no guardar en bucle).
export function withNewProjectKeys(order: readonly string[], keys: readonly string[]): readonly string[] {
  const current = withoutLegacyFolderKeys(order);
  const known = new Set(current);
  const missing = [...new Set(keys)].filter((key) => !known.has(key));
  return missing.length === 0 ? current : [...missing, ...current];
}

// Pone `key` justo antes de `beforeKey` (null = al final), sin claves heredadas. Si `key` no está o ya es
// `beforeKey`, devuelve `order`.
export function moveProjectKey(order: readonly string[], key: string, beforeKey: string | null): readonly string[] {
  if (key === beforeKey || !order.includes(key)) return order;
  const rest = withoutLegacyFolderKeys(order).filter((candidate) => candidate !== key);
  const at = beforeKey === null ? -1 : rest.indexOf(beforeKey);
  return at < 0 ? [...rest, key] : [...rest.slice(0, at), key, ...rest.slice(at)];
}

function addToProjectGroup(groups: Map<string, ProjectGroup>, target: Omit<ProjectGroup, 'rows'>, row: SidebarRow): void {
  const existing = groups.get(target.key);
  if (existing !== undefined) {
    existing.rows.push(row);
    return;
  }
  groups.set(target.key, { ...target, rows: [row] });
}

export function groupSidebarRows(rows: readonly SidebarRow[], ctx: GroupContext): SidebarGroups {
  const pinned: SidebarRow[] = [];
  const unassigned: SidebarRow[] = [];
  const groups = new Map<string, ProjectGroup>(
    ctx.projects.map((project) => [`p:${project.id}`, { key: `p:${project.id}`, project, rows: [] }]),
  );
  // Solo las de primer nivel se reparten por grupos: una subsesión sale siempre bajo su creadora, sea cual sea su carpeta.
  const { top, childrenOf } = nestDelegatedRows(rows, ctx.sessionIdByChat);
  for (const row of top) {
    if (isPinnedRow(row, ctx)) {
      pinned.push(row);
      continue;
    }
    const target = projectGroupFor(row, ctx);
    if (target === null) unassigned.push(row);
    else addToProjectGroup(groups, target, row);
  }
  const projects = pinProjectsFirst(orderProjectGroups([...groups.values()], ctx.projectOrder), ctx.pinnedProjectIds);
  return { pinned, projects, unassigned, childrenOf };
}

// Conversaciones de cada proyecto por clave de grupo: las filas del grupo más sus subsesiones a cualquier profundidad.
// Las fijadas no cuentan (salen en su grupo). Se calcula sobre la agrupación SIN filtro y sin archivadas, así el número
// de la tarjeta no cambia al buscar ni al usar el selector.
export function projectCounts(groups: SidebarGroups, sessionIdByChat: Readonly<Record<string, string>>): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const group of groups.projects) {
    const nested = group.rows.reduce((sum, row) => sum + descendantRows(row, groups.childrenOf, sessionIdByChat).length, 0);
    counts.set(group.key, group.rows.length + nested);
  }
  return counts;
}

// Qué enseña el selector del lateral: todas, las abiertas (con pestaña o con su CLI vivo en segundo plano) o las que
// te necesitan (piden permiso o acabaron su turno).
export type SidebarScope = 'all' | 'open' | 'need';

export interface SidebarFilter {
  readonly scope: SidebarScope;
  readonly query: string;
}

export const EMPTY_SIDEBAR_FILTER: SidebarFilter = { scope: 'all', query: '' };

export interface FilterContext {
  readonly isOpen: (row: SidebarRow) => boolean;
  readonly needsYou: (row: SidebarRow) => boolean;
  readonly archivedIds: ReadonlySet<string>;
  readonly sessionIdByChat: Readonly<Record<string, string>>;
  // Conversaciones cuyo CONTENIDO coincide con la búsqueda (la respuesta de main, que llega después de la de los títulos).
  readonly contentMatchIds?: ReadonlySet<string>;
}

export interface FilteredRows {
  readonly rows: SidebarRow[];
  // Archivadas: solo se filtran por la búsqueda y solo salen con el selector en «Todas».
  readonly archived: SidebarRow[];
  // Filas NO archivadas que dejan fuera el selector y la búsqueda.
  readonly hiddenCount: number;
}

function matchesScope(row: SidebarRow, scope: SidebarScope, ctx: FilterContext): boolean {
  if (scope === 'open') return ctx.isOpen(row);
  if (scope === 'need') return ctx.needsYou(row);
  return true;
}

// Separa las archivadas de las demás. Las archivadas NO cuentan como «ocultas»; lo que quitan el selector y la
// búsqueda sí.
export function applySidebarFilter(rows: readonly SidebarRow[], filter: SidebarFilter, ctx: FilterContext): FilteredRows {
  const needle = foldForSearch(filter.query).trim();
  const matchesContent = (row: SidebarRow): boolean => {
    const id = sidebarRowId(row, ctx.sessionIdByChat);
    return id !== undefined && ctx.contentMatchIds?.has(id) === true;
  };
  const matchesQuery = (row: SidebarRow): boolean => needle.length === 0 || foldForSearch(rowTitle(row)).includes(needle) || matchesContent(row);
  const isArchived = (row: SidebarRow): boolean => {
    const id = sidebarRowId(row, ctx.sessionIdByChat);
    return id !== undefined && ctx.archivedIds.has(id);
  };
  const live = rows.filter((row) => !isArchived(row));
  const kept = live.filter((row) => matchesScope(row, filter.scope, ctx) && matchesQuery(row));
  const archived = filter.scope === 'all' ? rows.filter((row) => isArchived(row) && matchesQuery(row)) : [];
  return { rows: kept, archived, hiddenCount: live.length - kept.length };
}

// Estado de una fila, de más a menos urgente: pide permiso, error, te toca (acabó sin que lo vieras), trabaja,
// solo lectura, abierta en un panel visible, abierta en una pestaña oculta o cerrada.
export type RowGlyph = 'attention' | 'error' | 'turn' | 'working' | 'readOnly' | 'visible' | 'open' | 'closed';

export interface RowGlyphState {
  readonly status: ChatStatus | undefined;
  readonly background: BackgroundState | undefined;
  readonly readOnly: boolean;
  // La pestaña acabó un turno fuera de la vista y no se ha mirado desde entonces.
  readonly unseenTurn: boolean;
  // La pestaña está en un panel visible.
  readonly visible: boolean;
  readonly isTab: boolean;
}

export function rowGlyph(state: RowGlyphState): RowGlyph {
  if (state.status === 'needs_permission' || state.background === 'needs_action') return 'attention';
  if (state.status === 'error') return 'error';
  if (state.unseenTurn || state.background === 'done') return 'turn';
  if (state.status === 'streaming' || state.background === 'working') return 'working';
  if (state.readOnly) return 'readOnly';
  if (!state.isTab) return 'closed';
  return state.visible ? 'visible' : 'open';
}

// Lo que hace falta para calcular el glifo de CUALQUIER fila: lo lee el lateral y lo leerá el salto a la
// siguiente que te necesita, para que los dos coincidan.
export interface GlyphContext {
  readonly statuses: ReadonlyMap<string, ChatStatus>;
  readonly readOnlyIds: ReadonlySet<string>;
  readonly unseenIds: ReadonlySet<string>;
  readonly visibleIds: ReadonlySet<string>;
  readonly backgroundOf: (row: SidebarRow) => BackgroundSession | undefined;
}

export function makeGlyphOf(ctx: GlyphContext): (row: SidebarRow) => RowGlyph {
  return (row) => {
    const tabId = row.kind === 'tab' ? row.tab.id : undefined;
    return rowGlyph({
      status: tabId === undefined ? undefined : ctx.statuses.get(tabId),
      background: ctx.backgroundOf(row)?.state,
      readOnly: tabId !== undefined && ctx.readOnlyIds.has(tabId),
      unseenTurn: tabId !== undefined && ctx.unseenIds.has(tabId),
      visible: tabId !== undefined && ctx.visibleIds.has(tabId),
      isTab: tabId !== undefined,
    });
  };
}

// «Te necesita»: pide permiso o espera tu turno. Un error no entra: ya se ve en su glifo.
export function needsYou(glyph: RowGlyph): boolean {
  return glyph === 'attention' || glyph === 'turn';
}

// Bandeja «Te necesitan»: las filas que esperan algo tuyo, las que piden permiso antes que las de «tu turno» y,
// dentro de cada grupo, la más reciente primero. Recibe las filas PLANAS (subsesiones y fijadas incluidas) y sin
// archivadas; el orden de entrada decide los empates (el sort es estable).
export function needsTray(rows: readonly SidebarRow[], glyphOf: (row: SidebarRow) => RowGlyph): SidebarRow[] {
  const ranked = rows.map((row) => ({ row, glyph: glyphOf(row) })).filter((entry) => needsYou(entry.glyph));
  const urgency = (glyph: RowGlyph): number => (glyph === 'attention' ? 0 : 1);
  return ranked
    .sort((a, b) => urgency(a.glyph) - urgency(b.glyph) || rowRecency(b.row) - rowRecency(a.row))
    .map((entry) => entry.row);
}

// Siguiente de la bandeja tras la que está activa, en bucle; la primera si la activa no está en ella y `undefined`
// si no hay ninguna.
export function nextNeeding<T>(tray: readonly T[], currentId: string | undefined, idOf: (item: T) => string | undefined): T | undefined {
  if (tray.length === 0) return undefined;
  const at = currentId === undefined ? -1 : tray.findIndex((item) => idOf(item) === currentId);
  return tray[(at + 1) % tray.length];
}

// Resumen de un proyecto: cuántas piden permiso, cuántas esperan tu turno y si alguna trabaja.
export function projectSummary(glyphs: readonly RowGlyph[]): { readonly attention: number; readonly turn: number; readonly working: boolean } {
  return {
    attention: glyphs.filter((glyph) => glyph === 'attention').length,
    turn: glyphs.filter((glyph) => glyph === 'turn').length,
    working: glyphs.includes('working'),
  };
}

// Solo estos suben de una hija a su creadora plegada; el resto (solo lectura, visible, abierta, cerrada) no.
const PROPAGATED_RANK: Readonly<Partial<Record<RowGlyph, number>>> = { attention: 4, error: 3, turn: 2, working: 1 };

// Filas que cuelgan de `row` a cualquier profundidad (sin ella). Termina aunque hubiera un ciclo.
export function descendantRows(
  row: SidebarRow,
  childrenOf: ReadonlyMap<string, readonly SidebarRow[]>,
  sessionIdByChat: Readonly<Record<string, string>>,
): readonly SidebarRow[] {
  const found: SidebarRow[] = [];
  const seen = new Set<string>();
  const visit = (parent: SidebarRow): void => {
    const id = sidebarRowId(parent, sessionIdByChat);
    if (id === undefined || seen.has(id)) return;
    seen.add(id);
    for (const child of childrenOf.get(id) ?? []) {
      found.push(child);
      visit(child);
    }
  };
  visit(row);
  return found;
}

// Dónde está una conversación abierta en el lateral y qué hay que desplegar para verla.
export interface LocatePlan {
  readonly area: 'pinned' | 'project' | 'unassigned' | 'archived' | 'missing';
  // Clave de la tarjeta de proyecto que la contiene (solo con `area` = 'project').
  readonly projectKey: string | null;
  // Ids de las filas que la cubren, de la de primer nivel a su creadora directa: hay que desplegarlas.
  readonly coveringIds: readonly string[];
}

// Filas que cubren a la conversación `tabId` desde `row` hacia abajo (`row` incluida, ella no): `[]` si `row` es ella,
// null si no está bajo `row`. Termina aunque hubiera un ciclo.
function coveringRowsOf(
  row: SidebarRow,
  tabId: string,
  childrenOf: ReadonlyMap<string, readonly SidebarRow[]>,
  sessionIdByChat: Readonly<Record<string, string>>,
  seen: Set<string> = new Set(),
): readonly SidebarRow[] | null {
  if (row.kind === 'tab' && row.tab.id === tabId) return [];
  const id = sidebarRowId(row, sessionIdByChat);
  if (id === undefined || seen.has(id)) return null;
  seen.add(id);
  for (const child of childrenOf.get(id) ?? []) {
    const below = coveringRowsOf(child, tabId, childrenOf, sessionIdByChat, seen);
    if (below !== null) return [row, ...below];
  }
  return null;
}

export function rowHoldsTab(
  row: SidebarRow,
  tabId: string,
  childrenOf: ReadonlyMap<string, readonly SidebarRow[]>,
  sessionIdByChat: Readonly<Record<string, string>>,
): boolean {
  return coveringRowsOf(row, tabId, childrenOf, sessionIdByChat) !== null;
}

// Dónde está la pestaña `tabId` en el lateral y qué hay que desplegar para verla. Una pestaña sin fila (la lanzó una
// tarea, o aún no se pintó) es `missing`.
export function planLocate(
  groups: SidebarGroups,
  archived: readonly SidebarRow[],
  tabId: string,
  sessionIdByChat: Readonly<Record<string, string>>,
): LocatePlan {
  const coveringOf = (row: SidebarRow): readonly SidebarRow[] | null => coveringRowsOf(row, tabId, groups.childrenOf, sessionIdByChat);
  const idsOf = (rows: readonly SidebarRow[]): readonly string[] => rows.flatMap((row) => sidebarRowId(row, sessionIdByChat) ?? []);
  const holder = (rows: readonly SidebarRow[]): readonly SidebarRow[] | null => {
    for (const row of rows) {
      const covering = coveringOf(row);
      if (covering !== null) return covering;
    }
    return null;
  };
  const planFor = (area: LocatePlan['area'], projectKey: string | null, covering: readonly SidebarRow[]): LocatePlan => ({ area, projectKey, coveringIds: idsOf(covering) });
  const pinned = holder(groups.pinned);
  if (pinned !== null) return planFor('pinned', null, pinned);
  for (const group of groups.projects) {
    const inGroup = holder(group.rows);
    if (inGroup !== null) return planFor('project', group.key, inGroup);
  }
  const loose = holder(groups.unassigned);
  if (loose !== null) return planFor('unassigned', null, loose);
  const stored = holder(archived);
  if (stored !== null) return planFor('archived', null, stored);
  return { area: 'missing', projectKey: null, coveringIds: [] };
}

// Glifo de una creadora PLEGADA: el más fuerte entre el suyo y los de sus descendientes (permiso > error >
// tu turno > trabajando); el candado, «visible», «abierta» y «cerrada» de una hija no suben.
export function foldedGlyph(own: RowGlyph, descendants: readonly RowGlyph[]): RowGlyph {
  let best = own;
  for (const glyph of descendants) {
    const rank = PROPAGATED_RANK[glyph];
    if (rank !== undefined && rank > (PROPAGATED_RANK[best] ?? 0)) best = glyph;
  }
  return best;
}

// Con qué cuenta se abre una fila: una conversación compartida de Claude se abre con la cuenta activa si es de
// Claude (regla de `openConversation`); el resto, con la de la fila.
export function accountToOpenWith(row: SidebarRow, active: { readonly id: string; readonly providerId: string } | undefined): string {
  const isSharedClaudeHistory = row.kind === 'history' && providerOfRow(row) === DEFAULT_PROVIDER;
  if (isSharedClaudeHistory && active !== undefined && active.providerId === DEFAULT_PROVIDER) return active.id;
  return row.accountId;
}

// Índice id de conversación -> peso en disco, memoizado por la referencia del historial (que solo cambia al
// recargarlo): la barra de estado lo consulta en cada cambio del store y no recorre la lista cada vez.
const sizeIndexCache = new WeakMap<readonly AccountConversation[], ReadonlyMap<string, number>>();

export function conversationSizeById(history: readonly AccountConversation[]): ReadonlyMap<string, number> {
  const cached = sizeIndexCache.get(history);
  if (cached !== undefined) return cached;
  const index = new Map(history.map((entry) => [entry.item.sessionId, entry.item.sizeBytes]));
  sizeIndexCache.set(history, index);
  return index;
}
