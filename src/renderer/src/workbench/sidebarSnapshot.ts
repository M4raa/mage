// El lateral visto desde FUERA de su componente: las filas y el contexto de glifos calculados leyendo un estado del
// store, para que el salto a la siguiente conversación que te necesita (atajo global) decida con las mismas reglas
// que la bandeja. Recibe un `Pick` del estado: se prueba sin store.
import { backgroundOfConversation, type BackgroundSession } from './backgroundWork';
import { visibleTabIds } from './splitLayout';
import { applySidebarFilter, buildSidebarRows, EMPTY_SIDEBAR_FILTER, sidebarRowId, withPendingDelegates, type GlyphContext, type SidebarRow } from './sidebarModel';
import type { WorkbenchState } from './workbenchStore';

export type SidebarSnapshotState = Pick<
  WorkbenchState,
  'tabs' | 'activeTabId' | 'splitLayout' | 'sessionIdByChat' | 'allConversationHistory' | 'backgroundSessions' | 'statusByChat' | 'lockByChat' | 'unseenTurnByChat'
> & { readonly settings: Pick<WorkbenchState['settings'], 'archivedConversations'> };

// Su CLI sigue vivo en segundo plano: solo las filas de historial (una pestaña va por su sesión viva).
export function makeBackgroundOf(
  backgroundSessions: Readonly<Record<string, BackgroundSession>>,
  sessionIdByChat: Readonly<Record<string, string>>,
): (row: SidebarRow) => BackgroundSession | undefined {
  return (row) => {
    const id = sidebarRowId(row, sessionIdByChat);
    return row.kind === 'history' && id !== undefined ? backgroundOfConversation(backgroundSessions, id) : undefined;
  };
}

// Las filas del lateral sin filtro y sin archivadas (pestañas + historial de todas las cuentas + subsesiones del
// MCP aún sin historial).
export function sidebarRowsOfState(s: SidebarSnapshotState): SidebarRow[] {
  const rows = buildSidebarRows(s.tabs, withPendingDelegates(s.allConversationHistory, s.backgroundSessions), s.sessionIdByChat);
  const everything = { isOpen: () => true, needsYou: () => true, archivedIds: new Set(s.settings.archivedConversations), sessionIdByChat: s.sessionIdByChat };
  return applySidebarFilter(rows, EMPTY_SIDEBAR_FILTER, everything).rows;
}

// Lo que hace falta para calcular el glifo de cualquier fila, leído del estado.
export function glyphContextOfState(s: SidebarSnapshotState): GlyphContext {
  return {
    statuses: new Map(Object.entries(s.statusByChat)),
    readOnlyIds: new Set(s.tabs.filter((tab) => s.lockByChat[tab.id]?.owner === false).map((tab) => tab.id)),
    unseenIds: new Set(Object.keys(s.unseenTurnByChat)),
    // La activa cuenta como visible aunque el árbol aún no se haya reconciliado (como hace el lateral).
    visibleIds: new Set([s.activeTabId, ...visibleTabIds(s.splitLayout)]),
    backgroundOf: makeBackgroundOf(s.backgroundSessions, s.sessionIdByChat),
  };
}
