import { SUBAGENT_STATUS, type SubagentStatus } from './engineBlocks';
import { describe, expect, it } from 'vitest';
import { conversationAgentRows } from './agentRows';
import type { Block } from './types';

const user = (id: string): Block => ({ kind: 'user', id, text: 'hola', time: '', attachments: [], nativeId: null });
const subagent = (id: string, status: SubagentStatus | null = null, elapsedMs: number | null = null): Block => ({
  kind: 'subagent',
  id,
  toolUseId: `u-${id}`,
  agentType: 'Explore',
  description: `buscar ${id}`,
  agentId: null,
  tokens: null,
  toolUses: null,
  model: null,
  status,
  elapsedMs,
});

describe('conversationAgentRows', () => {
  it('conversationAgentRows_sinSubagentes_vacio', () => {
    expect(conversationAgentRows([user('u')])).toEqual([]);
  });

  it('conversationAgentRows_todosLosTurnosYSusDatos', () => {
    const done = { ...subagent('a', SUBAGENT_STATUS.completed, 8000), agentId: 'ag1', tokens: 1200, toolUses: 3, model: 'haiku' } as Block;

    const rows = conversationAgentRows([user('u1'), done, user('u2'), subagent('b', SUBAGENT_STATUS.background)]);

    expect(rows.map((r) => [r.toolUseId, r.state])).toEqual([
      ['u-a', 'done'],
      ['u-b', 'running'],
    ]);
    expect(rows[0]).toMatchObject({ agentId: 'ag1', tokens: 1200, toolUses: 3, model: 'haiku', elapsedMs: 8000 });
  });

  it('conversationAgentRows_estados_enMarchaTerminadoErrorYDetenido', () => {
    const rows = conversationAgentRows([subagent('r'), subagent('a', SUBAGENT_STATUS.completed, 9000), subagent('b', 'error', 0), subagent('s', SUBAGENT_STATUS.stopped)]);

    expect(rows.map((r) => [r.state, r.elapsedMs])).toEqual([
      ['running', null],
      ['done', 9000],
      ['error', 0],
      ['stopped', null],
    ]);
  });

  it('conversationAgentRows_asyncLaunched_running', () => {
    // Lanzado en segundo plano no es «terminado».
    expect(conversationAgentRows([user('u'), subagent('s', SUBAGENT_STATUS.background)])[0]).toMatchObject({ state: 'running', elapsedMs: null });
  });

  it('conversationAgentRows_sinTipo_nombreGenerico', () => {
    const block = { ...subagent('s'), agentType: null } as Block;

    expect(conversationAgentRows([block])[0]?.name).toBe('Subagente');
  });
});
