import { join } from 'node:path';
import type { Session, WebContents } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import {
  claudeWebDownloadAllowed,
  claudeWebNavigationAllowed,
  claudeWebPartitionDir,
  claudeWebPermissionAllowed,
  claudeWebPopupAction,
  forgetClaudeWebPartition,
  forgetClaudeWebSession,
  hardenClaudeWebContents,
  hardenClaudeWebSession,
  hasClaudeWebSession,
  onClaudeWebSessionChange,
  CLAUDE_WEB_SESSION_COOKIE,
} from './claudeWeb';

describe('claudeWebNavigationAllowed', () => {
  it.each(['https://claude.ai/artifact/abc', 'https://login.empresa.example/sso?x=1', 'https://accounts.google.com/o/oauth2'])(
    'claudeWebNavigationAllowed_httpsAnyHost_true (%s)',
    (url) => {
      expect(claudeWebNavigationAllowed(url)).toBe(true);
    },
  );

  it('claudeWebNavigationAllowed_http_false', () => {
    expect(claudeWebNavigationAllowed('http://claude.ai/')).toBe(false);
  });

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'data:text/html,hola', 'chrome://gpu', 'about:blank', 'blob:https://claude.ai/x'])(
    'claudeWebNavigationAllowed_fileOrJavascriptOrData_false (%s)',
    (url) => {
      expect(claudeWebNavigationAllowed(url)).toBe(false);
    },
  );

  it.each(['', '   ', 'no es una url'])('claudeWebNavigationAllowed_unparseable_false (%j)', (url) => {
    expect(claudeWebNavigationAllowed(url)).toBe(false);
  });
});

describe('claudeWebPopupAction', () => {
  it.each(['https://accounts.google.com/o/oauth2/auth', 'https://appleid.apple.com/auth/authorize'])(
    'claudeWebPopupAction_googleAccounts_child (%s)',
    (url) => {
      expect(claudeWebPopupAction(url)).toBe('child');
    },
  );

  it.each(['https://claude.ai/login', 'https://www.claude.ai/x', 'https://auth.anthropic.com/y', 'https://anthropic.com/'])(
    'claudeWebPopupAction_claudeSubdomain_child (%s)',
    (url) => {
      expect(claudeWebPopupAction(url)).toBe('child');
    },
  );

  it.each(['https://claude.ai.evil.com/login', 'https://evilclaude.ai/', 'https://claude.ai@evil.com/', 'https://notanthropic.com/'])(
    'claudeWebPopupAction_lookalikeClaudeAiEvilCom_external (%s)',
    (url) => {
      expect(claudeWebPopupAction(url)).toBe('external');
    },
  );

  it('claudeWebPopupAction_otherHttps_external', () => {
    expect(claudeWebPopupAction('https://example.com/docs')).toBe('external');
  });

  it.each(['http://claude.ai/', 'file:///etc/passwd', 'javascript:alert(1)', 'about:blank', '', 'basura'])(
    'claudeWebPopupAction_nonHttps_deny (%j)',
    (url) => {
      expect(claudeWebPopupAction(url)).toBe('deny');
    },
  );
});

describe('claudeWebPermissionAllowed', () => {
  it.each(['https://claude.ai', 'https://claude.ai/', 'https://www.claude.ai'])(
    'claudeWebPermissionAllowed_clipboardWriteFromClaude_true (%s)',
    (origin) => {
      expect(claudeWebPermissionAllowed('clipboard-sanitized-write', origin)).toBe(true);
    },
  );

  it.each(['https://example.com', 'https://claude.ai.evil.com', 'http://claude.ai', 'nada'])(
    'claudeWebPermissionAllowed_clipboardWriteFromOther_false (%s)',
    (origin) => {
      expect(claudeWebPermissionAllowed('clipboard-sanitized-write', origin)).toBe(false);
    },
  );

  it.each(['media', 'geolocation', 'notifications', 'openExternal', 'fullscreen', 'display-capture', 'clipboard-read', 'unknown'])(
    'claudeWebPermissionAllowed_media_false (%s)',
    (permission) => {
      expect(claudeWebPermissionAllowed(permission, 'https://claude.ai')).toBe(false);
    },
  );
});

describe('claudeWebDownloadAllowed', () => {
  it.each(['https://claude.ai/artifact/abc', 'https://www.claude.ai/x'])('claudeWebDownloadAllowed_fromClaude_true (%s)', (url) => {
    expect(claudeWebDownloadAllowed(url)).toBe(true);
  });

  it.each(['https://example.com/x', 'http://claude.ai/', 'https://claude.ai.evil.com/', 'about:blank', ''])(
    'claudeWebDownloadAllowed_fromOtherHost_false (%j)',
    (url) => {
      expect(claudeWebDownloadAllowed(url)).toBe(false);
    },
  );
});

