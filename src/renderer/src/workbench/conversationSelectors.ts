import type { ChatStatus } from './types';
import { useWorkbenchStore, type WorkbenchState } from './workbenchStore';

// Selectores por conversación. Un componente que pinta UNA conversación se suscribe solo a lo suyo: con el mapa entero
// (`statusByChat`, `activeTabId`) en un padre, cada cambio de pestaña o de estado de cualquier conversación
// re-renderizaría la lista completa. Devuelven primitivos, así que la comparación por identidad de Zustand corta el
// re-render cuando lo de ESA conversación no cambia.

export type ConversationSelector<T> = (state: WorkbenchState, tabId: string) => T;

export const selectChatStatus: ConversationSelector<ChatStatus> = (state, tabId) => state.statusByChat[tabId] ?? 'idle';

export const selectIsActiveTab: ConversationSelector<boolean> = (state, tabId) => state.activeTabId === tabId;

export function useConversation<T>(tabId: string, select: ConversationSelector<T>): T {
  return useWorkbenchStore((state) => select(state, tabId));
}
