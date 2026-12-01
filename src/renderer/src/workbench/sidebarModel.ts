// Modelo PURO del lateral de conversaciones de TODAS las cuentas (D6): fusión de los historiales,
// agrupación (Fijadas → Sin proyecto → Proyectos), filtros e indicadores de fila. Sin store
// ni IPC: el componente solo pinta lo que sale de aquí.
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

function cwdOfRow(row: SidebarRow): string {
  return row.kind === 'tab' ? row.tab.cwd : row.item.cwd;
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

export interface ProjectGroup {
  readonly key: string;
  readonly name: string;
  readonly cwd: string | null;
  readonly projectId: string | null;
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
  readonly scratchRoots: readonly string[];
  readonly sessionIdByChat: Readonly<Record<string, string>>;
  // Orden manual de las carpetas (claves de grupo).
  readonly projectOrder: readonly string[];
}

function isPinnedRow(row: SidebarRow, ctx: GroupContext): boolean {
  if (row.kind === 'tab' && row.tab.pinned === true) return true;
  const id = sidebarRowId(row, ctx.sessionIdByChat);
  return id !== undefined && ctx.pinnedIds.has(id);
}

function isScratchRow(row: SidebarRow, scratchRoots: readonly string[]): boolean {
  const cwd = cwdOfRow(row);
  return cwd.trim().length === 0 || scratchRoots.some((root) => root.length > 0 && isInside(cwd, root));
}

// Grupo de proyecto de una fila compartida, o null si va a «Sin proyecto».
function projectGroupFor(row: SidebarRow, ctx: GroupContext): Omit<ProjectGroup, 'rows'> | null {
  const project = projectForRow(row, ctx.projects, ctx.sessionIdByChat);
  if (project !== undefined) return { key: `p:${project.id}`, name: project.name, cwd: project.cwd, projectId: project.id };
  if (isScratchRow(row, ctx.scratchRoots)) return null;
  const cwd = cwdOfRow(row);
  return { key: `d:${normalizeFolderKey(cwd)}`, name: folderProjectName(cwd), cwd, projectId: null };
}

function groupRecency(group: ProjectGroup): number {
  return Math.max(0, ...group.rows.map(rowRecency));
}

// Orden de las carpetas: solo lo cambia el usuario al arrastrar. Los grupos cuya clave aún no está en `order`
// (carpetas nuevas, hasta que se guardan) van PRIMERO, por recencia descendente; después los guardados, en el
// orden de `order`. Los proyectos vacíos del usuario siguen la misma regla.
export function orderProjectGroups(groups: readonly ProjectGroup[], order: readonly string[]): ProjectGroup[] {
  const position = new Map(order.map((key, index) => [key, index]));
  const fresh = groups.filter((group) => !position.has(group.key)).sort((a, b) => groupRecency(b) - groupRecency(a));
  const saved = groups.filter((group) => position.has(group.key)).sort((a, b) => (position.get(a.key) ?? 0) - (position.get(b.key) ?? 0));
  return [...fresh, ...saved];
}

// `order` con las claves de `keys` que le faltan AÑADIDAS AL PRINCIPIO, en el orden en que llegan. Sin ninguna
// que falte devuelve la MISMA referencia (para no guardar en bucle).
export function withNewProjectKeys(order: readonly string[], keys: readonly string[]): readonly string[] {
  const known = new Set(order);
  const missing = [...new Set(keys)].filter((key) => !known.has(key));
  return missing.length === 0 ? order : [...missing, ...order];
}

// Pone `key` justo antes de `beforeKey` (null = al final). Si `key` no está o ya es `beforeKey`, devuelve `order`.
export function moveProjectKey(order: readonly string[], key: string, beforeKey: string | null): readonly string[] {
  if (key === beforeKey || !order.includes(key)) return order;
  const rest = order.filter((candidate) => candidate !== key);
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
    ctx.projects.map((project) => [
      `p:${project.id}`,
      { key: `p:${project.id}`, name: project.name, cwd: project.cwd, projectId: project.id, rows: [] },
    ]),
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
  return { pinned, projects: orderProjectGroups([...groups.values()], ctx.projectOrder), unassigned, childrenOf };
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
  const needle = filter.query.trim().toLowerCase();
  const matchesQuery = (row: SidebarRow): boolean => needle.length === 0 || rowTitle(row).toLowerCase().includes(needle);
  const isArchived = (row: SidebarRow): boolean => {
    const id = sidebarRowId(row, ctx.sessionIdByChat);
    return id !== undefined && ctx.archivedIds.has(id);
  };
  const live = rows.filter((row) => !isArchived(row));
  const kept = live.filter((row) => matchesScope(row, filter.scope, ctx) && matchesQuery(row));
  const archived = filter.scope === 'all' ? rows.filter((row) => isArchived(row) && matchesQuery(row)) : [];
  return { rows: kept, archived, hiddenCount: live.length - kept.length };
}

export type RowIndicator = 'attention' | 'error' | 'working' | 'readOnly';

export function rowIndicator(state: {
  readonly status: ChatStatus | undefined;
  readonly background: BackgroundState | undefined;
  readonly readOnly: boolean;
}): RowIndicator | null {
  if (state.status === 'needs_permission' || state.background === 'needs_action') return 'attention';
  if (state.status === 'error') return 'error';
  if (state.status === 'streaming' || state.background === 'working') return 'working';
  return state.readOnly ? 'readOnly' : null;
}

export function projectSummary(indicators: readonly (RowIndicator | null)[]): { readonly attention: number; readonly working: boolean } {
  return {
    attention: indicators.filter((indicator) => indicator === 'attention').length,
    working: indicators.includes('working'),
  };
}

const PROPAGATED_RANK: Readonly<Record<RowIndicator, number>> = { attention: 3, error: 2, working: 1, readOnly: 0 };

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

// Indicador de una creadora PLEGADA (D-7): el más fuerte entre el suyo y los de sus descendientes; el candado de
// una hija no sube.
export function foldedIndicator(own: RowIndicator | null, descendants: readonly (RowIndicator | null)[]): RowIndicator | null {
  let best = own;
  for (const indicator of descendants) {
    if (indicator === null || indicator === 'readOnly') continue;
    if (best === null || PROPAGATED_RANK[indicator] > PROPAGATED_RANK[best]) best = indicator;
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
