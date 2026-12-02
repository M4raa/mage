import { describe, expect, it, vi } from 'vitest';
import { ARTIFACT_VIEWER_SESSION_ID } from '@shared/artifactLibrary';
import type { BrowserHandle } from '../browser/browserRegistry';
import { ArtifactViewer, CLAUDE_LOGIN_URL, type ArtifactViewerDeps, type WebSession } from './artifactViewer';

const ACCOUNT_A = '/home/u/.claude-a';
const ACCOUNT_B = '/home/u/.claude-b';
const URL_1 = 'https://claude.ai/artifact/vgCreadoA';
const URL_2 = 'https://claude.ai/artifact/vgCreadoB';

// Fakes nuevos en cada test: sin estado compartido.
function createSessionFake(hasSession = true) {
  let listener: ((present: boolean) => void) | undefined;
  const off = vi.fn(() => {
    listener = undefined;
  });
  const session = {
    hasSession: vi.fn(async () => hasSession),
    onSessionChange: vi.fn((callback: (present: boolean) => void) => {
      listener = callback;
      return off;
    }),
    forget: vi.fn(async () => undefined),
  };
  return { session: session satisfies WebSession, off, emit: (present: boolean): void => listener?.(present) };
}

function setup(sessionByAccount: Record<string, ReturnType<typeof createSessionFake>> = {}) {
  const events: string[] = [];
  const sessions = new Map<string, ReturnType<typeof createSessionFake>>();
  const sessionFake = (accountDir: string): ReturnType<typeof createSessionFake> => {
    const found = sessionByAccount[accountDir] ?? sessions.get(accountDir) ?? createSessionFake();
    sessions.set(accountDir, found);
    return found;
  };
  const handle = {
    navigate: vi.fn(async (url: string) => {
      events.push(`navigate ${url}`);
      return url;
    }),
  } as unknown as BrowserHandle;
  const registry = {
    open: vi.fn(() => {
      events.push('open');
      return handle;
    }),
    close: vi.fn(async () => {
      events.push('close');
      viewer.forget(); // lo que hace `onClosed` del registro
      return true;
    }),
  };
  const deps: ArtifactViewerDeps = {
    registry: () => registry,
    createBrowser: vi.fn(() => handle),
    sessionOf: (accountDir) => sessionFake(accountDir).session,
    closeWindowsOf: vi.fn(() => 0),
    log: vi.fn(),
  };
  const viewer: ArtifactViewer = new ArtifactViewer(deps);
  return { viewer, deps, registry, handle, events, sessionFake };
}

