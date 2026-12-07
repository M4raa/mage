import { describe, expect, it } from 'vitest';
import type { ChatProject } from '@shared/settings';
import type { ConversationRow } from './conversationList';
import { newConversationInProject, projectForRow } from './chatProjects';

const project = (over: Partial<ChatProject>): ChatProject => ({
  id: 'p1', name: 'Python', instructions: 'Experto en Python', cwd: null, sessionIds: [], ...over,
});
const row = (cwd: string, sessionId: string): ConversationRow => ({
  kind: 'history', item: { sessionId, cwd, title: 'Chat', configDir: '.claude', updatedAtMs: 1, sizeBytes: 0, isScheduled: false },
});

describe('newConversationInProject', () => {
  it('newConversationInProject_proyectoConCarpeta_nacenEnEsaCarpetaYDentroDelProyecto', () => {
    expect(newConversationInProject(project({ cwd: 'C:/apps/Python' }))).toEqual({ projectId: 'p1', cwd: 'C:/apps/Python' });
  });

  it('newConversationInProject_proyectoSinCarpeta_nacenEnScratchpadYDentroDelProyecto', () => {
    expect(newConversationInProject(project({ cwd: null }))).toEqual({ projectId: 'p1', scratch: true });
  });
});

describe('projectForRow', () => {
  it('projectForRow_conversacionEnLaCarpetaDelProyectoCreadaFuera_quedaSuelta', () => {
    const projects = [project({ cwd: 'C:/apps/Python' })];

    expect(projectForRow(row('C:/apps/Python', 's1'), projects, {})).toBeUndefined();
    expect(projectForRow(row('C:/apps/Python/src', 's2'), projects, {})).toBeUndefined();
  });

  it('projectForRow_conversacionCreadaEnElProyectoConOtraCarpeta_esDelProyecto', () => {
    const projects = [project({ cwd: 'C:/apps/Python', sessionIds: ['s1'] })];

    expect(projectForRow(row('C:/otra/nexus', 's1'), projects, {})?.id).toBe('p1');
  });

  it('projectForRow_scratchpadCreadaEnElProyecto_esDelProyecto', () => {
    const projects = [project({ cwd: 'C:/apps/Python', sessionIds: ['s1'] })];

    expect(projectForRow(row('C:/tmp/mage-scratch/1', 's1'), projects, {})?.id).toBe('p1');
  });

  // El proyecto se asigna por la conversación (el hilo), no por el UUID de la sesión de Mage.
  it('projectForRow_pestañaCodexConSesionViva_loBuscaPorElHilo', () => {
    const projects = [project({ sessionIds: ['thread-7'] })];
    const open: ConversationRow = { kind: 'tab', tab: { id: 't1', accountId: '.codex-a', accountAlias: 'Codex', cwd: 'C:/x', model: 'gpt', provider: 'codex', title: 'Chat', resumeSessionId: 'thread-7' } };

    expect(projectForRow(open, projects, { t1: 'mage-uuid-1' })?.id).toBe('p1');
  });

  it('laPestanaNuevaPermaneceEnSuProyectoAntesDeTenerSesion', () => {
    const projects = [project({})];
    const open: ConversationRow = { kind: 'tab', tab: { id: 't1', accountId: '.claude', accountAlias: 'Claude', cwd: 'C:/scratch/1', model: 'sonnet', provider: 'claude', title: '', projectId: 'p1' } };
    expect(projectForRow(open, projects, {})?.id).toBe('p1');
  });
});
