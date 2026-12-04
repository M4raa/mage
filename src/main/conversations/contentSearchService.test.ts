import { describe, expect, it, vi } from 'vitest';
import type { ContentSearchEvent, ContentSearchHit, ContentSearchParams } from '@shared/conversationSearch';
import { ContentSearchService } from './contentSearchService';
import type { ContentSearchRun, ContentSearchSummary } from './conversationContentIndex';

const params = (searchId: string, query = 'hola'): ContentSearchParams => ({
  searchId,
  query,
  targets: [{ provider: 'claude', accountDir: '/acc', cwd: '/p', sessionId: 's1', stamp: '1:1' }],
});

const hit: ContentSearchHit = { sessionId: 's1', provider: 'claude', matchCount: 1, snippet: { before: '', match: 'hola', after: '', role: 'user' } };

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

type SearchFn =(run: ContentSearchRun) => Promise<ContentSearchSummary>;

function serviceWith(search: SearchFn): { service: ContentSearchService; logs: string[] } {
  const logs: string[] = [];
  const service = new ContentSearchService({ search }, (_level, message) => { logs.push(message); });
  return { service, logs };
}

describe('ContentSearchService', () => {
  it('start_hitsAndEnd_emitsTheBatchesAndAFinalDoneEvent', async () => {
    const { service } = serviceWith(async (run) => {
      run.onHits([hit]);
      return { scanned: 1, unreadable: 2, cancelled: false };
    });
    const events: ContentSearchEvent[] = [];

    service.start(params('a'), (event) => { events.push(event); return true; });
    await vi.waitFor(() => expect(events.at(-1)?.done).toBe(true));

    expect(events).toEqual([
      { searchId: 'a', hits: [hit], done: false, unreadable: 0 },
      { searchId: 'a', hits: [], done: true, unreadable: 2 },
    ]);
  });

  it('start_queryTooShort_throwsBeforeSearching', () => {
    const search = vi.fn<SearchFn>();
    const { service } = serviceWith(search);

    expect(() => service.start(params('a', ' x '), () => true)).toThrow('" x "');
    expect(search).not.toHaveBeenCalled();
  });

  it('start_newSearchWhileAnotherRuns_abortsTheFirst', async () => {
    const signals: AbortSignal[] = [];
    const release = deferred();
    const { service } = serviceWith(async (run) => {
      signals.push(run.signal);
      await release.promise;
      return { scanned: 0, unreadable: 0, cancelled: run.signal.aborted };
    });

    service.start(params('a'), () => true);
    service.start(params('b'), () => true);
    release.resolve();

    expect(signals[0]?.aborted).toBe(true);
    expect(signals[1]?.aborted).toBe(false);
  });

  it('cancel_runningSearch_abortsItAndSendsNoMoreEvents', async () => {
    const release = deferred();
    const events: ContentSearchEvent[] = [];
    const { service } = serviceWith(async (run) => {
      await release.promise;
      run.onHits([hit]);
      return { scanned: 1, unreadable: 0, cancelled: run.signal.aborted };
    });

    service.start(params('a'), (event) => { events.push(event); return true; });
    service.cancel('a');
    release.resolve();
    await new Promise((resolve) => setImmediate(resolve));

    expect(events).toEqual([]);
  });

  it('cancel_unknownSearch_isIgnored', () => {
    const { service } = serviceWith(async () => ({ scanned: 0, unreadable: 0, cancelled: false }));

    expect(() => service.cancel('nunca-existio')).not.toThrow();
  });

  it('start_receiverGone_abortsTheSearch', async () => {
    let signal: AbortSignal | null = null;
    const { service } = serviceWith(async (run) => {
      signal = run.signal;
      run.onHits([hit]);
      return { scanned: 1, unreadable: 0, cancelled: run.signal.aborted };
    });

    service.start(params('a'), () => false);
    await new Promise((resolve) => setImmediate(resolve));

    expect((signal as AbortSignal | null)?.aborted).toBe(true);
  });

  it('start_searchFails_logsAndClosesTheSearchWithDone', async () => {
    const { service, logs } = serviceWith(async () => { throw new Error('boom'); });
    const events: ContentSearchEvent[] = [];

    service.start(params('a'), (event) => { events.push(event); return true; });
    await vi.waitFor(() => expect(events).toHaveLength(1));

    expect(events[0]).toEqual({ searchId: 'a', hits: [], done: true, unreadable: 0 });
    expect(logs).toHaveLength(1);
  });
});
