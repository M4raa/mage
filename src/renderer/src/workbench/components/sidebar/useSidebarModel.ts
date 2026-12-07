import { useMemo } from 'react';
import type { ContentSnippet } from '@shared/conversationSearch';
import { contentViewOf } from '../../contentSearchModel';
import { useContentSearch } from './useContentSearch';
import { useWorkbenchStore, type WorkbenchState } from '../../workbenchStore';
import type { ChatStatus } from '../../types';
import type { BackgroundSession } from '../../backgroundWork';
import { visibleTabIds } from '../../splitLayout';
import { makeBackgroundOf } from '../../sidebarSnapshot';
import {
  applySidebarFilter,
  buildSidebarRows,
  groupSidebarRows,
  makeGlyphOf,
  needsTray,
  needsYou,
  projectCounts,
  projectNameOfRow,
  quickProjectGroups,
  sidebarRowId,
  descendantRows,
  withPendingDelegates,
  EMPTY_SIDEBAR_FILTER,
  type ProjectGroup,
  type RowGlyph,
  type SidebarFilter,
  type SidebarGroups,
  type SidebarRow,
} from '../../sidebarModel';

const QUICK_PROJECTS_LIMIT = 5;
const KEY_SEPARATOR = '|';
const PAIR_SEPARATOR = '=';

// Estados vivos y bloqueos como CADENAS: un selector que devuelve un primitivo solo vuelve a pintar el lateral
// cuando cambia el conjunto de conversaciones trabajando, no con cada delta de cada conversación.
function liveStatusKey(s: WorkbenchState): string {
  return s.tabs
    .map((tab) => `${tab.id}${PAIR_SEPARATOR}${s.statusByChat[tab.id] ?? 'idle'}`)
    .filter((pair) => !pair.endsWith(`${PAIR_SEPARATOR}idle`))
    .join(KEY_SEPARATOR);
}

function readOnlyKey(s: WorkbenchState): string {
  return s.tabs.filter((tab) => s.lockByChat[tab.id]?.owner === false).map((tab) => tab.id).join(KEY_SEPARATOR);
}

// Pestañas con «Tu turno» pendiente y pestañas a la vista, también como cadenas: no se repinta el lateral por un
// cambio del árbol que no mueve cuál se ve ni por un `result` en una pestaña que ya estaba marcada.
function unseenKey(s: WorkbenchState): string {
  return Object.keys(s.unseenTurnByChat).join(KEY_SEPARATOR);
}

function visibleKey(s: WorkbenchState): string {
  return [s.activeTabId, ...visibleTabIds(s.splitLayout)].join(KEY_SEPARATOR);
}

const splitKey = (key: string): ReadonlySet<string> => new Set(key.length === 0 ? [] : key.split(KEY_SEPARATOR));

function parseStatuses(key: string): ReadonlyMap<string, ChatStatus> {
  const pairs = key.length === 0 ? [] : key.split(KEY_SEPARATOR);
  return new Map(pairs.map((pair) => {
    const at = pair.lastIndexOf(PAIR_SEPARATOR);
    return [pair.slice(0, at), pair.slice(at + 1) as ChatStatus] as const;
  }));
}

export interface SidebarView {
  readonly groups: SidebarGroups;
  // Conversaciones de cada proyecto por clave de grupo: sobre la agrupación sin filtro, no cambia al buscar.
  readonly projectCounts: ReadonlyMap<string, number>;
  // Todos los proyectos y sus accesos rápidos (fijados y después los más recientes), sobre la agrupación sin filtro.
  readonly allProjects: readonly ProjectGroup[];
  readonly quickProjects: readonly ProjectGroup[];
  // Bandeja «Te necesitan»: sobre todas las filas no archivadas, sin el filtro (con filtro activo no se enseña).
  readonly tray: readonly SidebarRow[];
  // Proyecto de una fila para la bandeja, o null si va a «Sin proyecto».
  readonly projectNameOf: (row: SidebarRow) => string | null;
  // Archivadas (filtradas solo por la búsqueda; vacías con «Abiertas» o «Te necesitan»).
  readonly archived: readonly SidebarRow[];
  readonly hiddenCount: number;
  // Contadores del selector: sobre todas las filas no archivadas, sin el filtro.
  readonly openCount: number;
  readonly needCount: number;
  readonly filterActive: boolean;
  readonly statusOf: (row: SidebarRow) => ChatStatus | undefined;
  readonly glyphOf: (row: SidebarRow) => RowGlyph;
  readonly descendantGlyphsOf: (row: SidebarRow) => readonly RowGlyph[];
  readonly backgroundOf: (row: SidebarRow) => BackgroundSession | undefined;
  // El trozo del contenido donde coincide la búsqueda, si la fila entró por su contenido.
  readonly contentSnippetOf: (row: SidebarRow) => ContentSnippet | undefined;
  // Main aún lee el contenido de las conversaciones (las de título ya están) y las que no se pudieron leer al acabar.
  readonly contentSearching: boolean;
  readonly contentUnreadable: number;
}

