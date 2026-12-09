import { describe, expect, it } from 'vitest';
import type { AdoptableSession } from '@shared/ipc';
import { SUBAGENT_STATUS } from './engineBlocks';
import type { BackgroundSession } from './backgroundWork';
import type { BackgroundTaskRow } from './backgroundTasks';
import {
  composerTabKey,
  composerTabs,
  fitComposerTabs,
  liveSubsessionsOf,
  runningSubagents,
  type ComposerTab,
  type ComposerTabSources,
  type ComposerTabsContext,
  type ComposerTabsFit,
  type SubagentBlock,
  type SubsessionRef,
} from './composerTabs';
import type { Block, Tab } from './types';
import type { SubsessionStatus } from './sessionResultView';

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

const subagentBlock = (id: string, over: Partial<SubagentBlock> = {}): SubagentBlock => ({ ...(subagent(id) as SubagentBlock), ...over });
const subsession = (sessionId: string, title = `sub ${sessionId}`): SubsessionRef => ({ sessionId, conversationId: sessionId, title, tabId: null });
const task = (taskId: string, sinceMs: number, description = `tarea ${taskId}`): BackgroundTaskRow => ({ taskId, type: 'local_bash', description, sinceMs });
const NOTHING: ComposerTabSources = { subagents: [], subsessions: [], tasks: [] };
const context = (firstSeen: Record<string, number> = {}, nowMs = 1000): ComposerTabsContext => ({ firstSeen: new Map(Object.entries(firstSeen)), nowMs, subagentFallback: 'Subagente', statusOf: () => 'working' });
const kinds = (tabs: readonly ComposerTab[]): readonly string[] => tabs.map(composerTabKey);

describe('runningSubagents', () => {
  it('runningSubagents_noSubagents_empty', () => {
    expect(runningSubagents([user('u')])).toEqual([]);
  });

  it('runningSubagents_runningAndFinished_keepsOnlyTheRunningOnes', () => {
    const blocks = [user('u'), subagent('a'), subagent('b', SUBAGENT_STATUS.background), subagent('c', SUBAGENT_STATUS.completed), subagent('d', SUBAGENT_STATUS.stopped)];

    expect(runningSubagents(blocks).map((block) => block.id)).toEqual(['a', 'b']);
  });

  it('runningSubagents_backgroundFromAnEarlierTurn_stillCounts', () => {
    expect(runningSubagents([user('u1'), subagent('bg', SUBAGENT_STATUS.background), user('u2')])).toHaveLength(1);
  });
});

