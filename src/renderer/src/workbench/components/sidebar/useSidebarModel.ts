import { useMemo } from 'react';
import { useWorkbenchStore, type WorkbenchState } from '../../workbenchStore';
import type { ChatStatus } from '../../types';
import { backgroundOfConversation, type BackgroundSession } from '../../backgroundWork';
import {
  applySidebarFilter,
  buildSidebarRows,
  groupSidebarRows,
  rowIndicator,
  sidebarRowId,
  descendantRows,
  withPendingDelegates,
  EMPTY_SIDEBAR_FILTER,
  type RowIndicator,
  type SidebarFilter,
  type SidebarGroups,
  type SidebarRow,
} from '../../sidebarModel';

const KEY_SEPARATOR = '|';
const PAIR_SEPARATOR = '=';

// Estados vivos y bloqueos como CADENAS: un selector que devuelve un primitivo solo vuelve a pintar el lateral
// cuando cambia el conjunto de conversaciones trabajando, no con cada delta de cada conversación (F2.5).
function liveStatusKey(s: WorkbenchState): string {
  return s.tabs
    .map((tab) => `${tab.id}${PAIR_SEPARATOR}${s.statusByChat[tab.id] ?? 'idle'}`)
    .filter((pair) => !pair.endsWith(`${PAIR_SEPARATOR}idle`))
    .join(KEY_SEPARATOR);
}

function readOnlyKey(s: WorkbenchState): string {
  return s.tabs.filter((tab) => s.lockByChat[tab.id]?.owner === false).map((tab) => tab.id).join(KEY_SEPARATOR);
}

function parseStatuses(key: string): ReadonlyMap<string, ChatStatus> {
  const pairs = key.length === 0 ? [] : key.split(KEY_SEPARATOR);
  return new Map(pairs.map((pair) => {
    const at = pair.lastIndexOf(PAIR_SEPARATOR);
    return [pair.slice(0, at), pair.slice(at + 1) as ChatStatus] as const;
  }));
}

export interface SidebarView {
  readonly groups: SidebarGroups;
  // Archivadas (filtradas solo por la búsqueda; vacías con «Abiertas» o «Te necesitan»).
  readonly archived: readonly SidebarRow[];
  readonly hiddenCount: number;
  // Contadores del selector: sobre todas las filas no archivadas, sin el filtro.
  readonly openCount: number;
  readonly needCount: number;
  readonly filterActive: boolean;
  readonly statusOf: (row: SidebarRow) => ChatStatus | undefined;
  readonly indicatorOf: (row: SidebarRow) => RowIndicator | null;
  readonly descendantIndicatorsOf: (row: SidebarRow) => readonly (RowIndicator | null)[];
  readonly backgroundOf: (row: SidebarRow) => BackgroundSession | undefined;
}

// Todo lo que el lateral necesita para pintarse: filas de todas las cuentas, filtradas y agrupadas. Estado
// bruto + `useMemo` (nunca un selector que devuelva un array nuevo por render: bucle en Zustand v5).
export function useSidebarModel(filter: SidebarFilter): SidebarView {
  const tabs = useWorkbenchStore((s) => s.tabs);
  const sessionIdByChat = useWorkbenchStore((s) => s.sessionIdByChat);
  const history = useWorkbenchStore((s) => s.allConversationHistory);
  const settings = useWorkbenchStore((s) => s.settings);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  const backgroundSessions = useWorkbenchStore((s) => s.backgroundSessions);
  const statusKey = useWorkbenchStore(liveStatusKey);
  const lockKey = useWorkbenchStore(readOnlyKey);
  const statuses = useMemo(() => parseStatuses(statusKey), [statusKey]);
  const readOnlyIds = useMemo(() => new Set(lockKey.length === 0 ? [] : lockKey.split(KEY_SEPARATOR)), [lockKey]);
  const rows = useMemo(() => buildSidebarRows(tabs, withPendingDelegates(history, backgroundSessions), sessionIdByChat), [tabs, history, sessionIdByChat, backgroundSessions]);

  return useMemo(() => {
    const backgroundOf = (row: SidebarRow): BackgroundSession | undefined => {
      const id = sidebarRowId(row, sessionIdByChat);
      return row.kind === 'history' && id !== undefined ? backgroundOfConversation(backgroundSessions, id) : undefined;
    };
    const statusOf = (row: SidebarRow): ChatStatus | undefined => (row.kind === 'tab' ? statuses.get(row.tab.id) : undefined);
    const indicatorOf = (row: SidebarRow): RowIndicator | null =>
      rowIndicator({ status: statusOf(row), background: backgroundOf(row)?.state, readOnly: row.kind === 'tab' && readOnlyIds.has(row.tab.id) });
    // «Abierta»: tiene pestaña o su CLI sigue vivo en segundo plano.
    const isOpen = (row: SidebarRow): boolean => row.kind === 'tab' || backgroundOf(row) !== undefined;
    // «Te necesita»: pide permiso o acabó en segundo plano y espera tu revisión.
    const needsYou = (row: SidebarRow): boolean => indicatorOf(row) === 'attention' || backgroundOf(row)?.state === 'done';
    const filterCtx = { isOpen, needsYou, archivedIds: new Set(settings.archivedConversations), sessionIdByChat };
    const filtered = applySidebarFilter(rows, filter, filterCtx);
    const groups = groupSidebarRows(filtered.rows, { projects: settings.chatProjects, pinnedIds: new Set(settings.pinnedConversations), scratchRoots, sessionIdByChat, projectOrder: settings.projectOrder });
    const descendantIndicatorsOf = (row: SidebarRow): readonly (RowIndicator | null)[] => descendantRows(row, groups.childrenOf, sessionIdByChat).map(indicatorOf);
    const unfiltered = applySidebarFilter(rows, EMPTY_SIDEBAR_FILTER, filterCtx).rows;
    return {
      groups,
      archived: filtered.archived,
      hiddenCount: filtered.hiddenCount,
      openCount: unfiltered.filter(isOpen).length,
      needCount: unfiltered.filter(needsYou).length,
      filterActive: filter.scope !== 'all' || filter.query.trim().length > 0,
      statusOf,
      indicatorOf,
      descendantIndicatorsOf,
      backgroundOf,
    };
  }, [rows, filter, statuses, readOnlyIds, settings, scratchRoots, sessionIdByChat, backgroundSessions]);
}
