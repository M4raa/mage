import { describe, expect, it } from 'vitest';
import type { AdoptableSession } from '@shared/ipc';
import { SUBAGENT_STATUS } from './engineBlocks';
import type { BackgroundSession } from './backgroundWork';
import { composerChips, liveSubsessionsOf, runningSubagentCount } from './composerChips';
import type { Block, Tab } from './types';

const ACCOUNT = '/home/u/.claude';
const CREATOR_SESSION = 'creator-s';

const subagent = (id: string, status: Extract<Block, { kind: 'subagent' }>['status'] = null): Block => ({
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
  elapsedMs: null,
});
const user = (id: string): Block => ({ kind: 'user', id, text: 'hola', time: '', attachments: [], nativeId: null });

function tab(id: string, over: Partial<Tab> = {}): Tab {
  return { id, accountId: ACCOUNT, accountAlias: 'principal', cwd: '/proj', model: 'sonnet', provider: 'claude', title: id, ...over };
}

const child = (id: string, creatorSessionId = CREATOR_SESSION): Tab =>
  tab(id, { resumeSessionId: `native-${id}`, createdBy: { conversationId: 'creator-c', sessionId: creatorSessionId } });

function background(sessionId: string, creatorSessionId: string | null, over: Partial<BackgroundSession> = {}): BackgroundSession {
  const host: AdoptableSession = {
    sessionId, conversationId: `conv-${sessionId}`, nativeId: null, provider: 'claude', accountId: ACCOUNT, configDir: ACCOUNT, cwd: '/proj', model: 'sonnet',
    origin: 'mcp', createdBy: creatorSessionId === null ? null : { conversationId: 'creator-c', sessionId: creatorSessionId },
  };
  return { sessionId, conversationId: `conv-${sessionId}`, title: `bg ${sessionId}`, accountId: ACCOUNT, state: 'working', sinceMs: 0, hostSession: host, ...over };
}

describe('composerChips', () => {
  it('composerChips_sinNada_vacio', () => {
    expect(composerChips({ subagents: 0, subsessions: 0, tasks: 0 })).toEqual([]);
  });

  it('composerChips_unSubagenteYUnaSubsesion_dosChipsEnOrden', () => {
    expect(composerChips({ subagents: 1, subsessions: 1, tasks: 0 })).toEqual([
      { kind: 'subagents', count: 1 },
      { kind: 'subsessions', count: 1 },
    ]);
  });

  it('composerChips_losTres_ordenSubagentesSubsesionesTareas', () => {
    const chips = composerChips({ tasks: 4, subsessions: 2, subagents: 3 });

    expect(chips.map((c) => [c.kind, c.count])).toEqual([['subagents', 3], ['subsessions', 2], ['tasks', 4]]);
  });

  it('composerChips_soloTareas_unChip', () => {
    expect(composerChips({ subagents: 0, subsessions: 0, tasks: 2 })).toEqual([{ kind: 'tasks', count: 2 }]);
  });

  it.each([[-1], [1.5], [Number.NaN]])('composerChips_contadorNoValido_%s_lanza', (bad) => {
    expect(() => composerChips({ subagents: bad, subsessions: 0, tasks: 0 })).toThrow(String(bad));
  });
});

describe('runningSubagentCount', () => {
  it('runningSubagentCount_sinSubagentes_cero', () => {
    expect(runningSubagentCount([user('u')])).toBe(0);
  });

  it('runningSubagentCount_enMarchaYTerminados_cuentaSoloLosEnMarcha', () => {
    const blocks = [user('u'), subagent('a'), subagent('b', SUBAGENT_STATUS.background), subagent('c', SUBAGENT_STATUS.completed), subagent('d', SUBAGENT_STATUS.stopped)];

    expect(runningSubagentCount(blocks)).toBe(2);
  });

  it('runningSubagentCount_enSegundoPlanoDeUnTurnoAnterior_sigueContando', () => {
    expect(runningSubagentCount([user('u1'), subagent('bg', SUBAGENT_STATUS.background), user('u2')])).toBe(1);
  });
});

describe('liveSubsessionsOf', () => {
  const none: Readonly<Record<string, BackgroundSession>> = {};

  it('liveSubsessionsOf_creadoraSinSesionViva_vacio', () => {
    const state = { tabs: [tab('boss'), child('k1')], sessionIdByChat: { k1: 'k1-s' }, backgroundSessions: none };

    expect(liveSubsessionsOf(state, 'boss')).toEqual([]);
  });

  it('liveSubsessionsOf_pestanaHijaViva_laDevuelveConSuPestana', () => {
    const state = { tabs: [tab('boss'), child('k1')], sessionIdByChat: { boss: CREATOR_SESSION, k1: 'k1-s' }, backgroundSessions: none };

    // En Claude la conversación viva es la propia sesión (`conversationIdOfTab`).
    expect(liveSubsessionsOf(state, 'boss')).toEqual([{ sessionId: 'k1-s', conversationId: 'k1-s', title: 'k1', tabId: 'k1' }]);
  });

  it('liveSubsessionsOf_pestanaHijaYaCerrada_noSale', () => {
    // Sin sesión viva (la cerró Mage): queda reanudable, pero ya no hay nada vivo detrás.
    const state = { tabs: [tab('boss'), child('k1')], sessionIdByChat: { boss: CREATOR_SESSION }, backgroundSessions: none };

    expect(liveSubsessionsOf(state, 'boss')).toEqual([]);
  });

  it('liveSubsessionsOf_hijaDeOtraCreadora_noSale', () => {
    const state = { tabs: [tab('boss'), child('k1', 'otra-s')], sessionIdByChat: { boss: CREATOR_SESSION, k1: 'k1-s' }, backgroundSessions: none };

    expect(liveSubsessionsOf(state, 'boss')).toEqual([]);
  });

  it('liveSubsessionsOf_subsesionSinPestana_salePorSuEntradaDeSegundoPlano', () => {
    const state = { tabs: [tab('boss')], sessionIdByChat: { boss: CREATOR_SESSION }, backgroundSessions: { b1: background('b1', CREATOR_SESSION) } };

    expect(liveSubsessionsOf(state, 'boss')).toEqual([{ sessionId: 'b1', conversationId: 'conv-b1', title: 'bg b1', tabId: null }]);
  });

  it('liveSubsessionsOf_segundoPlanoSinCreadoraOAjena_noSale', () => {
    const sessions = { b1: background('b1', null), b2: background('b2', 'otra-s'), b3: background('b3', CREATOR_SESSION, { hostSession: undefined }) };
    const state = { tabs: [tab('boss')], sessionIdByChat: { boss: CREATOR_SESSION }, backgroundSessions: sessions };

    expect(liveSubsessionsOf(state, 'boss')).toEqual([]);
  });

  it('liveSubsessionsOf_pestanaYSegundoPlano_lasDosEnOrdenDePestanaPrimero', () => {
    const state = {
      tabs: [tab('boss'), child('k1'), child('k2')],
      sessionIdByChat: { boss: CREATOR_SESSION, k1: 'k1-s', k2: 'k2-s' },
      backgroundSessions: { b1: background('b1', CREATOR_SESSION) },
    };

    expect(liveSubsessionsOf(state, 'boss').map((s) => s.sessionId)).toEqual(['k1-s', 'k2-s', 'b1']);
  });
});
