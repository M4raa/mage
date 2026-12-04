import { describe, expect, it } from 'vitest';
import type { ContentSearchEvent, ContentSearchHit } from '@shared/conversationSearch';
import type { ConversationSummary } from '@shared/conversations';
import type { Tab } from './types';
import type { SidebarRow } from './sidebarModel';
import {
  IDLE_CONTENT_SEARCH,
  applyContentSearchEvent,
  beginContentSearch,
  contentSearchTargets,
  contentViewOf,
  isSearchableQuery,
  targetsKey,
  type ContentSearchState,
} from './contentSearchModel';

const hit = (sessionId: string, match = 'hola'): ContentSearchHit => ({ sessionId, provider: 'claude', matchCount: 1, snippet: { before: '', match, after: '', role: 'user' } });
const event = (searchId: string, hits: readonly ContentSearchHit[], done = false, unreadable = 0): ContentSearchEvent => ({ searchId, hits, done, unreadable });

describe('isSearchableQuery', () => {
  it('isSearchableQuery_lengthByTrimmedText', () => {
    expect(isSearchableQuery('')).toBe(false);
    expect(isSearchableQuery(' a ')).toBe(false);
    expect(isSearchableQuery('ab')).toBe(true);
    expect(isSearchableQuery('  ab  ')).toBe(true);
  });
});

describe('beginContentSearch', () => {
  it('beginContentSearch_newQuery_clearsTheHitsAndMarksSearching', () => {
    const before = applyContentSearchEvent(beginContentSearch(IDLE_CONTENT_SEARCH, 'hola', 's1'), event('s1', [hit('a')], true));

    const state = beginContentSearch(before, 'adios', 's2');

    expect(state).toMatchObject({ query: 'adios', searchId: 's2', status: 'searching' });
    expect(state.hits.size).toBe(0);
  });

  it('beginContentSearch_sameQueryAgain_keepsTheVisibleHitsUntilTheFirstEvent', () => {
    const before = applyContentSearchEvent(beginContentSearch(IDLE_CONTENT_SEARCH, 'hola', 's1'), event('s1', [hit('a')], true));

    const restarted = beginContentSearch(before, 'hola', 's2');
    const first = applyContentSearchEvent(restarted, event('s2', [hit('b')]));

    expect([...restarted.hits.keys()]).toEqual(['a']);
    expect([...first.hits.keys()]).toEqual(['b']);
  });

  it('beginContentSearch_sameQueryAgainAndNothingFound_endsEmpty', () => {
    const before = applyContentSearchEvent(beginContentSearch(IDLE_CONTENT_SEARCH, 'hola', 's1'), event('s1', [hit('a')], true));

    const done = applyContentSearchEvent(beginContentSearch(before, 'hola', 's2'), event('s2', [], true));

    expect(done.hits.size).toBe(0);
    expect(done.status).toBe('done');
  });
});

describe('applyContentSearchEvent', () => {
  it('applyContentSearchEvent_batches_accumulateAndDoneClosesWithUnreadable', () => {
    let state = beginContentSearch(IDLE_CONTENT_SEARCH, 'hola', 's1');

    state = applyContentSearchEvent(state, event('s1', [hit('a')]));
    state = applyContentSearchEvent(state, event('s1', [hit('b')]));
    state = applyContentSearchEvent(state, event('s1', [], true, 3));

    expect([...state.hits.keys()]).toEqual(['a', 'b']);
    expect(state).toMatchObject({ status: 'done', unreadable: 3 });
  });

  it('applyContentSearchEvent_eventOfAnotherSearch_isIgnored', () => {
    const state = beginContentSearch(IDLE_CONTENT_SEARCH, 'hola', 's2');

    expect(applyContentSearchEvent(state, event('s1', [hit('a')], true))).toBe(state);
  });

  it('applyContentSearchEvent_whileIdle_isIgnored', () => {
    expect(applyContentSearchEvent(IDLE_CONTENT_SEARCH, event('s1', [hit('a')]))).toBe(IDLE_CONTENT_SEARCH);
  });
});

