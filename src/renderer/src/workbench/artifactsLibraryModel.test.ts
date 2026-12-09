import { describe, expect, it } from 'vitest';
import type { AccountArtifacts, ArtifactSummary } from '@shared/artifactLibrary';
import {
  audienceLabel,
  filterArtifacts,
  flattenArtifacts,
  itemKey,
  listErrors,
  listKey,
  morePages,
  NO_FILTERS,
  reconcileFilters,
  sameArtifactPage,
  typeOptions,
  viewerPhase,
  withMorePage,
} from './artifactsLibraryModel';

function item(id: string, accountId = 'a'): ArtifactSummary {
  return { accountId, id, kind: 'page', rel: 'mine', title: id, openUrl: '', audience: 'owner', sortTime: null, external: false, typeTitle: null, viewCount: null, hasThumbnail: false };
}

function entry(accountId: string, mineIds: readonly string[], token: string | null): AccountArtifacts {
  return {
    accountId,
    mine: { ok: true, page: { accountId, rel: 'mine', items: mineIds.map((id) => item(id, accountId)), nextPageToken: token } },
    shared: { ok: false, error: { key: 'events.detailOnly', values: { detail: 'x' } } },
  };
}


describe('withMorePage', () => {
  it('withMorePage_matchingList_appendsItemsAndTakesNewToken', () => {
    // Arrange
    const entries = [entry('a', ['1'], 'p2'), entry('b', ['9'], null)];

    // Act
    const next = withMorePage(entries, { accountId: 'a', rel: 'mine', items: [item('2')], nextPageToken: null });

    // Assert
    const mine = next[0]!.mine;
    expect(mine.ok && mine.page.items.map((i) => i.id)).toEqual(['1', '2']);
    expect(mine.ok && mine.page.nextPageToken).toBeNull();
    expect(next[1]).toBe(entries[1]);
  });

  it('withMorePage_listInError_isLeftAsIs', () => {
    // Arrange
    const entries = [entry('a', [], null)];

    // Act
    const next = withMorePage(entries, { accountId: 'a', rel: 'shared', items: [item('2')], nextPageToken: null });

    // Assert
    expect(next[0]).toBe(entries[0]);
  });

  it('withMorePage_unknownAccount_changesNothing', () => {
    // Arrange
    const entries = [entry('a', ['1'], 'p2')];

    // Act
    const next = withMorePage(entries, { accountId: 'z', rel: 'mine', items: [item('2')], nextPageToken: null });

    // Assert
    expect(next).toEqual(entries);
  });

  it('withMorePage_noEntries_isEmpty', () => {
    expect(withMorePage([], { accountId: 'a', rel: 'mine', items: [], nextPageToken: null })).toEqual([]);
  });
});

describe('viewerPhase', () => {
  const URL_ARTIFACT = 'https://claude.ai/artifact/vgCreadoA';

  it('viewerPhase_noSession_needsLogin', () => {
    expect(viewerPhase({ step: 'needs-login', artifactUrl: URL_ARTIFACT, browserUrl: null })).toBe('needsLogin');
  });

  it('viewerPhase_loggingInUrlMatches_open', () => {
    expect(viewerPhase({ step: 'logging-in', artifactUrl: URL_ARTIFACT, browserUrl: `${URL_ARTIFACT}?utm=x#top` })).toBe('open');
  });

  it('viewerPhase_loggingInOtherUrl_loggingIn', () => {
    expect(viewerPhase({ step: 'logging-in', artifactUrl: URL_ARTIFACT, browserUrl: 'https://claude.ai/login' })).toBe('loggingIn');
    expect(viewerPhase({ step: 'logging-in', artifactUrl: URL_ARTIFACT, browserUrl: null })).toBe('loggingIn');
  });

  it('viewerPhase_error_error', () => {
    expect(viewerPhase({ step: 'error', artifactUrl: URL_ARTIFACT, browserUrl: URL_ARTIFACT })).toBe('error');
  });

  it.each([
    ['idle', 'idle'],
    ['checking', 'checking'],
    ['opened', 'open'],
  ] as const)('viewerPhase_%s_is_%s', (step, expected) => {
    expect(viewerPhase({ step, artifactUrl: URL_ARTIFACT, browserUrl: null })).toBe(expected);
  });
});

