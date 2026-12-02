import { describe, expect, it, vi } from 'vitest';
import { artifactThumbnail, artifactVisibility, listArtifacts, moreArtifacts, openArtifactInViewer, requireArtifactAccount, webLogin, webLogout, type ArtifactsIpcDeps } from './artifactsIpc';

const ACCOUNT = '/home/u/.claude';
const ARTIFACT_URL = 'https://claude.ai/artifact/ApBG3JewJ2xSMoUq4UFmkW';

function deps(overrides: Partial<ArtifactsIpcDeps> = {}): ArtifactsIpcDeps {
  return {
    handle: vi.fn(),
    service: {
      page: vi.fn(async () => ({ accountId: ACCOUNT, rel: 'mine' as const, items: [], nextPageToken: null })),
      listAll: vi.fn(async () => []),
      visibilityOf: vi.fn(async () => ({ audience: 'owner', openUrl: 'https://claude.ai/artifact/x' })),
    },
    viewer: { open: vi.fn(async () => ({ webSession: true })), login: vi.fn(async () => undefined), logout: vi.fn(async () => undefined) },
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

  it('openArtifactInViewer_valid_opensItWithTheRealUrl', async () => {
    // Arrange
    const d = deps();

    // Act
    const result = await openArtifactInViewer(d, { accountId: ACCOUNT, url: ARTIFACT_URL, skipSessionCheck: false });

    // Assert
    expect(result).toEqual({ webSession: true });
    expect(d.viewer.open).toHaveBeenCalledWith(ACCOUNT, ARTIFACT_URL, false);
  });

  it('openArtifactInViewer_fileUrl_throws', () => {
    expect(() => openArtifactInViewer(deps(), { accountId: ACCOUNT, url: 'file:///C:/cache/index.html', skipSessionCheck: false })).toThrow(/file:\/\/\/C:/);
  });

  it('openArtifactInViewer_otherHost_throws', () => {
    expect(() => openArtifactInViewer(deps(), { accountId: ACCOUNT, url: 'https://claude.ai.evil.com/artifact/x', skipSessionCheck: false })).toThrow(/evil\.com/);
  });

  it('openArtifactInViewer_missingSkipSessionCheck_throws', () => {
    expect(() => openArtifactInViewer(deps(), { accountId: ACCOUNT, url: ARTIFACT_URL })).toThrow(/inválida/);
  });

  it('openArtifactInViewer_unknownAccountOrExtraKey_throws', () => {
    expect(() => openArtifactInViewer(deps(), { accountId: '/etc', url: ARTIFACT_URL, skipSessionCheck: false })).toThrow(/\/etc/);
    expect(() => openArtifactInViewer(deps(), { accountId: ACCOUNT, url: ARTIFACT_URL, skipSessionCheck: false, id: 'x' })).toThrow(/inválida/);
  });

  it('webLogin_valid_asksTheViewerToLogInAndContinueToTheUrl', async () => {
    // Arrange
    const d = deps();

    // Act
    await webLogin(d, { accountId: ACCOUNT, url: ARTIFACT_URL });

    // Assert
    expect(d.viewer.login).toHaveBeenCalledWith(ACCOUNT, ARTIFACT_URL);
  });

  it('webLogin_unknownAccount_throws', () => {
    expect(() => webLogin(deps(), { accountId: '/etc', url: ARTIFACT_URL })).toThrow(/\/etc/);
  });

  it('webLogin_otherHostUrl_throws', () => {
    expect(() => webLogin(deps(), { accountId: ACCOUNT, url: 'https://evil.example/artifact/x' })).toThrow(/evil\.example/);
  });

  it('webLogout_valid_asksTheViewerToLogOut', async () => {
    // Arrange
    const d = deps();

    // Act
    await webLogout(d, { accountId: ACCOUNT });

    // Assert
    expect(d.viewer.logout).toHaveBeenCalledWith(ACCOUNT);
  });

  it('webLogout_unknownAccount_throws', () => {
    expect(() => webLogout(deps(), { accountId: '/etc' })).toThrow(/\/etc/);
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