describe('contentViewOf', () => {
  const done = (query: string, hits: readonly ContentSearchHit[], unreadable = 0): ContentSearchState =>
    applyContentSearchEvent(beginContentSearch(IDLE_CONTENT_SEARCH, query, 's1'), event('s1', hits, true, unreadable));

  it('contentViewOf_stateOfAnotherQuery_hidesItsHitsAndReportsSearching', () => {
    const view = contentViewOf(done('hola', [hit('a')]), 'hola mundo');

    expect(view.matchIds.size).toBe(0);
    expect(view.snippetOf('a')).toBeUndefined();
    expect(view.searching).toBe(true);
  });

  it('contentViewOf_sameQueryDone_returnsTheHitsAndStopsSearching', () => {
    const view = contentViewOf(done('hola', [hit('a', 'hola')], 2), '  hola ');

    expect([...view.matchIds]).toEqual(['a']);
    expect(view.snippetOf('a')?.match).toBe('hola');
    expect(view).toMatchObject({ searching: false, unreadable: 2 });
  });

  it('contentViewOf_sameQuerySearching_reportsSearchingWithTheHitsSoFar', () => {
    const state = applyContentSearchEvent(beginContentSearch(IDLE_CONTENT_SEARCH, 'hola', 's1'), event('s1', [hit('a')]));

    const view = contentViewOf(state, 'hola');

    expect(view.searching).toBe(true);
    expect([...view.matchIds]).toEqual(['a']);
  });

  it('contentViewOf_queryTooShort_isIdle', () => {
    const view = contentViewOf(done('hola', [hit('a')]), 'h');

    expect(view).toMatchObject({ searching: false, unreadable: 0 });
    expect(view.matchIds.size).toBe(0);
  });
});

const tab = (over: Partial<Tab> = {}): Tab => ({ id: 't1', accountId: 'acc', accountAlias: 'a', cwd: '/p', model: 'sonnet', provider: 'claude', title: 'abierta', ...over });
const summary = (over: Partial<ConversationSummary> = {}): ConversationSummary => ({ sessionId: 's1', configDir: '/acc', cwd: '/p', title: 't', updatedAtMs: 1000, sizeBytes: 2048, isScheduled: false, ...over });

describe('contentSearchTargets', () => {
  it('contentSearchTargets_historyRow_usesItsAccountDirAndStamp', () => {
    const rows: SidebarRow[] = [{ kind: 'history', item: summary({ providerId: 'codex', configDir: '/codex-home' }), accountId: 'a' }];

    expect(contentSearchTargets(rows)).toEqual([{ provider: 'codex', accountDir: '/codex-home', cwd: '/p', sessionId: 's1', stamp: '1000:2048' }]);
  });

  it('contentSearchTargets_openTabWithHistory_isSearched', () => {
    const rows: SidebarRow[] = [{ kind: 'tab', tab: tab(), history: summary({ sessionId: 'abierta-1' }), accountId: 'acc' }];

    expect(contentSearchTargets(rows).map((target) => target.sessionId)).toEqual(['abierta-1']);
  });

  it('contentSearchTargets_tabWithoutHistory_isSkipped', () => {
    const rows: SidebarRow[] = [{ kind: 'tab', tab: tab(), accountId: 'acc' }];

    expect(contentSearchTargets(rows)).toEqual([]);
  });

  it('contentSearchTargets_historyWithUnsafeId_isSkipped', () => {
    const rows: SidebarRow[] = [{ kind: 'history', item: summary({ sessionId: '../fuera' }), accountId: 'a' }];

    expect(contentSearchTargets(rows)).toEqual([]);
  });
});

describe('targetsKey', () => {
  it('targetsKey_sameTargets_sameKey_andAStampChangeChangesIt', () => {
    const rows = (stamp: number): SidebarRow[] => [{ kind: 'history', item: summary({ updatedAtMs: stamp }), accountId: 'a' }];

    expect(targetsKey(contentSearchTargets(rows(1)))).toBe(targetsKey(contentSearchTargets(rows(1))));
    expect(targetsKey(contentSearchTargets(rows(1)))).not.toBe(targetsKey(contentSearchTargets(rows(2))));
  });
});