describe('sameArtifactPage', () => {
  it('sameArtifactPage_queryHashAndTrailingSlash_ignored', () => {
    expect(sameArtifactPage('https://claude.ai/artifact/abc', 'https://claude.ai/artifact/abc/?x=1#y')).toBe(true);
  });

  it('sameArtifactPage_otherPathOrOrigin_false', () => {
    expect(sameArtifactPage('https://claude.ai/artifact/abc', 'https://claude.ai/artifact/abd')).toBe(false);
    expect(sameArtifactPage('https://claude.ai/artifact/abc', 'https://claude.ai.evil.com/artifact/abc')).toBe(false);
    expect(sameArtifactPage('https://claude.ai/artifact/abc', 'http://claude.ai/artifact/abc')).toBe(false);
  });

  it('sameArtifactPage_unparseable_false', () => {
    expect(sameArtifactPage('https://claude.ai/artifact/abc', 'no es una url')).toBe(false);
    expect(sameArtifactPage('', '')).toBe(false);
  });
});

describe('audienceLabel', () => {
  const translate = (key: string): string => `«${key}»`;

  it.each([
    ['owner', '«chat.artifact.audience.owner»'],
    ['users', '«chat.artifact.audience.users»'],
    ['org', '«chat.artifact.audience.org»'],
    ['public', '«chat.artifact.audience.public»'],
  ])('audienceLabel_known_%s_isTranslated', (audience, expected) => {
    expect(audienceLabel(translate, audience)).toBe(expected);
  });

  it('audienceLabel_unknown_isShownAsIs', () => {
    expect(audienceLabel(translate, 'workspace')).toBe('workspace');
  });

  it('audienceLabel_prototypeName_isNotALabel', () => {
    expect(audienceLabel(translate, 'toString')).toBe('toString');
  });

  it('audienceLabel_empty_isEmpty', () => {
    expect(audienceLabel(translate, '')).toBe('');
  });
});

