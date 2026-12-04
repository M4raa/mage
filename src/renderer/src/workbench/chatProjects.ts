import type { ChatProject } from '@shared/settings';
import type { ConversationRow } from './conversationList';
import { conversationIdOfTab } from './conversationId';

// Una conversación es del proyecto en el que se creó (o al que se movió a mano): la pestaña lo lleva en `projectId` y
// el proyecto guarda su id en `sessionIds`. Su carpeta de trabajo no decide nada.
export function projectForRow(
  row: ConversationRow,
  projects: readonly ChatProject[],
  sessionIdByChat: Readonly<Record<string, string>>,
): ChatProject | undefined {
  if (row.kind === 'tab' && row.tab.projectId !== undefined) {
    return projects.find((project) => project.id === row.tab.projectId);
  }
  const sessionId = row.kind === 'tab' ? conversationIdOfTab(row.tab, sessionIdByChat[row.tab.id]) : row.item.sessionId;
  if (sessionId === undefined) return undefined;
  return projects.find((project) => project.sessionIds.includes(sessionId));
}
