import { describe, expect, it, vi } from 'vitest';
import type { AccountInfo } from '@shared/accounts';
import { UserFacingError, localized } from '@shared/i18n/localizedText';
import {
  ARTIFACT_LIST_TTL_MS, ArtifactsService, artifactAccountIds, findArtifactByUrl, listPath, normalizeArtifactUrl, toArtifactPage, toArtifactSummary, toThumbnailRef,
} from './artifactsService';

const MINE = '/home/u/.claude';
const OTHER = '/home/u/.claude-p';

// Fila como la medida en la lista `mine` (CLI 2.1.319), con campos que no deben cruzar al renderer.
function row(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'page',
    id: '477497ff-1111-2222-3333-444455556666',
    rel: 'mine',
    title: 'Informe',
    open_url: 'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW',
    audience: 'owner',
    sort_time: '2026-11-19T22:44:00Z',
    owner_account: 'acct-SECRET',
    thumbnail_url: 'https://x.frame.claudeusercontent.com/_f/1/_thumb.img?t=SECRET',
    view_count: 3,
    ...overrides,
  };
}

function account(overrides: Partial<AccountInfo>): AccountInfo {
  return {
    configDir: MINE, name: '.claude', isMain: true, providerId: 'claude', authKind: 'subscription', email: null, org: null,
    loginStatus: 'logged_in', expiresAt: null, defaultModel: null, ...overrides,
  };
}

describe('listPath', () => {
  it('listPath_firstPage_hasRelKindSortAndLimit', () => {
    // Act
    const path = listPath('shared', null);

    // Assert
    expect(path).toBe('/api/frame/artifacts?rel=shared&kind=page%2Cdocument&sort=last_viewed&limit=30');
  });

  it('listPath_withToken_addsPageToken', () => {
    // Act
    const query = new URLSearchParams(listPath('mine', 'tok+/=').split('?')[1]);

    // Assert
    expect(query.get('rel')).toBe('mine');
    expect(query.get('page_token')).toBe('tok+/=');
  });
});

describe('toArtifactPage', () => {
  it('toArtifactPage_validRow_exposesOnlyTheAllowedFields', () => {
    // Act
    const page = toArtifactPage(MINE, 'mine', { artifacts: [row()], next_page_token: 'next' });

    // Assert
    expect(page.items).toEqual([{
      accountId: MINE, id: '477497ff-1111-2222-3333-444455556666', kind: 'page', rel: 'mine', title: 'Informe',
      openUrl: 'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW', audience: 'owner', sortTime: Date.parse('2026-11-19T22:44:00Z'), external: false,
      typeTitle: null, viewCount: 3, hasThumbnail: false,
    }]);
    expect(JSON.stringify(page)).not.toContain('SECRET');
    expect(page.nextPageToken).toBe('next');
  });

  it('toArtifactPage_softDeletedOrUnknownKind_areDropped', () => {
    // Act
    const page = toArtifactPage(MINE, 'mine', { artifacts: [row({ soft_deleted: true }), row({ kind: 'canvas' }), row({ id: 'b', kind: 'document' })] });

    // Assert
    expect(page.items.map((item) => item.id)).toEqual(['b']);
  });

  it('toArtifactPage_unsafeIdOrMissingId_isDropped', () => {
    // Act
    const page = toArtifactPage(MINE, 'mine', { artifacts: [row({ id: 'evil.example.com/x' }), row({ id: undefined }), null] });

    // Assert
    expect(page.items).toEqual([]);
  });

  it('toArtifactPage_openUrlOfOtherHost_becomesEmpty', () => {
    // Act
    const page = toArtifactPage(MINE, 'mine', { artifacts: [row({ open_url: 'https://claude.ai.evil.com/a' }), row({ id: 'c', open_url: 'javascript:alert(1)' })] });

    // Assert
    expect(page.items.map((item) => item.openUrl)).toEqual(['', '']);
  });

  it('toArtifactPage_outsideOrganization_isExternal', () => {
    // Act
    const page = toArtifactPage(MINE, 'shared', { artifacts: [row({ outside_organization: true })] });

    // Assert
    expect(page.items[0]).toMatchObject({ rel: 'shared', external: true });
  });

  it('toArtifactPage_badDatesAndMissingOptionals_degradeToNullAndEmpty', () => {
    // Act
    const page = toArtifactPage(MINE, 'shared', { artifacts: [{ id: 'd', kind: 'page', sort_time: 'ayer', title: 42 }] });

    // Assert
    expect(page.items[0]).toMatchObject({ title: '', audience: '', openUrl: '', sortTime: null });
  });

  it('toArtifactPage_nullListAndNoToken_isEmptyWithoutNext', () => {
    // Act
    const page = toArtifactPage(MINE, 'mine', { artifacts: null, next_page_token: '' });

    // Assert
    expect(page).toEqual({ accountId: MINE, rel: 'mine', items: [], nextPageToken: null });
  });

  it('toArtifactPage_notAnObject_throwsWithAccount', () => {
    // Act + Assert
    expect(() => toArtifactPage(MINE, 'mine', 'html')).toThrow(/\.claude/);
  });
});