type Handler = (...args: never[]) => unknown;

function createSessionFake() {
  const handlers = new Map<string, Handler>();
  const session = {
    setPermissionRequestHandler: vi.fn((handler: Handler) => handlers.set('permissionRequest', handler)),
    setPermissionCheckHandler: vi.fn((handler: Handler) => handlers.set('permissionCheck', handler)),
    on: vi.fn((event: string, handler: Handler) => handlers.set(event, handler)),
    cookies: { get: vi.fn(async (_filter: unknown): Promise<unknown[]> => []) },
    clearStorageData: vi.fn(async () => undefined),
    clearCache: vi.fn(async () => undefined),
    clearAuthCache: vi.fn(async () => undefined),
  };
  return { session, handlers, asSession: session as unknown as Session };
}

describe('hardenClaudeWebSession', () => {
  it('hardenClaudeWebSession_twiceSameSession_registersHandlersOnce', () => {
    const { session, asSession } = createSessionFake();

    hardenClaudeWebSession(asSession);
    hardenClaudeWebSession(asSession);

    expect(session.setPermissionRequestHandler).toHaveBeenCalledTimes(1);
    expect(session.setPermissionCheckHandler).toHaveBeenCalledTimes(1);
    expect(session.on).toHaveBeenCalledTimes(1);
  });

  it('hardenClaudeWebSession_otherSession_hardensIt', () => {
    const first = createSessionFake();
    const second = createSessionFake();

    hardenClaudeWebSession(first.asSession);
    hardenClaudeWebSession(second.asSession);

    expect(second.session.setPermissionRequestHandler).toHaveBeenCalledTimes(1);
  });

  it('hardenClaudeWebSession_permissionRequest_onlyClipboardWriteFromClaude', () => {
    const { handlers, asSession } = createSessionFake();
    hardenClaudeWebSession(asSession);
    const request = handlers.get('permissionRequest') as unknown as (c: unknown, p: string, cb: (ok: boolean) => void, d: { requestingUrl: string }) => void;
    const allowed = vi.fn();
    const denied = vi.fn();

    request(null, 'clipboard-sanitized-write', allowed, { requestingUrl: 'https://claude.ai/artifact/x' });
    request(null, 'media', denied, { requestingUrl: 'https://claude.ai/artifact/x' });

    expect(allowed).toHaveBeenCalledWith(true);
    expect(denied).toHaveBeenCalledWith(false);
  });

  it('hardenClaudeWebSession_permissionCheck_onlyClipboardWriteFromClaude', () => {
    const { handlers, asSession } = createSessionFake();
    hardenClaudeWebSession(asSession);
    const check = handlers.get('permissionCheck') as unknown as (c: unknown, p: string, origin: string) => boolean;

    expect(check(null, 'clipboard-sanitized-write', 'https://claude.ai')).toBe(true);
    expect(check(null, 'clipboard-sanitized-write', 'https://example.com')).toBe(false);
    expect(check(null, 'notifications', 'https://claude.ai')).toBe(false);
  });

  it('hardenClaudeWebSession_downloadFromClaude_allowedWithSaveDialog', () => {
    const { handlers, asSession } = createSessionFake();
    hardenClaudeWebSession(asSession);
    const download = handlers.get('will-download') as unknown as (e: { preventDefault: () => void }, i: { setSaveDialogOptions: (o: unknown) => void }, c: { getURL: () => string }) => void;
    const event = { preventDefault: vi.fn() };
    const item = { setSaveDialogOptions: vi.fn() };

    download(event, item, { getURL: () => 'https://claude.ai/artifact/x' });

    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(item.setSaveDialogOptions).toHaveBeenCalledTimes(1);
  });

  it('hardenClaudeWebSession_downloadFromOtherHost_cancelled', () => {
    const { handlers, asSession } = createSessionFake();
    hardenClaudeWebSession(asSession);
    const download = handlers.get('will-download') as unknown as (e: { preventDefault: () => void }, i: { setSaveDialogOptions: (o: unknown) => void }, c: { getURL: () => string }) => void;
    const event = { preventDefault: vi.fn() };
    const item = { setSaveDialogOptions: vi.fn() };

    download(event, item, { getURL: () => 'https://example.com/x' });

    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    expect(item.setSaveDialogOptions).not.toHaveBeenCalled();
  });
});

