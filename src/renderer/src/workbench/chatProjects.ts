import type { ChatProject } from '@shared/settings';
import type { ConversationRow } from './conversationList';
import { isInside } from './chatInfoView';
import { conversationIdOfTab } from './conversationId';
import type { ConversationFolderChoice } from './workbenchStore';

// Dónde nace una conversación creada DENTRO de un proyecto: en su carpeta si la tiene y, si no, en una temporal.
export function newConversationInProject(project: ChatProject): ConversationFolderChoice {
  return { projectId: project.id, ...(project.cwd === null ? { scratch: true } : { cwd: project.cwd }) };
}

export function projectForRow(
  row: ConversationRow,
  projects: readonly ChatProject[],
  sessionIdByChat: Readonly<Record<string, string>>,
): ChatProject | undefined {
  if (row.kind === 'tab' && row.tab.projectId !== undefined) {
    return projects.find((project) => project.id === row.tab.projectId);
  }
  const sessionId = row.kind === 'tab' ? conversationIdOfTab(row.tab, sessionIdByChat[row.tab.id]) : row.item.sessionId;
  const cwd = row.kind === 'tab' ? row.tab.cwd : row.item.cwd;
  const assigned = projects.find((project) => sessionId !== undefined && project.sessionIds.includes(sessionId));
  if (assigned !== undefined) return assigned;
  return projects.find((project) => project.cwd !== null && isInside(cwd, project.cwd));
}
