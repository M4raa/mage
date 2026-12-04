// Abrir una fila del lateral: lo comparten el clic en la fila y el salto a la siguiente que te necesita, para que
// la regla pestaña → activarla / historial → reabrirla viva en un solo sitio.
import { accountToOpenWith, type SidebarRow } from './sidebarModel';
import type { ConversationSummary } from '@shared/conversations';

export interface OpenRowDeps {
  readonly setActiveTab: (tabId: string) => void;
  readonly openConversation: (item: ConversationSummary, accountId: string) => void | Promise<void>;
  // La cuenta seleccionada: una conversación compartida de Claude se abre con ella si es de Claude.
  readonly active: { readonly id: string; readonly providerId: string } | undefined;
}

// Termina con la conversación ya abierta y activa: quien abre puede seguir sobre su pestaña (abrir su búsqueda).
export async function openSidebarRow(row: SidebarRow, deps: OpenRowDeps): Promise<void> {
  if (row.kind === 'tab') {
    deps.setActiveTab(row.tab.id);
    return;
  }
  await deps.openConversation(row.item, accountToOpenWith(row, deps.active));
}
