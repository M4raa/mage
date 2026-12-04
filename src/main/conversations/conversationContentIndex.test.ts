import { describe, expect, it, vi } from 'vitest';
import type { ContentSearchHit, ContentSearchTarget } from '@shared/conversationSearch';
import {
  ConversationContentIndex,
  buildSnippet,
  foldForSearch,
  type ContentIndexDeps,
  type ContentSource,
  type SearchableMessage,
} from './conversationContentIndex';

const target = (sessionId: string, stamp = '1:100'): ContentSearchTarget => ({ provider: 'claude', accountDir: '/acc', cwd: '/proj', sessionId, stamp });
const user = (text: string): SearchableMessage => ({ role: 'user', text });
const assistant = (text: string): SearchableMessage => ({ role: 'assistant', text });

function deferred(): { readonly promise: Promise<void>; readonly resolve: () => void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

interface Harness {
  readonly index: ConversationContentIndex;
  readonly reads: string[];
  readonly logs: string[];
  readonly yields: { count: number };
}

function harness(conversations: Record<string, readonly SearchableMessage[] | null | Error>, options: Partial<ContentIndexDeps> = {}): Harness {
  const reads: string[] = [];
  const logs: string[] = [];
  const yields = { count: 0 };
  const source: ContentSource = {
    readMessages: async (t) => {
      reads.push(t.sessionId);
      const found = conversations[t.sessionId];
      if (found instanceof Error) throw found;
      return found ?? null;
    },
  };
  const index = new ConversationContentIndex({
    source,
    yieldToLoop: async () => { yields.count += 1; },
    nowMs: () => 0,
    log: (_level, message) => { logs.push(message); },
    ...options,
  });
  return { index, reads, logs, yields };
}

async function run(h: Harness, query: string, targets: readonly ContentSearchTarget[], signal = new AbortController().signal): Promise<ContentSearchHit[]> {
  const hits: ContentSearchHit[] = [];
  await h.index.search({ query, targets, signal, onHits: (batch) => { hits.push(...batch); } });
  return hits;
}

describe('foldForSearch', () => {
  it('foldForSearch_accentsAndCase_foldedWithoutChangingLength', () => {
    const text = 'Ñandú CAFÉ İstanbul';

    const folded = foldForSearch(text);

    expect(folded.startsWith('nandu cafe ')).toBe(true);
    expect(folded).toHaveLength(text.length);
  });

  it('foldForSearch_decomposedInput_keepsOneToOneLength', () => {
    const decomposed = 'café ok';

    expect(foldForSearch(decomposed)).toHaveLength(decomposed.length);
  });

  it('foldForSearch_emptyText_returnsEmpty', () => {
    expect(foldForSearch('')).toBe('');
  });
});

describe('buildSnippet', () => {
  it('buildSnippet_matchInMiddle_surroundsWithEllipsisAndKeepsOriginalCase', () => {
    const text = `${'a'.repeat(100)} Hola Mundo ${'b'.repeat(100)}`;
    const start = text.indexOf('Mundo');

    const snippet = buildSnippet(text, start, 'Mundo'.length, 'user');

    expect(snippet.match).toBe('Mundo');
    expect(snippet.before.startsWith('…')).toBe(true);
    expect(snippet.after.endsWith('…')).toBe(true);
    expect(snippet.before.endsWith('Hola ')).toBe(true);
    expect(snippet.role).toBe('user');
  });

  it('buildSnippet_matchAtStartOfShortText_hasNoEllipsis', () => {
    const snippet = buildSnippet('Hola mundo', 0, 4, 'assistant');

    expect(snippet).toEqual({ before: '', match: 'Hola', after: ' mundo', role: 'assistant' });
  });

  it('buildSnippet_lineBreaks_collapseToSingleSpaces', () => {
    const text = 'uno\n\n  dos\ttres';

    const snippet = buildSnippet(text, text.indexOf('dos'), 3, 'user');

    expect(`${snippet.before}${snippet.match}${snippet.after}`).toBe('uno dos tres');
  });
});

describe('ConversationContentIndex.search', () => {
  it('search_messageMatches_reportsHitWithSnippetAndCount', async () => {
    const h = harness({ a: [user('hola'), assistant('el servidor de pruebas arrancó'), assistant('otro servidor más')] });

    const hits = await run(h, 'servidor', [target('a')]);

    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ sessionId: 'a', provider: 'claude', matchCount: 2, snippet: { match: 'servidor', role: 'assistant' } });
  });

  it('search_accentAndCaseInsensitive_matchesPlainQuery', async () => {
    const h = harness({ a: [user('La CONFIGURACIÓN del módulo')] });

    expect(await run(h, 'configuracion', [target('a')])).toHaveLength(1);
    expect(await run(h, 'MÓDULO', [target('a')])).toHaveLength(1);
  });

  it('search_noMatch_returnsNoHits', async () => {
    const h = harness({ a: [user('hola')] });

    expect(await run(h, 'zzzqq', [target('a')])).toEqual([]);
  });

  it('search_queryTooShort_throwsWithTheValueAndReadsNothing', async () => {
    const h = harness({ a: [user('hola')] });

    await expect(run(h, 'a', [target('a')])).rejects.toThrow('"a"');
    await expect(run(h, '  ', [target('a')])).rejects.toThrow('"  "');
    expect(h.reads).toEqual([]);
  });

  it('search_sameStamp_reusesTheIndexWithoutReading', async () => {
    const h = harness({ a: [user('hola mundo')] });

    await run(h, 'hola', [target('a')]);
    await run(h, 'mundo', [target('a')]);

    expect(h.reads).toEqual(['a']);
  });

  it('search_stampChanged_readsAgainAndFindsNewText', async () => {
    const conversations: Record<string, readonly SearchableMessage[]> = { a: [user('hola')] };
    const h = harness(conversations);
    await run(h, 'hola', [target('a', '1:100')]);

    conversations['a'] = [user('hola'), assistant('texto nuevo del modelo')];
    const hits = await run(h, 'nuevo', [target('a', '2:250')]);

    expect(h.reads).toEqual(['a', 'a']);
    expect(hits).toHaveLength(1);
  });

  it('search_hitsFollowTheOrderOfTheTargets', async () => {
    const h = harness({ a: [user('gato')], b: [user('gato negro')], c: [user('perro')] });

    const hits = await run(h, 'gato', [target('b'), target('c'), target('a')]);

    expect(hits.map((hit) => hit.sessionId)).toEqual(['b', 'a']);
  });

  it('search_firstHitIsDeliveredBeforeTheRestIsRead', async () => {
    const releaseSecond = deferred();
    const delivered: string[] = [];
    const source: ContentSource = {
      readMessages: async (t) => {
        if (t.sessionId === 'slow') await releaseSecond.promise;
        return [user('palabra clave')];
      },
    };
    const index = new ConversationContentIndex({ source, yieldToLoop: async () => undefined, nowMs: () => 0, log: () => undefined });

    const done = index.search({ query: 'clave', targets: [target('fast'), target('slow')], signal: new AbortController().signal, onHits: (batch) => { delivered.push(...batch.map((hit) => hit.sessionId)); } });
    await vi.waitFor(() => expect(delivered).toEqual(['fast']));
    releaseSecond.resolve();
    await done;

    expect(delivered).toEqual(['fast', 'slow']);
  });

  it('search_aborted_stopsReadingTheRemainingConversations', async () => {
    const controller = new AbortController();
    const h = harness({ a: [user('x1 hola')], b: [user('hola')], c: [user('hola')] }, {
      source: {
        readMessages: async (t) => {
          if (t.sessionId === 'a') controller.abort();
          return [user('hola')];
        },
      },
    });

    const result = await h.index.search({ query: 'hola', targets: [target('a'), target('b'), target('c')], signal: controller.signal, onHits: () => undefined });

    expect(result.cancelled).toBe(true);
    expect(result.scanned).toBe(1);
  });

  it('search_unreadableConversation_isCountedLoggedAndSearchContinues', async () => {
    const h = harness({ a: new Error('EBUSY: fichero bloqueado'), b: [user('hola')] });

    const hits: ContentSearchHit[] = [];
    const result = await h.index.search({ query: 'hola', targets: [target('a'), target('b')], signal: new AbortController().signal, onHits: (batch) => { hits.push(...batch); } });

    expect(result.unreadable).toBe(1);
    expect(hits.map((hit) => hit.sessionId)).toEqual(['b']);
    expect(h.logs).toHaveLength(1);
  });

  it('search_conversationGone_isSkippedWithoutCountingAsUnreadable', async () => {
    const h = harness({ a: null, b: [user('hola')] });

    const result = await h.index.search({ query: 'hola', targets: [target('a'), target('b')], signal: new AbortController().signal, onHits: () => undefined });

    expect(result.unreadable).toBe(0);
    expect(result.scanned).toBe(2);
  });

  it('search_unreadableConversation_isRetriedOnTheNextSearch', async () => {
    const conversations: Record<string, readonly SearchableMessage[] | Error> = { a: new Error('EBUSY') };
    const h = harness(conversations);
    await run(h, 'hola', [target('a')]);

    conversations['a'] = [user('hola')];
    const hits = await run(h, 'hola', [target('a')]);

    expect(hits).toHaveLength(1);
  });

  it('search_overTheMemoryCap_evictsTheLeastRecentlyUsed', async () => {
    const h = harness({ a: [user('a'.repeat(60))], b: [user('b'.repeat(60))] }, { maxChars: 100 });
    await run(h, 'aa', [target('a')]);
    await run(h, 'bb', [target('b')]);

    await run(h, 'bb', [target('b')]);
    await run(h, 'aa', [target('a')]);

    expect(h.reads).toEqual(['a', 'b', 'a']);
  });

  it('search_twoSearchesOverTheSameConversation_readItOnce', async () => {
    const release = deferred();
    const reads: string[] = [];
    const source: ContentSource = {
      readMessages: async (t) => {
        reads.push(t.sessionId);
        await release.promise;
        return [user('hola')];
      },
    };
    const index = new ConversationContentIndex({ source, yieldToLoop: async () => undefined, nowMs: () => 0, log: () => undefined });
    const signal = new AbortController().signal;

    const first = index.search({ query: 'hola', targets: [target('a')], signal, onHits: () => undefined });
    const second = index.search({ query: 'ho', targets: [target('a')], signal, onHits: () => undefined });
    release.resolve();
    await Promise.all([first, second]);

    expect(reads).toEqual(['a']);
  });

  it('search_yieldsToTheEventLoopBetweenConversations', async () => {
    const h = harness({ a: [user('hola')], b: [user('hola')], c: [user('hola')] });

    await run(h, 'hola', [target('a'), target('b'), target('c')]);

    expect(h.yields.count).toBeGreaterThanOrEqual(3);
  });

  it('search_hitsBurst_areBatchedByTimeButTheFirstGoesAtOnce', async () => {
    let now = 0;
    const batches: number[] = [];
    const conversations = Object.fromEntries(Array.from({ length: 5 }, (_, n) => [`c${n}`, [user('hola')]]));
    const source: ContentSource = { readMessages: async (t) => conversations[t.sessionId] ?? null };
    const index = new ConversationContentIndex({ source, yieldToLoop: async () => { now += 10; }, nowMs: () => now, log: () => undefined });

    await index.search({ query: 'hola', targets: Object.keys(conversations).map((id) => target(id)), signal: new AbortController().signal, onHits: (batch) => { batches.push(batch.length); } });

    expect(batches[0]).toBe(1);
    expect(batches.reduce((sum, size) => sum + size, 0)).toBe(5);
    expect(batches.length).toBeLessThan(5);
  });
});