describe('galería', () => {
  const FAILURE = { key: 'events.detailOnly', values: { detail: 'x' } } as const;
  const card = (id: string, extra: Partial<ArtifactSummary> = {}): ArtifactSummary => ({ ...item(id), ...extra });
  const list = (accountId: string, rel: 'mine' | 'shared', items: readonly ArtifactSummary[], token: string | null = null) =>
    ({ ok: true, page: { accountId, rel, items, nextPageToken: token } }) as const;
  const account = (accountId: string, mine: readonly ArtifactSummary[], shared: readonly ArtifactSummary[] = []): AccountArtifacts => ({
    accountId,
    mine: list(accountId, 'mine', mine),
    shared: list(accountId, 'shared', shared),
  });

  describe('flattenArtifacts', () => {
    it('flattenArtifacts_twoAccounts_sortedDesc', () => {
      const entries = [
        account('a', [card('a1', { accountId: 'a', sortTime: 10 })], [card('a2', { accountId: 'a', rel: 'shared', sortTime: 40 })]),
        account('b', [card('b1', { accountId: 'b', sortTime: 30 })], [card('b2', { accountId: 'b', rel: 'shared', sortTime: 20 })]),
      ];

      expect(flattenArtifacts(entries).map((i) => i.id)).toEqual(['a2', 'b1', 'b2', 'a1']);
    });

    it('flattenArtifacts_nullSortTime_last', () => {
      const entries = [account('a', [card('sin', { sortTime: null }), card('cero', { sortTime: 0 }), card('con', { sortTime: 5 })])];

      expect(flattenArtifacts(entries).map((i) => i.id)).toEqual(['con', 'cero', 'sin']);
    });

    it('flattenArtifacts_failedList_skipped', () => {
      const entries: AccountArtifacts[] = [{ accountId: 'a', mine: { ok: false, error: FAILURE }, shared: list('a', 'shared', [card('s', { rel: 'shared' })]) }];

      expect(flattenArtifacts(entries).map((i) => i.id)).toEqual(['s']);
    });

    it('flattenArtifacts_noEntries_empty', () => {
      expect(flattenArtifacts([])).toEqual([]);
    });
  });

  describe('filterArtifacts', () => {
    const items = [
      card('a-mine', { accountId: 'a', rel: 'mine', typeTitle: 'Design' }),
      card('a-shared', { accountId: 'a', rel: 'shared', typeTitle: 'Docs' }),
      card('b-mine', { accountId: 'b', rel: 'mine', typeTitle: null }),
      card('b-shared', { accountId: 'b', rel: 'shared', typeTitle: 'Design' }),
    ];
    const ids = (filtered: readonly ArtifactSummary[]): string[] => filtered.map((i) => i.id);

    it('filterArtifacts_mine_onlyMine', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, rel: 'mine' }))).toEqual(['a-mine', 'b-mine']);
    });

    it('filterArtifacts_account_onlyThatAccount', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, accountId: 'b' }))).toEqual(['b-mine', 'b-shared']);
    });

    it('filterArtifacts_typeDesign_onlyDesign', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, typeTitle: 'Design' }))).toEqual(['a-mine', 'b-shared']);
    });

    it('filterArtifacts_allNull_everything', () => {
      expect(filterArtifacts(items, NO_FILTERS)).toEqual(items);
    });

    it('filterArtifacts_combined_intersects', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, rel: 'shared', accountId: 'b', typeTitle: 'Design' }))).toEqual(['b-shared']);
    });

    it('filterArtifacts_noMatch_empty', () => {
      expect(filterArtifacts(items, { ...NO_FILTERS, rel: 'mine', accountId: 'b', typeTitle: 'Docs' })).toEqual([]);
    });
  });

  describe('filterArtifacts con consulta', () => {
    const items = [
      card('informe', { accountId: 'a', title: 'Informe de Migración', typeTitle: 'Docs' }),
      card('panel', { accountId: 'b', title: 'Panel de ventas', typeTitle: 'Design' }),
      card('sin-tipo', { accountId: 'a', title: 'Notas sueltas', typeTitle: null }),
      card('migra-b', { accountId: 'b', title: 'migración de datos', typeTitle: null }),
    ];
    const ids = (filtered: readonly ArtifactSummary[]): string[] => filtered.map((i) => i.id);

    it('filterArtifacts_queryConMayusculasYTildes_encuentraPorTitulo', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, query: 'MIGRACION' }))).toEqual(['informe', 'migra-b']);
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, query: 'informe de migración' }))).toEqual(['informe']);
    });

    it('filterArtifacts_queryVacioOSoloEspacios_noFiltra', () => {
      expect(filterArtifacts(items, { ...NO_FILTERS, query: '' })).toEqual(items);
      expect(filterArtifacts(items, { ...NO_FILTERS, query: '   ' })).toEqual(items);
    });

    it('filterArtifacts_queryDelTipo_encuentraPorTypeTitle', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, query: 'design' }))).toEqual(['panel']);
    });

    it('filterArtifacts_queryYCuenta_combinaConY', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, query: 'migracion', accountId: 'b' }))).toEqual(['migra-b']);
    });

    it('filterArtifacts_sinCoincidencias_listaVacia', () => {
      expect(filterArtifacts(items, { ...NO_FILTERS, query: 'presupuesto' })).toEqual([]);
    });

    it('filterArtifacts_typeTitleNull_noFalla', () => {
      expect(ids(filterArtifacts(items, { ...NO_FILTERS, query: ' sueltas ' }))).toEqual(['sin-tipo']);
    });
  });

  describe('typeOptions', () => {
    it('typeOptions_noTyped_empty', () => {
      expect(typeOptions([card('1'), card('2')])).toEqual([]);
    });

    it('typeOptions_duplicates_uniqueSorted', () => {
      const items = [card('1', { typeTitle: 'Docs' }), card('2', { typeTitle: 'Design' }), card('3', { typeTitle: 'Docs' }), card('4')];

      expect(typeOptions(items)).toEqual(['Design', 'Docs']);
    });
  });

  describe('morePages', () => {
    const entries: AccountArtifacts[] = [
      { accountId: 'a', mine: list('a', 'mine', [], 'a-mine-2'), shared: list('a', 'shared', [], 'a-shared-2') },
      { accountId: 'b', mine: list('b', 'mine', [], null), shared: list('b', 'shared', [], 'b-shared-2') },
    ];

    it('morePages_relMineFilter_onlyMineTokens', () => {
      expect(morePages(entries, { ...NO_FILTERS, rel: 'mine' })).toEqual([{ accountId: 'a', rel: 'mine', pageToken: 'a-mine-2' }]);
    });

    it('morePages_noFilters_everyListWithToken', () => {
      expect(morePages(entries, NO_FILTERS).map((r) => r.pageToken)).toEqual(['a-mine-2', 'a-shared-2', 'b-shared-2']);
    });

    it('morePages_accountFilter_onlyThatAccount', () => {
      expect(morePages(entries, { ...NO_FILTERS, accountId: 'b' })).toEqual([{ accountId: 'b', rel: 'shared', pageToken: 'b-shared-2' }]);
    });

    it('morePages_failedList_skipped', () => {
      const failed: AccountArtifacts[] = [{ accountId: 'a', mine: { ok: false, error: FAILURE }, shared: list('a', 'shared', []) }];

      expect(morePages(failed, NO_FILTERS)).toEqual([]);
    });
  });

  describe('listErrors', () => {
    it('listErrors_oneFailed_oneLine', () => {
      const entries: AccountArtifacts[] = [{ accountId: 'a', mine: list('a', 'mine', []), shared: { ok: false, error: FAILURE } }, account('b', [])];

      expect(listErrors(entries)).toEqual([{ accountId: 'a', rel: 'shared', error: FAILURE }]);
    });

    it('listErrors_allFine_empty', () => {
      expect(listErrors([account('a', [])])).toEqual([]);
    });
  });

  describe('reconcileFilters', () => {
    const entries = [account('a', [card('1', { accountId: 'a', typeTitle: 'Design' })])];

    it('reconcileFilters_validFilters_sameReference', () => {
      const filters = { rel: 'mine', accountId: 'a', typeTitle: 'Design', query: '' } as const;

      expect(reconcileFilters(filters, entries)).toBe(filters);
    });

    it('reconcileFilters_accountGone_clearsIt', () => {
      expect(reconcileFilters({ ...NO_FILTERS, accountId: 'z' }, entries)).toEqual(NO_FILTERS);
    });

    it('reconcileFilters_typeGone_clearsIt', () => {
      expect(reconcileFilters({ ...NO_FILTERS, rel: 'shared', accountId: 'a', typeTitle: 'Docs' }, entries)).toEqual({ ...NO_FILTERS, rel: 'shared', accountId: 'a', typeTitle: null });
    });
  });

  describe('claves', () => {
    it('itemKey_sameIdTwoAccounts_differ', () => {
      expect(itemKey({ accountId: 'a', id: 'x' })).not.toBe(itemKey({ accountId: 'b', id: 'x' }));
    });

    it('listKey_sameAccountTwoRels_differ', () => {
      expect(listKey('a', 'mine')).not.toBe(listKey('a', 'shared'));
    });
  });
});