describe('ArtifactViewer.open', () => {
  it('open_withSession_navigatesToRealUrl', async () => {
    // Arrange
    const { viewer, registry, handle } = setup();

    // Act
    const result = await viewer.open(ACCOUNT_A, URL_1, false);

    // Assert
    expect(result).toEqual({ webSession: true });
    expect(registry.open).toHaveBeenCalledWith(ARTIFACT_VIEWER_SESSION_ID);
    expect(handle.navigate).toHaveBeenCalledWith(URL_1);
    expect(viewer.isOpen()).toBe(true);
  });

  it('open_withoutSession_doesNotNavigateAndReportsFalse', async () => {
    // Arrange
    const { viewer, registry, handle } = setup({ [ACCOUNT_A]: createSessionFake(false) });

    // Act
    const result = await viewer.open(ACCOUNT_A, URL_1, false);

    // Assert
    expect(result).toEqual({ webSession: false });
    expect(registry.open).not.toHaveBeenCalled();
    expect(handle.navigate).not.toHaveBeenCalled();
    expect(viewer.isOpen()).toBe(false);
  });

  it('open_withoutSessionAndAnotherAccountOpen_closesTheStaleView', async () => {
    // Arrange: había un artifact de la cuenta A abierto
    const { viewer, registry } = setup({ [ACCOUNT_B]: createSessionFake(false) });
    await viewer.open(ACCOUNT_A, URL_1, false);

    // Act
    await viewer.open(ACCOUNT_B, URL_2, false);

    // Assert: no queda la vista de A tapada por el panel de «inicia sesión» de B
    expect(registry.close).toHaveBeenCalledTimes(1);
    expect(viewer.isOpen()).toBe(false);
  });

  it('open_withoutSessionSkipCheck_navigates', async () => {
    // Arrange
    const { viewer, handle } = setup({ [ACCOUNT_A]: createSessionFake(false) });

    // Act
    const result = await viewer.open(ACCOUNT_A, URL_1, true);

    // Assert: se informa de lo que había, pero se navega igual
    expect(result).toEqual({ webSession: false });
    expect(handle.navigate).toHaveBeenCalledWith(URL_1);
  });

  it('open_otherAccount_closesPreviousEntryFirst', async () => {
    // Arrange
    const { viewer, events } = setup();
    await viewer.open(ACCOUNT_A, URL_1, false);

    // Act
    await viewer.open(ACCOUNT_B, URL_2, false);

    // Assert
    expect(events).toEqual(['open', `navigate ${URL_1}`, 'close', 'open', `navigate ${URL_2}`]);
  });

  it('open_sameAccountTwice_reusesTheEntry', async () => {
    // Arrange
    const { viewer, registry } = setup();
    await viewer.open(ACCOUNT_A, URL_1, false);

    // Act
    await viewer.open(ACCOUNT_A, URL_2, false);

    // Assert
    expect(registry.close).not.toHaveBeenCalled();
  });

  it('open_twoQuickOpens_lastWins', async () => {
    // Arrange: la comprobación de sesión de la primera tarda más que la de la segunda
    let releaseFirst: () => void = () => undefined;
    const slow = createSessionFake();
    slow.session.hasSession.mockImplementation(
      () => new Promise<boolean>((resolve) => { releaseFirst = () => resolve(true); }),
    );
    const { viewer, handle } = setup({ [ACCOUNT_A]: slow });

    // Act
    const first = viewer.open(ACCOUNT_A, URL_1, false);
    await viewer.open(ACCOUNT_B, URL_2, false);
    releaseFirst();
    await first;

    // Assert
    expect(handle.navigate).toHaveBeenCalledTimes(1);
    expect(handle.navigate).toHaveBeenCalledWith(URL_2);
  });

  it('open_navigateFails_propagatesTheError', async () => {
    // Arrange
    const { viewer, handle } = setup();
    (handle.navigate as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('ERR_NAME_NOT_RESOLVED'));

    // Act + Assert
    await expect(viewer.open(ACCOUNT_A, URL_1, false)).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  });
});

describe('ArtifactViewer.login', () => {
  it('login_navigatesToClaudeLogin_thenContinuesOnSessionCookie', async () => {
    // Arrange
    const fake = createSessionFake(false);
    const { viewer, handle } = setup({ [ACCOUNT_A]: fake });

    // Act
    await viewer.login(ACCOUNT_A, URL_1);
    fake.emit(true);

    // Assert: primero el inicio de sesión; al aparecer la cookie, el artifact; y la escucha era de un solo uso
    expect((handle.navigate as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0])).toEqual([CLAUDE_LOGIN_URL, URL_1]);
    expect(fake.off).toHaveBeenCalledTimes(1);
  });

  it('login_cookieRemoved_doesNotContinue', async () => {
    // Arrange
    const fake = createSessionFake(false);
    const { viewer, handle } = setup({ [ACCOUNT_A]: fake });
    await viewer.login(ACCOUNT_A, URL_1);

    // Act
    fake.emit(false);

    // Assert
    expect(handle.navigate).toHaveBeenCalledTimes(1);
    expect(fake.off).not.toHaveBeenCalled();
  });

  it('login_thenOpenOther_dropsPendingContinuation', async () => {
    // Arrange
    const fake = createSessionFake(false);
    const { viewer, handle } = setup({ [ACCOUNT_A]: fake });
    await viewer.login(ACCOUNT_A, URL_1);

    // Act
    await viewer.open(ACCOUNT_B, URL_2, false);
    fake.emit(true);

    // Assert: la cookie de A ya no lleva a nada
    expect(fake.off).toHaveBeenCalled();
    expect(handle.navigate).not.toHaveBeenCalledWith(URL_1);
  });

  it('login_continuationNavigateFails_logsWithoutThrowing', async () => {
    // Arrange
    const fake = createSessionFake(false);
    const { viewer, handle, deps } = setup({ [ACCOUNT_A]: fake });
    await viewer.login(ACCOUNT_A, URL_1);
    (handle.navigate as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('ERR_ABORTED'));

    // Act
    fake.emit(true);
    await vi.waitFor(() => expect(deps.log).toHaveBeenCalled());

    // Assert
    expect(deps.log).toHaveBeenCalledWith(expect.stringContaining('artifact'), 'ERR_ABORTED');
  });

  it('login_loginPageFails_dropsTheContinuationAndPropagates', async () => {
    // Arrange
    const fake = createSessionFake(false);
    const { viewer, handle } = setup({ [ACCOUNT_A]: fake });
    (handle.navigate as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new Error('ERR_INTERNET_DISCONNECTED'));

    // Act + Assert
    await expect(viewer.login(ACCOUNT_A, URL_1)).rejects.toThrow('ERR_INTERNET_DISCONNECTED');
    expect(fake.off).toHaveBeenCalledTimes(1);
  });
});