const ID = '477497ff-1111-2222-3333-444455556666';
const THUMB = `https://${ID}.frame.claudeusercontent.com/_f/1790-38/_thumb.img?__frame_t=SECRET`;
const THUMB_DARK = `https://${ID}.frame.claudeusercontent.com/_f/1790-38/_thumb_dark.img?__frame_t=SECRET2`;

describe('toArtifactSummary', () => {
  it('toArtifactSummary_rowWithTypeTitle_keepsIt', () => {
    // Act
    const summary = toArtifactSummary(MINE, 'mine', row({ type_title: 'Design' }));

    // Assert
    expect(summary?.typeTitle).toBe('Design');
  });

  it('toArtifactSummary_typeTitleTooLong_null', () => {
    // Act
    const summary = toArtifactSummary(MINE, 'mine', row({ type_title: 'x'.repeat(41) }));

    // Assert
    expect(summary).not.toBeNull();
    expect(summary?.typeTitle).toBeNull();
  });

  it.each([-1, 2.5, '7', Number.NaN])('toArtifactSummary_viewCountNegativeOrFloat_null (%s)', (viewCount) => {
    // Act
    const summary = toArtifactSummary(MINE, 'mine', row({ view_count: viewCount }));

    // Assert
    expect(summary?.viewCount).toBeNull();
  });

  it('toArtifactSummary_viewCountZeroOrMissing_zeroOrNull', () => {
    // Act + Assert
    expect(toArtifactSummary(MINE, 'mine', row({ view_count: 0 }))?.viewCount).toBe(0);
    expect(toArtifactSummary(MINE, 'mine', row({ view_count: undefined }))?.viewCount).toBeNull();
  });

  it('toArtifactSummary_withThumbnail_flagTrueAndNoTokenInSummary', () => {
    // Act
    const summary = toArtifactSummary(MINE, 'mine', row({ thumbnail_url: THUMB, thumbnail_dark_url: THUMB_DARK, thumbnail_version: '1790-38' }));

    // Assert
    expect(summary?.hasThumbnail).toBe(true);
    expect(JSON.stringify(summary)).not.toContain('__frame_t');
    expect(JSON.stringify(summary)).not.toContain('SECRET');
  });
});

describe('toThumbnailRef', () => {
  it('toThumbnailRef_validUrls_keepsThemAndVersion', () => {
    // Act
    const ref = toThumbnailRef(ID, { thumbnail_url: THUMB, thumbnail_dark_url: THUMB_DARK, thumbnail_version: '1790-38' });

    // Assert
    expect(ref).toEqual({ url: THUMB, darkUrl: THUMB_DARK, version: '1790-38' });
  });

  it('toThumbnailRef_otherHost_null', () => {
    // Act + Assert
    expect(toThumbnailRef(ID, { thumbnail_url: 'https://evil.example.com/_f/1/_thumb.img?__frame_t=x' })).toBeNull();
    expect(toThumbnailRef(ID, { thumbnail_url: `https://${ID}.frame.claudeusercontent.com.evil.com/_f/1/_thumb.img` })).toBeNull();
    expect(toThumbnailRef(ID, { thumbnail_url: 'https://other.frame.claudeusercontent.com/_f/1/_thumb.img' })).toBeNull();
  });

  it('toThumbnailRef_httpScheme_null', () => {
    // Act
    const ref = toThumbnailRef(ID, { thumbnail_url: THUMB.replace('https:', 'http:') });

    // Assert
    expect(ref).toBeNull();
  });

  it('toThumbnailRef_pathOutsideFrameFolder_null', () => {
    // Act
    const ref = toThumbnailRef(ID, { thumbnail_url: `https://${ID}.frame.claudeusercontent.com/otra/_thumb.img` });

    // Assert
    expect(ref).toBeNull();
  });

  it('toThumbnailRef_noUrlOrNotAString_null', () => {
    // Act + Assert
    expect(toThumbnailRef(ID, {})).toBeNull();
    expect(toThumbnailRef(ID, { thumbnail_url: null })).toBeNull();
    expect(toThumbnailRef(ID, { thumbnail_url: 'no es url' })).toBeNull();
  });

  it('toThumbnailRef_darkInvalid_keepsLightOnly', () => {
    // Act
    const ref = toThumbnailRef(ID, { thumbnail_url: THUMB, thumbnail_dark_url: 'https://evil.example.com/x' });

    // Assert
    expect(ref).toEqual({ url: THUMB, darkUrl: null, version: null });
  });
});

