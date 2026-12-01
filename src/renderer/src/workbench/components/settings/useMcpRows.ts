import { useMemo } from 'react';
import type { McpServerStatus } from '@shared/events';
import type { McpStatusByAccount } from '@shared/mcp';
import { buildMcpTable, isServerRow, mergeLiveStatuses, type McpTableRow } from '../../mcpView';
import { useMcpStore } from '../../mcpStore';
import { useWorkbenchStore } from '../../workbenchStore';

const EMPTY_SERVERS: readonly McpServerStatus[] = [];

export interface McpRows {
  // Estado por cuenta: lo sondeado y, si no, el `session_init` de las pestañas abiertas.
  readonly statuses: McpStatusByAccount;
  // Todo lo que carga una sesión, conectores incluidos (de aquí salen los recuentos de las pestañas).
  readonly table: readonly McpTableRow[];
  // Las filas de Servidores: la lista, su filtro «Con problemas» y el contador de la navegación salen de las mismas.
  readonly servers: readonly McpTableRow[];
}

export function useMcpRows(): McpRows {
  const inventory = useMcpStore((s) => s.inventory);
  const probed = useMcpStore((s) => s.probed);
  const tabs = useWorkbenchStore((s) => s.tabs);
  const byChat = useWorkbenchStore((s) => s.mcpServersByChat);
  const statuses = useMemo(
    () => mergeLiveStatuses(probed, tabs.map((tab) => ({ accountId: tab.accountId, servers: byChat[tab.id] ?? EMPTY_SERVERS }))),
    [probed, tabs, byChat],
  );
  const table = useMemo(() => buildMcpTable(inventory, statuses), [inventory, statuses]);
  const servers = useMemo(() => table.filter(isServerRow), [table]);
  return { statuses, table, servers };
}