describe('ArtifactViewer.logout', () => {
  it('logout_sameAccount_closesEntryAndForgets', async () => {
    // Arrange
    const fake = createSessionFake();
    const { viewer, deps, events } = setup({ [ACCOUNT_A]: fake });
    await viewer.open(ACCOUNT_A, URL_1, false);
    events.length = 0;

    // Act
    await viewer.logout(ACCOUNT_A);

    // Assert
    expect(events).toEqual(['close']);
    expect(deps.closeWindowsOf).toHaveBeenCalledWith(ACCOUNT_A);
    expect(fake.session.forget).toHaveBeenCalledTimes(1);
    expect(viewer.isOpen()).toBe(false);
  });

  it('logout_otherAccount_keepsEntry', async () => {
    // Arrange
    const other = createSessionFake();
    const { viewer, registry } = setup({ [ACCOUNT_B]: other });
    await viewer.open(ACCOUNT_A, URL_1, false);

    // Act
    await viewer.logout(ACCOUNT_B);

    // Assert
    expect(registry.close).not.toHaveBeenCalled();
    expect(viewer.isOpen()).toBe(true);
    expect(other.session.forget).toHaveBeenCalledTimes(1);
  });

  it('logout_whileLoggingIn_dropsTheContinuation', async () => {
    // Arrange
    const fake = createSessionFake(false);
    const { viewer, handle } = setup({ [ACCOUNT_A]: fake });
    await viewer.login(ACCOUNT_A, URL_1);

    // Act
    await viewer.logout(ACCOUNT_A);
    fake.emit(true);

    // Assert
    expect(handle.navigate).toHaveBeenCalledTimes(1);
  });

  it('logout_forgetFails_propagates', async () => {
    // Arrange
    const fake = createSessionFake();
    fake.session.forget.mockRejectedValueOnce(new Error('disco lleno'));
    const { viewer } = setup({ [ACCOUNT_A]: fake });

    // Act + Assert
    await expect(viewer.logout(ACCOUNT_A)).rejects.toThrow('disco lleno');
  });
});

describe('ArtifactViewer.createBrowser', () => {
  it('createBrowser_afterOpen_usesTheOpenAccount', async () => {
    // Arrange
    const { viewer, deps } = setup();
    await viewer.open(ACCOUNT_A, URL_1, false);

    // Act
    viewer.createBrowser('instance-1');

    // Assert
    expect(deps.createBrowser).toHaveBeenCalledWith('instance-1', ACCOUNT_A);
  });

  it('createBrowser_withoutOpenAccount_throws', () => {
    expect(() => setup().viewer.createBrowser('instance-1')).toThrow(/instance-1/);
  });

  it('forget_afterOpen_isClosed', async () => {
    // Arrange
    const { viewer } = setup();
    await viewer.open(ACCOUNT_A, URL_1, false);

    // Act
    viewer.forget();

    // Assert
    expect(viewer.isOpen()).toBe(false);
  });
});