describe('findArtifactByUrl', () => {
  const page = toArtifactPage(MINE, 'mine', { artifacts: [row(), row({ id: 'f24ac738-153b-4e4a-a5b0-8db33bdcd511', open_url: 'https://claude.ai/artifact/7KBfSjkZSF584Uv7YhFiKh', audience: 'org' })] });

  it.each([
    'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW',
    'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW/',
    'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW?x=1#y',
  ])('findArtifactByUrl_openUrlNormalized_matches (%s)', (url) => {
    expect(findArtifactByUrl(page.items, url)?.audience).toBe('owner');
  });

  it('findArtifactByUrl_oldCodeFormByUuid_matchesTheId', () => {
    expect(findArtifactByUrl(page.items, 'https://claude.ai/code/artifact/f24ac738-153b-4e4a-a5b0-8db33bdcd511')?.audience).toBe('org');
  });

  it('findArtifactByUrl_otherArtifactOrCaseChange_isNull', () => {
    expect(findArtifactByUrl(page.items, 'https://claude.ai/artifact/SYDrAVix5qpsw3DSxj81ko')).toBeNull();
    expect(findArtifactByUrl(page.items, 'https://claude.ai/artifact/apbg3jewj2xsmouq4ufmkw')).toBeNull();
  });

  it('findArtifactByUrl_emptyListOrUrl_isNull', () => {
    expect(findArtifactByUrl([], 'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW')).toBeNull();
    expect(findArtifactByUrl(page.items, '')).toBeNull();
  });

  it('normalizeArtifactUrl_unparseable_isTrimmed', () => {
    expect(normalizeArtifactUrl('  no es url ')).toBe('no es url');
  });
});

describe('artifactAccountIds', () => {
  it('artifactAccountIds_onlyClaudeSubscriptionsWithSession', () => {
    // Arrange
    const accounts = [
      account({ configDir: 'sub' }),
      account({ configDir: 'expired', loginStatus: 'expired' }),
      account({ configDir: 'api', authKind: 'api-key' }),
      account({ configDir: 'out', loginStatus: 'logged_out' }),
      account({ configDir: 'codex', providerId: 'codex' }),
    ];

    // Act
    const ids = artifactAccountIds(accounts);

    // Assert
    expect(ids).toEqual(['sub', 'expired']);
  });

  it('artifactAccountIds_empty_isEmpty', () => {
    expect(artifactAccountIds([])).toEqual([]);
  });
});

