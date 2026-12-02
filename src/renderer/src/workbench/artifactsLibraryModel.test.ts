import { describe, expect, it } from 'vitest';
import type { AccountArtifacts, ArtifactSummary } from '@shared/artifactLibrary';
import { audienceLabel, recentArtifacts, sameArtifactPage, viewerPhase, withMorePage } from './artifactsLibraryModel';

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

describe('recentArtifacts', () => {
  const at = (id: string, sortTime: number | null, accountId = 'a'): ArtifactSummary => ({ ...item(id, accountId), sortTime });
  const mineOf = (accountId: string, items: readonly ArtifactSummary[]): AccountArtifacts => ({
    accountId,
    mine: { ok: true, page: { accountId, rel: 'mine', items, nextPageToken: null } },
    shared: { ok: false, error: { key: 'events.detailOnly', values: { detail: 'x' } } },
  });

  it('recentArtifacts_variasCuentas_ordenaPorFechaDescendente', () => {
    const entries = [mineOf('a', [at('viejo', 10), at('nuevo', 30, 'a')]), mineOf('b', [at('medio', 20, 'b')])];

    expect(recentArtifacts(entries, 5).map((i) => i.id)).toEqual(['nuevo', 'medio', 'viejo']);
  });

  it('recentArtifacts_masDelLimite_cortaLosMasAntiguos', () => {
    const entries = [mineOf('a', [at('1', 1), at('2', 2), at('3', 3)])];

    expect(recentArtifacts(entries, 2).map((i) => i.id)).toEqual(['3', '2']);
  });

  it('recentArtifacts_sinFecha_vaAlFinal', () => {
    const entries = [mineOf('a', [at('sin', null), at('con', 5)])];

    expect(recentArtifacts(entries, 5).map((i) => i.id)).toEqual(['con', 'sin']);
  });

  it('recentArtifacts_listaConError_seSaltaYNoEscondeLasOtras', () => {
    const failing: AccountArtifacts = { accountId: 'x', mine: { ok: false, error: { key: 'events.detailOnly', values: { detail: 'x' } } }, shared: { ok: false, error: { key: 'events.detailOnly', values: { detail: 'x' } } } };

    expect(recentArtifacts([failing, mineOf('a', [at('1', 1)])], 5).map((i) => i.id)).toEqual(['1']);
  });

  it('recentArtifacts_sinCuentas_vacio', () => {
    expect(recentArtifacts([], 5)).toEqual([]);
  });

  it('recentArtifacts_limiteNoPositivo_lanzaConElValor', () => {
    expect(() => recentArtifacts([], 0)).toThrow(/0/);
  });
});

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