describe('composerTabs', () => {
  it('composerTabs_nothingAlive_empty', () => {
    expect(composerTabs(NOTHING, context())).toEqual([]);
  });

  it('composerTabs_twoTasks_twoTabsWithTheirNames', () => {
    // Arrange
    const sources = { ...NOTHING, tasks: [task('t1', 10, 'npm test'), task('t2', 20, 'tail -f log')] };

    // Act
    const tabs = composerTabs(sources, context());

    // Assert
    expect(tabs).toEqual([
      { kind: 'task', id: 't1', name: 'npm test', arrivedAtMs: 10, status: null },
      { kind: 'task', id: 't2', name: 'tail -f log', arrivedAtMs: 20, status: null },
    ]);
  });

  it('composerTabs_subsesion_llevaSuEstado', () => {
    // Arrange
    const sources = { ...NOTHING, subsessions: [subsession('s1'), subsession('s2')] };
    const statusOf = (ref: SubsessionRef): SubsessionStatus => (ref.sessionId === 's1' ? 'needs_action' : 'done');
    // Act
    const tabs = composerTabs(sources, { ...context(), statusOf });
    // Assert
    expect(tabs.map((tab) => [tab.id, tab.status])).toEqual([['s1', 'needs_action'], ['s2', 'done']]);
  });

  it('composerTabs_subagenteYTarea_estadoNull', () => {
    const sources = { subagents: [subagentBlock('a')], subsessions: [], tasks: [task('t1', 1000)] };

    expect(composerTabs(sources, context()).map((tab) => tab.status)).toEqual([null, null]);
  });

  it('composerTabs_mixedKinds_sortedByArrivalWithTheNewestLast', () => {
    const sources = { subagents: [subagentBlock('a')], subsessions: [subsession('s1')], tasks: [task('t1', 50)] };

    const tabs = composerTabs(sources, context({ 'subagent:u-a': 90, 'subsession:s1': 30 }));

    expect(kinds(tabs)).toEqual(['subsession:s1', 'task:t1', 'subagent:u-a']);
  });

  it('composerTabs_unseenAtTheSameTime_keepSubagentsSubsessionsTasksOrder', () => {
    const sources = { subagents: [subagentBlock('a'), subagentBlock('b')], subsessions: [subsession('s1')], tasks: [task('t1', 1000)] };

    expect(kinds(composerTabs(sources, context({}, 1000)))).toEqual(['subagent:u-a', 'subagent:u-b', 'subsession:s1', 'task:t1']);
  });

  it('composerTabs_subagentWithoutDescription_usesItsTypeThenTheFallback', () => {
    const sources = { ...NOTHING, subagents: [subagentBlock('a', { description: null }), subagentBlock('b', { description: null, agentType: null })] };

    expect(composerTabs(sources, context()).map((tab) => tab.name)).toEqual(['Explore', 'Subagente']);
  });

  it('composerTabs_invalidTime_throwsWithTheValue', () => {
    expect(() => composerTabs({ ...NOTHING, tasks: [task('t1', Number.NaN)] }, context())).toThrow('NaN');
  });
});

describe('fitComposerTabs', () => {
  const fit = (widths: readonly number[], available: number): ComposerTabsFit => fitComposerTabs({ widths, available, moreWidth: 30, gap: 4 });

  it('fitComposerTabs_noTabs_nothingVisible', () => {
    expect(fit([], 500)).toEqual({ visible: 0, overflow: 0 });
  });

  it('fitComposerTabs_oneThatFits_visibleWithoutMore', () => {
    expect(fit([80], 500)).toEqual({ visible: 1, overflow: 0 });
  });

  it('fitComposerTabs_exactlyFull_allVisibleWithoutMore', () => {
    // 50 + 4 + 50 + 4 + 50 = 158
    expect(fit([50, 50, 50], 158)).toEqual({ visible: 3, overflow: 0 });
  });

  it('fitComposerTabs_onePixelShort_theLastSlotBecomesMore', () => {
    // «+N» (30) junto a las dos primeras: 50 + 4 + 50 + 4 + 30 = 138 ≤ 157.
    expect(fit([50, 50, 50], 157)).toEqual({ visible: 2, overflow: 1 });
  });

  it('fitComposerTabs_many_keepsTheFirstOnesAndGroupsTheRest', () => {
    const widths = Array.from({ length: 20 }, () => 100);

    // 3 × (100 + 4) + 30 = 342 ≤ 400; con 4 serían 446.
    expect(fit(widths, 400)).toEqual({ visible: 3, overflow: 17 });
  });

  it('fitComposerTabs_narrowerThanOneTab_onlyMore', () => {
    expect(fit([200], 100)).toEqual({ visible: 0, overflow: 1 });
    expect(fit([10, 10], 0)).toEqual({ visible: 0, overflow: 2 });
  });

  it('fitComposerTabs_hugeTab_doesNotHideTheOnesThatWouldFitBefore', () => {
    expect(fit([40, 1e9, 40], 300)).toEqual({ visible: 1, overflow: 2 });
  });

  it.each([[Number.NaN], [-1], [Number.POSITIVE_INFINITY]])('fitComposerTabs_invalidWidth_%s_throws', (bad) => {
    expect(() => fit([10, bad], 100)).toThrow(String(bad));
  });

  it('fitComposerTabs_negativeAvailable_throws', () => {
    expect(() => fit([10], -5)).toThrow('-5');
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