describe('ArtifactsService', () => {
  function serviceWith(getJson: (accountId: string, path: string) => Promise<unknown>, clock = { now: 1_000 }): ArtifactsService {
    return new ArtifactsService({ client: { getJson: vi.fn(getJson) }, now: () => clock.now });
  }

  it('page_withinTtl_servesCacheWithoutFetching', async () => {
    // Arrange
    const getJson = vi.fn(async () => ({ artifacts: [row()] }));
    const clock = { now: 1_000 };
    const service = serviceWith(getJson, clock);
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });
    clock.now += ARTIFACT_LIST_TTL_MS - 1;

    // Act
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Assert
    expect(getJson).toHaveBeenCalledTimes(1);
  });

  it('page_afterTtl_refetches', async () => {
    // Arrange
    const getJson = vi.fn(async () => ({ artifacts: [] }));
    const clock = { now: 1_000 };
    const service = serviceWith(getJson, clock);
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });
    clock.now += ARTIFACT_LIST_TTL_MS;

    // Act
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Assert
    expect(getJson).toHaveBeenCalledTimes(2);
  });

  it('page_refresh_skipsCacheAndReplacesIt', async () => {
    // Arrange
    const getJson = vi.fn().mockResolvedValueOnce({ artifacts: [] }).mockResolvedValueOnce({ artifacts: [row()] });
    const service = serviceWith(getJson);
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Act
    await service.page(MINE, 'mine', { pageToken: null, refresh: true });
    const cached = await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Assert
    expect(getJson).toHaveBeenCalledTimes(2);
    expect(cached.items).toHaveLength(1);
  });

  it('page_cacheIsPerAccountAndRel', async () => {
    // Arrange
    const getJson = vi.fn(async () => ({ artifacts: [] }));
    const service = serviceWith(getJson);

    // Act
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });
    await service.page(MINE, 'shared', { pageToken: null, refresh: false });
    await service.page(OTHER, 'mine', { pageToken: null, refresh: false });

    // Assert
    expect(getJson).toHaveBeenCalledTimes(3);
  });

  it('page_withToken_neverUsesCache', async () => {
    // Arrange
    const getJson = vi.fn(async () => ({ artifacts: [] }));
    const service = serviceWith(getJson);

    // Act
    await service.page(MINE, 'mine', { pageToken: 'p2', refresh: false });
    await service.page(MINE, 'mine', { pageToken: 'p2', refresh: false });

    // Assert
    expect(getJson).toHaveBeenCalledTimes(2);
    expect((getJson.mock.calls as unknown[][])[0]![1]).toContain('page_token=p2');
  });

  it('page_emptyAccount_throws', async () => {
    await expect(serviceWith(async () => ({})).page(' ', 'mine', { pageToken: null, refresh: false })).rejects.toThrow(/Cuenta vacia/);
  });

  it('listAll_oneAccountFails_othersStillListed', async () => {
    // Arrange
    const expired = new UserFacingError(localized('errors.artifacts.sessionExpired', { account: OTHER }));
    const service = serviceWith(async (accountId) => {
      if (accountId === OTHER) throw expired;
      return { artifacts: [row()] };
    });

    // Act
    const result = await service.listAll([MINE, OTHER], false);

    // Assert
    expect(result[0]).toMatchObject({ accountId: MINE, mine: { ok: true }, shared: { ok: true } });
    expect(result[1]).toMatchObject({ accountId: OTHER, mine: { ok: false, error: expired.localized }, shared: { ok: false } });
  });

  it('listAll_foreignError_travelsAsText', async () => {
    // Arrange
    const service = serviceWith(async () => {
      throw new Error('ECONNRESET');
    });

    // Act
    const [entry] = await service.listAll([MINE], false);

    // Assert
    expect(entry!.mine).toEqual({ ok: false, error: { key: 'events.detailOnly', values: { detail: 'ECONNRESET' } } });
  });

  it('visibilityOf_publishedArtifact_returnsAudienceAndWhereToChangeIt', async () => {
    // Arrange
    const getJson = vi.fn(async () => ({ artifacts: [row({ owner_account: 'acct-SECRET' })] }));
    const service = serviceWith(getJson);

    // Act
    const visibility = await service.visibilityOf(MINE, 'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW');

    // Assert
    expect(visibility).toEqual({ audience: 'owner', openUrl: 'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW' });
    expect((getJson.mock.calls as unknown[][])[0]![1]).toContain('rel=mine');
  });

  it('visibilityOf_usesTheListCache', async () => {
    // Arrange
    const getJson = vi.fn(async () => ({ artifacts: [row()] }));
    const service = serviceWith(getJson);
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Act
    await service.visibilityOf(MINE, 'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW');

    // Assert
    expect(getJson).toHaveBeenCalledTimes(1);
  });

  it('visibilityOf_notInList_isNull', async () => {
    expect(await serviceWith(async () => ({ artifacts: [] })).visibilityOf(MINE, 'https://claude.ai/artifact/x')).toBeNull();
  });

  it('visibilityOf_listFails_rejects', async () => {
    await expect(serviceWith(async () => { throw new Error('503'); }).visibilityOf(MINE, 'https://claude.ai/artifact/x')).rejects.toThrow('503');
  });

  it('thumbnailRef_afterPage_returnsRef', async () => {
    // Arrange
    const service = serviceWith(async () => ({ artifacts: [row({ thumbnail_url: THUMB, thumbnail_version: '1790-38' })] }));
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Act
    const ref = service.thumbnailRef(MINE, ID);

    // Assert
    expect(ref).toEqual({ url: THUMB, darkUrl: null, version: '1790-38' });
  });

  it('thumbnailRef_beforeAnyPageOrOtherAccount_null', async () => {
    // Arrange
    const service = serviceWith(async () => ({ artifacts: [row({ thumbnail_url: THUMB })] }));

    // Act
    const before = service.thumbnailRef(MINE, ID);
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Assert
    expect(before).toBeNull();
    expect(service.thumbnailRef(OTHER, ID)).toBeNull();
  });

  it('thumbnailRef_refreshedWithoutThumbnail_forgetsTheOldRef', async () => {
    // Arrange
    const getJson = vi.fn().mockResolvedValueOnce({ artifacts: [row({ thumbnail_url: THUMB })] }).mockResolvedValueOnce({ artifacts: [row()] });
    const service = serviceWith(getJson);
    await service.page(MINE, 'mine', { pageToken: null, refresh: false });

    // Act
    await service.page(MINE, 'mine', { pageToken: null, refresh: true });

    // Assert
    expect(service.thumbnailRef(MINE, ID)).toBeNull();
  });

  it('listAll_noAccounts_isEmpty', async () => {
    expect(await serviceWith(async () => ({})).listAll([], false)).toEqual([]);
  });
});