function createContentsFake() {
  const events = new Map<string, Handler>();
  const state: { windowOpen?: (details: { url: string }) => { action: string; overrideBrowserWindowOptions?: Record<string, unknown> } } = {};
  const contents = {
    setWindowOpenHandler: vi.fn((handler: NonNullable<typeof state.windowOpen>) => {
      state.windowOpen = handler;
    }),
    on: vi.fn((event: string, handler: Handler) => events.set(event, handler)),
  };
  return { contents, events, state, asContents: contents as unknown as WebContents };
}

describe('hardenClaudeWebContents', () => {
  it('hardenClaudeWebContents_googlePopup_allowsChildWindowWithoutPreloadOrNode', () => {
    const { state, asContents } = createContentsFake();
    hardenClaudeWebContents(asContents, vi.fn());

    const result = state.windowOpen?.({ url: 'https://accounts.google.com/o/oauth2/auth' });

    expect(result?.action).toBe('allow');
    expect(result?.overrideBrowserWindowOptions).toMatchObject({
      width: 520,
      height: 680,
      autoHideMenuBar: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    expect(JSON.stringify(result?.overrideBrowserWindowOptions)).not.toMatch(/preload/);
  });

  it('hardenClaudeWebContents_otherHttps_deniedAndHandedOut', () => {
    const onExternal = vi.fn();
    const { state, asContents } = createContentsFake();
    hardenClaudeWebContents(asContents, onExternal);

    const result = state.windowOpen?.({ url: 'https://example.com/doc' });

    expect(result).toEqual({ action: 'deny' });
    expect(onExternal).toHaveBeenCalledWith('https://example.com/doc');
  });

  it.each(['file:///etc/passwd', 'javascript:alert(1)', 'http://example.com/'])('hardenClaudeWebContents_nonHttpsPopup_deniedNotHandedOut (%s)', (url) => {
    const onExternal = vi.fn();
    const { state, asContents } = createContentsFake();
    hardenClaudeWebContents(asContents, onExternal);

    expect(state.windowOpen?.({ url })).toEqual({ action: 'deny' });
    expect(onExternal).not.toHaveBeenCalled();
  });

  it.each([
    ['will-navigate', 'https://login.empresa.example/sso', false],
    ['will-navigate', 'file:///etc/passwd', true],
    ['will-redirect', 'http://claude.ai/', true],
    ['will-redirect', 'https://claude.ai/artifact/x', false],
  ])('hardenClaudeWebContents_navigationEvents_onlyHttps (%s %s)', (eventName, url, blocked) => {
    const { events, asContents } = createContentsFake();
    hardenClaudeWebContents(asContents, vi.fn());
    const details = { url, preventDefault: vi.fn() };

    (events.get(eventName) as unknown as (d: typeof details) => void)(details);

    expect(details.preventDefault.mock.calls.length > 0).toBe(blocked);
  });

  it('hardenClaudeWebContents_childWindow_hasNoPopupsAndOnlyHttpsAndNoMenu', () => {
    const { events, asContents } = createContentsFake();
    hardenClaudeWebContents(asContents, vi.fn());
    const child = createContentsFake();
    const childWindow = { webContents: child.contents, removeMenu: vi.fn() };

    (events.get('did-create-window') as unknown as (w: typeof childWindow) => void)(childWindow);

    expect(child.state.windowOpen?.({ url: 'https://accounts.google.com/x' })).toEqual({ action: 'deny' });
    const details = { url: 'file:///etc/passwd', preventDefault: vi.fn() };
    (child.events.get('will-navigate') as unknown as (d: typeof details) => void)(details);
    expect(details.preventDefault).toHaveBeenCalledTimes(1);
    expect(childWindow.removeMenu).toHaveBeenCalledTimes(1);
  });
});

describe('hasClaudeWebSession', () => {
  it('hasClaudeWebSession_cookiePresent_true', async () => {
    const { session, asSession } = createSessionFake();
    session.cookies.get.mockResolvedValue([{ name: CLAUDE_WEB_SESSION_COOKIE }]);

    expect(await hasClaudeWebSession(asSession)).toBe(true);
    expect(session.cookies.get).toHaveBeenCalledWith({ url: 'https://claude.ai', name: CLAUDE_WEB_SESSION_COOKIE });
  });

  it('hasClaudeWebSession_noCookie_false', async () => {
    const { asSession } = createSessionFake();

    expect(await hasClaudeWebSession(asSession)).toBe(false);
  });
});

describe('forgetClaudeWebSession', () => {
  it('forgetClaudeWebSession_session_clearsStorageCacheAndAuth', async () => {
    const { session, asSession } = createSessionFake();

    await forgetClaudeWebSession(asSession);

    expect(session.clearStorageData).toHaveBeenCalledTimes(1);
    expect(session.clearCache).toHaveBeenCalledTimes(1);
    expect(session.clearAuthCache).toHaveBeenCalledTimes(1);
  });

  it('forgetClaudeWebSession_clearFails_propagates', async () => {
    const { session, asSession } = createSessionFake();
    session.clearStorageData.mockRejectedValue(new Error('disco lleno'));

    await expect(forgetClaudeWebSession(asSession)).rejects.toThrow(/disco lleno/);
  });
});

describe('claudeWebPartitionDir', () => {
  it('claudeWebPartitionDir_persistentName_isUnderPartitionsWithoutPrefix', () => {
    expect(claudeWebPartitionDir(join('datos', 'Mage'), 'persist:mage-artifact-0123456789abcdef')).toBe(
      join('datos', 'Mage', 'Partitions', 'mage-artifact-0123456789abcdef'),
    );
  });

  it.each(['mage-artifact-0123', 'persist:otra-0123', 'persist:mage-artifact-../x', ''])('claudeWebPartitionDir_notAnArtifactPartition_throws (%j)', (partition) => {
    expect(() => claudeWebPartitionDir('datos', partition)).toThrow(/partici/i);
  });
});

describe('forgetClaudeWebPartition', () => {
  const PARTITION = 'persist:mage-artifact-0123456789abcdef';

  it('forgetClaudeWebPartition_folderMissing_doesNothingAndCreatesNoSession', async () => {
    const sessionFor = vi.fn();

    const result = await forgetClaudeWebPartition(PARTITION, { userDataDir: 'datos', exists: () => false, sessionFor });

    expect(result).toBe(false);
    expect(sessionFor).not.toHaveBeenCalled();
  });

  it('forgetClaudeWebPartition_folderExists_clearsThatSession', async () => {
    const { session, asSession } = createSessionFake();
    const sessionFor = vi.fn(() => asSession);
    const exists = vi.fn(() => true);

    const result = await forgetClaudeWebPartition(PARTITION, { userDataDir: 'datos', exists, sessionFor });

    expect(result).toBe(true);
    expect(exists).toHaveBeenCalledWith(join('datos', 'Partitions', 'mage-artifact-0123456789abcdef'));
    expect(sessionFor).toHaveBeenCalledWith(PARTITION);
    expect(session.clearStorageData).toHaveBeenCalledTimes(1);
  });
});

describe('onClaudeWebSessionChange', () => {
  type CookieListener = (event: unknown, cookie: { name: string; domain: string }, cause: string, removed: boolean) => void;

  function createCookieFake() {
    let listener: CookieListener | undefined;
    const cookies = {
      on: vi.fn((_event: string, handler: CookieListener) => {
        listener = handler;
      }),
      off: vi.fn(),
    };
    const emit = (name: string, removed: boolean, domain = '.claude.ai'): void => listener?.({}, { name, domain }, 'explicit', removed);
    return { cookies, emit, asSession: { cookies } as unknown as Session };
  }

  it('onClaudeWebSessionChange_sessionCookieSet_reportsPresent', () => {
    const { emit, asSession } = createCookieFake();
    const callback = vi.fn();
    onClaudeWebSessionChange(asSession, callback);

    emit(CLAUDE_WEB_SESSION_COOKIE, false);

    expect(callback).toHaveBeenCalledWith(true);
  });

  it('onClaudeWebSessionChange_sessionCookieRemoved_reportsAbsent', () => {
    const { emit, asSession } = createCookieFake();
    const callback = vi.fn();
    onClaudeWebSessionChange(asSession, callback);

    emit(CLAUDE_WEB_SESSION_COOKIE, true);

    expect(callback).toHaveBeenCalledWith(false);
  });

  it('onClaudeWebSessionChange_otherCookieOrOtherDomain_ignored', () => {
    const { emit, asSession } = createCookieFake();
    const callback = vi.fn();
    onClaudeWebSessionChange(asSession, callback);

    emit('otra-cookie', false);
    emit(CLAUDE_WEB_SESSION_COOKIE, false, 'claude.ai.evil.com');

    expect(callback).not.toHaveBeenCalled();
  });

  it('onClaudeWebSessionChange_off_removesTheListener', () => {
    const { cookies, asSession } = createCookieFake();

    const off = onClaudeWebSessionChange(asSession, vi.fn());
    off();

    expect(cookies.off).toHaveBeenCalledWith('changed', expect.any(Function));
  });
});