// Todo lo que el lateral necesita para pintarse: filas de todas las cuentas, filtradas y agrupadas. Estado
// bruto + `useMemo` (nunca un selector que devuelva un array nuevo por render: bucle en Zustand v5).
export function useSidebarModel(filter: SidebarFilter): SidebarView {
  const tabs = useWorkbenchStore((s) => s.tabs);
  const sessionIdByChat = useWorkbenchStore((s) => s.sessionIdByChat);
  const history = useWorkbenchStore((s) => s.allConversationHistory);
  const settings = useWorkbenchStore((s) => s.settings);
  const backgroundSessions = useWorkbenchStore((s) => s.backgroundSessions);
  const statusKey = useWorkbenchStore(liveStatusKey);
  const lockKey = useWorkbenchStore(readOnlyKey);
  const unseenIdsKey = useWorkbenchStore(unseenKey);
  const visibleIdsKey = useWorkbenchStore(visibleKey);
  const statuses = useMemo(() => parseStatuses(statusKey), [statusKey]);
  const readOnlyIds = useMemo(() => splitKey(lockKey), [lockKey]);
  const unseenIds = useMemo(() => splitKey(unseenIdsKey), [unseenIdsKey]);
  const visibleIds = useMemo(() => splitKey(visibleIdsKey), [visibleIdsKey]);
  const rows = useMemo(() => buildSidebarRows(tabs, withPendingDelegates(history, backgroundSessions), sessionIdByChat), [tabs, history, sessionIdByChat, backgroundSessions]);
  const contentState = useContentSearch(filter.query, rows);
  const content = useMemo(() => contentViewOf(contentState, filter.query), [contentState, filter.query]);

  return useMemo(() => {
    const backgroundOf = makeBackgroundOf(backgroundSessions, sessionIdByChat);
    const statusOf = (row: SidebarRow): ChatStatus | undefined => (row.kind === 'tab' ? statuses.get(row.tab.id) : undefined);
    const glyphOf = makeGlyphOf({ statuses, readOnlyIds, unseenIds, visibleIds, backgroundOf });
    // «Abierta»: tiene pestaña o su CLI sigue vivo en segundo plano.
    const isOpen = (row: SidebarRow): boolean => row.kind === 'tab' || backgroundOf(row) !== undefined;
    // «Te necesita»: pide permiso o espera tu turno (una pestaña que acabó sin que la vieras, o una en segundo plano).
    const rowNeedsYou = (row: SidebarRow): boolean => needsYou(glyphOf(row));
    const filterCtx = { isOpen, needsYou: rowNeedsYou, archivedIds: new Set(settings.archivedConversations), sessionIdByChat, contentMatchIds: content.matchIds };
    const filtered = applySidebarFilter(rows, filter, filterCtx);
    const groupCtx = {
      projects: settings.chatProjects,
      pinnedIds: new Set(settings.pinnedConversations),
      sessionIdByChat,
      projectOrder: settings.projectOrder,
      pinnedProjectIds: new Set(settings.pinnedProjects),
    };
    const groups = groupSidebarRows(filtered.rows, groupCtx);
    const descendantGlyphsOf = (row: SidebarRow): readonly RowGlyph[] => descendantRows(row, groups.childrenOf, sessionIdByChat).map(glyphOf);
    const unfiltered = applySidebarFilter(rows, EMPTY_SIDEBAR_FILTER, filterCtx).rows;
    const filterActive = filter.scope !== 'all' || filter.query.trim().length > 0;
    // Sin filtro, lo agrupado ya es la agrupación completa: solo se agrupa otra vez cuando el filtro la reduce.
    const unfilteredGroups = filterActive ? groupSidebarRows(unfiltered, groupCtx) : groups;
    return {
      groups,
      projectCounts: projectCounts(unfilteredGroups, sessionIdByChat),
      allProjects: unfilteredGroups.projects,
      quickProjects: quickProjectGroups(unfilteredGroups.projects, groupCtx.pinnedProjectIds, QUICK_PROJECTS_LIMIT),
      tray: needsTray(unfiltered, glyphOf),
      projectNameOf: (row) => projectNameOfRow(row, groupCtx),
      archived: filtered.archived,
      hiddenCount: filtered.hiddenCount,
      openCount: unfiltered.filter(isOpen).length,
      needCount: unfiltered.filter(rowNeedsYou).length,
      filterActive,
      statusOf,
      glyphOf,
      descendantGlyphsOf,
      backgroundOf,
      contentSnippetOf: (row) => {
        const id = sidebarRowId(row, sessionIdByChat);
        return id === undefined ? undefined : content.snippetOf(id);
      },
      contentSearching: content.searching,
      contentUnreadable: content.unreadable,
    };
  }, [rows, filter, statuses, readOnlyIds, unseenIds, visibleIds, settings, sessionIdByChat, backgroundSessions, content]);
}
