import { useWorkbenchStore } from './workbenchStore';
import { conversationIdOfTab } from './conversationId';

// ¿Qué sesión tiene que MOSTRAR el Inspector para la pestaña activa?
//
// La viva si la hay, y si no el `resumeSessionId` de una conversación reabierta del historial: la sesión arranca
// PEREZOSA (no hay proceso del CLI hasta el primer mensaje), así que una conversación recién abierta tiene
// transcripción completa en disco y `sessionIdByChat` vacío. Mirar solo el mapa de sesiones vivas haría contestar «Sin
// conversación activa» encima de una conversación abierta y llena, que es lo que pasa SIEMPRE al abrir algo del
// historial. Vive aquí y no repetido en cada panel: varias copias divergentes son justo el fallo.
export function useActiveTranscriptSessionId(): string | undefined {
  return useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === s.activeTabId);
    if (tab === undefined) return undefined;
    return conversationIdOfTab(tab, s.sessionIdByChat[s.activeTabId]);
  });
}
