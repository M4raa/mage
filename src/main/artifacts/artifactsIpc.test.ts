import { describe, expect, it, vi } from 'vitest';
import { artifactThumbnail, artifactVisibility, listArtifacts, moreArtifacts, openArtifactInViewer, requireArtifactAccount, type ArtifactsIpcDeps } from './artifactsIpc';

const ACCOUNT = '/home/u/.claude';

function deps(overrides: Partial<ArtifactsIpcDeps> = {}): ArtifactsIpcDeps {
  return {
    handle: vi.fn(),
    service: {
      page: vi.fn(async () => ({ accountId: ACCOUNT, rel: 'mine' as const, items: [], nextPageToken: null })),
      listAll: vi.fn(async () => []),
      visibilityOf: vi.fn(async () => ({ audience: 'owner', openUrl: 'https://claude.ai/artifact/x' })),
    },
    viewer: { open: vi.fn(async () => ({ title: 't' })) },
    thumbnails: { get: vi.fn(async () => ({ dataUrl: 'data:image/png;base64,AA==' })) },
    accountIds: () => [ACCOUNT],
    ...overrides,
  };
}

describe('artifactsIpc', () => {
  it('listArtifacts_valid_listsTheCurrentAccounts', async () => {
    // Arrange
    const d = deps();

    // Act
    await listArtifacts(d, { refresh: true });

    // Assert
    expect(d.service.listAll).toHaveBeenCalledWith([ACCOUNT], true);
  });

  it('listArtifacts_extraField_throwsWithValue', () => {
    expect(() => listArtifacts(deps(), { refresh: false, accountId: 'x' })).toThrow(/inválida.*accountId/);
  });

  it('moreArtifacts_valid_asksThatPageWithoutCache', async () => {
    // Arrange
    const d = deps();

    // Act
    await moreArtifacts(d, { accountId: ACCOUNT, rel: 'shared', pageToken: 'p2' });

    // Assert
    expect(d.service.page).toHaveBeenCalledWith(ACCOUNT, 'shared', { pageToken: 'p2', refresh: false });
  });

  it('moreArtifacts_accountWithoutList_throws', () => {
    expect(() => moreArtifacts(deps(), { accountId: '/etc', rel: 'mine', pageToken: 'p2' })).toThrow(/\/etc/);
  });

  it('moreArtifacts_badRelOrEmptyToken_throws', () => {
    expect(() => moreArtifacts(deps(), { accountId: ACCOUNT, rel: 'all', pageToken: 'p2' })).toThrow(/inválida/);
    expect(() => moreArtifacts(deps(), { accountId: ACCOUNT, rel: 'mine', pageToken: '' })).toThrow(/inválida/);
  });

  it('openArtifactInViewer_valid_opensIt', async () => {
    // Arrange
    const d = deps();

    // Act
    await openArtifactInViewer(d, { accountId: ACCOUNT, id: '477497ff-1111' });

    // Assert
    expect(d.viewer.open).toHaveBeenCalledWith(ACCOUNT, '477497ff-1111');
  });

  it('openArtifactInViewer_unsafeIdOrUnknownAccount_throws', () => {
    expect(() => openArtifactInViewer(deps(), { accountId: ACCOUNT, id: 'evil.com/x' })).toThrow(/inválida/);
    expect(() => openArtifactInViewer(deps(), { accountId: '/etc', id: 'abc' })).toThrow(/\/etc/);
  });

  it('artifactVisibility_listedAccount_asksTheService', async () => {
    // Arrange
    const d = deps();

    // Act
    const visibility = await artifactVisibility(d, { accountId: ACCOUNT, url: 'https://claude.ai/artifact/x' });

    // Assert
    expect(visibility).toEqual({ audience: 'owner', openUrl: 'https://claude.ai/artifact/x' });
  });

  it('artifactVisibility_accountWithoutList_isNullWithoutAsking', async () => {
    // Arrange
    const d = deps();

    // Act
    const visibility = await artifactVisibility(d, { accountId: '/home/u/.claude-api', url: 'https://claude.ai/artifact/x' });

    // Assert
    expect(visibility).toBeNull();
    expect(d.service.visibilityOf).not.toHaveBeenCalled();
  });

  it('artifactVisibility_badParams_rejects', async () => {
    await expect(artifactVisibility(deps(), { accountId: ACCOUNT })).rejects.toThrow(/inválida/);
  });

  it('artifactThumbnail_valid_asksTheThumbnailsWithTheTheme', async () => {
    // Arrange
    const d = deps();

    // Act
    const result = await artifactThumbnail(d, { accountId: ACCOUNT, id: 'ApBG3JewJ2xSMoUq4UFmkW', dark: true });

    // Assert
    expect(result).toEqual({ dataUrl: 'data:image/png;base64,AA==' });
    expect(d.thumbnails.get).toHaveBeenCalledWith(ACCOUNT, 'ApBG3JewJ2xSMoUq4UFmkW', true);
  });

  it('artifactThumbnail_unknownAccount_throws', () => {
    expect(() => artifactThumbnail(deps(), { accountId: '/etc', id: 'abc', dark: false })).toThrow(/\/etc/);
  });

  it('artifactThumbnail_extraKey_throws', () => {
    expect(() => artifactThumbnail(deps(), { accountId: ACCOUNT, id: 'abc', dark: false, url: 'https://evil.com/x' })).toThrow(/inválida.*url/);
  });

  it('artifactThumbnail_badId_throws', () => {
    expect(() => artifactThumbnail(deps(), { accountId: ACCOUNT, id: 'evil.com/x', dark: false })).toThrow(/inválida/);
    expect(() => artifactThumbnail(deps(), { accountId: ACCOUNT, id: 'abc' })).toThrow(/inválida/);
  });

  it('requireArtifactAccount_known_returnsIt', () => {
    expect(requireArtifactAccount(deps(), ACCOUNT)).toBe(ACCOUNT);
  });
});
