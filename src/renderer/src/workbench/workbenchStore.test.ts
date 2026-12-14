import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { MAIN_WINDOW_ID, type AdoptableSession, type MageApi } from '@shared/ipc';
import type { ConversationSnapshot } from '@shared/coordination';
import type { MageEvent, PermissionRequest } from '@shared/events';
import { disposeTranscriptStore, transcriptStoreForTab } from './transcriptStore';
import type { ConversationSummary } from '@shared/conversations';
import { decodeUserFacingMessage, foreignText, localized, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import { createWorkbenchStore, type ConversationFolderChoice } from './workbenchStore';
import { composeQuotedMessage } from './quotedMessage';
import { toPersistedWorkspace } from './workspaceView';
import { t } from '../i18n/uiLanguage';
import { STOPPED_TURN_TTL_MS } from './stoppedTurn';
import { CI_FIX_NO_PUSH } from './ciMonitorEvent';
import { findLeafPath, singleLeaf } from './splitLayout';
import { projectForRow } from './chatProjects';
import type { ConversationRow } from './conversationList';
import { useNotificationStore } from './notificationStore';
import { EMPTY_NOTIFICATIONS } from './notifications';
import type { Account, Block, ChatStatus, Tab } from './types';
import type { BackgroundSession } from './backgroundWork';
import { liveSubsessionsOf } from './composerTabs';
import type { AccountInfo, AccountLoginChange } from '@shared/accounts';
import { CODEX_PROVIDER_ID } from '@shared/providers';
import { sessionResultMessage } from '@shared/systemWrappers';
import { makeEntry } from '@testing/transcriptEntry';

// Con el cliente IPC inyectado, el store se monta con un doble y se prueba el CABLEADO, que es justo lo que los tests
// de lógica pura no ven.

function tab(id: string, over: Partial<Tab> = {}): Tab {
  return {
    id,
    accountId: 'C:\\Users\\u\\.claude',
    accountAlias: 'principal',
    cwd: 'C:\\proyecto',
    model: 'sonnet',
    provider: 'claude',
    title: `Conversacion ${id}`,
    ...over,
  };
}

// Doble del cliente IPC: solo se implementa lo que toca cada caso, y cualquier otra llamada LANZA.
// Un mock que se traga llamadas inesperadas esconde justo el tipo de fallo que estos tests buscan.
function fakeMage(over: Partial<MageApi> = {}): MageApi {
  return new Proxy({ ...over } as MageApi, {
    get: (target, prop: string) => {
      if (prop in target) return (target as unknown as Record<string, unknown>)[prop];
      return () => {
        throw new Error(`El test no esperaba una llamada a window.mage.${prop}`);
      };
    },
  });
}

// Store tras `init` con un cliente permisivo que guarda el oyente de `onAccountLoginChanged` para emitir a mano.
function storeListeningToLoginChanges(): { store: ReturnType<typeof createWorkbenchStore>; emit: (change: AccountLoginChange) => void } {
  let listener: (change: AccountLoginChange) => void = () => {
    throw new Error('init no se suscribió a onAccountLoginChanged');
  };
  const onAccountLoginChanged = (next: typeof listener): (() => void) => {
    listener = next;
    return () => undefined;
  };
  const api = new Proxy({ loadSettings: () => Promise.reject(new Error('sin ajustes')), loadWorkspace: async () => null, onAccountLoginChanged } as unknown as MageApi, {
    get: (target, prop: string) => {
      if (prop in target) return (target as unknown as Record<string, unknown>)[prop];
      if (prop.startsWith('on')) return () => () => {};
      return async () => [];
    },
  });
  const store = createWorkbenchStore(api);
  store.getState().init();
  return { store, emit: (change) => listener(change) };
}

// Borradores por pestaña: si vivieran como estado local del `PromptBar`, que no se remonta al cambiar de pestaña, el
// texto de A se enviaría a B.
describe('setDraft', () => {
  it('refreshAccounts_confirmacionTardia_actualizaLoginSinRetrasarLista', async () => {
    const info: AccountInfo = { configDir: '/codex-test', name: 'test', providerId: 'codex', authKind: 'subscription',
      isMain: false, email: null, org: null, loginStatus: 'logged_in', expiresAt: null, defaultModel: null };
    let confirm: (accounts: readonly AccountInfo[]) => void = () => undefined;
    const pending = new Promise<readonly AccountInfo[]>((resolve) => { confirm = resolve; });
    const store = createWorkbenchStore(fakeMage({ listAccounts: async () => [info], loadModelCatalog: async () => [], confirmCodexAccounts: () => pending }));

    await store.getState().refreshAccounts();
    confirm([{ ...info, loginStatus: 'logged_out' }]);
    await pending;

    expect(store.getState().accounts[0]?.loginStatus).toBe('logged_out');
  });
  it('refreshLogin_cuentaExpirada_laRenuevaMainYSeRelee', async () => {
    const info: AccountInfo = { configDir: '/claude-p', name: '.claude-p', providerId: 'claude', authKind: 'subscription',
      isMain: false, email: null, org: null, loginStatus: 'expired', expiresAt: 1, defaultModel: null };
    let renewed = false;
    const refreshLogin = vi.fn(async () => { renewed = true; return 'renewed' as const; });
    const store = createWorkbenchStore(fakeMage({
      listAccounts: async () => [renewed ? { ...info, loginStatus: 'logged_in' } : info],
      loadModelCatalog: async () => [],
      confirmCodexAccounts: async () => [],
      refreshLogin,
      getUsage: async () => null,
    }));
    await store.getState().refreshAccounts();

    await store.getState().refreshLogin('/claude-p');

    expect(refreshLogin).toHaveBeenCalledWith('/claude-p');
    expect(store.getState().accounts[0]?.loginStatus).toBe('logged_in');
  });
  it('refreshLogin_devuelveElResultadoDeMain', async () => {
    const store = createWorkbenchStore(fakeMage({
      refreshLogin: async () => 'unavailable',
      listAccounts: async () => [],
      confirmCodexAccounts: async () => [],
    }));

    const outcome = await store.getState().refreshLogin('/claude-p');

    expect(outcome).toBe('unavailable');
  });
  it('onAccountLoginChanged_cuentaConocida_parcheaElLogin', async () => {
    const { store, emit } = storeListeningToLoginChanges();
    store.setState({ accounts: [
      { id: '/claude-p', providerId: 'claude', apiBilled: false, loginStatus: 'expired' } as Account,
      { id: '/claude', providerId: 'claude', apiBilled: false, loginStatus: 'expired' } as Account,
    ] });

    emit({ configDir: '/claude-p', loginStatus: 'logged_in', expiresAt: 9_000 });

    expect(store.getState().accounts.map((a) => a.loginStatus)).toEqual(['logged_in', 'expired']);
  });
  it('onAccountLoginChanged_cuentaDesconocida_noCambiaNada', async () => {
    const { store, emit } = storeListeningToLoginChanges();
    const accounts = [{ id: '/claude', providerId: 'claude', apiBilled: false, loginStatus: 'expired' } as Account];
    store.setState({ accounts });

    emit({ configDir: '/otra', loginStatus: 'logged_out', expiresAt: null });

    expect(store.getState().accounts).toBe(accounts);
  });
  it('handleEvent_finDeTurnoDeCuentaClaudeSinSesion_releeSuLoginYLaFichaLoRecoge', async () => {
    // Arrange: la ficha leyó el fichero vacío; durante el turno el CLI escribió un login válido.
    const account = 'C:\\Users\\u\\.claude';
    const reloadLogin = vi.fn().mockResolvedValue({ loginStatus: 'logged_in', expiresAt: 5_000 });
    const store = createWorkbenchStore(fakeMage({ reloadLogin, notify: vi.fn().mockResolvedValue(undefined), getUsage: vi.fn().mockResolvedValue(null) }));
    store.setState({
      tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' },
      accounts: [{ id: account, providerId: 'claude', apiBilled: false, loginStatus: 'logged_out' } as Account],
    });

    // Act
    store.getState().handleEvent('s-a', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
    await vi.waitFor(() => expect(store.getState().accounts[0]?.loginStatus).toBe('logged_in'));

    // Assert
    expect(reloadLogin).toHaveBeenCalledWith(account);
  });
  it('reloadLogin_cuentaDeApiOdeOtroProveedor_noLlamaAMain', async () => {
    // Arrange: fakeMage LANZA ante cualquier llamada no declarada, así que basta con no declarar reloadLogin.
    const store = createWorkbenchStore(fakeMage());
    store.setState({ accounts: [
      { id: '/api', providerId: 'claude', apiBilled: true, loginStatus: 'logged_in' } as Account,
      { id: '/codex', providerId: 'codex', apiBilled: false, loginStatus: 'logged_out' } as Account,
    ] });

    // Act + Assert
    await expect(store.getState().reloadLogin('/api')).resolves.toBeUndefined();
    await expect(store.getState().reloadLogin('/codex')).resolves.toBeUndefined();
    await expect(store.getState().reloadLogin('/desconocida')).resolves.toBeUndefined();
  });
  it('setDraft_dosPestanas_cadaUnaConservaElSuyo', () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage());
    store.setState({ tabs: [tab('a'), tab('b')], activeTabId: 'a' });

    // Act
    store.getState().setDraft('a', { text: 'para A', attachments: [], mentions: [], documents: [], quotes: [] });
    store.getState().setDraft('b', { text: 'para B', attachments: [], mentions: [], documents: [], quotes: [] });

    // Assert
    expect(store.getState().draftByChat['a']?.text).toBe('para A');
    expect(store.getState().draftByChat['b']?.text).toBe('para B');
  });

  it('setDraft_borradorVacio_borraLaEntradaEnVezDeGuardarla', () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', draftByChat: { a: { text: 'a medias', attachments: [], mentions: [], documents: [], quotes: [] } } });

    // Act
    store.getState().setDraft('a', { text: '', attachments: [], mentions: [], documents: [], quotes: [] });

    // Assert
    expect(store.getState().draftByChat).toEqual({});
  });

  it('setDraft_soloUnaFichaDeDocumento_noEsUnBorradorVacio', () => {
    // Arrange: sin texto, imagenes ni menciones, pero con un PDF por ruta: perderlo en silencio dejaria el mensaje sin documento.
    const store = createWorkbenchStore(fakeMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a' });
    const ficha = { path: '/f/informe.pdf', name: 'informe.pdf', bytes: 10, kind: 'pdf' } as const;

    // Act
    store.getState().setDraft('a', { text: '', attachments: [], mentions: [], documents: [ficha], quotes: [] });

    // Assert
    expect(store.getState().draftByChat.a?.documents).toEqual([ficha]);
  });

  it('setDraft_null_borraElBorrador', () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', draftByChat: { a: { text: 'enviado', attachments: [], mentions: [], documents: [], quotes: [] } } });

    // Act
    store.getState().setDraft('a', null);

    // Assert
    expect(store.getState().draftByChat).toEqual({});
  });

  it('setDraft_sinPestanaActiva_noGuardaNada', () => {
    // Arrange: sin conversacion abierta, `activeTabId` es la cadena vacia y no hay a quien atribuirlo.
    const store = createWorkbenchStore(fakeMage());

    // Act
    store.getState().setDraft('', { text: 'huerfano', attachments: [], mentions: [], documents: [], quotes: [] });

    // Assert
    expect(store.getState().draftByChat).toEqual({});
  });
});

describe('sendMessageToTab — envío fallido (#24)', () => {
  const image = { mediaType: 'image/png', data: 'aGVsbG8=' } as const;

  it('sendMessageToTab_fallaAlArrancar_devuelveElTextoYLosAdjuntosAlBorrador', async () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), isFolderTrusted: vi.fn().mockResolvedValue(true), createSession: vi.fn().mockRejectedValue(new Error('sin red')) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    await store.getState().sendMessageToTab('a', 'Arregla el login', [image]);

    expect(store.getState().draftByChat.a).toEqual({ text: 'Arregla el login', attachments: [{ attachment: image, byteLength: 5, sourcePath: null }], mentions: [], documents: [], quotes: [] });
  });

  it('sendMessageToTab_conRutas_burbujaYBorradorConservanLaRuta', async () => {
    // Arrange
    const sendMessage = vi.fn();
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), isFolderTrusted: vi.fn().mockResolvedValue(true), createSession: vi.fn().mockRejectedValue(new Error('sin red')), sendMessage }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });
    let bubblePaths: unknown = 'sin burbuja';
    const unsubscribe = store.subscribe((s) => {
      const user = (s.blocksByChat.a ?? []).find((b) => b.kind === 'user');
      if (user !== undefined && user.kind === 'user') bubblePaths = user.attachmentPaths;
    });

    // Act
    await store.getState().sendMessageToTab('a', '[Imagen 1] [Imagen 2]', [image, image], { attachmentPaths: ['C:\\a.png', null] });
    unsubscribe();

    // Assert
    expect(bubblePaths).toEqual(['C:\\a.png', null]);
    expect(store.getState().draftByChat.a?.attachments.map((p) => p.sourcePath)).toEqual(['C:\\a.png', null]);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('sendMessageToTab_soloDocumentos_mandaSoloRutaYNombreYPintaLaBurbuja', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ status: 'accepted', commandId: 'c1' });
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), sendMessage }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });
    const ficha = { path: '/f/informe.pdf', name: 'informe.pdf', bytes: 5, kind: 'pdf' };

    await store.getState().sendMessageToTab('a', '', [], { documents: [ficha] });

    expect(sendMessage.mock.calls[0]?.[0]).toMatchObject({ sessionId: 's-a', text: '', documents: [{ path: '/f/informe.pdf', name: 'informe.pdf' }] });
    expect(sendMessage.mock.calls[0]?.[0].documents[0]).not.toHaveProperty('bytes');
    const user = (store.getState().blocksByChat.a ?? []).find((b) => b.kind === 'user');
    expect(user?.kind === 'user' && user.documents).toEqual([{ name: 'informe.pdf', kind: 'pdf' }]);
    expect(user?.kind === 'user' && user.documentRefs).toEqual([{ path: '/f/informe.pdf', name: 'informe.pdf' }]);
  });

  it('sendMessageToTab_sinNadaQueEnviar_noEnvia', async () => {
    const sendMessage = vi.fn();
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), sendMessage }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    await store.getState().sendMessageToTab('a', '   ', [], { documents: [] });

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('sendMessageToTab_fallaConDocumentos_devuelveLasFichasAlBorrador', async () => {
    const sendMessage = vi.fn().mockRejectedValue(new Error('«informe.pdf» ya no existe'));
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), sendMessage }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    await store.getState().sendMessageToTab('a', 'mira esto', [], { documents: [{ path: '/f/informe.pdf', name: 'informe.pdf' }, { path: '/f/plan.DOCX', name: 'plan.DOCX' }] });

    expect(store.getState().draftByChat.a?.text).toBe('mira esto');
    expect(store.getState().draftByChat.a?.documents).toEqual([
      { path: '/f/informe.pdf', name: 'informe.pdf', bytes: 0, kind: 'pdf' },
      { path: '/f/plan.DOCX', name: 'plan.DOCX', bytes: 0, kind: 'office' },
    ]);
  });

  it('sendMessageToTab_failedWithQuotes_restoresQuotesAsChips', async () => {
    const sendMessage = vi.fn().mockRejectedValue(new Error('sin red'));
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), sendMessage }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });
    const composed = composeQuotedMessage('explícame esto', [{ id: 'q1', text: 'unas palabras', reply: 'ok', from: 'assistant' }]);

    await store.getState().sendMessageToTab('a', composed);

    const draft = store.getState().draftByChat.a;
    expect(draft?.text).toBe('explícame esto');
    expect(draft?.quotes.map(({ text, reply, from }) => ({ text, reply, from }))).toEqual([{ text: 'unas palabras', reply: 'ok', from: 'assistant' }]);
  });

  it('setDraft_onlyQuotes_notEmpty', () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a' });
    const quote = { id: 'q1', text: 'unas palabras', reply: '', from: 'user' } as const;

    store.getState().setDraft('a', { text: '', attachments: [], mentions: [], documents: [], quotes: [quote] });

    expect(store.getState().draftByChat.a?.quotes).toEqual([quote]);
  });

  it('sendMessageToTab_fallaYaHayOtroBorrador_noLoPisa', async () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), isFolderTrusted: vi.fn().mockResolvedValue(true), createSession: vi.fn().mockRejectedValue(new Error('sin red')) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), draftByChat: { a: { text: 'lo nuevo', attachments: [], mentions: [], documents: [], quotes: [] } } });

    await store.getState().sendMessageToTab('a', 'lo enviado');

    expect(store.getState().draftByChat.a?.text).toBe('lo nuevo');
  });
});

describe('closeTab — pestaña que hereda el foco (#38)', () => {
  const closing = (layout: ReturnType<typeof singleLeaf>, active: string, ids: readonly string[]) => {
    const store = createWorkbenchStore(fakeMage({ stop: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: ids.map((id) => tab(id)), activeTabId: active, splitLayout: layout });
    return store;
  };

  it('closeTab_activaEnMedio_activaLaSiguiente', async () => {
    const store = closing({ kind: 'leaf', tabIds: ['a', 'b', 'c'], activeTabId: 'b' }, 'b', ['a', 'b', 'c']);

    await store.getState().closeTab('b');

    expect(store.getState().activeTabId).toBe('c');
  });

  it('closeTab_activaAlFinal_activaLaAnterior', async () => {
    const store = closing({ kind: 'leaf', tabIds: ['a', 'b', 'c'], activeTabId: 'c' }, 'c', ['a', 'b', 'c']);

    await store.getState().closeTab('c');

    expect(store.getState().activeTabId).toBe('b');
  });

  it('closeTab_conFijadas_sigueElOrdenQueSeVe', async () => {
    const store = closing({ kind: 'leaf', tabIds: ['a', 'b', 'c'], activeTabId: 'a' }, 'a', ['a', 'b', 'c']);
    store.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === 'c' ? { ...t, pinned: true } : t)) }));

    await store.getState().closeTab('a');

    expect(store.getState().activeTabId).toBe('b'); // se ve c, a, b: la siguiente de a es b
  });

  it('closeTab_unicaDeSuPanel_activaLaDelPanelQueOcupaSuSitio', async () => {
    const layout = { kind: 'split', direction: 'row', ratio: 0.5, a: { kind: 'leaf', tabIds: ['a'], activeTabId: 'a' }, b: { kind: 'leaf', tabIds: ['x', 'y'], activeTabId: 'y' } } as const;
    const store = closing(layout as never, 'a', ['x', 'y', 'a']);

    await store.getState().closeTab('a');

    expect(store.getState().activeTabId).toBe('y');
  });
});

describe('restartSessionForSkills', () => {
  it('restartSessionForSkills_conConversacion_sueltaLaSesionYOlvidaSuCatalogo', async () => {
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const store = createWorkbenchStore(fakeMage({ closeSession }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', sessionIdByChat: { a: 's-a' }, slashCommandsByChat: { a: [{ name: 'vieja', description: '', argumentHint: null, aliases: [] }] } });

    await store.getState().restartSessionForSkills('a');

    const s = store.getState();
    expect(closeSession).toHaveBeenCalledWith('s-a');
    expect(s.sessionIdByChat).toEqual({});
    expect(s.slashCommandsByChat).toEqual({});
    expect(s.tabs[0]?.resumeSessionId).toBe('s-a');
  });

  it('restartSessionForSkills_sinSesion_noTocaNada', async () => {
    const store = createWorkbenchStore(fakeMage());
    const commands = { a: [{ name: 'vieja', description: '', argumentHint: null, aliases: [] }] };
    store.setState({ tabs: [tab('a')], activeTabId: 'a', slashCommandsByChat: commands });

    await store.getState().restartSessionForSkills('a');

    expect(store.getState().slashCommandsByChat).toEqual(commands);
  });
});

describe('closeTab', () => {
  it('closeTab_pestanaConEstadoDeMotor_limpiaTodosSusMapas', async () => {
    // Hay que limpiar todos los mapas por pestaña, también `turnStartByChat` y `lastActivityByChat`.
    const store = createWorkbenchStore(fakeMage({ closeSession: vi.fn().mockResolvedValue({ background: false }), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({
      tabs: [tab('a'), tab('b')],
      activeTabId: 'a',
      splitLayout: singleLeaf('a'),
      sessionIdByChat: { a: 's-a' },
      statusByChat: { a: 'streaming' },
      blocksByChat: { a: [] },
      turnStartByChat: { a: 1_000 },
      lastActivityByChat: { a: 2_000 },
      draftByChat: { a: { text: 'a medias', attachments: [], mentions: [], documents: [], quotes: [] } },
    });

    await store.getState().closeTab('a');

    const s = store.getState();
    expect(s.turnStartByChat).toEqual({});
    expect(s.lastActivityByChat).toEqual({});
    expect(s.sessionIdByChat).toEqual({});
    expect(s.statusByChat).toEqual({});
    expect(s.blocksByChat).toEqual({});
    expect(s.draftByChat).toEqual({});
    expect(s.tabs.map((t) => t.id)).toEqual(['b']);
  });

  it('closeTab_conSesionViva_esperaAQueElCliPareAntesDeResolver', async () => {
    // El cierre lo decide main y se ESPERA a que pare: con `void stop()`, borrar la conversación correría contra un fichero aún abierto.
    let paradoCon: string | null = null;
    let resolverStop: (() => void) | undefined;
    const closeSession = vi.fn().mockImplementation((sessionId: string) => {
      paradoCon = sessionId;
      return new Promise<{ background: boolean }>((resolve) => {
        resolverStop = () => resolve({ background: false });
      });
    });
    const store = createWorkbenchStore(fakeMage({ closeSession, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    let cerrado = false;
    const cierre = store
      .getState()
      .closeTab('a')
      .then(() => {
        cerrado = true;
      });

    expect(paradoCon).toBe('s-a');
    expect(cerrado).toBe(false); // todavia no: el CLI sigue parando
    resolverStop?.();
    await cierre;
    expect(cerrado).toBe(true);
  });

  it('closeTab_mainDiceSesionInexistente_noAvisaPorqueEsUnaAusenciaIdempotente', async () => {
    // El error es un UserFacingError y se pinta en el idioma de la interfaz; se reconoce por su castellano base, no por lo pintado.
    const missing = new UserFacingError(localized('errors.engine.sessionMissing', { sessionId: 's-a' }));
    const closeSession = vi.fn().mockRejectedValue(new Error(`Error invoking remote method 'session:close': Error: ${missing.message}`));
    const store = createWorkbenchStore(fakeMage({ closeSession, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });
    const before = useNotificationStore.getState().toasts.length;

    await store.getState().closeTab('a');

    expect(store.getState().tabs).toEqual([]);
    expect(useNotificationStore.getState().toasts).toHaveLength(before);
  });

  it('closeTab_mainFallaPorOtraCausa_avisa', async () => {
    const closeSession = vi.fn().mockRejectedValue(new Error('el CLI no responde'));
    const store = createWorkbenchStore(fakeMage({ closeSession, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });
    const before = useNotificationStore.getState().toasts.length;

    await store.getState().closeTab('a');

    expect(useNotificationStore.getState().toasts).toHaveLength(before + 1);
  });

  it('closeTab_conTrabajoEnVuelo_noParaElCliYLaDejaEnSegundoPlano', async () => {
    // Decision del usuario (2026-09-15): cerrar no corta el trabajo. La sesion sigue viva y la
    // conversacion queda apuntada para que su fila del panel lo diga.
    const stop = vi.fn();
    const store = createWorkbenchStore(fakeMage({ stop, closeSession: vi.fn().mockResolvedValue({ background: true }), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });

    await store.getState().closeTab('a');

    expect(stop).not.toHaveBeenCalled();
    expect(store.getState().backgroundSessions['s-a']?.state).toBe('working');
  });

  it('closeTab_conPermisoPendiente_quedaPendienteDeAccion', async () => {
    const store = createWorkbenchStore(fakeMage({ closeSession: vi.fn().mockResolvedValue({ background: true }), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'needs_permission' } });

    await store.getState().closeTab('a');

    expect(store.getState().backgroundSessions['s-a']?.state).toBe('needs_action');
  });

  it('closeTab_conversacionParada_siParaElCliYNoDejaNadaEnSegundoPlano', async () => {
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const store = createWorkbenchStore(fakeMage({ closeSession, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'idle' } });

    await store.getState().closeTab('a');

    expect(closeSession).toHaveBeenCalledWith('s-a');
    expect(store.getState().backgroundSessions).toEqual({});
  });

  it('closeTab_sinSesionViva_noLlamaAStop', async () => {
    const closeSession = vi.fn();
    const store = createWorkbenchStore(fakeMage({ closeSession, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: {} });

    await store.getState().closeTab('a');

    expect(closeSession).not.toHaveBeenCalled();
  });
});

describe('reabrir pestaña cerrada', () => {
  const ACCOUNT = 'C:\\Users\\u\\.claude';
  const storeWith = (tabs: readonly Tab[], sessions: Record<string, string>) => {
    const store = createWorkbenchStore(
      fakeMage({ closeSession: vi.fn().mockResolvedValue({ background: false }), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }),
    );
    store.setState({
      accounts: [{ id: ACCOUNT, alias: 'principal' } as Account],
      tabs: [...tabs],
      activeTabId: tabs[0]?.id ?? '',
      splitLayout: { kind: 'leaf', tabIds: tabs.map((t) => t.id), activeTabId: tabs[0]?.id ?? '' },
      sessionIdByChat: sessions,
    });
    return store;
  };

  it('closeTab_conConversacion_laApila', async () => {
    const store = storeWith([tab('a'), tab('b')], { a: 's-a' });

    await store.getState().closeTab('a');

    const [entry] = store.getState().closedTabs;
    expect(entry?.conversationId).toBe('s-a');
    expect(entry?.persisted).toMatchObject({ title: 'Conversacion a', sessionId: 's-a' });
  });

  it('closeTab_movida_noLaApila', async () => {
    const store = storeWith([tab('a'), tab('b')], { a: 's-a' });

    await store.getState().closeTab('a', { moved: true });

    expect(store.getState().closedTabs).toEqual([]);
  });

  it('closeTab_sinConversacion_noLaApila', async () => {
    const store = storeWith([tab('a'), tab('b')], {});

    await store.getState().closeTab('a');

    expect(store.getState().closedTabs).toEqual([]);
  });

  it('reopenClosedTab_reabreLaUltimaCerrada', async () => {
    const store = storeWith([tab('a'), tab('b'), tab('c')], { a: 's-a', b: 's-b' });
    await store.getState().closeTab('a');
    await store.getState().closeTab('b');

    store.getState().reopenClosedTab();

    const reopened = store.getState().tabs.find((t) => t.resumeSessionId === 's-b');
    expect(reopened?.title).toBe('Conversacion b');
    expect(store.getState().activeTabId).toBe(reopened?.id);
    expect(store.getState().closedTabs.map((e) => e.conversationId)).toEqual(['s-a']);
  });

  it('reopenClosedTab_conversacionYaAbierta_laActivaSinDuplicar', async () => {
    const store = storeWith([tab('a'), tab('c')], { a: 's-a' });
    await store.getState().closeTab('a');
    store.setState((s) => ({ tabs: [...s.tabs, tab('z', { resumeSessionId: 's-a' })] }));
    const tokenBefore = store.getState().promptFocusToken;

    store.getState().reopenClosedTab();

    expect(store.getState().tabs.map((t) => t.id)).toEqual(['c', 'z']);
    expect(store.getState().activeTabId).toBe('z');
    expect(store.getState().promptFocusToken).toBe(tokenBefore + 1);
    expect(store.getState().closedTabs).toEqual([]);
  });

  // Una pestaña cerrada trabajando sigue viva en segundo plano: reabrirla con `adoptTab` pondría un segundo proceso
  // sobre la misma transcripción. Va por el camino de abrir la conversación desde la lista, que sabe qué hacer con ella.
  const inBackground = (conversationId: string) => ({
    [`live-${conversationId}`]: { sessionId: `live-${conversationId}`, conversationId, title: 't', accountId: ACCOUNT, state: 'working' as const, sinceMs: 1 },
  });

  it('reopenClosedTab_conSesionEnSegundoPlano_usaElCaminoDeAbrirConversacion', async () => {
    // Arrange
    const store = storeWith([tab('a'), tab('b')], { a: 's-a' });
    await store.getState().closeTab('a');
    const adoptTab = vi.fn();
    const openConversation = vi.fn();
    store.setState({ adoptTab, openConversation, backgroundSessions: inBackground('s-a') });
    // Act
    store.getState().reopenClosedTab();
    // Assert: ni `adoptTab` ni una segunda sesión; sí el camino de abrir, con la conversación cerrada
    expect(adoptTab).not.toHaveBeenCalled();
    expect(openConversation).toHaveBeenCalledTimes(1);
    expect(openConversation).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's-a', title: 'Conversacion a' }));
    expect(store.getState().closedTabs).toEqual([]);
  });

  it('reopenClosedTab_conSesionEnSegundoPlanoYFilaEnElHistorial_abreEsaFila', async () => {
    const store = storeWith([tab('a'), tab('b')], { a: 's-a' });
    await store.getState().closeTab('a');
    const row = { sessionId: 's-a', configDir: ACCOUNT, cwd: '/proj', title: 'Del historial', updatedAtMs: 1, sizeBytes: 0, isScheduled: false };
    const openConversation = vi.fn();
    store.setState({ openConversation, backgroundSessions: inBackground('s-a'), conversationHistory: [row] });

    store.getState().reopenClosedTab();

    expect(openConversation).toHaveBeenCalledWith(row);
  });

  it('reopenClosedTab_pilaVacia_noHaceNada', () => {
    const store = storeWith([tab('a')], {});
    const before = store.getState().tabs;

    store.getState().reopenClosedTab();

    expect(store.getState().tabs).toBe(before);
    expect(store.getState().closedTabs).toEqual([]);
  });
});

describe('sesiones en segundo plano', () => {
  it('handleEvent_sesionEnSegundoPlanoTerminaElTurno_quedaPendienteDeRevision', async () => {
    const store = createWorkbenchStore(
      fakeMage({
        closeSession: vi.fn().mockResolvedValue({ background: true }),
        saveWorkspace: vi.fn().mockResolvedValue(undefined),
        listConversations: vi.fn().mockResolvedValue([]),
        notify: vi.fn().mockResolvedValue(undefined),
      }),
    );
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });
    await store.getState().closeTab('a');

    store.getState().handleEvent('s-a', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });

    expect(store.getState().backgroundSessions['s-a']?.state).toBe('done');
  });

  it('handleEvent_sessionInitDeCodex_reenviaLasPreferenciasParaLigarlasALaConversacion', () => {
    // Lo elegido antes del arranque se guardó con el id de sesión de Mage; al llegar el hilo, main ya
    // conoce la conversación y el reenvío lo deja donde se leerá al reabrir.
    const saveConversationPrefs = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveConversationPrefs, saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'codex', model: 'gpt-6-luna', effort: 'low' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().handleEvent('s-a', { kind: 'session_init', sessionId: 'thread-1', model: 'gpt-6-luna', tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [] });

    // Se guardan bajo la conversación (el hilo), no bajo el UUID de la sesión de Mage.
    expect(saveConversationPrefs).toHaveBeenCalledWith({ sessionId: 'thread-1', prefs: expect.objectContaining({ model: 'gpt-6-luna', effort: 'low' }) as unknown });
  });

  // Los modos que ofrece agy (su `session/new`) los usan los selectores de modo de agy: sin `auto`, no se ofrece.
  it('handleEvent_sessionInitDeAgyConModos_losGuardaParaLosSelectores', () => {
    const store = createWorkbenchStore(fakeMage({ saveConversationPrefs: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'agy' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().handleEvent('s-a', { kind: 'session_init', sessionId: 'cascade-9', model: 'm', tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [], permissionModes: ['default', 'plan'] });

    expect(store.getState().agyPermissionModes).toEqual(['default', 'plan']);
  });

  it('handleEvent_sessionInitDeClaudeConModos_noTocaLosDeAgy', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().handleEvent('s-a', { kind: 'session_init', sessionId: 's-a', model: 'm', tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [], permissionModes: ['default'] });

    expect(store.getState().agyPermissionModes).toBeNull();
  });

  it('setActiveModel_codexConSesionViva_guardaPreferenciasBajoElHiloYHablaConLaSesionViva', () => {
    const saveConversationPrefs = vi.fn().mockResolvedValue(undefined);
    const setModel = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveConversationPrefs, setModel, saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'codex', model: 'gpt-6-luna', resumeSessionId: 'thread-1' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().setActiveModel('gpt-6');

    expect(saveConversationPrefs).toHaveBeenCalledWith({ sessionId: 'thread-1', prefs: expect.objectContaining({ model: 'gpt-6' }) as unknown });
    expect(setModel).toHaveBeenCalledWith({ sessionId: 's-a', model: 'gpt-6' });
  });

  it('setActiveUltracode_claude_loGuarda', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    store.getState().setActiveUltracode(true);

    expect(store.getState().tabs[0]?.ultracode).toBe(true);
  });

  it('setActiveUltracode_codex_noHaceNada', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a', { provider: 'codex', model: 'gpt-6-luna' })], activeTabId: 'a', splitLayout: singleLeaf('a') });

    store.getState().setActiveUltracode(true);

    expect(store.getState().tabs[0]).not.toHaveProperty('ultracode');
  });

  it('setActiveUltracode_false_quitaElCampo', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a', { ultracode: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });

    store.getState().setActiveUltracode(false);

    expect(store.getState().tabs[0]).not.toHaveProperty('ultracode');
  });

  describe('setActiveResumeOnReset', () => {
    const claudeAccount = (overrides: Partial<Account> = {}): Account => ({ id: tab('a').accountId, providerId: 'claude', apiBilled: false, loginStatus: 'logged_in', ...overrides }) as Account;

    it('setActiveResumeOnReset_sinSesion_quedaComoBorradorYNoLlamaAMain', async () => {
      const setResumeOnReset = vi.fn().mockResolvedValue(undefined);
      const store = createWorkbenchStore(fakeMage({ setResumeOnReset }));
      store.setState({ accounts: [claudeAccount()], tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().setActiveResumeOnReset(true);

      expect(store.getState().tabs[0]?.resumeOnReset).toBe(true);
      expect(setResumeOnReset).not.toHaveBeenCalled();
    });

    it('setActiveResumeOnReset_conSesionViva_avisaAMain', async () => {
      const setResumeOnReset = vi.fn().mockResolvedValue(undefined);
      const store = createWorkbenchStore(fakeMage({ setResumeOnReset }));
      store.setState({ accounts: [claudeAccount()], tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

      await store.getState().setActiveResumeOnReset(true);
      await store.getState().setActiveResumeOnReset(false);

      expect(setResumeOnReset).toHaveBeenNthCalledWith(1, { sessionId: 's-a', enabled: true });
      expect(setResumeOnReset).toHaveBeenNthCalledWith(2, { sessionId: 's-a', enabled: false });
      expect(store.getState().tabs[0]).not.toHaveProperty('resumeOnReset');
    });

    it('setActiveResumeOnReset_mainLoRechaza_vuelveAlValorAnteriorYElErrorSube', async () => {
      const setResumeOnReset = vi.fn().mockRejectedValue(new Error('cuenta de API'));
      const store = createWorkbenchStore(fakeMage({ setResumeOnReset }));
      store.setState({ accounts: [claudeAccount()], tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

      await expect(store.getState().setActiveResumeOnReset(true)).rejects.toThrow('cuenta de API');

      expect(store.getState().tabs[0]).not.toHaveProperty('resumeOnReset');
    });

    it('setActiveResumeOnReset_mismoValor_noLlamaAMain', async () => {
      const setResumeOnReset = vi.fn().mockResolvedValue(undefined);
      const store = createWorkbenchStore(fakeMage({ setResumeOnReset }));
      store.setState({ accounts: [claudeAccount()], tabs: [tab('a', { resumeOnReset: true })], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

      await store.getState().setActiveResumeOnReset(true);

      expect(setResumeOnReset).not.toHaveBeenCalled();
    });

    it.each([
      ['cuenta de API', { provider: 'claude' }, { apiBilled: true }],
      ['codex', { provider: 'codex', model: 'gpt-6-luna' }, {}],
    ])('setActiveResumeOnReset_%s_noHaceNada', async (_name, tabOverrides, accountOverrides) => {
      const setResumeOnReset = vi.fn().mockResolvedValue(undefined);
      const store = createWorkbenchStore(fakeMage({ setResumeOnReset }));
      store.setState({ accounts: [claudeAccount(accountOverrides)], tabs: [tab('a', tabOverrides)], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

      await store.getState().setActiveResumeOnReset(true);

      expect(store.getState().tabs[0]).not.toHaveProperty('resumeOnReset');
      expect(setResumeOnReset).not.toHaveBeenCalled();
    });

    // Lo que `ensureSession` toca al arrancar (la carpeta autorizada, sin worktree).
    const creating = () => {
      const createSession = vi.fn().mockResolvedValue({ sessionId: 's-new', configDir: '/cfg' });
      const mage = fakeMage({ createSession, isFolderTrusted: vi.fn().mockResolvedValue(true), saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined) });
      return { createSession, store: createWorkbenchStore(mage) };
    };

    it('createSession_conLaOpcionPuesta_laPasaAMainAlCrearLaSesion', async () => {
      const { createSession, store } = creating();
      store.setState({ accounts: [claudeAccount()], tabs: [tab('a', { resumeOnReset: true, worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().ensureSession('a');

      expect(createSession).toHaveBeenCalledWith(expect.objectContaining({ resumeOnReset: true }));
    });

    it('createSession_sinLaOpcion_noMandaElCampo', async () => {
      const { createSession, store } = creating();
      store.setState({ accounts: [claudeAccount()], tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().ensureSession('a');

      expect(createSession.mock.calls[0]?.[0]).not.toHaveProperty('resumeOnReset');
    });

    it('createSession_laCuentaPasoAApi_noMandaLaOpcionQueQuedoEnLaPestana', async () => {
      const { createSession, store } = creating();
      store.setState({ accounts: [claudeAccount({ apiBilled: true })], tabs: [tab('a', { resumeOnReset: true, worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().ensureSession('a');

      expect(createSession.mock.calls[0]?.[0]).not.toHaveProperty('resumeOnReset');
    });
  });

  it('setActiveModel_runtimePropioConSesionViva_cambiaElModeloYHablaConLaSesion', () => {
    const setModel = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ setModel, saveConversationPrefs: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'custom:decisiones', model: 'kev' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().setActiveModel('jev');

    expect(store.getState().tabs[0]?.model).toBe('jev');
    expect(setModel).toHaveBeenCalledWith({ sessionId: 's-a', model: 'jev' });
  });

  it('setActiveModel_runtimePropioSinSesion_cambiaElModeloDeLaPestaña', () => {
    const store = createWorkbenchStore(fakeMage({ saveConversationPrefs: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'custom:decisiones', model: 'kev' }], activeTabId: 'a', splitLayout: singleLeaf('a') });

    store.getState().setActiveModel('jev');

    expect(store.getState().tabs[0]?.model).toBe('jev');
  });

  it('setActiveModel_idConSaltoDeLinea_noCambiaNada', () => {
    const setModel = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ setModel, saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'custom:decisiones', model: 'kev' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().setActiveModel('jev\nkev');

    expect(store.getState().tabs[0]?.model).toBe('kev');
    expect(setModel).not.toHaveBeenCalled();
  });

  it('setActiveModel_codexSinHilo_noGuardaPreferenciasBajoElUuidDeMage', () => {
    const saveConversationPrefs = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveConversationPrefs, setModel: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'codex', model: 'gpt-6-luna' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().setActiveModel('gpt-6');

    expect(saveConversationPrefs).not.toHaveBeenCalled();
  });

  it('forgetMissingConversation_codexRestauradaConUuidHuerfano_olvidaElIdAvisaYPersisteSinEl', async () => {
    vi.useFakeTimers();
    const saveWorkspace = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveWorkspace }));
    store.setState({ tabs: [{ ...tab('a'), provider: 'codex', resumeSessionId: 'mage-uuid-huerfano' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: {} });

    store.getState().forgetMissingConversation('a', 'mage-uuid-huerfano');
    await vi.runAllTimersAsync();
    vi.useRealTimers();

    expect(store.getState().tabs[0]?.resumeSessionId).toBeUndefined();
    expect(store.getState().missingConversationByChat).toEqual({ a: 'codex' });
    const saved = saveWorkspace.mock.calls.at(-1)?.[0] as { tabs: readonly object[] } | undefined;
    expect(saved?.tabs).toHaveLength(1);
    expect('sessionId' in (saved?.tabs[0] ?? { sessionId: 'sin guardar' })).toBe(false);
  });

  it('forgetMissingConversation_conSesionVivaOIdDistinto_noTocaLaPestaña', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    const codex = { ...tab('a'), provider: 'codex', resumeSessionId: 'thread-1' };
    store.setState({ tabs: [codex], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().forgetMissingConversation('a', 'thread-1');
    store.setState({ sessionIdByChat: {} });
    store.getState().forgetMissingConversation('a', 'otro-id');

    expect(store.getState().tabs[0]?.resumeSessionId).toBe('thread-1');
    expect(store.getState().missingConversationByChat).toEqual({});
  });

  it('forgetMissingConversation_pestañaClaude_noTocaLaPestaña', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [{ ...tab('a'), resumeSessionId: 's-1' }], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: {} });

    store.getState().forgetMissingConversation('a', 's-1');

    expect(store.getState().tabs[0]?.resumeSessionId).toBe('s-1');
  });

  it('deleteConversation_hiloDeCodexConPestañaViva_cierraEsaPestaña', async () => {
    // closeMatchingTab: el historial borra por el hilo; la pestaña viva de Codex tiene otro id de sesión.
    const store = createWorkbenchStore(
      fakeMage({
        closeSession: vi.fn().mockResolvedValue({ background: false }),
        deleteConversation: vi.fn().mockResolvedValue(undefined),
        listConversations: vi.fn().mockResolvedValue([]),
        saveWorkspace: vi.fn().mockResolvedValue(undefined),
        releaseConversationLock: vi.fn().mockResolvedValue(undefined),
      }),
    );
    store.setState({ tabs: [{ ...tab('a'), provider: 'codex', resumeSessionId: 'thread-1' }], activeTabId: 'a', activeAccountId: tab('a').accountId, splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    await store.getState().deleteConversation('thread-1', 'C:\\proyecto');

    expect(store.getState().tabs.some((t) => t.id === 'a')).toBe(false);
  });

  it('handleEvent_segundoPlanoCaducadoEnMain_quitaLaFilaSinPararDeNuevo', async () => {
    // La caducidad la lleva main, que para la sesión tras avisar.
    const stop = vi.fn();
    const store = createWorkbenchStore(fakeMage({ stop, closeSession: vi.fn().mockResolvedValue({ background: true }), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });
    await store.getState().closeTab('a');

    store.getState().handleEvent('s-a', { kind: 'background_expired' });

    expect(store.getState().backgroundSessions).toEqual({});
    expect(stop).not.toHaveBeenCalled();
  });

  it('handleEvent_sesionYaParada_ignoraElEventoRezagado', () => {
    const store = createWorkbenchStore(fakeMage({}));

    store.getState().handleEvent('s-fantasma', { kind: 'stream_delta', text: 'hola' });

    expect(store.getState().backgroundSessions).toEqual({});
    expect(store.getState().blocksByChat).toEqual({});
  });

  it('discardBackgroundSession_conversacionReclamada_paraElCliYLaSacaDelMapa', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ stop, closeSession: vi.fn().mockResolvedValue({ background: true }), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });
    await store.getState().closeTab('a');

    await store.getState().discardBackgroundSession('s-a');

    expect(stop).toHaveBeenCalledWith('s-a');
    expect(store.getState().backgroundSessions).toEqual({});
  });

  // El historial habla con el id de la CONVERSACIÓN y el segundo plano va por la sesión viva.
  // En Codex y agy no coinciden (hilo frente a UUID de Mage), así que ni se bloqueaba el mover ni se paraba el CLI.
  const backgroundStore = async (provider: Tab['provider'], over: Partial<MageApi> = {}) => {
    const store = createWorkbenchStore(fakeMage({
      closeSession: vi.fn().mockResolvedValue({ background: true }), saveWorkspace: vi.fn().mockResolvedValue(undefined),
      listConversations: vi.fn().mockResolvedValue([]), deleteConversation: vi.fn().mockResolvedValue(undefined), ...over,
    }));
    const resumeSessionId = provider === 'codex' ? 'thread-1' : undefined;
    store.setState({ tabs: [{ ...tab('a'), provider, resumeSessionId }], activeTabId: 'a', activeAccountId: tab('a').accountId, splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });
    await store.getState().closeTab('a');
    return store;
  };
  const historyItem = (sessionId: string): ConversationSummary => ({ sessionId, cwd: 'C:\\proyecto', title: 'fondo', updatedAtMs: 0 } as ConversationSummary);

  it('openConversationInNewWindow_codexTrabajandoEnSegundoPlano_seBloqueaSinAbrirVentana', async () => {
    const openWindowWithTab = vi.fn();
    const store = await backgroundStore('codex', { openWindowWithTab, stop: vi.fn().mockResolvedValue(undefined) });

    await expect(store.getState().openConversationInNewWindow(historyItem('thread-1'))).rejects.toThrow(/segundo plano/);

    expect(openWindowWithTab).not.toHaveBeenCalled();
    expect(store.getState().backgroundSessions['s-a']?.conversationId).toBe('thread-1');
  });

  it('deleteConversation_codexEnSegundoPlano_paraSuCliPorLaSesionViva', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const store = await backgroundStore('codex', { stop });

    await store.getState().deleteConversation('thread-1', 'C:\\proyecto');

    expect(stop).toHaveBeenCalledWith('s-a');
    expect(store.getState().backgroundSessions).toEqual({});
  });

  it('deleteConversation_claudeEnSegundoPlano_paraSuCliComoAntes', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const store = await backgroundStore('claude', { stop });

    await store.getState().deleteConversation('s-a', 'C:\\proyecto');

    expect(stop).toHaveBeenCalledWith('s-a');
    expect(store.getState().backgroundSessions).toEqual({});
  });

  it('handleEvent_agyCerradaAntesDeSuHilo_apuntaLaConversacionAlLlegarSessionInit', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const store = await backgroundStore('agy', { stop });
    expect(store.getState().backgroundSessions['s-a']?.conversationId).toBeUndefined();

    store.getState().handleEvent('s-a', { kind: 'session_init', sessionId: 'cascade-1', model: 'm', tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [] });
    await store.getState().deleteConversation('cascade-1', 'C:\\proyecto');

    expect(stop).toHaveBeenCalledWith('s-a');
  });
});

describe('setActiveTab', () => {
  it('setActiveTab_pestanaYaVisibleEnOtroPanel_soloCambiaElFocoYNoReordena', () => {
    // Si se intercambiaran los dos paneles, cada clic de foco los barajaría bajo el cursor.
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    // Arbol literal: dos paneles hermanos. Se construye a mano y no con un helper para que el test
    // fije la FORMA que espera, no la que devuelva la implementacion de turno.
    const dividido = { kind: "split" as const, direction: "row" as const, ratio: 0.5, a: singleLeaf("a"), b: singleLeaf("b") };
    store.setState({ tabs: [tab('a'), tab('b')], activeTabId: 'a', splitLayout: dividido });

    store.getState().setActiveTab('b');

    expect(store.getState().activeTabId).toBe('b');
    expect(store.getState().splitLayout).toEqual(dividido); // el arbol NO se toca
  });

  // CAMBIO DE COMPORTAMIENTO (grupos de pestañas): antes la pestaña no visible SUSTITUIA el contenido
  // del panel enfocado; ahora se AÑADE a la barra de ese panel y queda activa en el. Es lo que hace
  // que cada panel tenga su propia lista en vez de una sola barra global.
  it('setActiveTab_pestanaNoVisible_entraEnLaBarraDelPanelEnfocadoYQuedaActiva', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a'), tab('c')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    store.getState().setActiveTab('c');

    expect(store.getState().activeTabId).toBe('c');
    expect(store.getState().splitLayout).toEqual({ kind: 'leaf', tabIds: ['a', 'c'], activeTabId: 'c' });
  });

  it('setActiveTab_laMismaPestana_noTocaElArbol', () => {
    const store = createWorkbenchStore(fakeMage());
    const antes = singleLeaf('a');
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: antes });

    store.getState().setActiveTab('a');

    expect(store.getState().splitLayout).toBe(antes);
  });
});

describe('ensureSession', () => {
  const sesionCreada = { sessionId: 's-1', configDir: 'C:\\Users\\u\\.claude' };

  it('ensureSession_dosLlamadasSolapadas_creaUNASolaSesion', async () => {
    // Entre mirar el mapa y que responda `createSession` hay un viaje de IPC entero, y la segunda llamada vería
    // `undefined` también: DOS procesos `claude` para una sola pestaña.
    let resolverCreate: ((value: typeof sesionCreada) => void) | undefined;
    const createSession = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolverCreate = resolve as (value: typeof sesionCreada) => void;
        }),
    );
    const store = createWorkbenchStore(
      fakeMage({ createSession, isFolderTrusted: vi.fn().mockResolvedValue(true), saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined) }),
    );
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    const primera = store.getState().ensureSession('a');
    const segunda = store.getState().ensureSession('a');
    // Se espera a que `createSession` llegue de verdad: antes hay una comprobacion de confianza de la
    // carpeta (asincrona), asi que resolver a pelo dejaria `resolverCreate` sin asignar y el test
    // colgado. Lo que se comprueba —una sola creacion para dos llamadas solapadas— no cambia.
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());
    resolverCreate?.(sesionCreada);

    expect(await primera).toBe('s-1');
    expect(await segunda).toBe('s-1');
    expect(createSession).toHaveBeenCalledTimes(1);
  });

  it('ensureSession_pestanaConTarea_mandaTaskIdUnaVez', async () => {
    const createSession = vi.fn().mockResolvedValue(sesionCreada);
    const store = createWorkbenchStore(
      fakeMage({ createSession, isFolderTrusted: vi.fn().mockResolvedValue(true), saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined) }),
    );
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });
    store.getState().attachTaskToTab('a', 't1');

    await store.getState().ensureSession('a');
    store.setState({ sessionIdByChat: {} }); // la sesión se pierde
    await store.getState().ensureSession('a');

    expect(createSession).toHaveBeenCalledTimes(2);
    expect(createSession.mock.calls[0]?.[0]).toMatchObject({ taskId: 't1' });
    expect(createSession.mock.calls[1]?.[0]).not.toHaveProperty('taskId');
  });

  it('attachTaskToTab_idVacio_lanza', () => {
    const store = createWorkbenchStore(fakeMage());

    expect(() => store.getState().attachTaskToTab('a', '')).toThrow('"taskId":""');
    expect(() => store.getState().attachTaskToTab('', 't1')).toThrow('"tabId":""');
  });

  it('ensureSession_conSesionYaViva_noVuelveACrear', async () => {
    const createSession = vi.fn();
    const store = createWorkbenchStore(fakeMage({ createSession }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-vieja' } });

    expect(await store.getState().ensureSession('a')).toBe('s-vieja');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('ensureSession_pestanaCerradaMientrasArrancaba_paraLaSesionYLanza', async () => {
    // Sin la guarda se resucitaría el mapa de una pestaña muerta y el proceso del CLI se quedaría sin nadie que lo
    // parase, porque `closeTab` ya habría pasado por ahí.
    const stop = vi.fn().mockResolvedValue(undefined);
    let resolverCreate: ((value: typeof sesionCreada) => void) | undefined;
    const createSession = vi.fn().mockImplementation(
      () =>
        new Promise((resolve) => {
          resolverCreate = resolve as (value: typeof sesionCreada) => void;
        }),
    );
    const store = createWorkbenchStore(fakeMage({ createSession, stop, isFolderTrusted: vi.fn().mockResolvedValue(true), saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    const arranque = store.getState().ensureSession('a');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());
    store.setState({ tabs: [] }); // la pestaña se cierra a mitad del round-trip
    resolverCreate?.(sesionCreada);

    await expect(arranque).rejects.toThrow(/se cerro mientras arrancaba/i);
    expect(stop).toHaveBeenCalledWith('s-1');
    expect(store.getState().sessionIdByChat.a).toBeUndefined();
  });

  it('ensureSession_carpetaSinAutorizar_preguntaYNoArrancaSiSeDiceQueNo', async () => {
    // La frontera: lanzar el CLI en una carpeta ejecuta sus hooks, asi que si no esta autorizada hay
    // que PREGUNTAR y esperar. Que main lo vuelva a comprobar por su cuenta no quita que el renderer
    // tenga que hacerlo: si no, el usuario veria un error en vez de un dialogo.
    const createSession = vi.fn();
    const store = createWorkbenchStore(fakeMage({ createSession, isFolderTrusted: vi.fn().mockResolvedValue(false) }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    const arranque = store.getState().ensureSession('a');
    await vi.waitFor(() => expect(store.getState().trustRequests).toHaveLength(1));
    expect(createSession).not.toHaveBeenCalled();

    await store.getState().answerTrustRequest(store.getState().trustRequests[0] ?? '', false);

    await expect(arranque).rejects.toThrow(/no autorizada/i);
    expect(createSession).not.toHaveBeenCalled();
    expect(store.getState().trustRequests).toHaveLength(0);
  });

  it('ensureSession_carpetaAutorizadaEnElDialogo_laGuardaYArranca', async () => {
    const createSession = vi.fn().mockResolvedValue(sesionCreada);
    const saveSettings = vi.fn(() => Promise.resolve());
    const store = createWorkbenchStore(
      fakeMage({
        createSession,
        saveSettings,
        isFolderTrusted: vi.fn().mockResolvedValue(false),
        saveWorkspace: vi.fn().mockResolvedValue(undefined),
        saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
      }),
    );
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    const arranque = store.getState().ensureSession('a');
    await vi.waitFor(() => expect(store.getState().trustRequests).toHaveLength(1));
    await store.getState().answerTrustRequest(store.getState().trustRequests[0] ?? '', true);

    expect(await arranque).toBe('s-1');
    expect(store.getState().settings.trustedFolders).toHaveLength(1);
    // Guardado SIN debounce: main decide leyendo el fichero, y la sesion arranca en cuanto se contesta.
    expect(saveSettings).toHaveBeenCalled();
  });

  it('ensureSession_pestanaInexistente_lanzaConElId', async () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ tabs: [], activeTabId: '', splitLayout: singleLeaf('') });

    await expect(store.getState().ensureSession('fantasma')).rejects.toThrow(/fantasma/);
  });
});

describe('hydrateBlocks', () => {
  const bloque = (id: string): { kind: 'user'; id: string; text: string; time: string; attachments: readonly never[]; nativeId: null } => ({
    kind: 'user',
    id,
    text: id,
    time: '12:00',
    attachments: [],
    nativeId: null,
  });

  it('hydrateBlocks_conUnMensajeYaEscrito_anteponeElHistorialEnVezDeDescartarlo', () => {
    // El bloque optimista del usuario no debe hacer que la hidratación se rinda PARA SIEMPRE: el historial no volvería
    // hasta cerrar y reabrir la pestaña.
    const store = createWorkbenchStore(fakeMage());
    // Pestaña REABIERTA del historial: hay historial en disco que rescatar.
    store.setState({ tabs: [tab('a', { resumeSessionId: 's-vieja' })], blocksByChat: { a: [bloque('mio')] } });

    store.getState().hydrateBlocks('a', [bloque('h1'), bloque('h2')]);

    expect(store.getState().blocksByChat.a?.map((b) => b.id)).toEqual(['h1', 'h2', 'mio']);
  });

  it('hydrateBlocks_chatVacio_poneElHistorialTalCual', () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ blocksByChat: {} });

    store.getState().hydrateBlocks('a', [bloque('h1')]);

    expect(store.getState().blocksByChat.a?.map((b) => b.id)).toEqual(['h1']);
  });

  it('hydrateBlocks_dosVecesElMismoHistorial_noLoDuplica', () => {
    const store = createWorkbenchStore(fakeMage());
    const historial = [bloque('h1'), bloque('h2')];
    store.setState({ blocksByChat: {} });

    store.getState().hydrateBlocks('a', historial);
    store.getState().hydrateBlocks('a', historial);

    expect(store.getState().blocksByChat.a?.map((b) => b.id)).toEqual(['h1', 'h2']);
  });

  // Conversación NUEVA (sin
  // `resumeSessionId`): el primer `open()` no encuentra .jsonl, asi que el chat arranca sin hidratar y
  // sus bloques llevan ids del STREAM (`blk<n>`). Al acabar el turno llega la transcripcion con ids de
  // TRANSCRIPCION (`tb-<i>-<slot>`), que no coinciden con ninguno: la guarda de idempotencia no casa y
  // se antepone entero el mismo turno que ya esta abajo.
  it('hydrateBlocks_conversacionNuevaConSuPrimerTurnoEnPantalla_noDuplicaElTurno', () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage());
    store.setState({
      tabs: [tab('a')], // sin resumeSessionId: no viene del historial
      blocksByChat: { a: [bloque('blk1'), bloque('blk2')] },
    });

    // Act: la transcripcion del turno que acaba de terminar, con sus ids propios.
    store.getState().hydrateBlocks('a', [bloque('tb-0-0'), bloque('tb-0-1')]);

    // Assert
    expect(store.getState().blocksByChat.a?.map((b) => b.id)).toEqual(['blk1', 'blk2']);
  });

  it('hydrateBlocks_primeroLaColaYDespuesTodo_sustituyeLaColaSinDuplicarNiPerderLoVivo', () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ tabs: [tab('a', { resumeSessionId: 's-grande' })], blocksByChat: {} });
    store.getState().hydrateBlocks('a', [bloque('tb-8-0'), bloque('tb-9-0')]);
    store.setState((s) => ({ blocksByChat: { a: [...(s.blocksByChat.a ?? []), bloque('blk1')] } }));

    store.getState().hydrateBlocks('a', [bloque('tb-0-0'), bloque('tb-1-0'), bloque('tb-8-0'), bloque('tb-9-0')]);

    expect(store.getState().blocksByChat.a?.map((b) => b.id)).toEqual(['tb-0-0', 'tb-1-0', 'tb-8-0', 'tb-9-0', 'blk1']);
  });

  it('hydrateBlocks_sinBloques_esNoOp', () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ blocksByChat: { a: [bloque('mio')] } });

    store.getState().hydrateBlocks('a', []);

    expect(store.getState().blocksByChat.a?.map((b) => b.id)).toEqual(['mio']);
  });
});

// El workspace se guarda con DEBOUNCE, o sea desde un `setTimeout`. Un callback de temporizador corre
// fuera de toda pila de llamada: lo que escape de ahi no lo recoge ningun `try` ni ningun `await`, y
// Vitest lo reporta como "unhandled error" en el fichero de test que tocara estar corriendo — que ni
// siquiera tiene por que ser este. Paso en CI el 2026-09-18 y el error aparecia en
// `src/main/engine/proxy/streamTranslator.test.ts`, que no toca el renderer ni de lejos.
describe('persistencia con debounce', () => {
  const tabDePrueba = (id: string): Tab =>
    ({ id, accountId: '.claude', title: id, cwd: 'C:/tmp', model: 'sonnet', provider: 'claude' }) as Tab;

  // AVISO sobre esta seccion, para quien venga detras: el temporizador de persistencia es de MODULO y
  // `vitest.config.ts` corre con `isolate: false`, asi que el estado de este debounce se comparte entre
  // tests y entre FICHEROS. Por eso aqui solo hay aserciones que no dependen del orden. En concreto:
  // NO se puede escribir un test que falle cuando el callback del temporizador lanza, porque Vitest no
  // lo reporta como test fallido sino como "unhandled error" del fichero que tocara estar corriendo —
  // que es exactamente como se manifesto en CI el 2026-09-18, apareciendo en `streamTranslator.test.ts`.
  // La prueba de ese arreglo es CI en verde, no un `expect`.
  it('saveWorkspaceQueNoDevuelvePromesa_seLlamaIgual', () => {
    vi.useFakeTimers();
    try {
      // `vi.fn()` sin `mockResolvedValue` devuelve `undefined`: es el doble que reventaba en CI con
      // "Cannot read properties of undefined (reading 'catch')".
      const guardar = vi.fn();
      const store = createWorkbenchStore(fakeMage({ saveWorkspace: guardar }));
      store.setState({ tabs: [tabDePrueba('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

      store.getState().renameTab('a', 'un nombre nuevo');
      vi.runAllTimers();

      expect(guardar).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('storeNuevo_cancelaLaEscrituraPendienteDelAnterior', () => {
    vi.useFakeTimers();
    try {
      const guardarViejo = vi.fn().mockResolvedValue(undefined);
      const viejo = createWorkbenchStore(fakeMage({ saveWorkspace: guardarViejo }));
      viejo.setState({ tabs: [tabDePrueba('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });
      viejo.getState().renameTab('a', 'cambio que queda pendiente de escribir');

      // Crear el store siguiente (otro fichero de test, u otra recarga de HMR) invalida esa escritura:
      // ese temporizador apunta al `getState` y al cliente del store viejo.
      createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
      vi.runAllTimers();

      expect(guardarViejo).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});

// Mover una pestaña a una ventana NUEVA por el transporte «pull», y lo que no se mueve.
describe('pestaña a otra ventana', () => {
  const ACCOUNT = 'C:\\Users\\u\\.claude';
  const account = { id: ACCOUNT, alias: 'principal' } as Account;

  it('openInNewWindow_pestañaOciosa_laEntregaAMainYLaCierraAqui', async () => {
    const openWindowWithTab = vi.fn().mockResolvedValue('w2');
    const store = createWorkbenchStore(fakeMage({ openWindowWithTab, saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a'), tab('b')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    await store.getState().openInNewWindow('b');

    expect(openWindowWithTab).toHaveBeenCalledWith(expect.objectContaining({ id: 'b', cwd: 'C:\\proyecto' }));
    expect(store.getState().tabs.map((t) => t.id)).toEqual(['a']);
  });

  it('openInNewWindow_turnoEnMarcha_lanzaConElMotivoYNoLaMueve', async () => {
    const openWindowWithTab = vi.fn();
    const store = createWorkbenchStore(fakeMage({ openWindowWithTab }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', statusByChat: { a: 'streaming' } });

    await expect(store.getState().openInNewWindow('a')).rejects.toThrow(/turno en marcha/);
    expect(openWindowWithTab).not.toHaveBeenCalled();
    expect(store.getState().tabs).toHaveLength(1);
  });

  it('dropTabOutside_mainNoLaMueve_laPestañaSeQuedaAqui', async () => {
    const store = createWorkbenchStore(fakeMage({ dropTabOutside: vi.fn().mockResolvedValue('none') }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a' });

    await store.getState().dropTabOutside('a');

    expect(store.getState().tabs).toHaveLength(1);
  });

  // Mover la última pestaña: la ventana secundaria que se queda vacía se cierra sola; la principal no.
  describe('ventana que se queda vacía', () => {
    const currentWindow = (windowId: string) => vi.fn<MageApi['listWindows']>().mockResolvedValue([{ windowId, isCurrent: true }]);
    const moveApi = (listWindows: Mock<MageApi['listWindows']>,closeWindow = vi.fn().mockResolvedValue(undefined)) => ({
      closeWindow,
      mageApi: fakeMage({ moveTabToWindow: vi.fn().mockResolvedValue(undefined), listWindows, closeWindow, saveWorkspace: vi.fn().mockResolvedValue(undefined) }),
    });

    it('moveTabToWindow_ultimaPestanaDeSecundaria_cierraLaVentana', async () => {
      const { closeWindow, mageApi } = moveApi(currentWindow('w2'));
      const store = createWorkbenchStore(mageApi);
      store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().moveTabToWindow('a', 'main');

      expect(closeWindow).toHaveBeenCalledTimes(1);
    });

    it('moveTabToWindow_ultimaPestanaDeLaPrincipal_noCierra', async () => {
      const { closeWindow, mageApi } = moveApi(currentWindow(MAIN_WINDOW_ID));
      const store = createWorkbenchStore(mageApi);
      store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().moveTabToWindow('a', 'w2');

      expect(closeWindow).not.toHaveBeenCalled();
    });

    it('moveTabToWindow_quedanPestanas_noCierra', async () => {
      const { closeWindow, mageApi } = moveApi(currentWindow('w2'));
      const store = createWorkbenchStore(mageApi);
      store.setState({ tabs: [tab('a'), tab('b')], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().moveTabToWindow('b', 'main');

      expect(closeWindow).not.toHaveBeenCalled();
    });

    it('dropTabOutside_noMovida_noCierra', async () => {
      const closeWindow = vi.fn().mockResolvedValue(undefined);
      const store = createWorkbenchStore(fakeMage({ dropTabOutside: vi.fn().mockResolvedValue('none'), listWindows: currentWindow('w2'), closeWindow }));
      store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

      await store.getState().dropTabOutside('a');

      expect(closeWindow).not.toHaveBeenCalled();
    });
  });

  it('adoptTab_idYaOcupadoEnEstaVentana_leDaUnoNuevo', () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ accounts: [account], tabs: [tab('tab1')], activeTabId: 'tab1', splitLayout: singleLeaf('tab1') });

    store.getState().adoptTab({ ...tab('tab1', { title: 'llegada' }) } as never);

    const ids = store.getState().tabs.map((t) => t.id);
    expect(new Set(ids).size).toBe(2);
    expect(store.getState().tabs[1]?.title).toBe('llegada');
    expect(store.getState().activeTabId).toBe(ids[1]);
  });

  it('adoptPendingTabs_adoptaLoQueEsperabaAEstaVentana', async () => {
    const store = createWorkbenchStore(
      fakeMage({ takePendingTabs: vi.fn().mockResolvedValue([tab('x', { title: 'movida' })]), saveWorkspace: vi.fn().mockResolvedValue(undefined) }),
    );
    store.setState({ accounts: [account], tabs: [], activeTabId: '' });

    await store.getState().adoptPendingTabs();

    expect(store.getState().tabs.map((t) => t.title)).toEqual(['movida']);
  });
});

// El `＋` de una barra NO abre el formulario de «Nueva conversación»: crea la pestaña directamente, en carpeta
// temporal y con los valores por defecto. El diálogo es la acción secundaria (`openNewTabDialog`), que es lo único que
// debe encender `newTabOpen`.
describe('pestaña nueva sin formulario', () => {
  function accountsState(): Account[] {
    return [
      {
        id: 'C:\\Users\\u\\.claude',
        monogram: 'P',
        alias: 'principal',
        provider: 'Claude',
        providerId: 'claude',
        apiBilled: false,
        defaultModel: 'sonnet',
        accent: { base: '#888', tint: '#888', bgActive: '#888', borderInactive: '#888', solid: '#888' },
        activity: 'idle',
        usage: { fiveHour: { pct: 0, label: '' }, weekly: { pct: 0, label: '' } },
        email: null,
        loginStatus: 'logged_in',
        isMain: true,
      },
    ];
  }

  it('addTabToPane_conCuentaActiva_creaLaPestanaEnEsePanelSinAbrirElDialogo', async () => {
    // Arrange
    const store = createWorkbenchStore(
      fakeMage({ getScratchDir: vi.fn().mockResolvedValue('C:\\tmp\\scratch'), saveWorkspace: vi.fn().mockResolvedValue(undefined) }),
    );
    store.setState({
      accounts: accountsState(),
      activeAccountId: 'C:\\Users\\u\\.claude',
      tabs: [tab('a'), tab('b')],
      activeTabId: 'a',
      splitLayout: { kind: 'split', direction: 'row', ratio: 0.5, a: singleLeaf('a'), b: singleLeaf('b') },
    });

    // Act
    await store.getState().addTabToPane(['b']);

    // Assert
    const state = store.getState();
    expect(state.newTabOpen).toBe(false);
    expect(state.tabs).toHaveLength(3);
    expect(state.tabs[2]?.cwd).toBe('C:\\tmp\\scratch');
    expect(findLeafPath(state.splitLayout, state.activeTabId)).toEqual(['b']);
  });

  // Quien solo tiene un proveedor local (sin cuentas) puede conversar.
  it('createConversation_sinCuentasConProveedorLocal_abrePestanaDelRuntimeSinCuenta', async () => {
    const store = createWorkbenchStore(fakeMage({ getScratchDir: vi.fn().mockResolvedValue('C:\\tmp\\scratch'), saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    const ollama = { id: 'custom:ollama', label: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', hasApiKey: false, models: [{ id: 'qwen3', label: 'qwen3' }] };
    store.setState((s) => ({ accounts: [], activeAccountId: '', settings: { ...s.settings, customProviders: [ollama] } }));

    await store.getState().createConversation();

    expect(store.getState().tabs.at(-1)).toMatchObject({ accountId: '', accountAlias: 'Ollama', provider: 'custom:ollama', model: 'qwen3', cwd: 'C:\\tmp\\scratch' });
  });

  it('createConversation_sinCuentasNiProveedores_noAbreNada', async () => {
    const store = createWorkbenchStore(fakeMage({ getScratchDir: vi.fn().mockResolvedValue('C:\\tmp\\scratch') }));
    store.setState({ accounts: [], activeAccountId: '' });

    await store.getState().createConversation();

    expect(store.getState().tabs).toHaveLength(0);
  });

  it('newTab_sinCuentaParaClaude_lanza', async () => {
    const store = createWorkbenchStore(fakeMage());

    await expect(store.getState().newTab({ accountId: '', cwd: 'C:\\p', model: 'sonnet', provider: 'claude' })).rejects.toThrow(/cuenta=""/);
  });

  // «Nuevo chat» con el ajuste 'lastProject' nace en la carpeta del proyecto mas reciente.
  function historyItem(cwd: string, updatedAtMs: number): ConversationSummary {
    return { sessionId: `s-${updatedAtMs}`, configDir: 'C:\\Users\\u\\.claude', cwd, title: 't', updatedAtMs, sizeBytes: 1, isScheduled: false };
  }

  async function createWithLastProject(existsDirs: MageApi['existsDirs'], folder?: ConversationFolderChoice): Promise<string | undefined> {
    const store = createWorkbenchStore(
      fakeMage({ getScratchDir: vi.fn().mockResolvedValue('C:\\tmp\\scratch'), saveWorkspace: vi.fn().mockResolvedValue(undefined), existsDirs }),
    );
    store.setState((s) => ({
      accounts: accountsState(),
      activeAccountId: 'C:\\Users\\u\\.claude',
      settings: { ...s.settings, newConversationFolder: 'lastProject' },
      conversationHistory: [historyItem('C:\\src\\viejo', 1), historyItem('C:\\src\\borrado', 3), historyItem('C:\\src\\nuevo', 2)],
    }));
    await store.getState().createConversation(folder);
    return store.getState().tabs.at(-1)?.cwd;
  }

  // La pantalla sin pestañas crea en el proyecto elegido, y su «＋ Nuevo chat», siempre
  // en la temporal, diga lo que diga el ajuste.
  it('createConversation_carpetaExistente_laUsaSinAviso', async () => {
    // Arrange
    const existsDirs = vi.fn().mockResolvedValue([true]);

    // Act
    const cwd = await createWithLastProject(existsDirs, { cwd: 'C:\\src\\elegido' });

    // Assert: solo se comprueba la elegida (no el ajuste «último proyecto») y no se avisa.
    expect(cwd).toBe('C:\\src\\elegido');
    expect(existsDirs).toHaveBeenCalledTimes(1);
    expect(existsDirs).toHaveBeenCalledWith(['C:\\src\\elegido']);
    expect(useNotificationStore.getState().toasts.filter((n) => n.source === 'conversation')).toHaveLength(0);
  });

  it('createConversation_carpetaInexistente_temporalConElMismoProyectoYAviso', async () => {
    // Arrange
    const store = createWorkbenchStore(
      fakeMage({ getScratchDir: vi.fn().mockResolvedValue('C:\\tmp\\scratch'), saveWorkspace: vi.fn().mockResolvedValue(undefined), existsDirs: vi.fn().mockResolvedValue([false]) }),
    );
    store.setState({ accounts: accountsState(), activeAccountId: 'C:\\Users\\u\\.claude' });

    // Act
    await store.getState().createConversation({ cwd: 'C:\\src\\borrado', projectId: 'proyecto-1' });

    // Assert
    const tab = store.getState().tabs.at(-1);
    expect(tab?.cwd).toBe('C:\\tmp\\scratch');
    expect(tab?.projectId).toBe('proyecto-1');
    const avisos = useNotificationStore.getState().toasts.filter((n) => n.source === 'conversation');
    expect(avisos).toHaveLength(1);
    expect(avisos[0]?.level).toBe('info');
    expect(avisos[0]?.title).toContain('C:\\src\\borrado');
  });

  it('createConversation_falloAlComprobarLaCarpeta_laUsaTalCual', async () => {
    const cwd = await createWithLastProject(vi.fn().mockRejectedValue(new Error('IPC caído')), { cwd: 'C:\\src\\elegido' });

    expect(cwd).toBe('C:\\src\\elegido');
  });

  it('createConversation_conScratch_usaLaTemporalAunqueElAjusteDigaUltimoProyecto', async () => {
    const existsDirs = vi.fn().mockResolvedValue([true, true, true]);

    const cwd = await createWithLastProject(existsDirs, { scratch: true });

    expect(cwd).toBe('C:\\tmp\\scratch');
    expect(existsDirs).not.toHaveBeenCalled();
  });

  it('createConversation_carpetaVacia_sigueElAjuste', async () => {
    const cwd = await createWithLastProject(vi.fn().mockResolvedValue([false, true, true]), {});

    expect(cwd).toBe('C:\\src\\nuevo');
  });

  it('createConversation_ultimoProyecto_usaElMasRecienteQueExiste', async () => {
    const cwd = await createWithLastProject(vi.fn().mockResolvedValue([false, true, true]));

    expect(cwd).toBe('C:\\src\\nuevo');
  });

  it('createConversation_ultimoProyectoNingunoExiste_caeALaTemporal', async () => {
    const cwd = await createWithLastProject(vi.fn().mockResolvedValue([false, false, false]));

    expect(cwd).toBe('C:\\tmp\\scratch');
  });

  it('createConversation_ultimoProyectoFallaLaConsulta_caeALaTemporal', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const cwd = await createWithLastProject(vi.fn().mockRejectedValue(new Error('EPERM')));

    expect(cwd).toBe('C:\\tmp\\scratch');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('openNewTabDialog_conCamino_abreElDialogoAncladoAEsePanel', () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage());
    store.setState({
      tabs: [tab('a'), tab('b')],
      activeTabId: 'a',
      splitLayout: { kind: 'split', direction: 'row', ratio: 0.5, a: singleLeaf('a'), b: singleLeaf('b') },
    });

    // Act
    store.getState().openNewTabDialog(['b']);

    // Assert
    expect(store.getState().newTabOpen).toBe(true);
    expect(store.getState().newTabAnchorTabId).toBe('b');
  });
});

// Renombrar una conversación de Claude: con la sesión viva, control `rename_session` (medido en 2.1.319: escribe
// `custom-title` sin modelo); sin ella, el nombre sale con `-n` en el siguiente arranque. El runtime propio usa el
// mismo control con la sesión viva (también con un turno en marcha) y, sin ella, lo manda al arrancar.
describe('renameConversation', () => {
  const RESULT = (numTurns: number) =>
    ({ kind: 'result', result: { isError: false, subtype: 'success', numTurns } }) as const;
  const RUNTIME = 'custom:ollama';

  function mounted(status: 'idle' | 'streaming', withSession = true, provider = 'claude') {
    const sendMessage = vi.fn().mockResolvedValue(undefined);
    const renameSession = vi.fn().mockResolvedValue(undefined);
    const notify = vi.fn().mockResolvedValue(undefined);
    const createSession = vi.fn().mockResolvedValue({ sessionId: 's-a', configDir: '/cfg' });
    const store = createWorkbenchStore(
      fakeMage({
        sendMessage, renameSession, notify, createSession, saveWorkspace: vi.fn().mockResolvedValue(undefined), getUsage: vi.fn().mockResolvedValue(null),
        isFolderTrusted: vi.fn().mockResolvedValue(true), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
      }),
    );
    store.setState({
      tabs: [tab('a', { provider })],
      activeTabId: 'a',
      splitLayout: singleLeaf('a'),
      sessionIdByChat: withSession ? { a: 's-a' } : {},
      statusByChat: { a: status },
    });
    return { store, sendMessage, renameSession, notify, createSession };
  }

  it('renameConversation_claudeVivo_mandaRenameSessionYNoTexto', () => {
    const { store, sendMessage, renameSession } = mounted('idle');

    store.getState().renameConversation('a', '  Nuevo nombre ');

    expect(renameSession).toHaveBeenCalledWith({ sessionId: 's-a', title: 'Nuevo nombre' });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]).toMatchObject({ title: 'Nuevo nombre' });
    expect(store.getState().tabs[0]?.pendingCliTitle).toBeUndefined();
  });

  it('renameConversation_claudeConTurnoEnMarcha_mandaElControlAlMomento', () => {
    const { store, sendMessage, renameSession } = mounted('streaming');

    store.getState().renameConversation('a', 'Nuevo');
    store.getState().handleEvent('s-a', RESULT(3));

    expect(renameSession).toHaveBeenCalledTimes(1);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('renameConversation_claudeSinSesion_saleConElSiguienteArranque', async () => {
    const { store, renameSession, createSession } = mounted('idle', false);

    store.getState().renameConversation('a', 'Nuevo');
    expect(renameSession).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]?.pendingCliTitle).toBe('Nuevo');

    await store.getState().ensureSession('a');

    expect(createSession.mock.calls[0]?.[0]).toMatchObject({ title: 'Nuevo' });
    expect(store.getState().tabs[0]?.pendingCliTitle).toBeUndefined();
  });

  it('ensureSession_claudeSinTituloPendiente_noMandaTitulo', async () => {
    const { store, createSession } = mounted('idle', false);

    await store.getState().ensureSession('a');

    expect(createSession.mock.calls[0]?.[0]).not.toHaveProperty('title');
  });

  it('renameConversation_controlRechazado_saleConElSiguienteArranque', async () => {
    const { store, renameSession, sendMessage } = mounted('idle');
    renameSession.mockRejectedValue(new Error('Sesion inexistente: s-a'));

    store.getState().renameConversation('a', 'Nuevo');
    await vi.waitFor(() => expect(store.getState().tabs[0]?.pendingCliTitle).toBe('Nuevo'));
    store.getState().handleEvent('s-a', RESULT(1));

    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('handleEvent_tituloGeneradoPorElCli_renombraLaPestaña', () => {
    const { store, renameSession } = mounted('idle');

    store.getState().handleEvent('s-a', { kind: 'session_title', title: 'Arreglo del login' });

    expect(store.getState().tabs[0]?.title).toBe('Arreglo del login');
    expect(renameSession).not.toHaveBeenCalled();
  });

  it('handleEvent_resumeOnResetCambiadoDesdeMain_marcaYDesmarcaLaPestaña', () => {
    // Arrange: lo cambia la propia sesión por el MCP, no el menú «+»: la pestaña solo se entera por el evento.
    const { store } = mounted('idle');
    expect(store.getState().tabs[0]?.resumeOnReset).toBeUndefined();
    // Act
    store.getState().handleEvent('s-a', { kind: 'resume_on_reset_changed', enabled: true });
    // Assert
    expect(store.getState().tabs[0]?.resumeOnReset).toBe(true);
    // Act
    store.getState().handleEvent('s-a', { kind: 'resume_on_reset_changed', enabled: false });
    // Assert: apagar quita la marca (como el interruptor del menú)
    expect(store.getState().tabs[0]?.resumeOnReset).toBeUndefined();
  });

  it('renameConversation_runtimeVivo_mandaElControlYNoTexto', () => {
    const { store, sendMessage, renameSession } = mounted('idle', true, RUNTIME);

    store.getState().renameConversation('a', 'Nuevo nombre');

    expect(renameSession).toHaveBeenCalledWith({ sessionId: 's-a', title: 'Nuevo nombre' });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]?.pendingCliTitle).toBeUndefined();
  });

  it('renameConversation_runtimeConTurnoEnMarcha_mandaElControlAlMomento', () => {
    const { store, sendMessage, renameSession } = mounted('streaming', true, RUNTIME);

    store.getState().renameConversation('a', 'Nuevo');
    store.getState().handleEvent('s-a', RESULT(3));

    expect(renameSession).toHaveBeenCalledTimes(1);
    expect(renameSession).toHaveBeenCalledWith({ sessionId: 's-a', title: 'Nuevo' });
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('renameConversation_runtimeSinSesion_seMandaAlArrancar', async () => {
    const { store, renameSession, sendMessage, createSession } = mounted('idle', false, RUNTIME);

    store.getState().renameConversation('a', 'Nuevo');
    expect(renameSession).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]?.pendingCliTitle).toBe('Nuevo');

    await store.getState().ensureSession('a');

    expect(createSession.mock.calls[0]?.[0]).not.toHaveProperty('title');
    expect(renameSession).toHaveBeenCalledWith({ sessionId: 's-a', title: 'Nuevo' });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]?.pendingCliTitle).toBeUndefined();
  });

  it('renameConversation_runtimeControlRechazado_quedaPendiente', async () => {
    const { store, renameSession, sendMessage } = mounted('idle', true, RUNTIME);
    renameSession.mockRejectedValue(new Error('Sesion inexistente: s-a'));

    store.getState().renameConversation('a', 'Nuevo');
    await vi.waitFor(() => expect(store.getState().tabs[0]?.pendingCliTitle).toBe('Nuevo'));
    store.getState().handleEvent('s-a', RESULT(1));

    expect(sendMessage).not.toHaveBeenCalled();
  });

  const RENAME_OUTPUT = { kind: 'local_command_output', command: 'rename', args: 'Nuevo', text: 'Session renamed to: Nuevo' } as const;
  const commandOutputs = (store: ReturnType<typeof mounted>['store']) => (store.getState().blocksByChat.a ?? []).filter((b) => b.kind === 'command-output');

  it('localCommandOutput_renameTecleadoPorElUsuario_siPintaFila', () => {
    const { store } = mounted('idle');

    store.getState().handleEvent('s-a', RENAME_OUTPUT);

    expect(commandOutputs(store)).toHaveLength(1);
  });

  it('renameConversation_proveedorSinTranscripcionDeClaude_noMandaNada', () => {
    const { store, sendMessage, renameSession } = mounted('idle');
    store.setState({ tabs: [tab('a', { provider: 'agy' })] });

    store.getState().renameConversation('a', 'Nuevo');

    expect(sendMessage).not.toHaveBeenCalled();
    expect(renameSession).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]).toMatchObject({ title: 'Nuevo' });
    expect(store.getState().tabs[0]?.pendingCliTitle).toBeUndefined();
  });

  it('sendMessageToTab_renameConNombreEnClaude_renombraConElControl', async () => {
    const { store, sendMessage, renameSession } = mounted('streaming');

    await store.getState().sendMessageToTab('a', '/rename prueba');

    expect(store.getState().tabs[0]?.title).toBe('prueba');
    expect(renameSession).toHaveBeenCalledWith({ sessionId: 's-a', title: 'prueba' });
    expect(sendMessage).not.toHaveBeenCalled();
    expect((store.getState().blocksByChat.a ?? []).filter((b) => b.kind === 'user')).toEqual([]);
  });

  it('sendMessageToTab_renameConTurnoEnMarchaEnElRuntime_renombraAlMomentoPorElControl', async () => {
    const { store, sendMessage, renameSession } = mounted('streaming', true, RUNTIME);

    await store.getState().sendMessageToTab('a', '/rename prueba');
    store.getState().handleEvent('s-a', RESULT(3));

    expect(store.getState().tabs[0]?.title).toBe('prueba');
    expect(renameSession).toHaveBeenCalledTimes(1);
    expect(renameSession).toHaveBeenCalledWith({ sessionId: 's-a', title: 'prueba' });
    expect(sendMessage).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]?.pendingCliTitle).toBeUndefined();
  });

  it('sendMessageToTab_renameSinNombre_vaAlCliComoMensaje', async () => {
    const { store, sendMessage } = mounted('idle');
    sendMessage.mockResolvedValue({ status: 'accepted' });

    await store.getState().sendMessageToTab('a', '/rename');

    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's-a', text: '/rename' }));
    expect(store.getState().tabs[0]?.title).toBe('Conversacion a');
  });

  it('sendMessageToTab_renameEnCodex_vaAlCliComoMensaje', async () => {
    const { store, sendMessage } = mounted('idle');
    sendMessage.mockResolvedValue({ status: 'accepted' });
    store.setState({ tabs: [tab('a', { provider: CODEX_PROVIDER_ID })] });

    await store.getState().sendMessageToTab('a', '/rename prueba');

    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ text: '/rename prueba' }));
    expect(store.getState().tabs[0]?.title).toBe('Conversacion a');
  });

  // La salida del `/rename` renombra la pestaña al llegar, sin esperar a releer.
  const renameOutput = (args: string, text: string) => ({ kind: 'local_command_output' as const, command: 'rename', args, text });

  it('handleEvent_localRenameConArgs_renombraPestaña', () => {
    const { store } = mounted('idle');

    store.getState().handleEvent('s-a', renameOutput('Mi nombre', 'Session renamed to: Mi nombre'));

    expect(store.getState().tabs[0]?.title).toBe('Mi nombre');
    expect(store.getState().blocksByChat.a).toEqual([expect.objectContaining({ kind: 'command-output', command: 'rename' })]);
  });

  it('handleEvent_renameSinArgs_tomaElNombreDeLaSalida', () => {
    const { store } = mounted('idle');

    store.getState().handleEvent('s-a', renameOutput('', 'Session renamed to: generado-por-el-cli'));

    expect(store.getState().tabs[0]?.title).toBe('generado-por-el-cli');
  });

  it('handleEvent_renameDuranteTurno_renombraAlLlegar', () => {
    const { store } = mounted('streaming');

    store.getState().handleEvent('s-a', renameOutput('Durante', 'Session renamed to: Durante'));

    expect(store.getState().tabs[0]?.title).toBe('Durante');
  });

  it('handleEvent_conPendingCliTitle_ganaElDelUsuario', async () => {
    const { store, sendMessage } = mounted('streaming', true, RUNTIME);
    store.getState().renameConversation('a', 'Desde la UI');

    await store.getState().sendActiveMessage('/rename Tecleado');
    store.getState().handleEvent('s-a', renameOutput('Tecleado', 'Session renamed to: Tecleado'));
    store.getState().handleEvent('s-a', RESULT(3));

    expect(store.getState().tabs[0]?.title).toBe('Tecleado');
    expect(sendMessage).not.toHaveBeenCalledWith({ sessionId: 's-a', text: '/rename Desde la UI' });
  });

  it('sendActiveMessage_primerMensajeComando_noAutotitula', async () => {
    const { store } = mounted('idle');
    store.setState({ tabs: [tab('a', { title: '' })] });

    await store.getState().sendActiveMessage('/context');
    expect(store.getState().tabs[0]?.title).toBe('');
    store.getState().handleEvent('s-a', RESULT(0));

    await store.getState().sendActiveMessage('Arregla el login');
    expect(store.getState().tabs[0]?.title).toBe('Arregla el login');
  });
});

// Dos tools en paralelo = dos can_use_tool seguidos (medido el 2026-09-28 con dos `Read` en modo
// Manual). Con un solo hueco, la segunda pisaba a la primera y el turno se colgaba para siempre.
describe('permisos en cola', () => {
  const READ = (requestId: string, toolName = 'Read') =>
    ({
      kind: 'permission_request',
      request: { requestId, toolUseId: `u-${requestId}`, toolName, input: {}, description: null, requiresUserInteraction: false, displayName: null },
    }) as const;

  function withTwoPending() {
    const answerPermission = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(
      fakeMage({ answerPermission, notify: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined) }),
    );
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });
    store.getState().handleEvent('s-a', READ('r1'));
    store.getState().handleEvent('s-a', READ('r2'));
    return { store, answerPermission };
  }

  const sendingIds = (store: ReturnType<typeof withTwoPending>['store']) =>
    (store.getState().pendingByChat['a'] ?? []).filter((p) => p.sending === true).map((p) => p.requestId);
  const permissionStates = (store: ReturnType<typeof withTwoPending>['store']) =>
    (store.getState().blocksByChat['a'] ?? []).flatMap((b) => (b.kind === 'permission' ? [b.state] : []));
  const hasErrorBlock = (store: ReturnType<typeof withTwoPending>['store']) =>
    (store.getState().blocksByChat['a'] ?? []).some((b) => b.kind === 'error');

  it('answerPermissionFor_dosPeticionesEnParalelo_cadaTarjetaContestaLaSuyaYCierraConPermissionResolved', () => {
    const { store, answerPermission } = withTwoPending();

    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r2');

    expect(answerPermission).toHaveBeenCalledWith({ sessionId: 's-a', requestId: 'r2', decision: { behavior: 'allow' } });
    expect(sendingIds(store)).toEqual(['r2']);
    expect(permissionStates(store)).toEqual(['pending', 'pending']);
    store.getState().handleEvent('s-a', { kind: 'permission_resolved', requestId: 'r2', behavior: 'allow' });
    expect(store.getState().pendingByChat['a']?.map((p) => p.requestId)).toEqual(['r1']);
    expect(store.getState().statusByChat['a']).toBe('needs_permission');

    store.getState().answerPermissionFor('a', { behavior: 'deny', message: 'no' }, 'r1');
    store.getState().handleEvent('s-a', { kind: 'permission_resolved', requestId: 'r1', behavior: 'deny' });

    expect(answerPermission).toHaveBeenLastCalledWith({ sessionId: 's-a', requestId: 'r1', decision: { behavior: 'deny', message: 'no' } });
    expect(store.getState().pendingByChat['a']).toEqual([]);
    expect(store.getState().statusByChat['a']).toBe('streaming');
    expect(permissionStates(store)).toEqual(['denied', 'allowed']);
  });

  it('answerActivePermission_conCola_contestaLaMasAntigua', () => {
    const { store, answerPermission } = withTwoPending();

    store.getState().answerActivePermission({ behavior: 'allow' });

    expect(answerPermission).toHaveBeenCalledWith(expect.objectContaining({ requestId: 'r1' }));
    expect(sendingIds(store)).toEqual(['r1']);
  });

  it('answerPermissionFor_reciboRejected_sinErrorYLaCierraElPermissionResolvedDelOtroCliente', async () => {
    const { store, answerPermission } = withTwoPending();
    answerPermission.mockResolvedValue({ status: 'rejected', reason: 'already_answered' });

    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r1');
    await answerPermission.mock.results[0]?.value;
    await Promise.resolve();

    expect(sendingIds(store)).toEqual(['r1']);
    expect(hasErrorBlock(store)).toBe(false);
    expect(store.getState().statusByChat['a']).toBe('needs_permission');
    // Ganó otro cliente denegando: la tarjeta se cierra con SU decisión, no con la de esta ventana.
    store.getState().handleEvent('s-a', { kind: 'permission_resolved', requestId: 'r1', behavior: 'deny' });
    expect(permissionStates(store)).toEqual(['denied', 'pending']);
    expect(store.getState().pendingByChat['a']?.map((p) => p.requestId)).toEqual(['r2']);
  });

  it('answerPermissionFor_laLlamadaLanza_muestraElErrorYLaPeticionVuelveAPendiente', async () => {
    const { store, answerPermission } = withTwoPending();
    answerPermission.mockRejectedValue(new Error('main no responde'));

    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r1');
    await vi.waitFor(() => expect(hasErrorBlock(store)).toBe(true));

    expect(sendingIds(store)).toEqual([]);
    expect(store.getState().pendingByChat['a']?.map((p) => p.requestId)).toEqual(['r1', 'r2']);
    expect(permissionStates(store)).toEqual(['pending', 'pending']);
    expect(store.getState().statusByChat['a']).toBe('needs_permission');
    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r1');
    expect(answerPermission).toHaveBeenCalledTimes(2);
  });

  it('answerPermissionFor_laLlamadaLanzaTrasPermissionCancelled_noResucitaLaPeticion', async () => {
    const { store, answerPermission } = withTwoPending();
    let fail: (err: Error) => void = () => undefined;
    answerPermission.mockReturnValue(new Promise((_resolve, reject) => { fail = reject; }));

    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r1');
    store.getState().handleEvent('s-a', { kind: 'permission_cancelled', requestId: 'r1' });
    fail(new Error('Permiso desconocido o ya resuelto'));
    await vi.waitFor(() => expect(hasErrorBlock(store)).toBe(true));

    expect(store.getState().pendingByChat['a']?.map((p) => p.requestId)).toEqual(['r2']);
  });

  // Si el motor lanzó al contestar, main cancela la petición. Aunque el
  // fallo llegue ANTES que su `permission_cancelled` y la tarjeta haya vuelto a pendiente, el cancelado la cierra.
  it('answerPermissionFor_laLlamadaLanzaYDespuesLlegaPermissionCancelled_laTarjetaNoQuedaPendiente', async () => {
    const { store, answerPermission } = withTwoPending();
    answerPermission.mockRejectedValue(new Error('El motor no aceptó la respuesta'));

    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r1');
    await vi.waitFor(() => expect(hasErrorBlock(store)).toBe(true));
    expect(store.getState().pendingByChat['a']?.map((p) => p.requestId)).toEqual(['r1', 'r2']);
    store.getState().handleEvent('s-a', { kind: 'permission_cancelled', requestId: 'r1' });

    expect(store.getState().pendingByChat['a']?.map((p) => p.requestId)).toEqual(['r2']);
    expect(permissionStates(store)).toEqual(['cancelled', 'pending']);
    expect(store.getState().statusByChat['a']).toBe('needs_permission');
  });

  it('answerPermissionFor_requestIdYaContestado_noContestaDosVeces', () => {
    const { store, answerPermission } = withTwoPending();
    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r1');

    store.getState().answerPermissionFor('a', { behavior: 'allow' }, 'r1');

    expect(answerPermission).toHaveBeenCalledTimes(1);
  });

  const READ_SCOPED = (requestId: string) => ({ kind: 'permission_request', request: { requestId, toolUseId: `u-${requestId}`, toolName: 'Bash', input: { command: 'npm test' }, description: null, requiresUserInteraction: false, displayName: null, allowScopes: ['session', 'always'], rule: 'Bash(npm test *)' } }) as const;

  it('answerPermissionFor_conAlcanceSesion_loMandaAMain', () => {
    const { store, answerPermission } = withTwoPending();

    store.getState().answerPermissionFor('a', { behavior: 'allow', scope: 'session' }, 'r1');

    expect(answerPermission).toHaveBeenCalledWith({ sessionId: 's-a', requestId: 'r1', decision: { behavior: 'allow', scope: 'session' } });
  });

  it('requestAlwaysAllow_peticionConSiempre_abreElAvisoSinContestar', () => {
    const { store, answerPermission } = withTwoPending();
    store.getState().handleEvent('s-a', READ_SCOPED('r9'));

    store.getState().requestAlwaysAllow('a', 'r9');

    expect(store.getState().alwaysPromptByChat.a).toBe('r9');
    expect(answerPermission).not.toHaveBeenCalled();
  });

  it('requestAlwaysAllow_peticionSinSiempre_noAbreNada', () => {
    const { store } = withTwoPending();

    store.getState().requestAlwaysAllow('a', 'r1');

    expect(store.getState().alwaysPromptByChat.a).toBeUndefined();
  });

  it('requestAlwaysAllow_sinRequestId_usaLaPrimeraDeLaCola', () => {
    const { store } = withTwoPending();
    store.setState((s) => ({ pendingByChat: { ...s.pendingByChat, a: [] } }));
    store.getState().handleEvent('s-a', READ_SCOPED('r9'));

    store.getState().requestAlwaysAllow('a');

    expect(store.getState().alwaysPromptByChat.a).toBe('r9');
  });

  it('confirmAlwaysAllow_contestaConAlcanceSiempreYCierraElAviso', () => {
    const { store, answerPermission } = withTwoPending();
    store.getState().handleEvent('s-a', READ_SCOPED('r9'));
    store.getState().requestAlwaysAllow('a', 'r9');

    store.getState().confirmAlwaysAllow('a');

    expect(answerPermission).toHaveBeenCalledWith({ sessionId: 's-a', requestId: 'r9', decision: { behavior: 'allow', scope: 'always' } });
    expect(store.getState().alwaysPromptByChat.a).toBeUndefined();
  });

  it('cancelAlwaysAllow_cierraElAvisoSinContestar', () => {
    const { store, answerPermission } = withTwoPending();
    store.getState().handleEvent('s-a', READ_SCOPED('r9'));
    store.getState().requestAlwaysAllow('a', 'r9');

    store.getState().cancelAlwaysAllow('a');

    expect(store.getState().alwaysPromptByChat.a).toBeUndefined();
    expect(answerPermission).not.toHaveBeenCalled();
  });
});

// Con «Permitir siempre aquí» concedido, la petición se contesta sola y NO se avisa de un «Permiso requerido» que el
// usuario ya dio. En las dos rutas: pestaña abierta y segundo plano.
describe('login de MCP del runtime', () => {
  it('handleEvent_mcpLoginRequired_avisoConBotonQueAbreElLogin', async () => {
    const openMcpLogin = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ openMcpLogin }));
    const event = { kind: 'mcp_login_required', server: 'gh', loginId: 'l1' } as const;

    store.getState().handleEvent('s-sin-pestana', event);
    store.getState().handleEvent('s-otra', event);

    const toasts = useNotificationStore.getState().toasts.filter((n) => n.source === 'mcp-login');
    expect(toasts).toHaveLength(1);
    expect(toasts[0]?.actions?.map((a) => a.label)).toEqual(['Iniciar sesión']);
    await toasts[0]?.actions?.[0]?.run();
    expect(openMcpLogin).toHaveBeenCalledWith('l1');
  });
});

describe('permiso auto-permitido', () => {
  const REQUEST = (toolName: string) =>
    ({
      kind: 'permission_request',
      request: { requestId: 'r1', toolUseId: 'u1', toolName, input: {}, description: null, requiresUserInteraction: false, displayName: null },
    }) as const;

  it('handleEvent_permisoContestadoPorMainConRegla_niTarjetaNiAvisoNiRespuesta', () => {
    // La regla la aplica main; el permiso no llega como petición, solo su respuesta automática.
    const answerPermission = vi.fn();
    const notify = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ answerPermission, notify }));
    store.setState({ tabs: [tab('a', { alwaysAllowTools: ['Bash'] })], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });

    store.getState().handleEvent('s-a', { kind: 'permission_auto_answered', requestId: 'r1', toolName: 'Bash', behavior: 'allow' });

    expect(answerPermission).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(store.getState().blocksByChat['a'] ?? []).toEqual([]);
    expect(store.getState().statusByChat['a']).toBe('streaming');
  });

  it('handleEvent_permisoFueraDelProyectoConRegla_noContesta', () => {
    // «Permitir siempre Bash» vale dentro del proyecto; lo de fuera siempre pregunta.
    const answerPermission = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ answerPermission, notify: vi.fn().mockResolvedValue(undefined) }));
    store.setState({ tabs: [tab('a', { alwaysAllowTools: ['Bash'] })], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });
    const outside = REQUEST('Bash');

    store.getState().handleEvent('s-a', { ...outside, request: { ...outside.request, description: 'Fuera del proyecto: rm -rf ~', outsideProject: true } });

    expect(answerPermission).not.toHaveBeenCalled();
    expect(store.getState().pendingByChat.a?.[0]?.view.allowScopes).toEqual([]);
  });

  it('handleEvent_segundoPlanoFueraDelProyectoConRegla_pideAccion', () => {
    const answerPermission = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ answerPermission, notify: vi.fn().mockResolvedValue(undefined) }));
    store.setState({
      backgroundSessions: { 's-bg': { sessionId: 's-bg', conversationId: 's-bg', title: 'fondo', accountId: 'acc', state: 'working', sinceMs: 1 } },
    });
    const outside = REQUEST('Read');

    store.getState().handleEvent('s-bg', { ...outside, request: { ...outside.request, outsideProject: true } });

    expect(answerPermission).not.toHaveBeenCalled();
    expect(store.getState().backgroundSessions['s-bg']?.state).toBe('needs_action');
  });

  it('handleEvent_permisoSinRegla_notifica', () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ notify }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' } });

    store.getState().handleEvent('s-a', REQUEST('Write'));

    expect(notify).toHaveBeenCalledWith({ title: 'Permiso requerido', body: 'Conversacion a: Write', target: { tabId: 'a', sessionId: 's-a' } });
  });

  it('handleEvent_segundoPlanoPermisoContestadoPorMain_sigueTrabajandoSinAvisar', () => {
    const answerPermission = vi.fn();
    const notify = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ answerPermission, notify }));
    store.setState({ backgroundSessions: { 's-bg': { sessionId: 's-bg', conversationId: 's-bg', title: 'fondo', accountId: 'acc', state: 'working', sinceMs: 1 } } });

    store.getState().handleEvent('s-bg', { kind: 'permission_auto_answered', requestId: 'r1', toolName: 'Bash', behavior: 'allow' });

    expect(answerPermission).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(store.getState().backgroundSessions['s-bg']?.state).toBe('working');
  });

  it('handleEvent_segundoPlanoSinRegla_pideAccionYNotifica', () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ notify }));
    store.setState({
      backgroundSessions: { 's-bg': { sessionId: 's-bg', conversationId: 's-bg', title: 'fondo', accountId: 'acc', state: 'working', sinceMs: 1 } },
    });

    store.getState().handleEvent('s-bg', REQUEST('Write'));

    expect(notify).toHaveBeenCalledTimes(1);
    expect(store.getState().backgroundSessions['s-bg']?.state).toBe('needs_action');
  });

  const subsessionInBackground = (): BackgroundSession => ({
    sessionId: 's-sub', conversationId: 's-sub', title: 'hija', accountId: 'acc', state: 'working', sinceMs: 1,
    hostSession: { sessionId: 's-sub', conversationId: 's-sub', nativeId: null, provider: 'claude', accountId: 'acc', configDir: '/acc', cwd: '/p', model: 'm', origin: 'mcp', createdBy: { conversationId: 'madre', sessionId: 's-madre' } },
  });

  it('handleEvent_resultCorrectoDeSubsesionSinPestana_noLlamaANotify', () => {
    // Arrange
    const notify = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ notify }));
    store.setState({ backgroundSessions: { 's-sub': subsessionInBackground() } });
    // Act
    store.getState().handleEvent('s-sub', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
    // Assert
    expect(notify).not.toHaveBeenCalled();
    expect(store.getState().backgroundSessions['s-sub']?.state).toBe('done');
  });

  it('handleEvent_errorDeSubsesionSinPestana_avisa', () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ notify }));
    store.setState({ backgroundSessions: { 's-sub': subsessionInBackground() } });

    store.getState().handleEvent('s-sub', { kind: 'error', localized: foreignText('boom') } as MageEvent);

    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'Error en la conversación', body: 'hija: boom' }));
  });
});

// Cinco modos en el ciclo, en este orden, y un modo desconocido vuelve al primero.
describe('cyclePermissionMode', () => {
  function mounted(permissionMode?: string) {
    const store = createWorkbenchStore(
      fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined) }),
    );
    store.setState({ tabs: [tab('a', permissionMode === undefined ? {} : { permissionMode })], activeTabId: 'a', splitLayout: singleLeaf('a') });
    return store;
  }

  it('cyclePermissionMode_cincoPasos_recorreLosCincoModosYVuelve', () => {
    const store = mounted();
    const seen: (string | undefined)[] = [];

    for (let i = 0; i < 5; i += 1) {
      store.getState().cyclePermissionMode();
      seen.push(store.getState().tabs[0]?.permissionMode);
    }

    expect(seen).toEqual(['acceptEdits', 'plan', 'auto', 'bypassPermissions', 'default']);
  });

  it('cyclePermissionMode_modoDesconocido_pasaAlPrimero', () => {
    const store = mounted('dontAsk');

    store.getState().cyclePermissionMode();

    expect(store.getState().tabs[0]?.permissionMode).toBe('default');
  });
});

// Cambiar de cuenta con una conversación abierta.
describe('requestAccountSwitch y continueInAccount', () => {
  const B = 'C:/Users/u/.claude-p';
  const accounts = [
    { id: tab('x').accountId, alias: 'principal', providerId: 'claude', loginStatus: 'logged_in' },
    { id: B, alias: 'otra', providerId: 'claude', loginStatus: 'logged_in' },
    { id: 'C:/Users/u/.codex-x', alias: 'codex', providerId: 'codex', loginStatus: 'logged_in' },
  ] as unknown as Account[];
  const API = 'C:/Users/u/.claude-api';
  const apiAccount = { id: API, alias: 'api', providerId: 'claude', loginStatus: 'logged_in', apiBilled: true } as unknown as Account;
  const notice = { kind: 'system', id: 'sys-1', text: 'Carpeta autorizada' } as const;

  function mounted(over: Partial<MageApi> = {}, status: 'idle' | 'streaming' = 'idle') {
    const store = createWorkbenchStore(
      fakeMage({
        saveWorkspace: vi.fn().mockResolvedValue(undefined),
        getUsage: vi.fn().mockResolvedValue(null),
        listConversations: vi.fn().mockResolvedValue([]),
        saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
        transferHostOwner: vi.fn().mockResolvedValue(undefined),
        ...over,
      }),
    );
    store.setState({
      accounts,
      activeAccountId: accounts[0]!.id,
      tabs: [tab('a', { resumeSessionId: 's-old' })],
      activeTabId: 'a',
      splitLayout: singleLeaf('a'),
      statusByChat: { a: status },
    });
    return store;
  }

  it('requestAccountSwitch_pestanaParada_preguntaSinCambiarTodavia', () => {
    const store = mounted();

    store.getState().requestAccountSwitch(B);

    expect(store.getState().accountSwitchPrompt).toEqual({ tabId: 'a', destAccountId: B, sourceAccountId: accounts[0]!.id });
    expect(store.getState().activeAccountId).toBe(accounts[0]!.id);
  });

  it('requestAccountSwitch_sesionVivaSinTurnos_reasignaLaPestanaYCierraSuSesion', () => {
    // Arrange: pestaña nueva con sesión viva sin turnos y solo un aviso de sistema.
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const store = mounted({ closeSession });
    store.setState({ tabs: [tab('a')], sessionIdByChat: { a: 's-a' }, blocksByChat: { a: [notice] } });

    // Act
    store.getState().requestAccountSwitch(B);

    // Assert: sin diálogo ni pestaña nueva; la misma pestaña pasa a B y su sesión vieja se cierra.
    const s = store.getState();
    expect(s.accountSwitchPrompt).toBeNull();
    expect(s.activeAccountId).toBe(B);
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]).toMatchObject({ id: 'a', accountId: B, accountAlias: 'otra', provider: 'claude' });
    expect(s.sessionIdByChat.a).toBeUndefined();
    expect(closeSession).toHaveBeenCalledWith('s-a');
  });

  it('requestAccountSwitch_pestanaNuevaConSoloModel_reasignaSinDialogo', () => {
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const store = mounted({ closeSession });
    const echo = { kind: 'user', id: 'u-1', text: '/model', attachments: [] };
    const output = { kind: 'command-output', id: 'c-1', command: 'model', args: '', text: 'ok' };
    store.setState({ tabs: [tab('a')], sessionIdByChat: { a: 's-a' }, blocksByChat: { a: [echo, output] as never } });

    store.getState().requestAccountSwitch(B);

    const s = store.getState();
    expect(s.accountSwitchPrompt).toBeNull();
    expect(s.tabs[0]).toMatchObject({ id: 'a', accountId: B });
  });

  it('requestAccountSwitch_sesionVivaSinTurnosHaciaCodex_cambiaElProveedorDeLaPestana', () => {
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const store = mounted({ closeSession });
    store.setState({ tabs: [tab('a', { model: 'opus' })], sessionIdByChat: { a: 's-a' }, blocksByChat: {} });

    store.getState().requestAccountSwitch('C:/Users/u/.codex-x');

    const moved = store.getState().tabs[0]!;
    expect(moved).toMatchObject({ id: 'a', accountId: 'C:/Users/u/.codex-x', provider: 'codex' });
    expect(moved.model).not.toBe('opus');
    expect(closeSession).toHaveBeenCalledWith('s-a');
  });

  it('requestAccountSwitch_sesionVivaSinTurnosHaciaCuentaApi_laPestanaPasaALaCuentaApi', () => {
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const store = mounted({ closeSession });
    store.setState({ accounts: [...accounts, apiAccount], tabs: [tab('a')], sessionIdByChat: { a: 's-a' }, blocksByChat: {} });

    store.getState().requestAccountSwitch(API);

    expect(store.getState().tabs[0]).toMatchObject({ id: 'a', accountId: API, accountAlias: 'api', provider: 'claude' });
    expect(store.getState().activeAccountId).toBe(API);
    expect(closeSession).toHaveBeenCalledWith('s-a');
  });

  it('requestAccountSwitch_desdeCuentaApiSinTurnos_vuelveALaSuscripcion', () => {
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const store = mounted({ closeSession });
    store.setState({ accounts: [...accounts, apiAccount], activeAccountId: API, tabs: [tab('a', { accountId: API, accountAlias: 'api' })], sessionIdByChat: { a: 's-a' }, blocksByChat: {} });

    store.getState().requestAccountSwitch(B);

    expect(store.getState().tabs[0]).toMatchObject({ id: 'a', accountId: B, accountAlias: 'otra' });
    expect(closeSession).toHaveBeenCalledWith('s-a');
  });

  it('requestAccountSwitch_conConversacionYSesionViva_preguntaComoAntes', () => {
    const closeSession = vi.fn();
    const store = mounted({ closeSession });
    store.setState({ tabs: [tab('a')], sessionIdByChat: { a: 's-a' }, blocksByChat: { a: [{ kind: 'user', id: 'u1', text: 'hola', time: '', attachments: [], nativeId: null }] } });

    store.getState().requestAccountSwitch(B);

    expect(store.getState().accountSwitchPrompt).toEqual({ tabId: 'a', destAccountId: B, sourceAccountId: accounts[0]!.id });
    expect(store.getState().tabs[0]!.accountId).toBe(accounts[0]!.id);
    expect(closeSession).not.toHaveBeenCalled();
  });

  it('requestAccountSwitch_pestanaFijadaSinTurnos_soloCambiaLaCuentaActiva', () => {
    const closeSession = vi.fn();
    const store = mounted({ closeSession });
    store.setState({ tabs: [tab('a', { accountPinned: true })], sessionIdByChat: { a: 's-a' }, blocksByChat: {} });

    store.getState().requestAccountSwitch(B);

    expect(store.getState().tabs[0]!.accountId).toBe(accounts[0]!.id);
    expect(store.getState().activeAccountId).toBe(B);
    expect(closeSession).not.toHaveBeenCalled();
  });

  it('requestAccountSwitch_haciaCuentaDeCodex_tambienPreguntaPorLaMigracion', () => {
    const store = mounted();

    store.getState().requestAccountSwitch('C:/Users/u/.codex-x');

    expect(store.getState().accountSwitchPrompt).toEqual({ tabId: 'a', destAccountId: 'C:/Users/u/.codex-x', sourceAccountId: accounts[0]!.id });
  });

  it('continueInAccount_moverFalla_reabreLaConversacionYElErrorSube', async () => {
    const store = mounted({
      moveConversation: vi.fn().mockRejectedValue(new Error('No existe la transcripción a mover')),
      closeSession: vi.fn().mockResolvedValue({ background: false }),
      releaseConversationLock: vi.fn().mockResolvedValue(undefined),
      listConversations: vi.fn().mockResolvedValue([{ sessionId: 's-old', configDir: accounts[0]!.id, cwd: '/p', title: 't', updatedAtMs: 1, sizeBytes: 1, isScheduled: false }]),
      loadConversationPrefs: vi.fn().mockResolvedValue(null),
    });

    await expect(store.getState().continueInAccount('a', B)).rejects.toThrow('No existe la transcripción a mover');

    expect(store.getState().tabs.some((t) => t.resumeSessionId === 's-old')).toBe(true);
    expect(store.getState().activeAccountId).toBe(accounts[0]!.id);
  });

  it('continueInAccount_haciaOtroProveedor_migraLaConversacionYReabreLaDelDestino', async () => {
    const moveConversation = vi.fn();
    const migrateConversation = vi.fn().mockResolvedValue({ sessionId: 'hilo-nuevo', configDir: 'C:/Users/u/.codex-x', provider: 'codex' });
    const listConversations = vi.fn().mockResolvedValue([
      { sessionId: 'hilo-nuevo', configDir: 'C:/Users/u/.codex-x', cwd: '/p', title: 't', updatedAtMs: 1, sizeBytes: 1, isScheduled: false, providerId: 'codex' },
    ]);
    const store = mounted({ moveConversation, migrateConversation, listConversations });

    await store.getState().continueInAccount('a', 'C:/Users/u/.codex-x');

    expect(moveConversation).not.toHaveBeenCalled();
    expect(migrateConversation).toHaveBeenCalledWith(expect.objectContaining({ sourceProvider: 'claude', destProvider: 'codex', destAccountDir: 'C:/Users/u/.codex-x', sessionId: 's-old' }));
    expect(store.getState().tabs.find((t) => t.resumeSessionId === 'hilo-nuevo')?.provider).toBe('codex');
    expect(store.getState().tabs.some((t) => t.id === 'a')).toBe(false);
  });

  it('continueInAccount_haciaOtroProveedor_laMigradaSigueEnSuProyectoYFijada', async () => {
    // Arrange: 's-old' es del proyecto p1 y está fijada; su pestaña lo lleva también.
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const migrateConversation = vi.fn().mockResolvedValue({ sessionId: 'hilo-nuevo', configDir: 'C:/Users/u/.codex-x', provider: 'codex' });
    const listConversations = vi.fn().mockResolvedValue([
      { sessionId: 'hilo-nuevo', configDir: 'C:/Users/u/.codex-x', cwd: '/p', title: 't', updatedAtMs: 1, sizeBytes: 1, isScheduled: false, providerId: 'codex' },
    ]);
    const store = mounted({ migrateConversation, listConversations, saveSettings });
    const project = { id: 'p1', name: 'Proyecto', instructions: '', cwd: null, sessionIds: ['otra', 's-old'] };
    store.setState((s) => ({
      tabs: [tab('a', { resumeSessionId: 's-old', projectId: 'p1', pinned: true })],
      settings: { ...s.settings, chatProjects: [project], pinnedConversations: ['s-old', 'z'] },
    }));

    // Act
    await store.getState().continueInAccount('a', 'C:/Users/u/.codex-x');

    // Assert
    const s = store.getState();
    expect(s.settings.chatProjects[0]?.sessionIds).toEqual(['otra', 'hilo-nuevo']);
    expect(s.settings.pinnedConversations).toEqual(['hilo-nuevo', 'z']);
    expect(s.tabs.find((t) => t.resumeSessionId === 'hilo-nuevo')).toMatchObject({ projectId: 'p1', pinned: true });
    expect(saveSettings).toHaveBeenLastCalledWith(expect.objectContaining({ pinnedConversations: ['hilo-nuevo', 'z'] }));
  });

  // Se migra la conversación (el hilo), no el UUID de la sesión viva de Mage.
  it('continueInAccount_codexConSesionViva_migraElHiloYNoElUuidDeMage', async () => {
    const migrateConversation = vi.fn().mockRejectedValue(new Error('parada tras medir'));
    const store = mounted({ migrateConversation, closeSession: vi.fn().mockResolvedValue({ background: false }), releaseConversationLock: vi.fn().mockResolvedValue(undefined) });
    store.setState({ tabs: [tab('a', { provider: 'codex', accountId: 'C:/Users/u/.codex-x', resumeSessionId: 'thread-1' })], sessionIdByChat: { a: 's-a' } });

    await expect(store.getState().continueInAccount('a', B)).rejects.toThrow('parada tras medir');

    expect(migrateConversation).toHaveBeenCalledWith(expect.objectContaining({ sourceProvider: 'codex', sessionId: 'thread-1' }));
  });

  it('copyLightIn_otraCuenta_abreLaCopiaYLaOriginalSeQueda', async () => {
    const migrateConversation = vi.fn().mockResolvedValue({ sessionId: 'copia-1', configDir: B, provider: 'claude' });
    const closeSession = vi.fn();
    const listConversations = vi.fn().mockResolvedValue([{ sessionId: 'copia-1', configDir: B, cwd: '/p', title: 'Mi título', updatedAtMs: 1, sizeBytes: 1, isScheduled: false }]);
    const store = mounted({ migrateConversation, listConversations, closeSession, loadConversationPrefs: vi.fn().mockResolvedValue(null) });
    store.setState({ tabs: [tab('a', { title: 'Mi título' })], sessionIdByChat: { a: 's-old' } });

    await store.getState().copyLightIn('a', B);

    const s = store.getState();
    expect(migrateConversation).toHaveBeenCalledWith(expect.objectContaining({ mode: 'light', sessionId: 's-old', destAccountDir: B, title: 'Mi título', sourceAccountLabel: accounts[0]!.alias }));
    expect(s.tabs.find((t) => t.id === 'a')).toBeDefined();
    expect(s.sessionIdByChat['a']).toBe('s-old');
    expect(closeSession).not.toHaveBeenCalled();
    expect(s.tabs.find((t) => t.resumeSessionId === 'copia-1')).toBeDefined();
    expect(s.activeAccountId).toBe(B);
  });

  it('copyLightIn_laCopiaFalla_elErrorSubeYNoSeCambiaDeCuenta', async () => {
    const store = mounted({ migrateConversation: vi.fn().mockRejectedValue(new Error('no se pudo comprobar')) });

    await expect(store.getState().copyLightIn('a', B)).rejects.toThrow('no se pudo comprobar');

    expect(store.getState().activeAccountId).toBe(accounts[0]!.id);
  });

  it('estimateMigration_pestanaConConversacion_preguntaAMainConSusDatos', async () => {
    const estimateMigration = vi.fn().mockResolvedValue({ fullTokens: 100, lightTokens: 10, turns: 3 });
    const store = mounted({ estimateMigration });

    const estimate = await store.getState().estimateMigration('a', 'C:/Users/u/.codex-x');

    expect(estimate).toEqual({ fullTokens: 100, lightTokens: 10, turns: 3 });
    expect(estimateMigration).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's-old', sourceProvider: 'claude', destProvider: 'codex' }));
  });

  it('estimateMigration_pestanaInexistente_lanzaConElValor', async () => {
    const store = mounted();

    await expect(store.getState().estimateMigration('nada', B)).rejects.toThrow('sin pestana');
  });

  it('continueInAccount_laMigracionFalla_elErrorSubeYNoSeCambiaDeCuenta', async () => {
    const migrateConversation = vi.fn().mockRejectedValue(new Error('no se pudo comprobar'));
    const store = mounted({ migrateConversation });

    await expect(store.getState().continueInAccount('a', 'C:/Users/u/.codex-x')).rejects.toThrow('no se pudo comprobar');

    expect(store.getState().activeAccountId).toBe(accounts[0]!.id);
  });

  it('continueInAccount_claudeAClaude_laMismaPestanaPasaALaCuentaYConservaSitioTituloYBorrador', async () => {
    // Arrange: la pestaña 'a' (con sesión viva) está entre otras dos y tiene borrador.
    const moveConversation = vi.fn().mockResolvedValue({ sessionId: 's-old' });
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const listConversations = vi.fn().mockResolvedValue([{ sessionId: 's-old', configDir: B, cwd: '/p', title: 't', updatedAtMs: 1, sizeBytes: 1, isScheduled: false }]);
    const store = mounted({ moveConversation, closeSession, listConversations, loadConversationPrefs: vi.fn().mockResolvedValue(null), releaseConversationLock: vi.fn().mockResolvedValue(undefined) });
    store.setState({
      tabs: [tab('x'), tab('a', { title: 'Mi título' }), tab('y')],
      activeTabId: 'a',
      splitLayout: { kind: 'leaf', tabIds: ['x', 'a', 'y'], activeTabId: 'a' },
      sessionIdByChat: { a: 's-old' },
      draftByChat: { a: { text: 'borrador', attachments: [], mentions: [], documents: [], quotes: [] } },
    });

    // Act
    await store.getState().continueInAccount('a', B);

    // Assert
    const s = store.getState();
    expect(moveConversation).toHaveBeenCalledWith(expect.objectContaining({ accountDir: accounts[0]!.id, sessionId: 's-old', destAccountDir: B }));
    expect(closeSession).toHaveBeenCalledWith('s-old');
    expect(s.splitLayout).toEqual({ kind: 'leaf', tabIds: ['x', 'a', 'y'], activeTabId: 'a' });
    expect(s.tabs.find((t) => t.id === 'a')).toMatchObject({ accountId: B, title: 'Mi título', resumeSessionId: 's-old' });
    expect(s.draftByChat.a?.text).toBe('borrador');
    expect(s.activeAccountId).toBe(B);
  });

  it('continueInAccount_claudeAClaudeConAvisoDeLimite_retiraElAvisoDeLaCuentaVieja', async () => {
    // Arrange: la cuenta de la pestaña agotó su uso (aviso puesto) y se continúa en B.
    const listConversations = vi.fn().mockResolvedValue([{ sessionId: 's-old', configDir: B, cwd: '/p', title: 't', updatedAtMs: 1, sizeBytes: 1, isScheduled: false }]);
    const store = mounted({ moveConversation: vi.fn().mockResolvedValue({ configDir: B }), listConversations, loadConversationPrefs: vi.fn().mockResolvedValue(null) });
    store.setState({ rateLimitByChat: { a: { summary: '', resetsAtMs: null } } });

    // Act
    await store.getState().continueInAccount('a', B);

    // Assert: la misma pestaña pasa a B y el aviso de la cuenta vieja ya no se ofrece.
    expect(store.getState().tabs.find((t) => t.id === 'a')?.accountId).toBe(B);
    expect(store.getState().rateLimitByChat.a).toBeUndefined();
  });

  it('continueInAccount_claudeAClaudeElMovimientoFalla_conservaElAvisoParaReintentar', async () => {
    const store = mounted({ moveConversation: vi.fn().mockRejectedValue(new Error('destino ya existe')) });
    store.setState({ rateLimitByChat: { a: { summary: '', resetsAtMs: null } } });

    await expect(store.getState().continueInAccount('a', B)).rejects.toThrow(/destino ya existe/);

    expect(store.getState().rateLimitByChat.a).toEqual({ summary: '', resetsAtMs: null });
  });

  it('requestAccountSwitch_subsesionFijadaParada_pregunta', () => {
    const store = mounted();
    store.setState({ tabs: [tab('a', { resumeSessionId: 's-old', accountPinned: true })] });

    store.getState().requestAccountSwitch(B);

    expect(store.getState().accountSwitchPrompt).toEqual({ tabId: 'a', destAccountId: B, sourceAccountId: accounts[0]!.id });
  });

  it('continueInAccount_subsesionFijada_laReabreConLaDestinoYSinFijar', async () => {
    // Arrange: main guarda la dueña en el índice; `transferHostOwner` la cambia como haría main.
    let owner = accounts[0]!.id;
    const transferHostOwner = vi.fn(async (params: { readonly destAccountId: string }) => { owner = params.destAccountId; });
    const loadConversationPrefs = vi.fn(async () => ({ hostOwnerAccountId: owner, accountId: owner }));
    const listConversations = vi.fn().mockResolvedValue([{ sessionId: 's-old', configDir: B, cwd: '/p', title: 't', updatedAtMs: 1, sizeBytes: 1, isScheduled: false }]);
    const store = mounted({ moveConversation: vi.fn().mockResolvedValue({ sessionId: 's-old' }), transferHostOwner, loadConversationPrefs, listConversations });
    store.setState({ tabs: [tab('a', { resumeSessionId: 's-old', accountPinned: true })] });

    // Act
    await store.getState().continueInAccount('a', B);

    // Assert
    const s = store.getState();
    expect(transferHostOwner).toHaveBeenCalledWith({ sessionId: 's-old', destAccountId: B });
    expect(s.tabs).toHaveLength(1);
    expect(s.tabs[0]).toMatchObject({ id: 'a', accountId: B, resumeSessionId: 's-old' });
    expect(s.tabs[0]?.accountPinned).toBeUndefined();
    expect(s.activeAccountId).toBe(B);
  });

  it('continueInAccount_elMovimientoFalla_noCambiaLaDuena', async () => {
    const transferHostOwner = vi.fn().mockResolvedValue(undefined);
    const store = mounted({ moveConversation: vi.fn().mockRejectedValue(new Error('destino ya existe')), transferHostOwner });

    await expect(store.getState().continueInAccount('a', B)).rejects.toThrow(/destino ya existe/);

    expect(transferHostOwner).not.toHaveBeenCalled();
  });

  it('continueInAccount_turnoEnMarchaEnSegundoPlano_tambienParaElProcesoAntesDeMover', async () => {
    const stop = vi.fn().mockResolvedValue(undefined);
    const moveConversation = vi.fn().mockResolvedValue({ sessionId: 's-old' });
    const store = mounted({ moveConversation, stop, closeSession: vi.fn().mockResolvedValue({ background: true }), listConversations: vi.fn().mockResolvedValue([]), loadConversationPrefs: vi.fn().mockResolvedValue(null) }, 'streaming');
    store.setState({ sessionIdByChat: { a: 's-old' } });

    await store.getState().continueInAccount('a', B);

    expect(stop).toHaveBeenCalledWith('s-old');
    expect(stop.mock.invocationCallOrder[0]!).toBeLessThan(moveConversation.mock.invocationCallOrder[0]!);
  });

  it('continueInAccount_haciaOtroProveedor_laNuevaOcupaElSitioConTituloYBorrador', async () => {
    const migrateConversation = vi.fn().mockResolvedValue({ sessionId: 'hilo-nuevo', configDir: 'C:/Users/u/.codex-x', provider: 'codex' });
    const listConversations = vi.fn().mockResolvedValue([
      { sessionId: 'hilo-nuevo', configDir: 'C:/Users/u/.codex-x', cwd: '/p', title: 'primer mensaje', updatedAtMs: 1, sizeBytes: 1, isScheduled: false, providerId: 'codex' },
    ]);
    const store = mounted({ migrateConversation, listConversations, loadConversationPrefs: vi.fn().mockResolvedValue(null) });
    store.setState({
      tabs: [tab('x'), tab('a', { resumeSessionId: 's-old', title: 'Mi título' }), tab('y')],
      activeTabId: 'a',
      splitLayout: { kind: 'split', direction: 'row', ratio: 0.5, a: { kind: 'leaf', tabIds: ['x', 'a'], activeTabId: 'a' }, b: { kind: 'leaf', tabIds: ['y'], activeTabId: 'y' } },
      draftByChat: { a: { text: 'borrador', attachments: [], mentions: [], documents: [], quotes: [] } },
    });

    await store.getState().continueInAccount('a', 'C:/Users/u/.codex-x');

    const s = store.getState();
    const created = s.tabs.find((t) => t.resumeSessionId === 'hilo-nuevo')!;
    expect(migrateConversation).toHaveBeenCalledWith(expect.objectContaining({ title: 'Mi título', destProvider: 'codex' }));
    expect(s.tabs.some((t) => t.id === 'a')).toBe(false);
    expect(s.splitLayout).toEqual({ kind: 'split', direction: 'row', ratio: 0.5, a: { kind: 'leaf', tabIds: ['x', created.id], activeTabId: created.id }, b: { kind: 'leaf', tabIds: ['y'], activeTabId: 'y' } });
    expect(created).toMatchObject({ provider: 'codex', title: 'Mi título' });
    expect(s.draftByChat[created.id]?.text).toBe('borrador');
    expect(s.activeTabId).toBe(created.id);
  });

  it('continueInAccount_haciaOtroProveedorConTituloDeRelleno_noMandaTitulo', async () => {
    const migrateConversation = vi.fn().mockRejectedValue(new Error('parada tras medir'));
    const store = mounted({ migrateConversation });
    store.setState({ tabs: [tab('a', { resumeSessionId: 's-old', title: 'Nuevo chat' })] });

    await expect(store.getState().continueInAccount('a', 'C:/Users/u/.codex-x')).rejects.toThrow('parada tras medir');

    expect(migrateConversation.mock.calls[0]![0]).not.toHaveProperty('title');
  });

  it('continueInAccount_laMigracionFalla_laPestanaSigueEnSuSitioConSuCuenta', async () => {
    const migrateConversation = vi.fn().mockRejectedValue(new Error('no se pudo comprobar'));
    const store = mounted({ migrateConversation });

    await expect(store.getState().continueInAccount('a', 'C:/Users/u/.codex-x')).rejects.toThrow('no se pudo comprobar');

    expect(store.getState().tabs.find((t) => t.id === 'a')).toMatchObject({ accountId: accounts[0]!.id, resumeSessionId: 's-old' });
  });

  it('requestAccountSwitch_soloCambiar_noLlamaAlIpcDeMover', () => {
    const moveConversation = vi.fn();
    const store = mounted({ moveConversation });
    store.getState().requestAccountSwitch(B);

    store.getState().closeAccountSwitchPrompt();
    store.getState().setActiveAccount(B);

    expect(store.getState().activeAccountId).toBe(B);
    expect(moveConversation).not.toHaveBeenCalled();
  });

  it('requestAccountSwitch_turnoEnMarcha_cambiaSinPreguntar', () => {
    const store = mounted({ getScratchDir: vi.fn(() => new Promise<string>(() => undefined)) }, 'streaming');

    store.getState().requestAccountSwitch(B);

    expect(store.getState().accountSwitchPrompt).toBeNull();
    expect(store.getState().activeAccountId).toBe(B);
  });

  it('requestAccountSwitch_reassign_cambiaAccountIdDeLaPestana', () => {
    // Arrange: chat nuevo (sin resume, sin sesion, sin bloques) de la principal, con cwd y borrador.
    const store = mounted();
    store.setState({
      tabs: [tab('a', { model: 'opus', resolvedConfigDir: 'C:/viejo' })],
      modelCatalogByAccount: { [B]: [{ id: 'opus', label: 'Opus' }] },
    });

    // Act
    store.getState().requestAccountSwitch(B);

    // Assert: sin dialogo, la pestaña pasa a B con su modelo y sin el config dir de la vieja.
    const moved = store.getState().tabs[0]!;
    expect(store.getState().accountSwitchPrompt).toBeNull();
    expect(store.getState().activeAccountId).toBe(B);
    expect(moved.accountId).toBe(B);
    expect(moved.accountAlias).toBe('otra');
    expect(moved.model).toBe('opus');
    expect(moved.resolvedConfigDir).toBeUndefined();
  });

  it('requestAccountSwitch_reassignACodex_cambiaTambienElProveedor', () => {
    // Antes la pestaña quedaba con provider 'claude' y cuenta de Codex: session:create pedia .credentials.json.
    const store = mounted();
    store.setState({ tabs: [tab('a', { model: 'opus', permissionMode: 'bypassPermissions' })] });

    store.getState().requestAccountSwitch('C:/Users/u/.codex-x');

    const moved = store.getState().tabs[0]!;
    expect(moved.accountId).toBe('C:/Users/u/.codex-x');
    expect(moved.provider).toBe('codex');
    expect(moved.model).not.toBe('opus');
    expect(moved.permissionMode).toBeUndefined();
  });

  it('setAccountAccent_fijaYQuitaElColorDeLaCuenta', () => {
    // Funcion plana y no vi.fn: el guardado va con debounce y dispara DESPUES del test, cuando vitest ya
    // ha reseteado los mocks (un vi.fn devolveria undefined y el `.catch` reventaria fuera del test).
    const store = mounted({ saveSettings: () => Promise.resolve() });
    store.setState({ accounts: accounts.map((a, i) => ({ ...a, accent: { base: `var(--mg-accent-${i}-base)` } })) as Account[] });

    store.getState().setAccountAccent(B, 4);
    const conColor = store.getState().accounts.find((a) => a.id === B)?.accent.base;
    store.getState().setAccountAccent(B, undefined);

    expect(conColor).toBe('var(--mg-accent-4-base)');
    expect(store.getState().settings.accentByAccount).toEqual({});
    expect(store.getState().accounts.find((a) => a.id === B)?.accent.base).toBe('var(--mg-accent-0-base)'); // Default estable del identificador B, no su posición.
  });

  it('setActiveTab_pestanaDeOtraCuenta_cambiaCuentaActiva', () => {
    // Arrange: dos pestañas visibles, una de cada cuenta; enfocada la de la principal.
    const store = mounted();
    store.setState({ tabs: [tab('a'), tab('b', { accountId: B })], splitLayout: singleLeaf('a') });

    // Act
    store.getState().setActiveTab('b');

    // Assert
    expect(store.getState().activeAccountId).toBe(B);
  });

  it('closeTab_laSiguienteEsDeOtraCuenta_cambiaCuentaActiva', async () => {
    const store = mounted({ stop: vi.fn().mockResolvedValue(undefined) });
    store.setState({ tabs: [tab('a'), tab('b', { accountId: B })] });

    await store.getState().closeTab('a');

    expect(store.getState().activeTabId).toBe('b');
    expect(store.getState().activeAccountId).toBe(B);
  });

  it('setActiveTab_cuentaDesconocida_noCambiaLaActiva', () => {
    const store = mounted();
    store.setState({ tabs: [tab('a'), tab('b', { accountId: 'C:/Users/u/.claude-borrada' })] });

    store.getState().setActiveTab('b');

    expect(store.getState().activeAccountId).toBe(accounts[0]!.id);
  });

  it('requestAccountSwitch_chatConBloques_soloCambiaDeCuenta', () => {
    const store = mounted();
    store.setState({ tabs: [tab('a')], blocksByChat: { a: [{ id: 'b1', kind: 'user', text: 'x' }] as never } });

    store.getState().requestAccountSwitch(B);

    expect(store.getState().tabs[0]!.accountId).toBe(accounts[0]!.id);
    expect(store.getState().activeAccountId).toBe(B);
  });

  it('continueInAccount_soloResumeSessionId_mueve', async () => {
    const moveConversation = vi.fn().mockResolvedValue({ configDir: B });
    const store = mounted({ moveConversation });

    await store.getState().continueInAccount('a', B);

    expect(moveConversation).toHaveBeenCalledWith(expect.objectContaining({ sessionId: 's-old', destAccountDir: B }));
  });

  it('continueInAccount_elMovimientoFalla_propagaElError', async () => {
    const store = mounted({ moveConversation: vi.fn().mockRejectedValue(new Error('El destino ya existe')) });

    await expect(store.getState().continueInAccount('a', B)).rejects.toThrow(/destino ya existe/);
    expect(store.getState().activeAccountId).toBe(accounts[0]!.id);
  });
});

// Modo de permiso por defecto de las conversaciones nuevas.
describe('createConversation y el modo de permiso por defecto', () => {
  const account = { id: tab('x').accountId, alias: 'principal', providerId: 'claude', loginStatus: 'logged_in' } as unknown as Account;

  function fresh(defaultPermissionMode: 'plan' | 'bypassPermissions' | ''): ReturnType<typeof createWorkbenchStore> {
    const store = createWorkbenchStore(
      fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), getScratchDir: vi.fn().mockResolvedValue('C:/scratch') }),
    );
    store.setState({
      accounts: [account],
      activeAccountId: account.id,
      settings: { ...store.getState().settings, defaultPermissionMode },
    });
    return store;
  }

  it('createConversation_conModoPorDefecto_pasaPermissionModeALaTab', async () => {
    const store = fresh('plan');

    await store.getState().createConversation();

    expect(store.getState().tabs[0]?.permissionMode).toBe('plan');
  });

  it('createConversation_conOmitirPermisosPorDefecto_loPasaALaTab', async () => {
    const store = fresh('bypassPermissions');

    await store.getState().createConversation();

    expect(store.getState().tabs[0]?.permissionMode).toBe('bypassPermissions');
  });

  it('createConversation_sinModoPorDefecto_dejaQueLoAdopteDelCli', async () => {
    const store = fresh('');

    await store.getState().createConversation();

    expect(store.getState().tabs[0]?.permissionMode).toBeUndefined();
  });

  it('newTab_proveedorNoClaude_noAplicaElModoPorDefecto', async () => {
    const store = fresh('plan');
    store.setState((state) => ({ accounts: state.accounts.map((item) => item.id === account.id ? { ...item, providerId: 'codex' } : item) }));

    await store.getState().newTab({ accountId: account.id, cwd: 'C:/p', model: 'gpt-6.1-sol', provider: 'codex' });

    expect(store.getState().tabs[0]?.permissionMode).toBeUndefined();
  });

  it('newTab_codexConModoEnSuFicha_arrancaConEseModo', async () => {
    const store = fresh('plan');
    store.setState((state) => ({
      accounts: state.accounts.map((item) => item.id === account.id ? { ...item, providerId: 'codex' } : item),
      settings: { ...state.settings, defaultModelByProvider: { 'codex#permission': ':workspace' } },
    }));

    await store.getState().newTab({ accountId: account.id, cwd: 'C:/p', model: 'gpt-6.1-sol', provider: 'codex' });

    expect(store.getState().tabs[0]?.permissionMode).toBe(':workspace');
  });

  it('newTab_cuentaDeOtroProveedor_rechazaAntesDeCrearPestana', async () => {
    const store = fresh('');

    await expect(store.getState().newTab({ accountId: account.id, cwd: 'C:/p', model: 'gpt-6.1-sol', provider: 'codex' }))
      .rejects.toThrow(/no pertenece al proveedor/);
    expect(store.getState().tabs).toHaveLength(0);
  });
});

// Parar UN subagente manda `stopTask` con la sesion de SU pestaña.
describe('stopSubagent', () => {
  it('stopSubagent_conSesion_mandaStopTaskConSuSesion', () => {
    const stopTask = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ stopTask }));
    store.setState({ sessionIdByChat: { t1: 's1' } });

    store.getState().stopSubagent('t1', 'a19e');

    expect(stopTask).toHaveBeenCalledWith({ sessionId: 's1', taskId: 'a19e' });
  });

  it('stopSubagent_sinSesionOTaskIdVacio_noMandaNada', () => {
    const stopTask = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ stopTask }));
    store.setState({ sessionIdByChat: { t1: 's1' } });

    store.getState().stopSubagent('otra', 'a19e');
    store.getState().stopSubagent('t1', '');

    expect(stopTask).not.toHaveBeenCalled();
  });
});

// Rebobinar, reintentar y divergir desde la burbuja del usuario.
describe('rebobinar, reintentar y divergir', () => {
  const userBlock = (id: string, text: string, nativeId: string | null) => ({ kind: 'user', id, text, time: '', attachments: [], nativeId }) as const;
  const entry = (index: number, text: string) =>
    makeEntry({ kind: 'user', index, uuid: `n${index}`, raw: { type: 'user', message: { role: 'user', content: text } } });
  const projectionOf = (...texts: string[]) => ({ entries: texts.map((text, index) => entry(index, text)), errors: [], isFinal: true, totalLinesSoFar: texts.length, bytesReadSoFar: 0, rawLineNumber: 0 });
  const applied = (over: Record<string, unknown> = {}) => ({ draft: 'dos', returnedQueue: [], filesRestored: false, copyThreadId: null, projection: projectionOf('uno'), retried: null, ...over });

  function mounted(rewindApply: unknown, over: Partial<MageApi> = {}) {
    const store = createWorkbenchStore(fakeMage({ rewindApply: rewindApply as MageApi['rewindApply'], saveWorkspace: vi.fn().mockResolvedValue(undefined), ...over }));
    store.setState({
      tabs: [tab('a')],
      activeTabId: 'a',
      splitLayout: singleLeaf('a'),
      sessionIdByChat: { a: 's-a' },
      blocksByChat: { a: [userBlock('b1', 'uno', 'n0'), userBlock('b2', 'dos', 'n1')] },
    });
    return store;
  }

  it('getRewindPlan_blockWithoutSession_throws', () => {
    const store = mounted(vi.fn());
    store.setState({ sessionIdByChat: {} });

    expect(() => void store.getState().getRewindPlan('a', 'b2', 'rewind')).toThrow('sesión');
  });

  it('getRewindPlan_secondBubble_sendsPointWithIndex1', async () => {
    const rewindPlan = vi.fn().mockResolvedValue({ unavailable: null });
    const store = mounted(vi.fn(), { rewindPlan });

    await store.getState().getRewindPlan('a', 'b2', 'diverge');

    expect(rewindPlan).toHaveBeenCalledWith({ sessionId: 's-a', point: { userIndex: 1, text: 'dos', nativeId: 'n1' }, action: 'diverge' });
  });

  it('rewindTo_rewind_replacesBlocksAndFillsDraft', async () => {
    const store = mounted(vi.fn().mockResolvedValue(applied()));

    await store.getState().rewindTo('a', 'b2', { restoreFiles: false, saveCopy: false, action: 'rewind' });

    expect(store.getState().blocksByChat.a?.map((b) => b.kind === 'user' && b.text)).toEqual(['uno']);
    expect(store.getState().draftByChat.a).toEqual({ text: 'dos', attachments: [], mentions: [], documents: [], quotes: [] });
  });

  it('rewindTo_rewindWithQueue_queueGoesInFrontOfDraft', async () => {
    const queue = [{ id: 'q1', text: 'encolado', attachments: [] }];
    const store = mounted(vi.fn().mockResolvedValue(applied({ returnedQueue: queue })));

    await store.getState().rewindTo('a', 'b2', { restoreFiles: false, saveCopy: false, action: 'rewind' });

    expect(store.getState().draftByChat.a?.text).toBe('encolado\n\ndos');
  });

  it('rewindTo_retryAccepted_paintsOneRetryBubble', async () => {
    const store = mounted(vi.fn().mockResolvedValue(applied({ draft: '', retried: { status: 'accepted', commandId: 'c9' } })));

    await store.getState().rewindTo('a', 'b2', { restoreFiles: false, saveCopy: false, action: 'retry' });

    const users = (store.getState().blocksByChat.a ?? []).filter((b) => b.kind === 'user');
    expect(users.map((b) => b.kind === 'user' && [b.text, b.nativeId])).toEqual([['uno', 'n0'], ['dos', 'c9']]);
    expect(store.getState().draftByChat.a).toBeUndefined();
  });

  describe('con documentos por ruta', () => {
    const refs = [{ path: '/f/informe.pdf', name: 'informe.pdf' }];
    const withDocuments = (rewindApply: unknown) => {
      const store = mounted(rewindApply);
      const userWithDocuments = { ...userBlock('b2', 'dos', 'n1'), documents: [{ name: 'informe.pdf', kind: 'pdf' }], documentRefs: refs } as const;
      store.setState({ blocksByChat: { a: [userBlock('b1', 'uno', 'n0'), userWithDocuments] } });
      return store;
    };

    it('rewindTarget_conDocumentRefs_losManda', async () => {
      const rewindApply = vi.fn().mockResolvedValue(applied({ draft: '', retried: { status: 'accepted', commandId: 'c9' } }));
      const store = withDocuments(rewindApply);

      await store.getState().rewindTo('a', 'b2', { restoreFiles: false, saveCopy: false, action: 'retry' });

      expect(rewindApply.mock.calls[0]?.[0]).toMatchObject({ action: 'retry', documents: refs });
      const retried = (store.getState().blocksByChat.a ?? []).filter((b) => b.kind === 'user').at(-1);
      expect(retried?.kind === 'user' && retried.documentRefs).toEqual(refs);
    });

    it('rewindTarget_rewindSinReintento_noMandaDocumentosYLosDevuelveComoFichas', async () => {
      const rewindApply = vi.fn().mockResolvedValue(applied());
      const store = withDocuments(rewindApply);

      await store.getState().rewindTo('a', 'b2', { restoreFiles: false, saveCopy: false, action: 'rewind' });

      expect(rewindApply.mock.calls[0]?.[0]).not.toHaveProperty('documents');
      expect(store.getState().draftByChat.a?.documents).toEqual([{ path: '/f/informe.pdf', name: 'informe.pdf', bytes: 0, kind: 'pdf' }]);
    });

    it('rewindTarget_sinDocumentRefs_noMandaDocuments', async () => {
      const rewindApply = vi.fn().mockResolvedValue(applied({ draft: '', retried: { status: 'accepted', commandId: 'c9' } }));
      const store = mounted(rewindApply);

      await store.getState().rewindTo('a', 'b2', { restoreFiles: false, saveCopy: false, action: 'retry' });

      expect(rewindApply.mock.calls[0]?.[0]).not.toHaveProperty('documents');
    });
  });

  it('rewindTo_mainFails_rethrowsAndKeepsBlocks', async () => {
    const store = mounted(vi.fn().mockRejectedValue(new Error('sin CLI')));

    await expect(store.getState().rewindTo('a', 'b2', { restoreFiles: true, saveCopy: false, action: 'rewind' })).rejects.toThrow('sin CLI');

    expect(store.getState().blocksByChat.a).toHaveLength(2);
  });

  it('updateLegacyCodex_noOpenTab_updatesWithoutReopening', async () => {
    const update = vi.fn().mockResolvedValue({ backupDir: 'C:\\copias\\t1' });
    const store = mounted(vi.fn(), { updateLegacyCodexConversation: update });

    const backupDir = await store.getState().updateLegacyCodex(null, 'C:\\codex', 't1');

    expect(backupDir).toBe('C:\\copias\\t1');
    expect(update).toHaveBeenCalledWith({ accountDir: 'C:\\codex', threadId: 't1' });
    expect(store.getState().tabs).toHaveLength(1);
  });

  it('divergeFrom_claude_forkTravelsOnlyInFirstCreateSession', async () => {
    const forkFrom = { sessionId: 'orig', atUuid: 'n1' };
    const createSession = vi.fn().mockResolvedValue({ sessionId: 'fork-1', configDir: 'C:\\cfg' });
    const store = mounted(vi.fn(), {
      divergeConversation: vi.fn().mockResolvedValue({ kind: 'claude', forkFrom }),
      createSession, isFolderTrusted: vi.fn().mockResolvedValue(true), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
    });
    store.setState({ accounts: [{ id: tab('a').accountId, alias: 'principal', providerId: 'claude', loginStatus: 'logged_in' } as unknown as Account] });

    await store.getState().divergeFrom('a', 'b2');

    expect(createSession).toHaveBeenCalledTimes(1);
    expect(createSession).toHaveBeenCalledWith(expect.objectContaining({ forkFrom }));
    const forkTab = store.getState().tabs.find((candidate) => candidate.id === store.getState().activeTabId);
    expect(forkTab).toMatchObject({ id: expect.not.stringMatching(/^a$/) as unknown, resumeSessionId: 'fork-1', title: 'Rama de Conversacion a' });
  });

  describe('agy', () => {
    const agyAccount = { id: 'C:\\agy-accounts\\gemini', alias: 'gemini', providerId: 'agy', loginStatus: 'logged_in' } as unknown as Account;
    const forkItem = { sessionId: 'conv-fork', configDir: agyAccount.id, cwd: 'C:\\proyecto', title: 'hola', updatedAtMs: 5, sizeBytes: 1, isScheduled: false, providerId: 'agy' } as ConversationSummary;
    const origin = tab('a', { accountId: agyAccount.id, provider: 'agy', model: 'gemini-4-hydrogen-medium', effort: 'low', permissionMode: 'acceptEdits', projectId: 'p1', resumeSessionId: 'conv-orig' });

    function mountedAgy(over: Partial<MageApi> = {}) {
      const saveConversationPrefs = vi.fn().mockResolvedValue(undefined);
      const createSession = vi.fn();
      const store = createWorkbenchStore(fakeMage({
        divergeConversation: vi.fn().mockResolvedValue({ kind: 'agy', conversationId: 'conv-fork' }),
        listConversations: vi.fn().mockResolvedValue([forkItem]),
        loadConversationPrefs: vi.fn().mockResolvedValue(null),
        readAgyUsage: vi.fn().mockResolvedValue({ status: 'unavailable', reason: 'prueba', fetchedAt: 0 }),
        saveConversationPrefs, createSession, saveSettings: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined), ...over,
      }));
      store.setState((state) => ({
        accounts: [agyAccount], activeAccountId: 'otra-cuenta', tabs: [origin], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' },
        blocksByChat: { a: [{ kind: 'user', id: 'b1', text: 'uno', time: '', attachments: [], nativeId: null }] },
        settings: { ...state.settings, chatProjects: [{ id: 'p1', name: 'Proyecto', instructions: '', sessionIds: ['conv-orig'] } as unknown as typeof state.settings.chatProjects[number]] },
      }));
      return { store, saveConversationPrefs, createSession };
    }

    it('divergeFrom_agy_abreLaBifurcacionDelHistorialSinArrancarSesion', async () => {
      const { store, createSession } = mountedAgy();

      await store.getState().divergeFrom('a', 'b1');

      const forkTab = store.getState().tabs.find((candidate) => candidate.id === store.getState().activeTabId);
      expect(forkTab).toMatchObject({ provider: 'agy', accountId: agyAccount.id, resumeSessionId: 'conv-fork', title: 'Rama de Conversacion a' });
      expect(createSession).not.toHaveBeenCalled();
    });

    it('divergeFrom_agy_laBifurcacionHeredaElProyectoDeLaOriginal', async () => {
      const { store } = mountedAgy();

      await store.getState().divergeFrom('a', 'b1');

      const forkTab = store.getState().tabs.find((candidate) => candidate.id === store.getState().activeTabId);
      expect(forkTab?.projectId).toBe('p1');
      expect(store.getState().settings.chatProjects[0]?.sessionIds).toEqual(['conv-orig', 'conv-fork']);
    });

    it('divergeFrom_agy_guardaModeloEsfuerzoYModoDeLaOriginalParaLaBifurcacion', async () => {
      const { store, saveConversationPrefs } = mountedAgy();

      await store.getState().divergeFrom('a', 'b1');

      expect(saveConversationPrefs).toHaveBeenCalledWith({ sessionId: 'conv-fork', prefs: expect.objectContaining({ model: 'gemini-4-hydrogen-medium', effort: 'low', permissionMode: 'acceptEdits' }) });
    });

    // Como en el almacén real: el índice devuelve lo que se acaba de guardar para la bifurcación, y la pestaña lo usa
    // en vez del modelo por defecto de agy.
    it('divergeFrom_agy_laBifurcacionSeAbreConElModeloYElEsfuerzoDeLaOriginal', async () => {
      const saved = new Map<string, unknown>();
      const { store } = mountedAgy({
        saveConversationPrefs: vi.fn(({ sessionId, prefs }: { sessionId: string; prefs: unknown }) => { saved.set(sessionId, prefs); return Promise.resolve(); }),
        loadConversationPrefs: vi.fn((sessionId: string) => Promise.resolve(saved.get(sessionId) ?? null)),
      });

      await store.getState().divergeFrom('a', 'b1');

      const forkTab = store.getState().tabs.find((candidate) => candidate.id === store.getState().activeTabId);
      expect(forkTab).toMatchObject({ resumeSessionId: 'conv-fork', model: 'gemini-4-hydrogen-medium', effort: 'low', permissionMode: 'acceptEdits' });
    });

    // Guardada por una versión anterior con un modelo que agy ya no tiene: se abre con el de por defecto y lo dice.
    it('divergeFrom_agy_modeloGuardadoQueYaNoExiste_seAbreConElDePorDefectoYAvisa', async () => {
      const { store } = mountedAgy({ loadConversationPrefs: vi.fn().mockResolvedValue({ model: 'gemini-3.1-pro-high', provider: 'agy' }) });

      await store.getState().divergeFrom('a', 'b1');

      const forkId = store.getState().activeTabId;
      expect(store.getState().tabs.find((candidate) => candidate.id === forkId)?.model).toBe('gemini-4-hydrogen-high');
      const notice = (store.getState().blocksByChat[forkId] ?? []).find((block) => block.kind === 'system');
      expect(JSON.stringify(notice)).toContain('gemini-3.1-pro-high');
      expect(JSON.stringify(notice)).toContain('gemini-4-hydrogen-high');
    });

    // El catálogo vivo de la cuenta manda sobre el de respaldo.
    it('divergeFrom_agy_modeloQueNoEstaEnElCatalogoVivo_seCambiaAunqueEsteEnElDeRespaldo', async () => {
      const { store } = mountedAgy({ loadConversationPrefs: vi.fn().mockResolvedValue({ model: 'gemini-4-hydrogen-medium', provider: 'agy' }) });
      store.setState({ modelCatalogByAccount: { [agyAccount.id]: [{ id: 'gemini-4-hydrogen-high', label: 'High' }] } });

      await store.getState().divergeFrom('a', 'b1');

      const forkId = store.getState().activeTabId;
      expect(store.getState().tabs.find((candidate) => candidate.id === forkId)?.model).toBe('gemini-4-hydrogen-high');
      expect((store.getState().blocksByChat[forkId] ?? []).some((block) => block.kind === 'system')).toBe(true);
    });

    it('divergeFrom_agy_modeloQueSiExiste_sinAviso', async () => {
      const { store } = mountedAgy({ loadConversationPrefs: vi.fn().mockResolvedValue({ model: 'gemini-4-hydrogen-medium', provider: 'agy' }) });

      await store.getState().divergeFrom('a', 'b1');

      const forkId = store.getState().activeTabId;
      expect(store.getState().tabs.find((candidate) => candidate.id === forkId)?.model).toBe('gemini-4-hydrogen-medium');
      expect(store.getState().blocksByChat[forkId] ?? []).toEqual([]);
    });

    it('divergeFrom_agyBifurcacionAusenteDelHistorial_lanzaConSuId', async () => {
      const { store } = mountedAgy({ listConversations: vi.fn().mockResolvedValue([]) });

      await expect(store.getState().divergeFrom('a', 'b1')).rejects.toThrow('conv-fork');
    });
  });
});

// Con un turno en marcha la cola es de Mage: nada va al stdin hasta que acaba. La cola es de main. El renderer envía siempre (con su commandId), adelanta lo que se ve, pinta la
// cola que llega en `queue_changed` y reacciona a lo que main saca de ella.
describe('cola de mensajes', () => {
  const IMG = { mediaType: 'image/png', data: 'AAAA' } as const;
  const queued = { status: 'queued', commandId: 'x' } as const;
  const accepted = { status: 'accepted', commandId: 'x' } as const;
  const userTexts = (store: ReturnType<typeof createWorkbenchStore>) =>
    (store.getState().blocksByChat.a ?? []).filter((b) => b.kind === 'user').map((b) => b.kind === 'user' && b.text);

  const steering = (awaitsAnswer = false) => ({ status: 'steering', commandId: 'x', awaitsAnswer }) as const;

  function mounted(
    status: 'idle' | 'streaming',
    receipt: { status: 'queued' | 'accepted'; commandId: string } | { status: 'steering'; commandId: string; awaitsAnswer: boolean } = status === 'streaming' ? queued : accepted,
  ) {
    const sendMessage = vi.fn().mockResolvedValue(receipt);
    const interrupt = vi.fn().mockResolvedValue([]);
    const removeQueuedMessage = vi.fn().mockResolvedValue(null);
    const updateQueuedMessage = vi.fn().mockResolvedValue(null);
    const store = createWorkbenchStore(
      fakeMage({ sendMessage, interrupt, removeQueuedMessage, updateQueuedMessage, notify: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined), getUsage: vi.fn().mockResolvedValue(null) }),
    );
    store.setState({
      tabs: [tab('a')],
      activeTabId: 'a',
      splitLayout: singleLeaf('a'),
      sessionIdByChat: { a: 's-a' },
      statusByChat: { a: status },
      turnStartByChat: { a: 1000 },
    });
    return { store, sendMessage, interrupt, removeQueuedMessage, updateQueuedMessage };
  }

  it('sendMessageToTab_optimisticBlockNativeIdIsCommandId', async () => {
    const { store, sendMessage } = mounted('idle');

    await store.getState().sendMessageToTab('a', 'hola');

    const sent = sendMessage.mock.calls[0]?.[0] as { commandId: string };
    const block = (store.getState().blocksByChat.a ?? []).find((b) => b.kind === 'user');
    expect(block).toMatchObject({ kind: 'user', nativeId: sent.commandId });
  });

  it('sendMessageToTab_turnoEnMarcha_loMandaAMainSinBurbujaNiReloj', async () => {
    const { store, sendMessage } = mounted('streaming');

    await store.getState().sendMessageToTab('a', ' segundo ', [IMG]);

    expect(sendMessage).toHaveBeenCalledWith({ sessionId: 's-a', text: 'segundo', attachments: [IMG], commandId: expect.any(String) as unknown });
    expect(store.getState().blocksByChat.a ?? []).toEqual([]);
    expect(store.getState().turnStartByChat.a).toBe(1000);
  });

  it('sendMessageToTab_comandoConTurnoEnMarcha_tambienVaAMainSinBurbuja', async () => {
    const { store, sendMessage } = mounted('streaming');

    await store.getState().sendMessageToTab('a', '/context');

    expect(sendMessage).toHaveBeenCalledTimes(1);
    expect(store.getState().blocksByChat.a ?? []).toEqual([]);
  });

  it('sendMessageToTab_cadaEnvio_llevaSuPropioCommandId', async () => {
    const { store, sendMessage } = mounted('streaming');

    await store.getState().sendMessageToTab('a', 'uno');
    await store.getState().sendMessageToTab('a', 'dos');

    const ids = sendMessage.mock.calls.map(([params]) => (params as { commandId: string }).commandId);
    expect(new Set(ids).size).toBe(2);
  });

  it('queueChanged_proyectaLaColaDeMainYLaVaciaConUnaVacia', () => {
    const { store } = mounted('streaming');

    store.getState().handleEvent('s-a', { kind: 'queue_changed', queue: [{ id: 'q1', text: 'uno', attachments: [] }, { id: 'q2', text: 'dos', attachments: [IMG] }] });
    expect(store.getState().queuedByChat.a?.map((m) => m.text)).toEqual(['uno', 'dos']);

    store.getState().handleEvent('s-a', { kind: 'queue_changed', queue: [] });
    expect(store.getState().queuedByChat.a).toBeUndefined();
  });

  it('queuedMessageSent_seVeComoUnTurnoQueAcabaDeEmpezar', () => {
    const { store, sendMessage } = mounted('idle');

    store.getState().handleEvent('s-a', { kind: 'queued_message_sent', message: { id: 'q1', text: 'uno', attachments: [IMG] } });

    expect(userTexts(store)).toEqual(['uno']);
    expect(store.getState().statusByChat.a).toBe('streaming');
    expect(store.getState().turnStartByChat.a).toBeGreaterThan(1000);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('injectedMessageSent_unaRespuestaDeSubsesion_seVeEnElHiloYArrancaElTurno', () => {
    const { store, sendMessage } = mounted('idle');
    const text = sessionResultMessage({ title: 'Hija', conversationId: 'c1', text: 'hecho' });

    store.getState().handleEvent('s-a', { kind: 'injected_message_sent', text });

    expect(userTexts(store)).toEqual([text]);
    expect(store.getState().statusByChat.a).toBe('streaming');
    expect(store.getState().draftByChat.a?.text ?? '').toBe('');
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('handleEvent_inyectadoAMitadDeTurno_noReiniciaElReloj', () => {
    const { store } = mounted('streaming');

    store.getState().handleEvent('s-a', { kind: 'injected_message_sent', text: 'respuesta de la hija' });

    expect(store.getState().turnStartByChat.a).toBe(1000);
  });

  it('handleEvent_encoladoAMitadDeTurno_noReiniciaElReloj', () => {
    const { store } = mounted('streaming');

    store.getState().handleEvent('s-a', { kind: 'queued_message_sent', message: { id: 'q1', text: 'uno', attachments: [] } });

    expect(store.getState().turnStartByChat.a).toBe(1000);
  });

  it('handleEvent_requestStartedConTurnoVivo_conservaElInicio', () => {
    const { store } = mounted('streaming');

    store.getState().handleEvent('s-a', { kind: 'request_started' });

    expect(store.getState().turnStartByChat.a).toBe(1000);
  });

  it('handleEvent_result_retiraElInicio', () => {
    const { store } = mounted('streaming');

    store.getState().handleEvent('s-a', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });

    expect(store.getState().turnStartByChat.a).toBeUndefined();
  });

  it('handleEvent_turnoDelCliTrasUnError_arrancaRelojNuevo', () => {
    const { store } = mounted('idle');
    store.setState((s) => ({ statusByChat: { ...s.statusByChat, a: 'error' } }));

    store.getState().handleEvent('s-a', { kind: 'request_started' });
    store.getState().handleEvent('s-a', { kind: 'stream_delta', text: 'hola' });

    expect(store.getState().statusByChat.a).toBe('streaming');
    expect(store.getState().turnStartByChat.a).toBeGreaterThan(1000);
  });

  it('handleEvent_sessionStateRunningEnReposo_arrancaRelojNuevo', () => {
    const { store } = mounted('idle');

    store.getState().handleEvent('s-a', { kind: 'session_state', state: 'running' });
    store.getState().handleEvent('s-a', { kind: 'request_started' });

    expect(store.getState().turnStartByChat.a).toBeGreaterThan(1000);
  });

  it('handleEvent_deltaConTurnoVivo_mismoMapaDeInicios', () => {
    const { store } = mounted('streaming');
    const before = store.getState().turnStartByChat;

    store.getState().handleEvent('s-a', { kind: 'stream_delta', text: 'hola' });

    expect(store.getState().turnStartByChat).toBe(before);
  });

  it('queuedMessageFailed_errorEnElChatYElMensajeVuelveAlInput', () => {
    const { store } = mounted('idle');

    store.getState().handleEvent('s-a', { kind: 'queued_message_failed', message: { id: 'q1', text: 'uno', attachments: [] }, localized: foreignText('proceso muerto') });

    expect(store.getState().statusByChat.a).toBe('error');
    expect(store.getState().draftByChat.a?.text).toBe('uno');
  });

  it('reciboQueued_conBurbujaAdelantada_laQuita', async () => {
    // El renderer creía que no había turno; main sí lo tenía (p. ej. uno que abrió el CLI solo).
    const { store } = mounted('idle', queued);

    await store.getState().sendMessageToTab('a', 'uno');

    expect(userTexts(store)).toEqual([]);
  });

  it('reciboAccepted_sinBurbujaAdelantada_pintaElInicioDelTurno', async () => {
    // El renderer aún veía el turno en marcha; en main ya había acabado.
    const { store } = mounted('streaming', accepted);

    await store.getState().sendMessageToTab('a', 'uno');

    expect(userTexts(store)).toEqual(['uno']);
    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it('interrupt_losMensajesQueDevuelveMainVuelvenAlInput', async () => {
    const { store, interrupt } = mounted('streaming');
    interrupt.mockResolvedValue([{ id: 'q1', text: 'uno', attachments: [] }, { id: 'q2', text: 'mira [Imagen 1]', attachments: [IMG] }]);
    store.getState().setDraft('a', { text: 'borrador', attachments: [], mentions: [], documents: [], quotes: [] });

    store.getState().interruptActiveSession();

    expect(interrupt).toHaveBeenCalledWith('s-a');
    await vi.waitFor(() => expect(store.getState().draftByChat.a?.text).toBe('uno\n\nmira [Imagen 1]\n\nborrador'));
    expect(store.getState().draftByChat.a?.attachments.map((a) => a.attachment)).toEqual([IMG]);
  });

  it('removeQueuedMessage_loQuitaDeMain', async () => {
    const { store, removeQueuedMessage } = mounted('streaming');

    await store.getState().removeQueuedMessage('a', 'q1');

    expect(removeQueuedMessage).toHaveBeenCalledWith({ sessionId: 's-a', messageId: 'q1' });
  });

  // «Enviar ahora». Ayudantes de lectura de los bloques del hilo.
  const blocksOfKind = (store: ReturnType<typeof createWorkbenchStore>, kind: 'system' | 'error') =>
    (store.getState().blocksByChat.a ?? []).filter((b) => b.kind === kind);
  const lastSystemText = (store: ReturnType<typeof createWorkbenchStore>) => {
    const last = blocksOfKind(store, 'system').at(-1);
    return last?.kind === 'system' ? last.text : undefined;
  };
  const commandIdOfFirstSend = (sendMessage: ReturnType<typeof vi.fn>) => (sendMessage.mock.calls[0]![0] as { commandId: string }).commandId;
  const deliver = (store: ReturnType<typeof createWorkbenchStore>, commandId: string, delivery: { into: 'active_turn' | 'new_turn' | 'queue' | 'failed'; late: boolean; turnKind: string | null; turnClosed?: boolean }) =>
    store.getState().handleEvent('s-a', { kind: 'message_delivery', commandId, message: { id: commandId, text: 'ya', attachments: [] }, ...delivery });
  const TURN_ENDED_TEXT = 'El turno ya había terminado: se envió como mensaje nuevo.';

  it('sendActiveMessage_conModoSteer_loPasaAlEnvio', async () => {
    const { store, sendMessage } = mounted('streaming', steering());

    await store.getState().sendActiveMessage('ya', [], { mode: 'steer' });

    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ mode: 'steer' }));
  });

  it('sendMessageToTab_enviarAhoraConTurno_mandaModoSteerYPintaLaBurbujaSinReloj', async () => {
    const { store, sendMessage } = mounted('streaming', steering());

    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });

    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ mode: 'steer' }));
    expect(userTexts(store)).toEqual(['ya']);
    expect(store.getState().turnStartByChat.a).toBe(1000);
    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it('sendMessageToTab_aLaCola_noMandaMode', async () => {
    const { store, sendMessage } = mounted('streaming');

    await store.getState().sendMessageToTab('a', 'luego');

    expect(sendMessage.mock.calls[0]![0]).not.toHaveProperty('mode');
  });

  it('sendMessageToTab_directoConPermisoPendiente_avisaQueLlegaraAlContestar', async () => {
    const { store } = mounted('streaming', steering(true));

    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });

    expect(lastSystemText(store)).toBe('Llegará al modelo cuando contestes el permiso');
  });

  it('messageDelivery_dentroDelTurno_laBurbujaSeQueda', async () => {
    const { store, sendMessage } = mounted('streaming', steering());
    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });
    const commandId = commandIdOfFirstSend(sendMessage);

    deliver(store, commandId, { into: 'active_turn', late: false, turnKind: null });

    expect(userTexts(store)).toEqual(['ya']);
    expect(store.getState().steeringByChat.a?.[commandId]).toBeUndefined();
    expect(blocksOfKind(store, 'system')).toEqual([]);
  });

  it('messageDelivery_turnoNuevoTardio_arrancaElRelojYAvisa', async () => {
    const { store, sendMessage } = mounted('streaming', steering());
    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });
    const commandId = commandIdOfFirstSend(sendMessage);
    // Como llega del CLI: cierra el turno del directo y abre el suyo antes de que main deduzca el destino.
    store.getState().handleEvent('s-a', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
    store.getState().handleEvent('s-a', { kind: 'request_started' });
    const opened = store.getState().turnStartByChat.a;

    deliver(store, commandId, { into: 'new_turn', late: true, turnKind: null });

    expect(opened).toEqual(expect.any(Number));
    expect(opened).not.toBe(1000);
    expect(store.getState().statusByChat.a).toBe('streaming');
    expect(store.getState().turnStartByChat.a).toBe(opened);
    expect(userTexts(store)).toEqual(['ya']);
    expect(lastSystemText(store)).toBe(TURN_ENDED_TEXT);
  });

  it('messageDelivery_turnoNuevoYaCerrado_noArrancaElRelojNiOcupaLaPestana', async () => {
    // Arrange: el directo salió y su turno ya terminó (la pestaña volvió a reposo).
    const { store, sendMessage } = mounted('streaming', steering());
    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });
    const commandId = commandIdOfFirstSend(sendMessage);
    store.setState((s) => ({ statusByChat: { ...s.statusByChat, a: 'idle' }, turnStartByChat: { ...s.turnStartByChat, a: 1000 } }));

    // Act
    deliver(store, commandId, { into: 'new_turn', late: true, turnKind: null, turnClosed: true });

    // Assert
    expect(store.getState().statusByChat.a).toBe('idle');
    expect(store.getState().turnStartByChat.a).toBeUndefined();
    expect(userTexts(store)).toEqual(['ya']);
    expect(lastSystemText(store)).toBe(TURN_ENDED_TEXT);
  });

  it('messageDelivery_colaPorReview_quitaLaBurbujaAvisaYBloqueaHastaElResult', async () => {
    const { store, sendMessage } = mounted('streaming', steering());
    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });
    const commandId = commandIdOfFirstSend(sendMessage);

    deliver(store, commandId, { into: 'queue', late: false, turnKind: 'review' });

    expect(userTexts(store)).toEqual([]);
    expect(lastSystemText(store)).toBe('Este turno de revisión no admite mensajes directos: el mensaje espera en la cola.');
    expect(store.getState().notSteerableByChat.a).toBe('review');
    store.getState().handleEvent('s-a', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
    expect(store.getState().notSteerableByChat.a).toBeUndefined();
  });

  it('messageDelivery_fallido_quitaLaBurbujaDejaElErrorYDevuelveElBorrador', async () => {
    const { store, sendMessage } = mounted('streaming', steering());
    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });
    const commandId = commandIdOfFirstSend(sendMessage);

    deliver(store, commandId, { into: 'failed', late: false, turnKind: null });

    expect(userTexts(store)).toEqual([]);
    expect(blocksOfKind(store, 'error').map((b) => b.kind === 'error' && b.message)).toContain('No se pudo enviar el mensaje directo.');
    expect(store.getState().statusByChat.a).toBe('streaming');
    expect(store.getState().draftByChat.a?.text).toBe('ya');
  });

  it('messageDelivery_promptNoEnviadoPorElCli_avisaYAnteponeAlBorradorSinAvisoDeMensajeNuevo', async () => {
    // Arrange
    const { store, sendMessage } = mounted('streaming', steering());
    await store.getState().sendMessageToTab('a', 'ya', [], { mode: 'steer' });
    const commandId = commandIdOfFirstSend(sendMessage);
    store.getState().setDraft('a', { text: 'sigo escribiendo', attachments: [], mentions: [], documents: [], quotes: [] });

    // Act
    store.getState().handleEvent('s-a', {
      kind: 'message_delivery',
      commandId,
      message: { id: commandId, text: 'ya', attachments: [] },
      into: 'failed',
      late: false,
      turnKind: null,
      localized: localized('i5.chat.promptNotSubmitted'),
    });

    // Assert
    expect(userTexts(store)).toEqual([]);
    expect(blocksOfKind(store, 'error').map((b) => b.kind === 'error' && b.message)).toContain('El CLI no llegó a enviar este mensaje. Vuelve a enviarlo.');
    expect(blocksOfKind(store, 'system').map((b) => b.kind === 'system' && b.text)).not.toContain(TURN_ENDED_TEXT);
    expect(store.getState().draftByChat.a?.text).toBe('ya\n\nsigo escribiendo');
  });

  it('messageDelivery_deOtroCliente_soloDejaElAviso', () => {
    const { store } = mounted('streaming');

    deliver(store, 'otro', { into: 'new_turn', late: true, turnKind: null });

    expect(lastSystemText(store)).toBe(TURN_ENDED_TEXT);
    expect(store.getState().turnStartByChat.a).toBe(1000);
    expect(userTexts(store)).toEqual([]);
  });

  it('updateQueuedMessage_llamaAMainConElTextoNuevo', async () => {
    const { store, updateQueuedMessage } = mounted('streaming');

    await store.getState().updateQueuedMessage('a', 'q1', 'nuevo');

    expect(updateQueuedMessage).toHaveBeenCalledWith({ sessionId: 's-a', messageId: 'q1', text: 'nuevo' });
  });

  it('updateQueuedMessage_mainFalla_loPintaComoError', async () => {
    const { store, updateQueuedMessage } = mounted('streaming');
    updateQueuedMessage.mockRejectedValue(new Error('caido'));

    await store.getState().updateQueuedMessage('a', 'q1', 'nuevo');

    expect(blocksOfKind(store, 'error').map((b) => b.kind === 'error' && b.message).join(' ')).toContain('caido');
  });
});

// Grupo F: la pseudo-pestaña de novedades (id reservado en el arbol, fuera de `tabs`).
describe('showReleaseNotesIfUpdated', () => {
  // `saveSettings` como funcion plana: el guardado va con debounce y dispara despues del test, cuando un
  // vi.fn ya reseteado devolveria undefined (mismo caso que `setAccountAccent`).
  const windows = (id: string) => vi.fn().mockResolvedValue([{ windowId: id, isCurrent: true }]);
  const settingsWith = (lastSeen: string) => ({ ...createWorkbenchStore(fakeMage()).getState().settings, onboardingCompletedVersion: 1, lastSeenReleaseNotesVersion: lastSeen });

  it('showReleaseNotesIfUpdated_subidaEnLaPrincipal_abreLaPestanaYGuardaLaVersion', async () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage({ getAppVersion: vi.fn().mockResolvedValue('0.1.2'), listWindows: windows('main'), saveWorkspace: vi.fn().mockResolvedValue(undefined), saveSettings: () => Promise.resolve() }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), settings: settingsWith('0.1.1') });

    // Act
    await store.getState().showReleaseNotesIfUpdated(false);

    // Assert
    const s = store.getState();
    expect(s.activeTabId).toBe('mage:novedades');
    expect(findLeafPath(s.splitLayout, 'mage:novedades')).not.toBeNull();
    expect(s.tabs.map((t) => t.id)).toEqual(['a']);
    expect(s.settings.lastSeenReleaseNotesVersion).toBe('0.1.2');
    expect(s.appVersion).toBe('0.1.2');
  });

  it('setOnboardingCompleted_subidaQueEsperabaAlAsistente_abreLasNovedades', async () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage({ getAppVersion: vi.fn().mockResolvedValue('0.1.2'), listWindows: windows('main'), saveWorkspace: vi.fn().mockResolvedValue(undefined), saveSettings: () => Promise.resolve() }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), settings: { ...settingsWith('0.1.1'), onboardingCompletedVersion: 0 } });
    await store.getState().showReleaseNotesIfUpdated(false);
    const whilePending = store.getState().activeTabId;
    // En vitest `import.meta.env.DEV` es true: la misma bandera que usa el harness para decidir como fuera de dev.
    vi.stubEnv('VITE_MAGE_RELEASE_NOTES_IN_DEV', '1');

    // Act
    store.getState().setOnboardingCompleted(true);
    await vi.waitFor(() => expect(store.getState().activeTabId).toBe('mage:novedades'));

    // Assert
    expect(whilePending).toBe('a');
    expect(store.getState().settings.lastSeenReleaseNotesVersion).toBe('0.1.2');
    vi.unstubAllEnvs();
  });

  it('showReleaseNotesIfUpdated_ventanaSecundaria_noAbreNiGuarda', async () => {
    // Arrange
    const store = createWorkbenchStore(fakeMage({ getAppVersion: vi.fn().mockResolvedValue('0.1.2'), listWindows: windows('w2') }));
    store.setState({ settings: settingsWith('0.1.1') });

    // Act
    await store.getState().showReleaseNotesIfUpdated(false);

    // Assert
    expect(store.getState().activeTabId).toBe('');
    expect(store.getState().settings.lastSeenReleaseNotesVersion).toBe('0.1.1');
  });
});

describe('closeTab (novedades)', () => {
  const closingMage = () => fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) });

  it('closeTab_novedadesActiva_laQuitaDelArbolYActivaLaConversacion', async () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'mage:novedades', splitLayout: { kind: 'leaf', tabIds: ['a', 'mage:novedades'], activeTabId: 'mage:novedades' } });

    // Act
    await store.getState().closeTab('mage:novedades');

    // Assert
    expect(store.getState().activeTabId).toBe('a');
    expect(store.getState().splitLayout).toEqual(singleLeaf('a'));
  });

  it('closeTab_ultimaConversacionConNovedadesAbierta_elFocoPasaANovedades', async () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: { kind: 'leaf', tabIds: ['a', 'mage:novedades'], activeTabId: 'a' } });

    // Act
    await store.getState().closeTab('a');

    // Assert
    expect(store.getState().activeTabId).toBe('mage:novedades');
    expect(store.getState().splitLayout).toEqual(singleLeaf('mage:novedades'));
  });
});

describe('«Cuentas y consumo» como pestaña del centro', () => {
  const closingMage = () => fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) });

  it('openAccountsUsage_addsViewTabToFocusedLeaf', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    // Act
    store.getState().openAccountsUsage();

    // Assert
    const s = store.getState();
    expect(s.activeTabId).toBe('mage:consumo');
    expect(s.splitLayout).toEqual({ kind: 'leaf', tabIds: ['a', 'mage:consumo'], activeTabId: 'mage:consumo' });
    expect(s.tabs.map((t) => t.id)).toEqual(['a']);
  });

  it('openAccountsUsage_twice_doesNotDuplicateTheTab', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    // Act
    store.getState().openAccountsUsage();
    store.getState().openAccountsUsage();

    // Assert
    expect(store.getState().splitLayout).toEqual({ kind: 'leaf', tabIds: ['a', 'mage:consumo'], activeTabId: 'mage:consumo' });
  });

  it('openAccountsUsage_withAccountId_selectsItsPage', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    // Act
    store.getState().openAccountsUsage('C:/cuentas/.claude-p');

    // Assert
    const s = store.getState();
    expect(s.activeTabId).toBe('mage:consumo');
    expect(s.viewStates['mage:consumo']?.accountId).toBe('C:/cuentas/.claude-p');
  });

  it('openAccountsUsage_withoutAccountId_keepsTheChosenAccount', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });
    store.getState().patchViewState('mage:consumo', { accountId: 'x' });

    // Act
    store.getState().openAccountsUsage();

    // Assert
    expect(store.getState().viewStates['mage:consumo']?.accountId).toBe('x');
  });

  it('closeAllTabs_withAccountsView_closesIt', async () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'mage:consumo', splitLayout: { kind: 'leaf', tabIds: ['a', 'mage:consumo'], activeTabId: 'mage:consumo' } });

    // Act
    store.getState().closeAllTabs();

    // Assert
    await vi.waitFor(() => expect(findLeafPath(store.getState().splitLayout, 'mage:consumo')).toBeNull());
    expect(store.getState().tabs).toEqual([]);
  });

  it('closeTab_lastChatWithAccountsView_activatesView', async () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: { kind: 'leaf', tabIds: ['a', 'mage:consumo'], activeTabId: 'a' } });

    // Act
    await store.getState().closeTab('a');

    // Assert
    expect(store.getState().activeTabId).toBe('mage:consumo');
    expect(store.getState().splitLayout).toEqual(singleLeaf('mage:consumo'));
  });

  it('closeTab_accountsViewActive_returnsFocusToTheChat', async () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'mage:consumo', splitLayout: { kind: 'leaf', tabIds: ['a', 'mage:consumo'], activeTabId: 'mage:consumo' } });

    // Act
    await store.getState().closeTab('mage:consumo');

    // Assert
    expect(store.getState().activeTabId).toBe('a');
    expect(store.getState().splitLayout).toEqual(singleLeaf('a'));
  });

  it('closeTab_lastChatWithBothViews_activatesTheFirstView', async () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: { kind: 'leaf', tabIds: ['a', 'mage:novedades', 'mage:consumo'], activeTabId: 'a' } });

    // Act
    await store.getState().closeTab('a');

    // Assert
    expect(store.getState().activeTabId).toBe('mage:novedades');
  });
});

describe('«Tareas programadas» y Artifacts, cada una en su ventana', () => {
  const closingMage = () => fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) });

  it('openScheduledTasks_opensItsDialog_withoutTouchingTheCenter', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    // Act
    store.getState().openScheduledTasks();

    // Assert
    const s = store.getState();
    expect(s.toolDialog).toBe('scheduledTasks');
    expect(s.activeTabId).toBe('a');
    expect(s.splitLayout).toEqual(singleLeaf('a'));
  });

  it('openArtifactsLibrary_withTasksOpen_replacesItsDialog', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });
    store.getState().openScheduledTasks();

    // Act
    store.getState().openArtifactsLibrary();

    // Assert
    const s = store.getState();
    expect(s.toolDialog).toBe('artifacts');
    expect(s.activeTabId).toBe('a');
    expect(s.splitLayout).toEqual(singleLeaf('a'));
  });

  it('closeToolDialog_open_closesIt', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.getState().openScheduledTasks();

    // Act
    store.getState().closeToolDialog();

    // Assert
    expect(store.getState().toolDialog).toBeNull();
  });

  it('closeToolDialog_withSearchAndFilters_keepsThemForTheNextOpening', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.getState().openScheduledTasks();
    store.getState().patchViewState('scheduledTasks', { tab: 'desktop', query: 'informe' });
    store.getState().patchViewState('artifacts', { filters: { rel: 'mine', accountId: null, typeTitle: null, query: 'informe' } });

    // Act
    store.getState().closeToolDialog();
    store.getState().openArtifactsLibrary();
    store.getState().closeToolDialog();
    store.getState().openScheduledTasks();

    // Assert
    expect(store.getState().viewStates.scheduledTasks).toEqual({ tab: 'desktop', query: 'informe' });
    expect(store.getState().viewStates.artifacts).toEqual({ filters: { rel: 'mine', accountId: null, typeTitle: null, query: 'informe' } });
  });

  it('patchViewState_twoViews_keepEachOne', () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());

    // Act
    store.getState().patchViewState('mage:consumo', { accountId: 'x', periodDays: 7 });
    store.getState().patchViewState('scheduledTasks', { query: 'q' });

    // Assert
    expect(store.getState().viewStates['mage:consumo']).toEqual({ accountId: 'x', periodDays: 7 });
    expect(store.getState().viewStates.scheduledTasks).toEqual({ tab: 'mine', query: 'q' });
  });

  it('closeTab_usageViewWithChoice_forgetsItButKeepsTheDialogs', async () => {
    // Arrange
    const store = createWorkbenchStore(closingMage());
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });
    store.getState().openAccountsUsage('x');
    store.getState().patchViewState('scheduledTasks', { query: 'se queda' });

    // Act
    await store.getState().closeTab('mage:consumo');

    // Assert
    expect(store.getState().viewStates['mage:consumo']).toBeUndefined();
    expect(store.getState().viewStates.scheduledTasks).toEqual({ tab: 'mine', query: 'se queda' });
  });
});

// Grupo B: los dialogos propios de cierre y de actualizacion. Main decide; el store solo contesta.
describe('dialogos de cierre y actualizacion', () => {
  const READY = { kind: 'ready', version: '0.1.3', releaseNotes: null } as const;

  it('answerClosePrompt_contesta_cierraElDialogoYMandaLaRespuestaAMain', () => {
    // Arrange
    const answerClose = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ answerClose }));
    store.setState({ closePromptOpen: true });

    // Act
    store.getState().answerClosePrompt({ action: 'hide', remember: true });

    // Assert
    expect(store.getState().closePromptOpen).toBe(false);
    expect(answerClose).toHaveBeenCalledWith({ action: 'hide', remember: true });
  });

  it('openUpdatePrompt_conActualizacionLista_abreSuVersion', () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ updateState: READY });

    store.getState().openUpdatePrompt();

    expect(store.getState().updatePromptVersion).toBe('0.1.3');
  });

  it('openUpdatePrompt_sinActualizacionLista_noAbreNada', () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ updateState: { kind: 'downloading', version: '0.1.3' } });

    store.getState().openUpdatePrompt();

    expect(store.getState().updatePromptVersion).toBeNull();
  });

  it('dismissUpdatePrompt_masTarde_cierraElDialogoYConservaElEstado', () => {
    const store = createWorkbenchStore(fakeMage());
    store.setState({ updateState: READY, updatePromptVersion: '0.1.3' });

    store.getState().dismissUpdatePrompt();

    expect(store.getState().updatePromptVersion).toBeNull();
    expect(store.getState().updateState).toEqual(READY);
  });

  it('installUpdate_reiniciarAhora_loPideAMain', () => {
    const installUpdate = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ installUpdate }));
    store.setState({ updateState: READY, updatePromptVersion: '0.1.3' });

    store.getState().installUpdate();

    expect(installUpdate).toHaveBeenCalledTimes(1);
    expect(store.getState().updatePromptVersion).toBeNull();
  });
});

// Grupo D: PR vinculado, vigilancia y auto-fix.
describe('PR de la pestaña', () => {
  const PR = {
    number: 7, title: 'Arregla x', url: 'https://github.com/acme/demo/pull/7', state: 'open' as const, isDraft: false, headRefName: 'f', headSha: 'sha1',
    baseRefName: 'main', mergeable: 'mergeable' as const, mergeStateStatus: 'UNSTABLE', reviewDecision: null, autoMerge: false,
    checks: [{ name: 'check', workflow: 'check', state: 'fail' as const, url: null, startedAt: null, completedAt: null }],
    summary: { pending: 0, pass: 0, fail: 1, skip: 0, cancel: 0 },
  };

  function prStore(over: Partial<MageApi> = {}) {
    const mage = { ghWatch: vi.fn().mockResolvedValue(undefined), ghUnwatch: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined), ...over };
    const store = createWorkbenchStore(fakeMage(mage));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });
    return { store, mage };
  }

  it('handleEvent_ghPrCreateConUrlEnElResultado_vinculaYVigila', () => {
    const { store, mage } = prStore();

    store.getState().handleEvent('s-a', { kind: 'tool_use', tool: { toolUseId: 'u1', toolName: 'Bash', input: { command: 'gh pr create --fill' } } });
    store.getState().handleEvent('s-a', { kind: 'tool_result', result: { toolUseId: 'u1', isError: false, output: 'https://github.com/acme/demo/pull/7\n', durationMs: 1 } });

    expect(store.getState().tabs[0]?.prNumber).toBe(7);
    expect(mage.ghWatch).toHaveBeenCalledWith({ cwd: 'C:\\proyecto', accountDir: 'C:\\Users\\u\\.claude', key: 'a', number: 7 });
  });

  it('handleEvent_urlDeUnBashQueNoEsGhPrCreate_noVincula', () => {
    const { store } = prStore();

    store.getState().handleEvent('s-a', { kind: 'tool_use', tool: { toolUseId: 'u1', toolName: 'Bash', input: { command: 'cat notas.md' } } });
    store.getState().handleEvent('s-a', { kind: 'tool_result', result: { toolUseId: 'u1', isError: false, output: 'https://github.com/acme/demo/pull/7', durationMs: 1 } });

    expect(store.getState().tabs[0]?.prNumber).toBeUndefined();
  });

  it('handleEvent_marcaPrCreated_vincula', () => {
    const { store } = prStore();

    store.getState().handleEvent('s-a', { kind: 'assistant_text', text: 'Hecho: <pr-created>https://github.com/acme/demo/pull/9</pr-created>' });

    expect(store.getState().tabs[0]?.prNumber).toBe(9);
  });

  it('handleEvent_permisoContestadoPorUnaReglaEnMain_noPintaNadaNiTarjeta', () => {
    // main lo permitió por una regla y avisa; el renderer no responde ni deja rastro.
    const answerPermission = vi.fn();
    const { store } = prStore({ answerPermission });

    store.getState().handleEvent('s-a', { kind: 'permission_auto_answered', requestId: 'r1', toolName: 'Bash', behavior: 'allow' });

    expect(answerPermission).not.toHaveBeenCalled();
    expect(store.getState().pendingByChat['a'] ?? []).toEqual([]);
    expect(store.getState().blocksByChat['a'] ?? []).toEqual([]);
  });

  it('handleEvent_pushForzado_pideComoSiempre', () => {
    const answerPermission = vi.fn();
    const { store } = prStore({ answerPermission, notify: vi.fn().mockResolvedValue(undefined) });
    const request = { requestId: 'r1', toolUseId: 'u1', toolName: 'Bash', input: { command: 'git push --force' }, description: null, requiresUserInteraction: false, displayName: null };

    store.getState().handleEvent('s-a', { kind: 'permission_request', request });

    expect(answerPermission).not.toHaveBeenCalled();
    expect(store.getState().pendingByChat['a']).toHaveLength(1);
  });

  it('applyGhPrUpdate_ciRotoConLaCasilla_noEnviaNadaYOfreceElArreglo', async () => {
    const notify = vi.fn().mockResolvedValue(undefined);
    const sendMessage = vi.fn().mockResolvedValue({ status: 'queued', commandId: 'x' });
    const gitAction = vi.fn().mockResolvedValue(undefined);
    const { store } = prStore({ notify, sendMessage, gitAction });
    store.setState({ tabs: [tab('a', { prNumber: 7, prAutoFix: true })] });

    store.getState().applyGhPrUpdate({ key: 'a', snapshot: { kind: 'pr', pr: PR }, ciFinished: true });
    store.getState().setPrAutoFix('a', true);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ title: 'CI terminado' }));
    expect(sendMessage).not.toHaveBeenCalled();
    expect(gitAction).not.toHaveBeenCalled();
    expect(store.getState().ciFixOfferByTab['a']).toMatchObject({ keys: ['sha1:check'], conflict: false });
  });

  it('sendCiFix_clicEnElAviso_enviaUnSoloTurnoQueProhibeElPush', async () => {
    // Con el turno en marcha el evento va a main, que lo deja en su cola: se envía UNA vez aunque se pulse dos.
    const sendMessage = vi.fn().mockResolvedValue({ status: 'queued', commandId: 'x' });
    const { store } = prStore({ sendMessage });
    store.setState({ tabs: [tab('a', { prNumber: 7, prAutoFix: true })] });
    store.getState().applyGhPrUpdate({ key: 'a', snapshot: { kind: 'pr', pr: PR }, ciFinished: false });

    await store.getState().sendCiFix('a');
    await store.getState().sendCiFix('a');
    store.getState().applyGhPrUpdate({ key: 'a', snapshot: { kind: 'pr', pr: PR }, ciFinished: false });

    expect(sendMessage).toHaveBeenCalledTimes(1);
    const text = (sendMessage.mock.calls[0]?.[0] as { text: string }).text;
    expect(text).toContain('<ci-monitor-event>');
    expect(text).toContain(CI_FIX_NO_PUSH);
    expect(store.getState().ciFixOfferByTab['a']).toBeUndefined();
  });

  it('setPrAutoFix_apagada_quitaElAvisoYNoEnvia', async () => {
    const sendMessage = vi.fn().mockResolvedValue({ status: 'queued', commandId: 'x' });
    const { store } = prStore({ sendMessage });
    store.setState({ tabs: [tab('a', { prNumber: 7, prAutoFix: true })] });
    store.getState().applyGhPrUpdate({ key: 'a', snapshot: { kind: 'pr', pr: PR }, ciFinished: false });

    store.getState().setPrAutoFix('a', false);
    store.getState().applyGhPrUpdate({ key: 'a', snapshot: { kind: 'pr', pr: PR }, ciFinished: false });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(store.getState().ciFixOfferByTab['a']).toBeUndefined();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('applyGhPrUpdate_deOtroPr_seDescarta', () => {
    const { store } = prStore();
    store.setState({ tabs: [tab('a', { prNumber: 3 })] });

    store.getState().applyGhPrUpdate({ key: 'a', snapshot: { kind: 'pr', pr: PR }, ciFinished: false });

    expect(store.getState().prByTab['a']).toBeUndefined();
  });

  it('unbindPr_loQuitaLoRecuerdaYDejaDeVigilar', () => {
    const { store, mage } = prStore();
    store.setState({ tabs: [tab('a', { prNumber: 7, prAutoFix: true })] });

    store.getState().unbindPr('a');

    expect(store.getState().tabs[0]).toMatchObject({ prDismissed: 7 });
    expect(store.getState().tabs[0]?.prNumber).toBeUndefined();
    expect(mage.ghUnwatch).toHaveBeenCalledWith('a');
  });

  it('refreshPr_ramaConPrAbierto_loVinculaSalvoQueSeQuitara', async () => {
    const ghBranchPr = vi.fn().mockResolvedValue({ kind: 'pr', pr: PR });
    const { store } = prStore({ ghBranchPr });
    store.setState({ tabs: [tab('a'), tab('b', { prDismissed: 7 })] });

    await store.getState().refreshPr('a');
    await store.getState().refreshPr('b');

    expect(store.getState().tabs.map((t) => t.prNumber)).toEqual([7, undefined]);
  });
});

// Grupo D, bloque 3: el worktree se crea al arrancar la primera sesion y se archiva al cerrar.
describe('worktree de la pestaña', () => {
  const REPO_SNAPSHOT = { kind: 'repo' as const, repoRoot: '/r', fileStats: {}, branch: 'main', detached: false, headShort: 'abc1234', upstream: null, upstreamGone: false, ahead: 0, behind: 0, dirty: false, added: 0, removed: 0, changedFiles: 0, untracked: 0, files: [], filesTruncated: false };
  const WT = 'C:/proyecto/.claude/worktrees/arreglar-el-login';

  function sessionMage(over: Partial<MageApi> = {}) {
    return {
      createSession: vi.fn().mockResolvedValue({ sessionId: 's-1', configDir: 'C:/Users/u/.claude' }),
      isFolderTrusted: vi.fn().mockResolvedValue(true),
      saveWorkspace: vi.fn().mockResolvedValue(undefined),
      saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
      worktreeCreate: vi.fn().mockResolvedValue({ path: WT, branch: 'claude/arreglar-el-login' }),
      worktreeRestore: vi.fn().mockResolvedValue(undefined),
      ...over,
    };
  }

  function withRepo(mage: ReturnType<typeof sessionMage>, over: Partial<Tab> = {}) {
    const store = createWorkbenchStore(fakeMage(mage));
    store.setState({
      tabs: [tab('a', { cwd: 'C:/proyecto', ...over })],
      activeTabId: 'a',
      splitLayout: singleLeaf('a'),
      gitByCwd: { 'C:/proyecto': { snapshot: REPO_SNAPSHOT, refs: null, log: null, busy: null, error: null } },
      blocksByChat: { a: [{ kind: 'user', id: 'b1', text: 'Arreglar el login', time: '10:00', attachments: [], nativeId: null }] },
    });
    return store;
  }

  const REFS = { local: [{ name: 'main', upstream: null, ahead: 0, behind: 0, gone: false }], remote: [], remotes: [], lastFetchAt: null };

  it('refreshGit_onlyStatus_noRefsCall', async () => {
    const gitStatus = vi.fn().mockResolvedValue(REPO_SNAPSHOT);
    const store = withRepo(sessionMage({ gitStatus }));

    await store.getState().refreshGit('a');

    expect(gitStatus).toHaveBeenCalledTimes(1);
    expect(store.getState().gitByCwd['C:/proyecto']).toMatchObject({ snapshot: REPO_SNAPSHOT, refs: null, log: null, busy: null, error: null });
  });

  it('loadGitRefs_repo_storesRefs', async () => {
    const gitRefs = vi.fn().mockResolvedValue(REFS);
    const store = withRepo(sessionMage({ gitRefs }));

    await store.getState().loadGitRefs('a');

    expect(gitRefs).toHaveBeenCalledWith({ cwd: 'C:/proyecto', accountDir: 'C:\\Users\\u\\.claude' });
    expect(store.getState().gitByCwd['C:/proyecto']?.refs).toEqual(REFS);
  });

  it('refreshGit_afterRefsLoaded_keepsRefs', async () => {
    const store = withRepo(sessionMage({ gitStatus: vi.fn().mockResolvedValue(REPO_SNAPSHOT), gitRefs: vi.fn().mockResolvedValue(REFS) }));
    await store.getState().loadGitRefs('a');

    await store.getState().refreshGit('a');

    expect(store.getState().gitByCwd['C:/proyecto']?.refs).toEqual(REFS);
  });

  it('loadGitLog_repo_storesCommits', async () => {
    const commit = { hash: 'a'.repeat(40), short: 'aaaaaaa', author: 'Ana', at: 1, subject: 'asunto' };
    const store = withRepo(sessionMage({ gitLog: vi.fn().mockResolvedValue([commit]) }));

    await store.getState().loadGitLog('a');

    expect(store.getState().gitByCwd['C:/proyecto']?.log).toEqual([commit]);
  });

  it('runGitAction_turnActive_throwsWithoutIpc', async () => {
    const gitAction = vi.fn().mockResolvedValue(undefined);
    const store = withRepo(sessionMage({ gitAction }));
    store.setState({ statusByChat: { a: 'streaming' } });

    await expect(store.getState().runGitAction('a', { kind: 'fetch' })).rejects.toThrow(t('history.branchSwitch.turnActive'));

    expect(gitAction).not.toHaveBeenCalled();
    expect(store.getState().gitByCwd['C:/proyecto']?.busy).toBeNull();
  });

  it('runGitAction_whileBusy_throwsWithoutIpc', async () => {
    const gitAction = vi.fn().mockResolvedValue(undefined);
    const store = withRepo(sessionMage({ gitAction }));
    store.setState({ gitByCwd: { 'C:/proyecto': { snapshot: REPO_SNAPSHOT, refs: null, log: null, busy: 'pull', error: null } } });

    await expect(store.getState().runGitAction('a', { kind: 'fetch' })).rejects.toThrow(t('chat.git.busy'));

    expect(gitAction).not.toHaveBeenCalled();
  });

  it('runGitAction_failure_setsErrorAndClearsBusy', async () => {
    const gitAction = vi.fn().mockRejectedValue(new Error('git se negó'));
    const store = withRepo(sessionMage({ gitAction, gitStatus: vi.fn().mockResolvedValue(REPO_SNAPSHOT) }));

    await expect(store.getState().runGitAction('a', { kind: 'fetch' })).rejects.toThrow('git se negó');

    expect(store.getState().gitByCwd['C:/proyecto']).toMatchObject({ busy: null, error: 'git se negó' });
  });

  it('runGitAction_failureThenRefresh_errorSurvives', async () => {
    const gitAction = vi.fn().mockRejectedValue(new Error('git se negó'));
    const store = withRepo(sessionMage({ gitAction, gitStatus: vi.fn().mockResolvedValue(REPO_SNAPSHOT) }));
    await expect(store.getState().runGitAction('a', { kind: 'fetch' })).rejects.toThrow('git se negó');

    await store.getState().refreshGit('a');

    expect(store.getState().gitByCwd['C:/proyecto']?.error).toBe('git se negó');
  });

  it('runGitAction_nextActionStarts_clearsPreviousError', async () => {
    const gitAction = vi.fn().mockRejectedValueOnce(new Error('git se negó')).mockResolvedValue(undefined);
    const store = withRepo(sessionMage({ gitAction, gitStatus: vi.fn().mockResolvedValue(REPO_SNAPSHOT) }));
    await expect(store.getState().runGitAction('a', { kind: 'fetch' })).rejects.toThrow('git se negó');

    await store.getState().runGitAction('a', { kind: 'fetch' });

    expect(store.getState().gitByCwd['C:/proyecto']?.error).toBeNull();
  });

  it('refreshGit_folderNoLongerRepo_dropsError', async () => {
    const gitAction = vi.fn().mockRejectedValue(new Error('git se negó'));
    const gitStatus = vi.fn().mockResolvedValue(REPO_SNAPSHOT);
    const store = withRepo(sessionMage({ gitAction, gitStatus }));
    await expect(store.getState().runGitAction('a', { kind: 'fetch' })).rejects.toThrow('git se negó');
    gitStatus.mockResolvedValue({ kind: 'no-repo' });

    await store.getState().refreshGit('a');

    expect(store.getState().gitByCwd['C:/proyecto']?.error).toBeNull();
  });

  it('dismissGitError_withError_clearsIt', async () => {
    const gitAction = vi.fn().mockRejectedValue(new Error('git se negó'));
    const store = withRepo(sessionMage({ gitAction, gitStatus: vi.fn().mockResolvedValue(REPO_SNAPSHOT) }));
    await expect(store.getState().runGitAction('a', { kind: 'fetch' })).rejects.toThrow('git se negó');

    store.getState().dismissGitError('a');

    expect(store.getState().gitByCwd['C:/proyecto']?.error).toBeNull();
  });

  it('runGitAction_success_refreshesStatusAndLoadedRefs', async () => {
    const gitAction = vi.fn().mockResolvedValue(undefined);
    const gitStatus = vi.fn().mockResolvedValue(REPO_SNAPSHOT);
    const gitRefs = vi.fn().mockResolvedValue(REFS);
    const gitLog = vi.fn().mockResolvedValue([]);
    const store = withRepo(sessionMage({ gitAction, gitStatus, gitRefs, gitLog }));
    await store.getState().loadGitRefs('a');
    gitRefs.mockClear();

    await store.getState().runGitAction('a', { kind: 'createBranch', name: 'nueva' });

    expect(gitAction).toHaveBeenCalledWith({ cwd: 'C:/proyecto', accountDir: 'C:\\Users\\u\\.claude', action: { kind: 'createBranch', name: 'nueva' } });
    expect(gitStatus).toHaveBeenCalledTimes(1);
    expect(gitRefs).toHaveBeenCalledTimes(1);
    expect(gitLog).not.toHaveBeenCalled(); // el panel no estaba abierto: no se piden commits que nadie mira
    expect(store.getState().gitByCwd['C:/proyecto']).toMatchObject({ busy: null, error: null });
  });

  it('runGitAction_inFlight_marksBusyUntilItEnds', async () => {
    let finish: () => void = () => undefined;
    const gitAction = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
    const store = withRepo(sessionMage({ gitAction, gitStatus: vi.fn().mockResolvedValue(REPO_SNAPSHOT) }));

    const running = store.getState().runGitAction('a', { kind: 'fetch' });
    await vi.waitFor(() => expect(store.getState().gitByCwd['C:/proyecto']?.busy).toBe('fetch'));
    finish();
    await running;

    expect(store.getState().gitByCwd['C:/proyecto']?.busy).toBeNull();
  });

  it('ensureSession_conversacionNuevaEnUnRepo_creaElWorktreeYArrancaAlli', async () => {
    const mage = sessionMage();
    const store = withRepo(mage);

    await store.getState().ensureSession('a');

    expect(mage.worktreeCreate).toHaveBeenCalledWith({ cwd: 'C:/proyecto', accountDir: 'C:\\Users\\u\\.claude', base: 'main', firstMessage: 'Arreglar el login' });
    expect(mage.createSession).toHaveBeenCalledWith(expect.objectContaining({ cwd: WT }));
    expect(store.getState().tabs[0]?.cwd).toBe(WT);
  });

  it('ensureSession_casillaDesmarcada_trabajaEnLaCarpeta', async () => {
    const mage = sessionMage();
    const store = withRepo(mage, { worktreeOff: true });

    await store.getState().ensureSession('a');

    expect(mage.worktreeCreate).not.toHaveBeenCalled();
    expect(mage.createSession).toHaveBeenCalledWith(expect.objectContaining({ cwd: 'C:/proyecto' }));
  });

  it('ensureSession_conversacionReabiertaDeUnWorktree_loRecreaSinCrearOtro', async () => {
    const mage = sessionMage();
    const store = withRepo(mage, { cwd: WT, resumeSessionId: 's-0' });

    await store.getState().ensureSession('a');

    expect(mage.worktreeRestore).toHaveBeenCalledWith({ cwd: WT, accountDir: 'C:\\Users\\u\\.claude' });
    expect(mage.worktreeCreate).not.toHaveBeenCalled();
  });

  it('closeTab_pestañaEnUnWorktree_loArchiva', async () => {
    const worktreeRemove = vi.fn().mockResolvedValue({ removed: true });
    const store = createWorkbenchStore(fakeMage({ worktreeRemove, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a', { cwd: WT })], activeTabId: 'a', splitLayout: singleLeaf('a') });

    await store.getState().closeTab('a');

    expect(worktreeRemove).toHaveBeenCalledWith({ cwd: WT, accountDir: 'C:\\Users\\u\\.claude' });
  });

  it('closeTab_worktreeConCambios_avisaDeQueSeConservaYDonde', async () => {
    // Arrange
    const worktreeRemove = vi.fn().mockResolvedValue({ removed: false, reason: 'dirty' });
    const store = createWorkbenchStore(fakeMage({ worktreeRemove, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a', { cwd: WT })], activeTabId: 'a', splitLayout: singleLeaf('a') });

    // Act
    await store.getState().closeTab('a');

    // Assert
    await vi.waitFor(() => expect(keptWorktreeToasts()).toHaveLength(1));
    const [toast] = keptWorktreeToasts();
    expect(toast).toMatchObject({ level: 'warning', body: WT, title: 'Worktree conservado: tiene cambios sin confirmar', timeoutMs: 10_000 });
    expect(toast?.actions.map((a) => a.label)).toEqual(['Abrir carpeta', 'Copiar ruta']);
  });

  it('closeTab_worktreeLimpio_noAvisa', async () => {
    // Arrange
    const worktreeRemove = vi.fn().mockResolvedValue({ removed: true });
    const store = createWorkbenchStore(fakeMage({ worktreeRemove, saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a', { cwd: WT })], activeTabId: 'a', splitLayout: singleLeaf('a') });

    // Act
    await store.getState().closeTab('a');
    await vi.waitFor(() => expect(worktreeRemove).toHaveBeenCalled());

    // Assert
    expect(keptWorktreeToasts()).toHaveLength(0);
  });

  it('handleEvent_turnoEnPestañaNoVisibleConFoco_avisaConToastQueLlevaALaPestaña', () => {
    // Arrange
    vi.stubGlobal('document', { hasFocus: () => true });
    const store = createWorkbenchStore(fakeMage({ notify: vi.fn().mockResolvedValue(undefined), getUsage: vi.fn().mockResolvedValue(null) }));
    store.setState({ tabs: [tab('a'), tab('b')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a', b: 's-b' } });

    // Act
    store.getState().handleEvent('s-b', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
    store.getState().handleEvent('s-a', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
    vi.unstubAllGlobals();

    // Assert: solo la de la pestaña que no se ve
    const toasts = useNotificationStore.getState().toasts.filter((n) => n.source === 'conversation');
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ level: 'success', title: 'Turno completado', body: 'Conversacion b' });
    void toasts[0]?.actions[0]?.run();
    expect(store.getState().activeTabId).toBe('b');
  });

  it('handleEvent_sinFocoDeLaVentana_noSacaToast', () => {
    // Arrange
    vi.stubGlobal('document', { hasFocus: () => false });
    const store = createWorkbenchStore(fakeMage({ notify: vi.fn().mockResolvedValue(undefined), getUsage: vi.fn().mockResolvedValue(null) }));
    store.setState({ tabs: [tab('a'), tab('b')], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a', b: 's-b' } });

    // Act
    store.getState().handleEvent('s-b', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
    vi.unstubAllGlobals();

    // Assert
    expect(useNotificationStore.getState().toasts.filter((n) => n.source === 'conversation')).toHaveLength(0);
  });

  describe('unseenTurnByChat', () => {
    const RESULT = { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } } as const;

    // `a` está a la vista (activa) y `b` en la barra de `a`, oculta: el caso de un turno que acaba fuera de la vista.
    function withHiddenTab() {
      const store = createWorkbenchStore(fakeMage({ notify: vi.fn().mockResolvedValue(undefined), getUsage: vi.fn().mockResolvedValue(null), saveWorkspace: vi.fn().mockResolvedValue(undefined), closeSession: vi.fn().mockResolvedValue({ background: false }), listConversations: vi.fn().mockResolvedValue([]) }));
      store.setState({
        tabs: [tab('a'), tab('b')],
        activeTabId: 'a',
        splitLayout: { kind: 'leaf', tabIds: ['a', 'b'], activeTabId: 'a' },
        sessionIdByChat: { a: 's-a', b: 's-b' },
      });
      return store;
    }

    it('result_onHiddenTab_marksUnseenTurn', () => {
      const store = withHiddenTab();

      store.getState().handleEvent('s-b', RESULT);

      expect(store.getState().unseenTurnByChat).toEqual({ b: true });
    });

    it('result_onVisibleTab_doesNotMark', () => {
      const store = withHiddenTab();

      store.getState().handleEvent('s-a', RESULT);

      expect(store.getState().unseenTurnByChat).toEqual({});
    });

    it('setActiveTab_unseenTab_clearsMark', () => {
      const store = withHiddenTab();
      store.setState({ unseenTurnByChat: { b: true } });

      store.getState().setActiveTab('b');

      expect(store.getState().unseenTurnByChat).toEqual({});
    });

    it('setActiveTab_unseenTabAlreadyInAnotherPanel_clearsMark', () => {
      const store = createWorkbenchStore(fakeMage({ saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
      store.setState({
        tabs: [tab('a'), tab('b')],
        activeTabId: 'a',
        splitLayout: { kind: 'split', direction: 'row', ratio: 0.5, a: singleLeaf('a'), b: singleLeaf('b') },
        unseenTurnByChat: { b: true },
      });

      store.getState().setActiveTab('b');

      expect(store.getState().unseenTurnByChat).toEqual({});
    });

    it('turnStart_unseenTab_clearsMark', () => {
      const store = withHiddenTab();
      store.setState({ unseenTurnByChat: { b: true } });

      store.getState().handleEvent('s-b', { kind: 'request_started' });

      expect(store.getState().unseenTurnByChat).toEqual({});
    });

    it('closeTab_unseenTab_dropsMark', async () => {
      const store = withHiddenTab();
      store.setState({ unseenTurnByChat: { b: true } });

      await store.getState().closeTab('b');

      expect(store.getState().unseenTurnByChat).toEqual({});
    });
  });

  it('applyGhPrUpdate_prFusionadoConAutoArchivo_cierraLaPestañaParada', async () => {
    const store = createWorkbenchStore(fakeMage({ ghUnwatch: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
    store.setState({ tabs: [tab('a', { prNumber: 7 })], activeTabId: 'a', splitLayout: singleLeaf('a'), settings: { ...store.getState().settings, autoArchiveOnPrClose: true } });
    const merged = { number: 7, title: 't', url: 'https://github.com/a/b/pull/7', state: 'merged' as const, isDraft: false, headRefName: 'f', headSha: 's', baseRefName: 'main', mergeable: 'unknown' as const, mergeStateStatus: '', reviewDecision: null, autoMerge: false, checks: [], summary: { pending: 0, pass: 0, fail: 0, skip: 0, cancel: 0 } };

    store.getState().applyGhPrUpdate({ key: 'a', snapshot: { kind: 'pr', pr: merged }, ciFinished: false });

    await vi.waitFor(() => expect(store.getState().tabs).toEqual([]));
  });
});

// El store de notificaciones es de modulo: se vacia antes de cada test para no depender del orden.
beforeEach(() => useNotificationStore.setState(EMPTY_NOTIFICATIONS, true));

function keptWorktreeToasts(): ReturnType<typeof useNotificationStore.getState>['toasts'] {
  return useNotificationStore.getState().toasts.filter((n) => n.dedupeKey?.startsWith('worktree-kept:') === true);
}


it('R30_confiarPadre_guardaAmbasRutasYRevocarPersisteDenegacion', async () => {
 const saveSettings = vi.fn(async () => undefined);
 const store = createWorkbenchStore(fakeMage({ saveSettings }));
 await store.getState().answerTrustRequest('C:/proyectos/uno', true, true);
 expect(store.getState().settings.trustedFolders).toEqual(['C:/proyectos/uno', 'C:/proyectos']);
 await store.getState().revokeTrustedFolder('C:/proyectos/uno');
 expect(store.getState().settings.distrustedFolders).toContain('C:/proyectos/uno');
 expect(saveSettings).toHaveBeenCalled();
});


it('R32_avisoDeCarpetaRecreada_seMuestraEnLaConversacion', async () => {
 const store = createWorkbenchStore(fakeMage({ isFolderTrusted: vi.fn().mockResolvedValue(true), saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined), createSession: vi.fn().mockResolvedValue({ sessionId: 'fixture-recreated', configDir: 'C:/fixture', workspaceWarning: foreignText('Carpeta recreada; archivos anteriores perdidos') }) }));
 store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });
 await store.getState().ensureSession('a');
 expect(store.getState().blocksByChat.a).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'system', text: 'Carpeta recreada; archivos anteriores perdidos' })]));
});

describe('worktree desactivado por defecto', () => {
  afterEach(() => vi.useRealTimers());

  it('newTab_sinEleccion_worktreeDesactivado', async () => {
    const store = createWorkbenchStore(fakeMage({ saveWorkspace: async () => undefined }));

    await store.getState().newTab({ accountId: '', cwd: '/fixture', model: 'local', provider: 'custom:fixture' });

    expect(store.getState().tabs[0]?.worktreeOff).toBe(true);
  });

  it('setWorktreeOff_eleccionDelUsuario_seGuardaEnElWorkspace', async () => {
    vi.useFakeTimers();
    const saveWorkspace = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveWorkspace }));
    store.setState({ tabs: [tab('a')], activeTabId: 'a', splitLayout: singleLeaf('a') });

    store.getState().setWorktreeOff('a', false);
    await vi.runAllTimersAsync();

    expect(saveWorkspace).toHaveBeenLastCalledWith(expect.objectContaining({ tabs: [expect.objectContaining({ id: 'a', worktreeOff: false })] }));
  });
});

describe('saveCustomProvider', () => {
  const PROVIDER = { id: 'custom:a14', label: 'A14', baseUrl: 'http://127.0.0.1:9/v1', hasApiKey: false, models: [] };
  const probeSaying = (offersChat: boolean | null) =>
    vi.fn<MageApi['probeRuntime']>().mockResolvedValue({ models: null, contextWindow: null, supportsTools: null, warning: null, error: null, offersChat });
  const keyOfRejection = async (promise: Promise<unknown>): Promise<string | null> => {
    const err: unknown = await promise.then(() => null, (error: unknown) => error);
    return err instanceof Error ? (decodeUserFacingMessage(err.message)?.key ?? err.message) : null;
  };

  it('saveCustomProvider_alResolver_mainYaTieneElProveedorGuardado', async () => {
    const saved: unknown[] = [];
    const saveSettings = vi.fn(async (settings: { customProviders: readonly { id: string }[] }) => { saved.push(settings.customProviders.map((p) => p.id)); });
    const store = createWorkbenchStore(fakeMage({ saveSettings, probeRuntime: probeSaying(true) }));

    await store.getState().saveCustomProvider(PROVIDER);

    expect(saved.at(-1)).toEqual(['custom:a14']);
  });

  it('registerLocalServer_servidorDetectado_guardaProveedorConSusModelosSinClave', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveSettings, probeRuntime: probeSaying(true) }));

    await store.getState().registerLocalServer({ label: 'Ollama', baseUrl: 'http://localhost:11434/v1', models: ['qwen3', 'llama3'] });

    expect(store.getState().settings.customProviders).toEqual([
      expect.objectContaining({ label: 'Ollama', baseUrl: 'http://localhost:11434/v1', hasApiKey: false, models: [{ id: 'qwen3', label: 'qwen3' }, { id: 'llama3', label: 'llama3' }] }),
    ]);
  });

  it('saveCustomProvider_mainRechazaElGuardado_lanza', async () => {
    const store = createWorkbenchStore(fakeMage({ saveSettings: vi.fn().mockRejectedValue(new Error('disco lleno')), probeRuntime: probeSaying(true) }));

    await expect(store.getState().saveCustomProvider(PROVIDER)).rejects.toThrow('disco lleno');
  });

  it('saveCustomProvider_servidorSinChat_noLoGuardaYLoDice', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const probeRuntime = probeSaying(false);
    const store = createWorkbenchStore(fakeMage({ saveSettings, probeRuntime }));

    const key = await keyOfRejection(store.getState().saveCustomProvider(PROVIDER));

    expect(key).toBe('settings.providers.runtimeProbeNotChatInsist');
    expect(probeRuntime).toHaveBeenCalledWith({ providerId: null, baseUrl: PROVIDER.baseUrl, chatOnly: true });
    expect(saveSettings).not.toHaveBeenCalled();
    expect(store.getState().settings.customProviders).toEqual([]);
  });

  it('saveCustomProvider_servidorSinChatYElUsuarioInsiste_loGuarda', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveSettings, probeRuntime: probeSaying(false) }));
    await keyOfRejection(store.getState().saveCustomProvider(PROVIDER));

    await store.getState().saveCustomProvider(PROVIDER);

    expect(store.getState().settings.customProviders.map((p) => p.id)).toEqual(['custom:a14']);
  });

  it('saveCustomProvider_noSeSabeSiOfreceChat_loGuarda', async () => {
    const store = createWorkbenchStore(fakeMage({ saveSettings: vi.fn().mockResolvedValue(undefined), probeRuntime: probeSaying(null) }));

    await store.getState().saveCustomProvider(PROVIDER);

    expect(store.getState().settings.customProviders.map((p) => p.id)).toEqual(['custom:a14']);
  });

  it('saveCustomProvider_editarSinCambiarLaUrl_noVuelveASondear', async () => {
    const probeRuntime = probeSaying(true);
    const store = createWorkbenchStore(fakeMage({ saveSettings: vi.fn().mockResolvedValue(undefined), probeRuntime }));
    await store.getState().saveCustomProvider(PROVIDER);

    await store.getState().saveCustomProvider({ ...PROVIDER, label: 'Otro nombre' });

    expect(probeRuntime).toHaveBeenCalledTimes(1);
  });

  it('saveCustomProvider_cambiarLaUrlDeUnoGuardado_sondeaConSuId', async () => {
    const probeRuntime = probeSaying(true);
    const store = createWorkbenchStore(fakeMage({ saveSettings: vi.fn().mockResolvedValue(undefined), probeRuntime }));
    await store.getState().saveCustomProvider(PROVIDER);

    await store.getState().saveCustomProvider({ ...PROVIDER, baseUrl: 'http://127.0.0.1:8/v1' });

    expect(probeRuntime).toHaveBeenLastCalledWith({ providerId: 'custom:a14', baseUrl: 'http://127.0.0.1:8/v1', chatOnly: true });
  });
});

describe('assignAccountAccents', () => {
  const account = (n: number): AccountInfo => ({ configDir: `/fixture/.claude-${n}`, name: `.claude-${n}`, providerId: 'claude', authKind: 'subscription',
    isMain: n === 0, email: null, org: null, loginStatus: 'logged_in', expiresAt: null, defaultModel: null });

  it('assignAccountAccents_seisCuentas_coloresDistintosYGuardados', async () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const infos = [0, 1, 2, 3, 4, 5].map(account);
    const store = createWorkbenchStore(fakeMage({ listAccounts: async () => infos, loadModelCatalog: async () => [], confirmCodexAccounts: async () => infos, saveSettings }));
    await store.getState().refreshAccounts();

    store.getState().assignAccountAccents();

    const accents = store.getState().accounts.map((a) => a.accent.base);
    expect(new Set(accents).size).toBe(6);
    expect(Object.keys(store.getState().settings.accentByAccount)).toHaveLength(6);
  });

  it('assignAccountAccents_cuentaNueva_noCambiaElColorDeLasDemas', async () => {
    let infos = [1, 2].map(account);
    const store = createWorkbenchStore(fakeMage({ listAccounts: async () => infos, loadModelCatalog: async () => [], confirmCodexAccounts: async () => infos, saveSettings: vi.fn().mockResolvedValue(undefined) }));
    await store.getState().refreshAccounts();
    store.getState().assignAccountAccents();
    const before = Object.fromEntries(store.getState().accounts.map((a) => [a.id, a.accent.base]));

    infos = [0, 1, 2].map(account);
    await store.getState().refreshAccounts();
    store.getState().assignAccountAccents();

    const after = Object.fromEntries(store.getState().accounts.map((a) => [a.id, a.accent.base]));
    expect(after['/fixture/.claude-1']).toBe(before['/fixture/.claude-1']);
    expect(after['/fixture/.claude-2']).toBe(before['/fixture/.claude-2']);
    expect(new Set(Object.values(after)).size).toBe(3);
  });

  // El fallo se ve (aviso del store), no solo en la consola.
  it('init_noSePuedenCargarLosAjustes_avisaDeQueNoSeAsignanColores', async () => {
    const permissive = new Proxy({ loadSettings: () => Promise.reject(new Error('ajustes ilegibles')), loadWorkspace: async () => null } as unknown as MageApi, {
      get: (target, prop: string) => {
        if (prop in target) return (target as unknown as Record<string, unknown>)[prop];
        if (prop.startsWith('on')) return () => () => {};
        return async () => [];
      },
    });
    const store = createWorkbenchStore(permissive);

    store.getState().init();

    await vi.waitFor(() => {
      const toasts = useNotificationStore.getState().toasts.filter((n) => n.source === 'accounts');
      expect(toasts.map((n) => [n.title, n.body])).toContainEqual(['No se pudieron asignar los colores de las cuentas', 'ajustes ilegibles']);
    });
  });
});

describe('guardado de ajustes con debounce', () => {
  afterEach(() => vi.useRealTimers());

  it('createWorkbenchStore_conGuardadoDeAjustesPendiente_loCancela', async () => {
    vi.useFakeTimers();
    const oldSave = vi.fn().mockResolvedValue(undefined);
    createWorkbenchStore(fakeMage({ saveSettings: oldSave })).getState().setHostPermissionAnswers(true);

    createWorkbenchStore(fakeMage());
    await vi.runAllTimersAsync();

    expect(oldSave).not.toHaveBeenCalled();
  });

  it('scheduleSettingsPersist_dobleQueNoDevuelvePromesa_noRevienta', async () => {
    vi.useFakeTimers();
    const saveSettings = vi.fn(() => undefined as unknown as Promise<void>);
    const store = createWorkbenchStore(fakeMage({ saveSettings }));
    store.getState().setHostPermissionAnswers(true);

    await vi.runAllTimersAsync();

    expect(saveSettings).toHaveBeenCalledTimes(1);
  });
});

// Una conversación que tiene otra instancia de Mage se ve en solo lectura.
describe('bloqueo entre instancias', () => {
  function locked(status: { owner: false; profile: LocalizedText }) {
    const sendMessage = vi.fn().mockResolvedValue({ status: 'accepted', commandId: 'k' });
    const store = createWorkbenchStore(fakeMage({ sendMessage }));
    store.setState({ tabs: [tab('a', { resumeSessionId: 'c1' })], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, lockByChat: { a: status } });
    return { store, sendMessage };
  }

  it('sendMessageToTab_soloLectura_lanzaElAvisoYNoEnvia', async () => {
    const { store, sendMessage } = locked({ owner: false, profile: foreignText('mage') });

    await expect(store.getState().sendMessageToTab('a', 'hola')).rejects.toThrow('Abierta en otra instancia de Mage (mage)');

    expect(sendMessage).not.toHaveBeenCalled();
    expect(store.getState().blocksByChat['a'] ?? []).toEqual([]);
  });

  it('sendMessageToTab_soloLecturaConPerfilDeReserva_pintaElPerfilDesconocido', async () => {
    const { store, sendMessage } = locked({ owner: false, profile: localized('prompt.lock.unknownProfile') });

    await expect(store.getState().sendMessageToTab('a', 'hola')).rejects.toThrow('Abierta en otra instancia de Mage (perfil desconocido)');

    expect(sendMessage).not.toHaveBeenCalled();
  });
});

// Una sesión viva creada por el host entra como pestaña en segundo plano; un rewind de fuera la relee.
describe('adoptLiveSession', () => {
  const hostAccount = { id: tab('x').accountId, alias: 'principal', providerId: 'claude', loginStatus: 'logged_in' } as unknown as Account;
  const hostSession = (over: Partial<AdoptableSession> = {}): AdoptableSession => ({
    sessionId: 's-host', conversationId: 'c1', nativeId: 'n1', provider: 'claude', accountId: hostAccount.id, configDir: hostAccount.id,
    cwd: '/proj/app', model: 'sonnet', origin: 'terminal', createdBy: null, ...over,
  });
  const snapshotOf = (over: Partial<ConversationSnapshot> = {}): ConversationSnapshot => ({
    sessionId: 's-host', provider: 'claude', conversationId: 'c1', nativeRef: null, lastSeq: 0, state: 'idle', queue: [], pending: [], background: false, ...over,
  });
  const permission = { requestId: 'p1', toolUseId: 't1', toolName: 'Bash', input: { command: 'ls' }, description: null, requiresUserInteraction: false, displayName: null } as PermissionRequest;

  function mountedHost(attachSession: unknown, over: Partial<MageApi> = {}) {
    const store = createWorkbenchStore(fakeMage({ attachSession: attachSession as MageApi['attachSession'], saveWorkspace: vi.fn().mockResolvedValue(undefined), ...over }));
    store.setState({ accounts: [hostAccount], tabs: [tab('tab1')], activeTabId: 'tab1', splitLayout: singleLeaf('tab1') });
    return store;
  }

  it('adoptLiveSession_newSession_addsBackgroundTabWithoutChangingActive', async () => {
    const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })));

    await store.getState().adoptLiveSession(hostSession());

    const adopted = store.getState().tabs.find((t) => t.id !== 'tab1');
    expect(adopted).toMatchObject({ title: 'app', resumeSessionId: 'n1', resolvedConfigDir: hostAccount.id });
    expect(store.getState().activeTabId).toBe('tab1');
    expect(store.getState().sessionIdByChat[adopted?.id ?? '']).toBe('s-host');
    expect(store.getState().statusByChat[adopted?.id ?? '']).toBe('streaming');
    expect(findLeafPath(store.getState().splitLayout, adopted?.id ?? '')).not.toBeNull();
  });

  it('adoptLiveSession_turnoEnMarcha_cuentaDesdeElInicioQueVioMain', async () => {
    const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running', turnStartedAtMs: 1_234 })));

    await store.getState().adoptLiveSession(hostSession());

    const adoptedId = store.getState().tabs.find((t) => t.id !== 'tab1')?.id ?? '';
    expect(store.getState().turnStartByChat[adoptedId]).toBe(1_234);
  });

  it('adoptLiveSession_turnoEnMarchaSinInicio_noInventaUno', async () => {
    const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })));

    await store.getState().adoptLiveSession(hostSession());

    const adoptedId = store.getState().tabs.find((t) => t.id !== 'tab1')?.id ?? '';
    expect(store.getState().statusByChat[adoptedId]).toBe('streaming');
    expect(store.getState().turnStartByChat[adoptedId]).toBeUndefined();
  });

  it('adoptLiveSession_conTitulo_loTomaSinMandarNadaAlCli', async () => {
    // El CLI ya nace con el nombre (`-n`): adoptar no renombra por el CLI (fakeMage lanza ante cualquier otra llamada).
    const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf()));

    await store.getState().adoptLiveSession(hostSession({ title: 'Encargo de prueba' }));

    const adopted = store.getState().tabs.find((t) => t.id !== 'tab1');
    expect(adopted?.title).toBe('Encargo de prueba');
    expect(adopted?.pendingCliTitle).toBeUndefined();
  });

  const textBlock = (kind: 'user' | 'agent', id: string, text: string): Block => ({ kind, id, text, attachments: [] }) as unknown as Block;
  const liveBlocks =[textBlock('user', 'blk1', 'hola'), textBlock('agent', 'blk2', 'ok')];
  const transcript = [textBlock('user', 'tb-0-0', 'hola'), textBlock('agent', 'tb-1-0', 'ok')];

  async function adoptedWith(blocks: readonly Block[], status: 'idle' | 'streaming') {
    const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf()));
    await store.getState().adoptLiveSession(hostSession());
    const adoptedId = store.getState().tabs.find((t) => t.id !== 'tab1')?.id ?? '';
    store.setState((s) => ({ blocksByChat: { ...s.blocksByChat, [adoptedId]: blocks }, statusByChat: { ...s.statusByChat, [adoptedId]: status } }));
    return { store, adoptedId };
  }

  it('hydrateBlocks_pestanaAdoptadaConBloquesEnVivoYTurnoAcabado_noDuplica', async () => {
    const { store, adoptedId } = await adoptedWith(liveBlocks, 'idle');

    store.getState().hydrateBlocks(adoptedId, transcript);

    expect(store.getState().blocksByChat[adoptedId]?.map((b) => b.id)).toEqual(['tb-0-0', 'tb-1-0']);
  });

  it('hydrateBlocks_pestanaAdoptadaEnPlenoTurno_esperaYNoToca', async () => {
    const { store, adoptedId } = await adoptedWith(liveBlocks, 'streaming');

    store.getState().hydrateBlocks(adoptedId, transcript);

    expect(store.getState().blocksByChat[adoptedId]?.map((b) => b.id)).toEqual(['blk1', 'blk2']);
  });

  it('hydrateBlocks_pestanaAdoptadaYaHidratada_noRepite', async () => {
    const { store, adoptedId } = await adoptedWith(transcript, 'idle');

    store.getState().hydrateBlocks(adoptedId, transcript);

    expect(store.getState().blocksByChat[adoptedId]?.map((b) => b.id)).toEqual(['tb-0-0', 'tb-1-0']);
  });

  it('adoptLiveSession_alreadyBound_doesNothing', async () => {
    const attachSession = vi.fn().mockResolvedValue(snapshotOf());
    const store = mountedHost(attachSession);
    store.setState({ sessionIdByChat: { tab1: 's-host' } });

    await store.getState().adoptLiveSession(hostSession());

    expect(attachSession).not.toHaveBeenCalled();
    expect(store.getState().tabs).toHaveLength(1);
  });

  it('adoptLiveSession_restoredTab_reusesItAndNeverCreatesSession', async () => {
    const createSession = vi.fn();
    const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf()), { createSession });
    store.setState({ tabs: [tab('tab1'), tab('tab2', { resumeSessionId: 'n1' })] });

    await store.getState().adoptLiveSession(hostSession());

    expect(store.getState().tabs.map((t) => t.id)).toEqual(['tab1', 'tab2']);
    expect(store.getState().sessionIdByChat.tab2).toBe('s-host');
    expect(createSession).not.toHaveBeenCalled();
  });

  it('adoptLiveSession_pendingPermission_showsCard', async () => {
    const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'requires_action', pending: [{ kind: 'permission', request: permission }] })), { notify: vi.fn().mockResolvedValue(undefined) });

    await store.getState().adoptLiveSession(hostSession());

    const adoptedId = store.getState().tabs.find((t) => t.id !== 'tab1')?.id ?? '';
    expect(store.getState().pendingByChat[adoptedId]?.map((p) => p.requestId)).toEqual(['p1']);
    expect(store.getState().statusByChat[adoptedId]).toBe('needs_permission');
  });

  it('adoptLiveSession_attachFails_removesNewTab', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const store = mountedHost(vi.fn().mockRejectedValue(new Error('sesión desaparecida')));

    await store.getState().adoptLiveSession(hostSession());

    expect(store.getState().tabs.map((t) => t.id)).toEqual(['tab1']);
    expect(store.getState().sessionIdByChat).toEqual({});
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('adoptLiveSession_unknownAccount_noTab', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const attachSession = vi.fn();
    const store = mountedHost(attachSession);

    await store.getState().adoptLiveSession(hostSession({ accountId: 'otra-cuenta' }));

    expect(store.getState().tabs).toHaveLength(1);
    expect(attachSession).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  // Una conversación independiente (`detached`): abre su pestaña en su proyecto; con la tarjeta, enfocada.
  describe('conversación independiente del MCP', () => {
    const project = { id: 'p1', name: 'Uno', instructions: '', cwd: null, sessionIds: [] };
    const detachedSession = (over: Partial<AdoptableSession> = {}): AdoptableSession =>
      hostSession({ origin: 'mcp', sessionId: 's-suelta', nativeId: null, title: 'Suelta', projectId: 'p1', ...over });
    function mountedWithProject() {
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })), { saveSettings: vi.fn().mockResolvedValue(undefined) });
      store.setState((s) => ({ activeAccountId: hostAccount.id, settings: { ...s.settings, chatProjects: [project] } }));
      return store;
    }

    it('adoptLiveSession_independienteConFocus_pestañaActivaYEnSuProyecto', async () => {
      // Arrange
      const store = mountedWithProject();
      // Act
      await store.getState().adoptLiveSession(detachedSession({ focus: true }));
      // Assert: la pestaña es la activa, en el panel enfocado, y la conversación (en Claude, la sesión viva) en el proyecto
      const adopted = store.getState().tabs.find((t) => t.id !== 'tab1');
      expect(adopted).toMatchObject({ title: 'Suelta', projectId: 'p1' });
      expect(store.getState().activeTabId).toBe(adopted?.id);
      expect(findLeafPath(store.getState().splitLayout, adopted?.id ?? '')).not.toBeNull();
      expect(store.getState().settings.chatProjects[0]?.sessionIds).toEqual(['s-suelta']);
    });

    it('adoptLiveSession_independienteSinFocus_noRobaElFoco', async () => {
      const store = mountedWithProject();

      await store.getState().adoptLiveSession(detachedSession());

      const adopted = store.getState().tabs.find((t) => t.id !== 'tab1');
      expect(adopted?.projectId).toBe('p1');
      expect(store.getState().activeTabId).toBe('tab1');
      expect(store.getState().settings.chatProjects[0]?.sessionIds).toEqual(['s-suelta']);
    });

    it('adoptLiveSession_independienteCodexSinHilo_elProyectoEsperaAlSessionInit', async () => {
      const store = mountedWithProject();

      await store.getState().adoptLiveSession(detachedSession({ provider: CODEX_PROVIDER_ID }));

      const adopted = store.getState().tabs.find((t) => t.id !== 'tab1');
      expect(adopted?.projectId).toBe('p1');
      expect(store.getState().settings.chatProjects[0]?.sessionIds).toEqual([]);
    });

    it('openLaunchedConversation_pestanaAbierta_laActiva', async () => {
      const store = mountedWithProject();
      await store.getState().adoptLiveSession(detachedSession());
      const adopted = store.getState().tabs.find((t) => t.id !== 'tab1');

      await store.getState().openLaunchedConversation('s-suelta');

      expect(store.getState().activeTabId).toBe(adopted?.id);
    });

    it('openLaunchedConversation_pestanaCerrada_laReabreDelHistorial', async () => {
      const store = mountedWithProject();
      const item = { sessionId: 'c-cerrada' } as unknown as ReturnType<typeof store.getState>['conversationHistory'][number];
      const openConversation = vi.fn().mockResolvedValue(undefined);
      store.setState({ loadConversationHistory: vi.fn().mockResolvedValue(undefined), conversationHistory: [item], openConversation });

      await store.getState().openLaunchedConversation('c-cerrada');

      expect(openConversation).toHaveBeenCalledWith(item, undefined);
    });
  });

  // Decisión 13-11: una subsesión creada por el MCP no abre pestaña hasta que se pulsa.
  describe('subsesiones del MCP sin pestaña', () => {
    const mcpSession = (over: Partial<AdoptableSession> = {}): AdoptableSession =>
      hostSession({ origin: 'mcp', nativeId: null, createdBy: { conversationId: 'c-madre', sessionId: 's-madre' }, ...over });

    it('adoptLiveSession_mcpNueva_sinPestanaYEnSegundoPlano', async () => {
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })));

      await store.getState().adoptLiveSession(mcpSession());

      expect(store.getState().tabs).toHaveLength(1);
      expect(store.getState().activeTabId).toBe('tab1');
      expect(store.getState().backgroundSessions['s-host']).toMatchObject({ sessionId: 's-host', conversationId: 's-host', state: 'working', accountId: hostAccount.id });
      expect(store.getState().backgroundSessions['s-host']?.hostSession?.origin).toBe('mcp');
    });

    it('applyBackgroundEvent_subsesionCerradaPorMage_quitaLaEntradaYRecargaHistorial', async () => {
      const listConversations = vi.fn().mockResolvedValue([]);
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })), { listConversations, notify: vi.fn().mockResolvedValue(undefined) });
      await store.getState().adoptLiveSession(mcpSession());
      store.getState().handleEvent('s-host', { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } });
      expect(store.getState().backgroundSessions['s-host']?.state).toBe('done');
      listConversations.mockClear();

      store.getState().handleEvent('s-host', { kind: 'closed_by_mage' });

      expect(store.getState().backgroundSessions).toEqual({});
      expect(listConversations).toHaveBeenCalled();
    });

    it('liveSubsessionsOf_trasClosedByMageSinPestana_noLaIncluye', async () => {
      // Arrange
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })), { listConversations: vi.fn().mockResolvedValue([]), notify: vi.fn().mockResolvedValue(undefined) });
      await store.getState().adoptLiveSession(mcpSession());
      store.setState((s) => ({ sessionIdByChat: { ...s.sessionIdByChat, tab1: 's-madre' } }));
      const before = liveSubsessionsOf(store.getState(), 'tab1').map((ref) => ref.sessionId);
      // Act
      store.getState().handleEvent('s-host', { kind: 'closed_by_mage' });
      // Assert
      expect(before).toEqual(['s-host']);
      expect(liveSubsessionsOf(store.getState(), 'tab1')).toEqual([]);
    });

    it('liveSubsessionsOf_trasClosedByMageConPestana_noLaIncluye', () => {
      // Arrange
      const store = createWorkbenchStore(fakeMage({ notify: vi.fn().mockResolvedValue(undefined), listConversations: vi.fn().mockResolvedValue([]) }));
      store.setState({
        tabs: [tab('madre'), tab('hija', { createdBy: { conversationId: 'c-madre', sessionId: 's-madre' } })],
        sessionIdByChat: { madre: 's-madre', hija: 's-hija' },
      });
      const before = liveSubsessionsOf(store.getState(), 'madre').map((ref) => ref.sessionId);
      // Act
      store.getState().handleEvent('s-hija', { kind: 'closed_by_mage' });
      // Assert
      expect(before).toEqual(['s-hija']);
      expect(liveSubsessionsOf(store.getState(), 'madre')).toEqual([]);
    });

    it('adoptLiveSession_subsesionNormal_sinPestañaComoHoy', async () => {
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })));

      await store.getState().adoptLiveSession(mcpSession({ projectId: 'p1', focus: true }));

      expect(store.getState().tabs.map((t) => t.id)).toEqual(['tab1']);
      expect(store.getState().activeTabId).toBe('tab1');
      expect(store.getState().backgroundSessions['s-host']).toBeDefined();
    });

    it('adoptLiveSession_mcpConPestanaRestaurada_laReutiliza', async () => {
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })));
      store.setState({ tabs: [tab('tab1'), tab('tab2', { resumeSessionId: 'n1' })] });

      await store.getState().adoptLiveSession(mcpSession({ nativeId: 'n1' }));

      expect(store.getState().sessionIdByChat.tab2).toBe('s-host');
      expect(store.getState().backgroundSessions).toEqual({});
    });

    it('adoptLiveSession_mcpAttachFalla_sinEntrada', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const store = mountedHost(vi.fn().mockRejectedValue(new Error('sesión desaparecida')));

      await store.getState().adoptLiveSession(mcpSession());

      expect(store.getState().backgroundSessions).toEqual({});
      expect(warn).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('openDelegatedSession_mcpSinPestana_pestanaActivaConElPermisoYSinOtraSesion', async () => {
      const attachSession = vi
        .fn()
        .mockResolvedValueOnce(snapshotOf({ state: 'running' }))
        .mockResolvedValueOnce(snapshotOf({ state: 'requires_action', pending: [{ kind: 'permission', request: permission }] }));
      const createSession = vi.fn();
      const store = mountedHost(attachSession, { notify: vi.fn().mockResolvedValue(undefined), createSession });
      await store.getState().adoptLiveSession(mcpSession());

      const openedResult = await store.getState().openDelegatedSession('s-host');

      const opened = store.getState().tabs.find((t) => t.id !== 'tab1');
      expect(store.getState().activeTabId).toBe(opened?.id);
      expect(store.getState().pendingByChat[opened?.id ?? '']?.map((p) => p.requestId)).toEqual(['p1']);
      expect(createSession).not.toHaveBeenCalled();
      expect(attachSession).toHaveBeenCalledTimes(2);
      expect(store.getState().backgroundSessions).toEqual({});
      expect(opened).toBeDefined();
      expect(openedResult).toBe(true);
    });

    it('openDelegatedSession_creadaConResumeOnReset_laPestanaQuedaConElInterruptorMarcado', async () => {
      // Arrange: main ya encendió «Continuar al restablecerse» al crearla; su instantánea lo lleva
      const attachSession = vi.fn().mockResolvedValue(snapshotOf({ state: 'running', resumeOnReset: true }));
      const store = mountedHost(attachSession);
      await store.getState().adoptLiveSession(mcpSession());
      // Act
      await store.getState().openDelegatedSession('s-host');
      // Assert
      const opened = store.getState().tabs.find((t) => t.id !== 'tab1');
      expect(opened?.resumeOnReset).toBe(true);
    });

    it('openDelegatedSession_creadaSinResumeOnReset_laPestanaNoLoMarca', async () => {
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })));
      await store.getState().adoptLiveSession(mcpSession());

      await store.getState().openDelegatedSession('s-host');

      expect(store.getState().tabs.find((t) => t.id !== 'tab1')?.resumeOnReset).toBeUndefined();
    });

    it('openDelegatedSession_yaNoViveEnMain_devuelveFalseQuitaLaEntradaYRecargaElHistorial', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const attachSession = vi.fn().mockResolvedValueOnce(snapshotOf({ state: 'running' })).mockRejectedValueOnce(new Error('sesión desaparecida'));
      const listConversations = vi.fn().mockResolvedValue([]);
      const store = mountedHost(attachSession, { listConversations });
      await store.getState().adoptLiveSession(mcpSession());

      const result = await store.getState().openDelegatedSession('s-host');

      expect(result).toBe(false);
      expect(store.getState().backgroundSessions).toEqual({});
      expect(store.getState().tabs).toHaveLength(1);
      expect(listConversations).toHaveBeenCalled();
      warn.mockRestore();
    });

    it('openConversation_filaDeSubsesionSinPestana_laAbreSinCortarla', async () => {
      const stop = vi.fn();
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })), { stop });
      await store.getState().adoptLiveSession(mcpSession());

      await store.getState().openConversation({ sessionId: 's-host', configDir: hostAccount.id, cwd: '/proj/app', title: '', updatedAtMs: 1, sizeBytes: 0, isScheduled: false });

      const opened = store.getState().tabs.find((t) => t.id !== 'tab1');
      expect(stop).not.toHaveBeenCalled();
      expect(store.getState().tabs).toHaveLength(2);
      expect(store.getState().activeTabId).toBe(opened?.id);
    });

    it('handleEvent_subsesionSinPestana_permiso_laMarcaPendienteDeAccion', async () => {
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })), { notify: vi.fn().mockResolvedValue(undefined) });
      await store.getState().adoptLiveSession(mcpSession());

      store.getState().handleEvent('s-host', { kind: 'permission_request', request: permission });

      expect(store.getState().backgroundSessions['s-host']?.state).toBe('needs_action');
    });

    it('handleEvent_subsesionSinPestana_esperaACreadora_laApunta', async () => {
      const store = mountedHost(vi.fn().mockResolvedValue(snapshotOf({ state: 'running' })), { notify: vi.fn().mockResolvedValue(undefined) });
      await store.getState().adoptLiveSession(mcpSession());

      store.getState().handleEvent('s-host', { kind: 'delegation_waiting', creatorId: 'c-madre', waiting: true });

      expect(store.getState().backgroundSessions['s-host']?.awaitingCreator).toBe(true);
    });
  });

  describe('conversation_rewound', () => {
    const userBlock = (id: string, text: string, nativeId: string | null) => ({ kind: 'user', id, text, time: '', attachments: [], nativeId }) as const;
    const rewound = { kind: 'conversation_rewound', targetNativeId: 'n0', action: 'rewind' } as const;

    function mountedRewind(rewindApply: unknown) {
      const store = createWorkbenchStore(fakeMage({ rewindApply: rewindApply as MageApi['rewindApply'], saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
      store.setState({ tabs: [tab('rw')], activeTabId: 'rw', splitLayout: singleLeaf('rw'), sessionIdByChat: { rw: 's-rw' }, blocksByChat: { rw: [userBlock('b1', 'uno', 'n0')] } });
      const refresh = vi.fn();
      transcriptStoreForTab('rw').setState({ refresh });
      return { store, refresh };
    }

    afterEach(() => disposeTranscriptStore('rw'));

    it('conversationRewound_notInitiatedHere_refreshesTranscript', () => {
      const { store, refresh } = mountedRewind(vi.fn());

      store.getState().handleEvent('s-rw', rewound);

      expect(refresh).toHaveBeenCalledTimes(1);
    });

    it('conversationRewound_initiatedHere_noRefresh', async () => {
      let emitDuringRewind: () => void = () => undefined;
      const rewindApply = vi.fn().mockImplementation(async () => {
        emitDuringRewind();
        return { draft: 'uno', returnedQueue: [], filesRestored: false, copyThreadId: null, projection: { entries: [], errors: [], isFinal: true, totalLinesSoFar: 0, bytesReadSoFar: 0, rawLineNumber: 0 }, retried: null };
      });
      const { store, refresh } = mountedRewind(rewindApply);
      emitDuringRewind = () => store.getState().handleEvent('s-rw', rewound);

      await store.getState().rewindTo('rw', 'b1', { restoreFiles: false, saveCopy: false, action: 'rewind' });

      expect(refresh).not.toHaveBeenCalled();
    });

    it('rewindTo_aplicado_guardaLaRamaDescartada', async () => {
      const rewindApply = vi.fn().mockResolvedValue({ draft: 'uno', returnedQueue: [], filesRestored: false, copyThreadId: null, projection: { entries: [], errors: [], isFinal: true, totalLinesSoFar: 0, bytesReadSoFar: 0, rawLineNumber: 0 }, retried: null });
      const { store } = mountedRewind(rewindApply);

      await store.getState().rewindTo('rw', 'b1', { restoreFiles: false, saveCopy: false, action: 'rewind' });

      expect(store.getState().discardedBranchByChat.rw?.map((b) => b.id)).toEqual(['discarded:b1']);
    });
  });

  describe('init', () => {
    function initStore(windowId: string) {
      const listAdoptableSessions = vi.fn().mockResolvedValue([hostSession(), hostSession({ sessionId: 's-2' })]);
      const api = new Proxy({ loadSettings: () => Promise.reject(new Error('sin ajustes')), loadWorkspace: async () => null, listWindows: async () => [{ windowId, isCurrent: true }], listAdoptableSessions } as unknown as MageApi, {
        get: (target, prop: string) => {
          if (prop in target) return (target as unknown as Record<string, unknown>)[prop];
          if (prop.startsWith('on')) return () => () => {};
          return async () => [];
        },
      });
      const store = createWorkbenchStore(api);
      const adoptLiveSession = vi.fn().mockResolvedValue(undefined);
      store.setState({ adoptLiveSession });
      return { store, adoptLiveSession, listAdoptableSessions };
    }

    it('init_secondaryWindow_doesNotAdopt', async () => {
      const { store, adoptLiveSession, listAdoptableSessions } = initStore('w2');

      store.getState().init();
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(listAdoptableSessions).not.toHaveBeenCalled();
      expect(adoptLiveSession).not.toHaveBeenCalled();
    });

    it('init_mainWindow_adoptsListedSessions', async () => {
      const { store, adoptLiveSession } = initStore(MAIN_WINDOW_ID);

      store.getState().init();

      await vi.waitFor(() => expect(adoptLiveSession).toHaveBeenCalledTimes(2));
      expect(adoptLiveSession.mock.calls.map(([s]) => (s as AdoptableSession).sessionId)).toEqual(['s-host', 's-2']);
    });
  });
});

// Una conversación creada fuera de la ventana (terminal o MCP) se abre con la cuenta y el modelo de su sesión (facturación).
describe('openConversation — dueña del host', () => {
  const claudeAccount = (id: string) => ({ id, alias: id, providerId: 'claude', loginStatus: 'logged_in' }) as unknown as Account;
  const item = (): ConversationSummary => ({ sessionId: 'n-1', configDir: 'acc-active', cwd: 'C:\proyecto', title: 't', updatedAtMs: 0 } as ConversationSummary);

  function hostStore(prefs: unknown, over: Partial<MageApi> = {}) {
    const createSession = vi.fn().mockResolvedValue({ sessionId: 's-new' });
    const store = createWorkbenchStore(fakeMage({
      loadConversationPrefs: vi.fn().mockResolvedValue(prefs), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), createSession, ...over,
    }));
    store.setState({ accounts: [claudeAccount('acc-active'), claudeAccount('acc-owner')], activeAccountId: 'acc-active' });
    return { store, createSession };
  }

  it('openConversation_hostOwned_opensWithOwnerAccountAndSavedModel', async () => {
    const { store } = hostStore({ hostOwnerAccountId: 'acc-owner', accountId: 'acc-owner', model: 'claude-haiku-4-5' });

    await store.getState().openConversation(item(), 'acc-active');

    const opened = store.getState().tabs.find((t) => t.resumeSessionId === 'n-1');
    expect(opened).toMatchObject({ accountId: 'acc-owner', model: 'claude-haiku-4-5', accountPinned: true });
    expect(store.getState().activeAccountId).toBe('acc-owner');
  });

  it('openConversation_noOwner_keepsRequestedAccount', async () => {
    const { store } = hostStore(null);

    await store.getState().openConversation(item(), 'acc-active');

    const opened = store.getState().tabs.find((t) => t.resumeSessionId === 'n-1');
    expect(opened?.accountId).toBe('acc-active');
    expect(opened?.accountPinned).toBeUndefined();
  });

  it('openConversation_hostOwnedAccountMissing_readOnlyAndActiveUnchanged', async () => {
    const { store, createSession } = hostStore({ hostOwnerAccountId: 'C:\\x\\home\\.claude-x-inval', accountId: 'C:\\x\\home\\.claude-x-inval', model: 'claude-haiku-4-5' });

    await store.getState().openConversation(item(), 'acc-active');

    const opened = store.getState().tabs.find((t) => t.resumeSessionId === 'n-1');
    expect(opened).toMatchObject({ accountId: 'C:\\x\\home\\.claude-x-inval', accountPinned: true, accountAlias: 'x-inval' });
    expect(store.getState().activeAccountId).toBe('acc-active');
    await expect(store.getState().ensureSession(opened?.id ?? '')).rejects.toThrow(/solo lectura/);
    expect(createSession).not.toHaveBeenCalled();
  });

  it('openConversation_explicitAccount_winsOverStoredOwnerAndUnpins', async () => {
    const { store } = hostStore({ hostOwnerAccountId: 'acc-owner', accountId: 'acc-owner', model: 'claude-haiku-4-5' });

    await store.getState().openConversation(item(), 'acc-active', { explicitAccount: true });

    const opened = store.getState().tabs.find((t) => t.resumeSessionId === 'n-1');
    expect(opened?.accountId).toBe('acc-active');
    expect(opened?.accountPinned).toBeUndefined();
    expect(store.getState().activeAccountId).toBe('acc-active');
  });

  it('openConversation_explicitAccountPinnedTabOpen_reassignsAndUnpins', async () => {
    const { store } = hostStore({ hostOwnerAccountId: 'acc-owner', accountId: 'acc-owner', model: 'claude-haiku-4-5' });
    store.setState({ tabs: [tab('t1', { accountId: 'acc-owner', resumeSessionId: 'n-1', accountPinned: true })], activeTabId: 't1', splitLayout: singleLeaf('t1') });

    await store.getState().openConversation(item(), 'acc-active', { explicitAccount: true });

    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getState().tabs[0]).toMatchObject({ id: 't1', accountId: 'acc-active' });
    expect(store.getState().tabs[0]?.accountPinned).toBeUndefined();
  });

  it('openConversation_hostOwnedTabOnOtherAccount_reassignsToOwner', async () => {
    const { store } = hostStore({ hostOwnerAccountId: 'acc-owner', accountId: 'acc-owner', model: 'claude-haiku-4-5' });
    store.setState({ tabs: [tab('t1', { accountId: 'acc-active', resumeSessionId: 'n-1' })], activeTabId: 't1', splitLayout: singleLeaf('t1') });

    await store.getState().openConversation(item(), 'acc-active');

    expect(store.getState().tabs).toHaveLength(1);
    expect(store.getState().tabs[0]).toMatchObject({ id: 't1', accountId: 'acc-owner', accountPinned: true });
  });

  // La carpeta no decide el proyecto: solo haberse creado en él (su id en `sessionIds`).
  it('openConversation_enLaCarpetaDeUnProyectoCreadaFuera_quedaSinProyecto', async () => {
    const { store } = hostStore(null);
    const project = { id: 'p1', name: 'P', instructions: '', cwd: item().cwd, sessionIds: [] };
    store.setState({ settings: { ...store.getState().settings, chatProjects: [project] } });

    await store.getState().openConversation(item(), 'acc-active');

    expect(store.getState().tabs.find((t) => t.resumeSessionId === 'n-1')?.projectId).toBeUndefined();
  });

  it('openConversation_creadaEnElProyecto_conservaElProyecto', async () => {
    const { store } = hostStore(null);
    const project = { id: 'p1', name: 'P', instructions: '', cwd: 'C:\\otra', sessionIds: ['n-1'] };
    store.setState({ settings: { ...store.getState().settings, chatProjects: [project] } });

    await store.getState().openConversation(item(), 'acc-active');

    expect(store.getState().tabs.find((t) => t.resumeSessionId === 'n-1')?.projectId).toBe('p1');
  });
});

// Codex y agy no guardan su uso en el historial: al reabrir, el panel de Contexto enseña el que Mage guardó.
describe('openConversation — uso guardado de agy', () => {
  const agyAccount = { id: 'acc-agy', alias: 'agy', providerId: 'agy', loginStatus: 'logged_in' } as unknown as Account;
  const agyItem = (): ConversationSummary => ({ sessionId: 'agy-1', configDir: 'acc-agy', cwd: 'C:\proyecto', title: 't', updatedAtMs: 0, providerId: 'agy' } as ConversationSummary);
  const SAVED = {
    context: { totalTokens: 13023, maxTokens: 1048576, percentage: 1.24, categories: [] },
    totals: { turns: 2, inputTokens: 25000, cachedTokens: 9000, outputTokens: 60, thinkingTokens: 4, lastInputTokens: 13000 },
    lastTurn: { inputTokens: 13000, outputTokens: 30, totalTokens: 13030, thinkingTokens: 2, cacheReadTokens: 4500 },
  };

  function agyStore(prefs: unknown) {
    const store = createWorkbenchStore(fakeMage({
      loadConversationPrefs: vi.fn().mockResolvedValue(prefs), saveConversationPrefs: vi.fn().mockResolvedValue(undefined), saveWorkspace: vi.fn().mockResolvedValue(undefined),
    }));
    store.setState({ accounts: [agyAccount], activeAccountId: 'acc-agy' });
    return store;
  }

  it('reopen_conUsoGuardado_siembraLosTresMapas', async () => {
    const store = agyStore({ provider: 'agy', providerUsage: SAVED });

    await store.getState().openConversation(agyItem(), 'acc-agy');

    const tabId = store.getState().tabs.find((t) => t.resumeSessionId === 'agy-1')!.id;
    expect(store.getState().contextUsageByChat[tabId]).toEqual(SAVED.context);
    expect(store.getState().providerUsageByChat[tabId]).toEqual(SAVED.totals);
    expect(store.getState().lastTurnUsageByChat[tabId]).toEqual(SAVED.lastTurn);
  });

  it('reopen_sinUsoGuardado_noSiembraNada', async () => {
    const store = agyStore({ provider: 'agy' });

    await store.getState().openConversation(agyItem(), 'acc-agy');

    const tabId = store.getState().tabs.find((t) => t.resumeSessionId === 'agy-1')!.id;
    expect(store.getState().contextUsageByChat[tabId]).toBeUndefined();
    expect(store.getState().providerUsageByChat[tabId]).toBeUndefined();
  });

  it('restoreWorkspace_pestanaDeAgy_siembraElUsoGuardado', async () => {
    const store = agyStore({ provider: 'agy', providerUsage: SAVED });
    await store.getState().openConversation(agyItem(), 'acc-agy');
    const tab = store.getState().tabs.find((t) => t.resumeSessionId === 'agy-1')!;
    store.setState({ contextUsageByChat: {}, providerUsageByChat: {}, lastTurnUsageByChat: {} });
    const restored = createWorkbenchStore(fakeMage({
      loadConversationPrefs: vi.fn().mockResolvedValue({ provider: 'agy', providerUsage: SAVED }),
      loadWorkspace: vi.fn().mockResolvedValue(toPersistedWorkspace([tab], tab.id, {})),
    }));
    restored.setState({ accounts: [agyAccount], activeAccountId: 'acc-agy' });

    await restored.getState().restoreWorkspace();

    await vi.waitFor(() => expect(restored.getState().providerUsageByChat[tab.id]).toEqual(SAVED.totals));
    expect(restored.getState().contextUsageByChat[tab.id]).toEqual(SAVED.context);
  });
});

// El alta de cuenta vive dentro de Ajustes › Cuentas: abrirla es abrir Ajustes con esa intención.
describe('openAddAccount y settingsIntent', () => {
  it('openAddAccount_opensSettingsOnAccountsWithAddIntent', () => {
    const store = createWorkbenchStore(fakeMage());

    store.getState().openAddAccount();

    expect(store.getState().settingsOpen).toBe(true);
    expect(store.getState().settingsSection).toBe('accounts');
    expect(store.getState().settingsIntent).toEqual({ kind: 'addAccount' });
  });

  it('openSettings_withAccountIntent_carriesTheAccountId', () => {
    const store = createWorkbenchStore(fakeMage());

    store.getState().openSettings('accounts', { kind: 'account', accountId: 'C:\\.claude-p' });

    expect(store.getState().settingsIntent).toEqual({ kind: 'account', accountId: 'C:\\.claude-p' });
  });

  it('openSettings_withoutIntent_clearsAPreviousOne', () => {
    const store = createWorkbenchStore(fakeMage());
    store.getState().openAddAccount();

    store.getState().openSettings();

    expect(store.getState().settingsIntent).toBeNull();
    expect(store.getState().settingsSection).toBeNull();
  });

  it('closeSettings_clearsIntent', () => {
    const store = createWorkbenchStore(fakeMage());
    store.getState().openAddAccount();

    store.getState().closeSettings();

    expect(store.getState().settingsOpen).toBe(false);
    expect(store.getState().settingsIntent).toBeNull();
  });
});

// Precio del plan y modo admin, en los ajustes.
describe('setPlanPrice y setAdminMode', () => {
  const fresh = () => createWorkbenchStore(fakeMage({ saveSettings: vi.fn().mockResolvedValue(undefined) }));

  it('setPlanPrice_ponerYQuitar_actualizaElMapa', () => {
    const store = fresh();

    store.getState().setPlanPrice('C:/a', 200_000_000);
    store.getState().setPlanPrice('C:/b', 20_000_000);
    store.getState().setPlanPrice('C:/a', null);

    expect(store.getState().settings.planPriceMicroUsdByAccount).toEqual({ 'C:/b': 20_000_000 });
  });

  it.each([-1, 1.5, 10_000_000_001])('setPlanPrice_%s_lanzaConElValor', (value) => {
    expect(() => fresh().getState().setPlanPrice('C:/a', value)).toThrow(String(value));
  });

  it('setWeeklyWarnPct_ponerYQuitar_actualizaElMapaYGuarda', () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveSettings }));

    store.getState().setWeeklyWarnPct('C:/a', 60);
    store.getState().setWeeklyWarnPct('C:/b', 90);
    store.getState().setWeeklyWarnPct('C:/a', null);

    expect(store.getState().settings.weeklyWarnPctByAccount).toEqual({ 'C:/b': 90 });
  });

  it.each([9, 101, 70.5, Number.NaN])('setWeeklyWarnPct_%s_lanzaConElValor', (value) => {
    expect(() => fresh().getState().setWeeklyWarnPct('C:/a', value)).toThrow(String(value));
  });

  it('setAdminMode_activa_seGuardaYa', () => {
    const saveSettings = vi.fn().mockResolvedValue(undefined);
    const store = createWorkbenchStore(fakeMage({ saveSettings }));

    store.getState().setAdminMode(true);

    expect(store.getState().settings.adminMode).toBe(true);
    expect(saveSettings).toHaveBeenCalled();
  });
});

// Parar tiene que funcionar desde el instante en que se envía: la sesión del CLI aún puede estar arrancándose
// (carpeta de confianza, worktree, proceso) y el botón y Esc no pueden quedarse muertos hasta que exista.
describe('parar desde el momento de enviar', () => {
  const accepted = { status: 'accepted', commandId: 'x' } as const;

  function sending(over: Partial<MageApi> = {}) {
    let finishCreation: (created: { sessionId: string; configDir: string }) => void = () => undefined;
    let failCreation: (error: Error) => void = () => undefined;
    const createSession = vi.fn().mockReturnValue(new Promise((resolve, reject) => { finishCreation = resolve; failCreation = reject; }));
    const sendMessage = vi.fn().mockResolvedValue(accepted);
    const interrupt = vi.fn().mockResolvedValue([]);
    const store = createWorkbenchStore(fakeMage({
      createSession, sendMessage, interrupt, isFolderTrusted: vi.fn().mockResolvedValue(true),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined), ...over,
    }));
    store.setState({ tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });
    return { store, createSession, sendMessage, interrupt, finishCreation: (id = 's-new') => finishCreation({ sessionId: id, configDir: '/cfg' }), failCreation: (e: Error) => failCreation(e) };
  }

  it('interruptActiveSession_laSesionAunSeCrea_recuerdaLaOrdenSinInterrumpirAun', async () => {
    const { store, createSession, interrupt, finishCreation } = sending();
    const sent = store.getState().sendMessageToTab('a', 'hola');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());

    store.getState().interruptActiveSession();

    expect(interrupt).not.toHaveBeenCalled();
    expect(store.getState().stoppingByChat.a).toBe(true);
    finishCreation();
    await sent;
  });

  it('interruptActiveSession_laSesionAunSeCrea_interrumpeCuandoYaSalioElMensaje', async () => {
    const { store, createSession, sendMessage, interrupt, finishCreation } = sending();
    const sent = store.getState().sendMessageToTab('a', 'hola');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());
    store.getState().interruptActiveSession();

    finishCreation('s-new');
    await sent;

    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(interrupt).toHaveBeenCalledWith('s-new');
    expect(sendMessage.mock.invocationCallOrder[0]).toBeLessThan(interrupt.mock.invocationCallOrder[0]!);
    expect(store.getState().stoppingByChat.a).toBeUndefined();
  });

  it('interruptActiveSession_variasPulsacionesMientrasSeCrea_mandaUnaSolaInterrupcion', async () => {
    const { store, createSession, interrupt, finishCreation } = sending();
    const sent = store.getState().sendMessageToTab('a', 'hola');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());

    store.getState().interruptActiveSession();
    store.getState().interruptActiveSession();
    finishCreation();
    await sent;

    expect(interrupt).toHaveBeenCalledTimes(1);
  });

  it('interruptActiveSession_laCreacionFalla_olvidaLaParadaYNoInterrumpeNada', async () => {
    const { store, createSession, interrupt, failCreation } = sending();
    const sent = store.getState().sendMessageToTab('a', 'hola');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());
    store.getState().interruptActiveSession();

    failCreation(new Error('sin binario'));
    await sent;

    expect(interrupt).not.toHaveBeenCalled();
    expect(store.getState().stoppingByChat.a).toBeUndefined();
  });

  it('interruptActiveSession_sinTurnoNiSesion_noRecuerdaNadaYElSiguienteEnvioNoSeParaSolo', async () => {
    const { store, createSession, interrupt, finishCreation } = sending();

    store.getState().interruptActiveSession();
    const sent = store.getState().sendMessageToTab('a', 'hola');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());
    finishCreation();
    await sent;

    expect(store.getState().stoppingByChat.a).toBeUndefined();
    expect(interrupt).not.toHaveBeenCalled();
  });

  it('interruptActiveSession_laSesionYaExiste_interrumpeAlMomentoSinRecordarNada', () => {
    const { store, interrupt } = sending();
    store.setState({ sessionIdByChat: { a: 's-vivo' }, statusByChat: { a: 'streaming' } });

    store.getState().interruptActiveSession();

    expect(interrupt).toHaveBeenCalledWith('s-vivo');
    expect(store.getState().stoppingByChat.a).toBeUndefined();
  });
});

// Parar se ve AL INSTANTE: la pestaña vuelve a reposo en el acto, sin esperar a que el agente atienda la orden, y lo que
// siga llegando de ese turno no lo reabre. La orden queda pendiente hasta que el agente la acepta.
describe('parar se ve al instante', () => {
  const SESSION = 's-vivo';
  const accepted = { status: 'accepted', commandId: 'x' } as const;
  const queued = { status: 'queued', commandId: 'x' } as const;
  const RESULT_INTERRUPTED: MageEvent = { kind: 'result', result: { subtype: 'interrupted', isError: false, numTurns: null } };

  // Una interrupción que el agente aún no ha atendido: su promesa no se resuelve.
  function runningTurn(over: Partial<MageApi> = {}) {
    const interrupt = vi.fn().mockReturnValue(new Promise(() => undefined));
    const store = createWorkbenchStore(fakeMage({
      interrupt, sendMessage: vi.fn().mockResolvedValue(accepted), saveWorkspace: vi.fn().mockResolvedValue(undefined),
      saveConversationPrefs: vi.fn().mockResolvedValue(undefined), notify: vi.fn().mockResolvedValue(undefined), getUsage: vi.fn().mockResolvedValue(null), ...over,
    }));
    store.setState({ tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: SESSION }, statusByChat: { a: 'streaming' } });
    store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Empiezo a contar' });
    return { store, interrupt };
  }

  const blockCount = (store: ReturnType<typeof runningTurn>['store']) => (store.getState().blocksByChat.a ?? []).length;

  it('interruptActiveSession_turnoEnMarcha_vuelveAReposoAlMomentoSinEsperarAlAgente', () => {
    const { store, interrupt } = runningTurn();

    store.getState().interruptActiveSession();

    expect(interrupt).toHaveBeenCalledWith(SESSION);
    expect(store.getState().statusByChat.a).toBe('idle');
    expect(store.getState().streamingIdByChat.a).toBeNull();
  });

  it('interruptActiveSession_turnoEnMarcha_cierraElTextoQueSeEstabaEscribiendo', () => {
    const { store } = runningTurn();
    const before = store.getState().blocksByChat.a ?? [];
    expect(before.some((b) => b.kind === 'agent' && b.streaming)).toBe(true);

    store.getState().interruptActiveSession();

    expect((store.getState().blocksByChat.a ?? []).some((b) => b.kind === 'agent' && b.streaming)).toBe(false);
  });

  it.each<[string, MageEvent]>([
    ['stream_delta', { kind: 'stream_delta', text: ' y sigo' }],
    ['thinking_delta', { kind: 'thinking_delta', text: 'pienso' }],
    ['session_state_running', { kind: 'session_state', state: 'running' }],
    ['request_started', { kind: 'request_started' }],
    ['tool_use', { kind: 'tool_use', tool: { toolUseId: 't1', toolName: 'Bash', input: { command: 'ls' } } }],
  ])('handleEvent_%sDelTurnoParado_noReabreElTurnoNiPintaNada', (_name, event) => {
    const { store } = runningTurn();
    store.getState().interruptActiveSession();
    const blocksBefore = store.getState().blocksByChat.a;

    store.getState().handleEvent(SESSION, event);

    expect(store.getState().statusByChat.a).toBe('idle');
    expect(store.getState().blocksByChat.a).toBe(blocksBefore);
  });

  it('handleEvent_permisoDelTurnoParado_noPintaTarjetaNiPidePermiso', () => {
    const { store } = runningTurn();
    store.getState().interruptActiveSession();

    const request: PermissionRequest = { requestId: 'p1', toolUseId: 't9', toolName: 'Bash', input: { command: 'ls' }, description: null, requiresUserInteraction: false, displayName: null };

    store.getState().handleEvent(SESSION, { kind: 'permission_request', request });

    expect(store.getState().statusByChat.a).toBe('idle');
    expect(store.getState().pendingByChat.a ?? []).toHaveLength(0);
  });

  it('handleEvent_resultDelTurnoParado_cierraLaMarcaYElSiguienteTurnoVuelveAFuncionar', () => {
    const { store } = runningTurn();
    store.getState().interruptActiveSession();

    store.getState().handleEvent(SESSION, RESULT_INTERRUPTED);
    expect(store.getState().statusByChat.a).toBe('idle');
    store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Otro turno' });

    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it.each<[string, MageEvent]>([
    ['queued_message_sent', { kind: 'queued_message_sent', message: { id: 'q1', text: 'siguiente', attachments: [] } }],
    ['injected_message_sent', { kind: 'injected_message_sent', text: 'respuesta de una subsesión' }],
  ])('handleEvent_%sSinResultDelTurnoParado_retiraLaMarcaYElTurnoNuevoSePinta', (_name, announcement) => {
    const { store } = runningTurn();
    store.getState().interruptActiveSession();

    store.getState().handleEvent(SESSION, announcement);
    store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Turno nuevo' });

    expect(store.getState().statusByChat.a).toBe('streaming');
    expect(JSON.stringify(store.getState().blocksByChat.a)).toContain('Turno nuevo');
  });

  describe('la marca caduca si el agente no cierra el turno', () => {
    afterEach(() => vi.useRealTimers());

    it('handleEvent_sinResultNiTurnoNuevoPasadoElTope_elSiguienteTurnoSePinta', () => {
      vi.useFakeTimers();
      const { store } = runningTurn();
      store.getState().interruptActiveSession();

      vi.advanceTimersByTime(STOPPED_TURN_TTL_MS);
      store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Turno nuevo' });

      expect(store.getState().statusByChat.a).toBe('streaming');
      expect(JSON.stringify(store.getState().blocksByChat.a)).toContain('Turno nuevo');
    });

    it('handleEvent_sinResultAntesDelTope_sigueDescartandoElTurnoParado', () => {
      vi.useFakeTimers();
      const { store } = runningTurn();
      store.getState().interruptActiveSession();

      vi.advanceTimersByTime(STOPPED_TURN_TTL_MS - 1);
      store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Cola del turno parado' });

      expect(store.getState().statusByChat.a).toBe('idle');
    });

  });

  it('handleEvent_toolResultDelTurnoParado_sigueCerrandoLaTarjetaDeLaHerramienta', () => {
    const { store } = runningTurn();
    store.getState().handleEvent(SESSION, { kind: 'tool_use', tool: { toolUseId: 't1', toolName: 'Bash', input: { command: 'ls' } } });
    store.getState().interruptActiveSession();
    const blocksBefore = store.getState().blocksByChat.a;

    store.getState().handleEvent(SESSION, { kind: 'tool_result', result: { toolUseId: 't1', output: 'interrumpido', isError: true, durationMs: null } });

    expect(store.getState().blocksByChat.a).not.toBe(blocksBefore);
    expect(store.getState().statusByChat.a).toBe('idle');
  });

  it('interruptActiveSession_sinTurnoEnMarcha_noMarcaNadaYElSiguienteTurnoSePinta', () => {
    const { store, interrupt } = runningTurn();
    store.getState().handleEvent(SESSION, { kind: 'result', result: { subtype: 'success', isError: false, numTurns: null } });

    store.getState().interruptActiveSession();
    store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Turno nuevo' });

    expect(interrupt).toHaveBeenCalledTimes(1);
    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it('handleEvent_errorTrasParar_seAplicaYCierraLaMarca', () => {
    const { store } = runningTurn();
    store.getState().interruptActiveSession();

    store.getState().handleEvent(SESSION, { kind: 'error', localized: foreignText('el CLI ha muerto') });
    expect(store.getState().statusByChat.a).toBe('error');
    store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Turno nuevo' });

    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it('interruptActiveSession_laInterrupcionFalla_avisaYOlvidaLaMarca', async () => {
    const { store } = runningTurn({ interrupt: vi.fn().mockRejectedValue(new Error('sin sesión')) });

    store.getState().interruptActiveSession();
    await vi.waitFor(() => expect(store.getState().statusByChat.a).toBe('error'));
    store.getState().handleEvent(SESSION, { kind: 'stream_delta', text: 'Turno nuevo' });

    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it('sendMessageToTab_trasParar_vaALaColaDeMainYElResultDelTurnoParadoNoApagaElNuevo', async () => {
    const sendMessage = vi.fn().mockResolvedValue(queued);
    const { store } = runningTurn({ sendMessage });
    store.getState().interruptActiveSession();

    await store.getState().sendMessageToTab('a', 'y ahora esto');
    const bubbles = (store.getState().blocksByChat.a ?? []).filter((b) => b.kind === 'user');
    store.getState().handleEvent(SESSION, RESULT_INTERRUPTED);

    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ sessionId: SESSION, text: 'y ahora esto' }));
    expect(bubbles).toHaveLength(0);
    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it('interruptActiveSession_laSesionAunSeCrea_vuelveAReposoAlMomentoYInterrumpeAlSalirElMensaje', async () => {
    const { store, createSession, interrupt, finishCreation } = (() => {
      let finish: (created: { sessionId: string; configDir: string }) => void = () => undefined;
      const create = vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve; }));
      const intr = vi.fn().mockResolvedValue([]);
      const s = createWorkbenchStore(fakeMage({
        createSession: create, sendMessage: vi.fn().mockResolvedValue(accepted), interrupt: intr, isFolderTrusted: vi.fn().mockResolvedValue(true),
        saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
      }));
      s.setState({ tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });
      return { store: s, createSession: create, interrupt: intr, finishCreation: () => finish({ sessionId: 's-new', configDir: '/cfg' }) };
    })();
    const sent = store.getState().sendMessageToTab('a', 'hola');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());

    store.getState().interruptActiveSession();

    expect(store.getState().statusByChat.a).toBe('idle');
    expect(interrupt).not.toHaveBeenCalled();
    finishCreation();
    await sent;
    expect(interrupt).toHaveBeenCalledWith('s-new');
    expect(store.getState().statusByChat.a).toBe('idle');
  });

  it('interruptActiveSession_sesionCreadaConElEnvioEnCamino_laOrdenSaleDetrasDelMensaje', async () => {
    let deliver: (receipt: typeof accepted) => void = () => undefined;
    const sendMessage = vi.fn().mockReturnValue(new Promise((resolve) => { deliver = resolve; }));
    const interrupt = vi.fn().mockResolvedValue([]);
    const store = createWorkbenchStore(fakeMage({
      createSession: vi.fn().mockResolvedValue({ sessionId: 's-new', configDir: '/cfg', startSeq: 0 }), sendMessage, interrupt, isFolderTrusted: vi.fn().mockResolvedValue(true),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
    }));
    store.setState({ tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });
    const sent = store.getState().sendMessageToTab('a', 'hola');
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalled());
    expect(store.getState().sessionIdByChat.a).toBe('s-new');

    store.getState().interruptActiveSession();

    expect(store.getState().statusByChat.a).toBe('idle');
    expect(interrupt).not.toHaveBeenCalled();
    deliver(accepted);
    await sent;
    expect(interrupt).toHaveBeenCalledWith('s-new');
  });

  it('sendMessageToTab_conLaParadaSinSalirAun_elSegundoMensajeSaleDetrasDeLaInterrupcion', async () => {
    let finish: (created: { sessionId: string; configDir: string }) => void = () => undefined;
    const createSession = vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const sendMessage = vi.fn().mockResolvedValue(accepted);
    const interrupt = vi.fn().mockResolvedValue([]);
    const store = createWorkbenchStore(fakeMage({
      createSession, sendMessage, interrupt, isFolderTrusted: vi.fn().mockResolvedValue(true),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
    }));
    store.setState({ tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });
    const first = store.getState().sendMessageToTab('a', 'primero');
    await vi.waitFor(() => expect(createSession).toHaveBeenCalled());
    store.getState().interruptActiveSession();

    const second = store.getState().sendMessageToTab('a', 'segundo');
    finish({ sessionId: 's-new', configDir: '/cfg' });
    await Promise.all([first, second]);

    const order = (fn: ReturnType<typeof vi.fn>, call: number) => fn.mock.invocationCallOrder[call]!;
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls.map(([params]) => (params as { text: string }).text)).toEqual(['primero', 'segundo']);
    expect(order(sendMessage, 0)).toBeLessThan(order(interrupt, 0));
    expect(order(interrupt, 0)).toBeLessThan(order(sendMessage, 1));
  });
});

// main emite los eventos de arranque de la sesión (`session_init`, `session_state: idle`) ANTES de contestar a
// `createSession`, pero Electron no garantiza el orden entre un evento y la respuesta de una invocación: si llegan
// después, la pestaña ya tiene el turno en marcha y el «idle» de arranque lo apagaba un instante.
describe('eventos del arranque de la sesión que llegan tras la respuesta de createSession', () => {
  const IDLE = { kind: 'session_state', state: 'idle' } as const;
  const START_SEQ = 2;

  async function sendingTurn(sessionId: string) {
    const createSession = vi.fn().mockResolvedValue({ sessionId, configDir: '/cfg', startSeq: START_SEQ });
    const store = createWorkbenchStore(fakeMage({
      createSession, sendMessage: vi.fn().mockResolvedValue({ status: 'accepted', commandId: 'x' }), isFolderTrusted: vi.fn().mockResolvedValue(true),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
    }));
    store.setState({ tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });
    await store.getState().sendMessageToTab('a', 'hola');
    return store;
  }

  it('handleEvent_idleDeArranqueTrasLaRespuesta_noApagaElTurnoEnMarcha', async () => {
    const store = await sendingTurn('s-arranque-1');
    expect(store.getState().statusByChat.a).toBe('streaming');

    store.getState().handleEvent('s-arranque-1', IDLE, START_SEQ);

    expect(store.getState().statusByChat.a).toBe('streaming');
  });

  it('handleEvent_primerEventoPosteriorAlArranque_seAplicaYLosSiguientesTambien', async () => {
    const store = await sendingTurn('s-arranque-2');
    store.getState().handleEvent('s-arranque-2', IDLE, START_SEQ);

    store.getState().handleEvent('s-arranque-2', { kind: 'session_state', state: 'running' }, START_SEQ + 1);
    expect(store.getState().statusByChat.a).toBe('streaming');
    store.getState().handleEvent('s-arranque-2', IDLE, START_SEQ + 2);

    expect(store.getState().statusByChat.a).toBe('idle');
  });

  it('handleEvent_sinSecuencia_seAplicaComoSiempre', async () => {
    const store = await sendingTurn('s-arranque-3');

    store.getState().handleEvent('s-arranque-3', IDLE);

    expect(store.getState().statusByChat.a).toBe('idle');
  });
});

// La pertenencia a un proyecto se guarda con el id que el historial usa para la conversación: en Codex y agy es el del
// hilo que da `session_init`, no el UUID de la sesión de Mage. Con la pestaña cerrada solo queda ese id.
describe('eventos de una sesión que llegan antes de ligarla a su pestaña', () => {
  const SPAWN_FAILED = { kind: 'error', localized: foreignText('No se pudo arrancar el agente: spawn claude ENOENT') } as const;

  function creatingTab() {
    let finish: (created: { sessionId: string; configDir: string; startSeq: number }) => void = () => undefined;
    const createSession = vi.fn().mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    const store = createWorkbenchStore(fakeMage({
      createSession, isFolderTrusted: vi.fn().mockResolvedValue(true), notify: vi.fn().mockResolvedValue(undefined),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
    }));
    store.setState({ tabs: [tab('a', { worktreeOff: true })], activeTabId: 'a', splitLayout: singleLeaf('a') });
    const created = store.getState().ensureSession('a');
    return { store, createSession, created, finish: (sessionId: string) => finish({ sessionId, configDir: '/cfg', startSeq: 0 }) };
  }

  const errorTexts = (blocks: readonly Block[] | undefined): string[] =>
    (blocks ?? []).flatMap((block) => (block.kind === 'error' ? [block.message] : []));

  it('handleEvent_errorAntesDeLigarLaPestana_seMuestraAlLigar', async () => {
    const h = creatingTab();
    await vi.waitFor(() => expect(h.createSession).toHaveBeenCalled());

    h.store.getState().handleEvent('s-temprana', SPAWN_FAILED, 1);
    h.finish('s-temprana');
    await h.created;

    expect(errorTexts(h.store.getState().blocksByChat.a)).toEqual(['No se pudo arrancar el agente: spawn claude ENOENT']);
  });

  it('handleEvent_eventoRezagadoDeSesionParada_noSeAcumulaTrasCaducar', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const h = creatingTab();
      await vi.waitFor(() => expect(h.createSession).toHaveBeenCalled());
      h.store.getState().handleEvent('s-caducada', SPAWN_FAILED, 1);

      vi.setSystemTime(Date.now() + 60_000);
      h.finish('s-caducada');
      await h.created;

      expect(errorTexts(h.store.getState().blocksByChat.a)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('pertenencia al proyecto de una conversación creada dentro de él', () => {
  const PROJECT = { id: 'p1', name: 'P', instructions: '', cwd: null, sessionIds: [] as string[] };
  const INIT = { model: 'm', tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [] };

  async function createdInProject(provider: string, nativeId: string) {
    const createSession = vi.fn().mockResolvedValue({ sessionId: 'mage-live', configDir: '/cfg', startSeq: 0 });
    const store = createWorkbenchStore(fakeMage({
      createSession, sendMessage: vi.fn().mockResolvedValue({ status: 'accepted', commandId: 'x' }), isFolderTrusted: vi.fn().mockResolvedValue(true),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined),
    }));
    store.setState({
      settings: { ...store.getState().settings, chatProjects: [PROJECT] },
      tabs: [tab('a', { provider, worktreeOff: true, projectId: 'p1' })], activeTabId: 'a', splitLayout: singleLeaf('a'),
    });
    await store.getState().sendMessageToTab('a', 'hola');
    store.getState().handleEvent('mage-live', { kind: 'session_init', sessionId: nativeId, ...INIT });
    return store;
  }

  // Lo que ve el historial al cerrar la pestaña: solo la conversación, con su id nativo, y ninguna pestaña.
  function projectOfClosedConversation(store: Awaited<ReturnType<typeof createdInProject>>, nativeId: string) {
    const row: ConversationRow = { kind: 'history', item: { sessionId: nativeId } as ConversationSummary };
    return projectForRow(row, store.getState().settings.chatProjects, {});
  }

  it.each([['codex', 'thread-1'], ['agy', 'cascade-1'], ['claude', 'mage-live']])(
    'sendMessageToTab_conversacionNuevaEnUnProyecto_%s_sigueEnElProyectoAlCerrarLaPestana',
    async (provider, nativeId) => {
      const store = await createdInProject(provider, nativeId);

      expect(projectOfClosedConversation(store, nativeId)?.id).toBe('p1');
    },
  );
});

// Las reglas de acciones externas van en el `--settings` del ARRANQUE: un proceso que arrancó al otro lado de «Omitir
// permisos» se suelta antes del siguiente envío y el envío lo relanza con `--resume` y el modo actual.
describe('sendMessageToTab — proceso desfasado respecto a «Omitir permisos»', () => {
  const accepted = { status: 'accepted', commandId: 'x' } as const;
  type CreateParams = { readonly permissionMode?: string; readonly resumeSessionId?: string };

  // Pestaña de Claude con una sesión viva que arrancó en `launchMode`, el primer turno acabado y el modo cambiado a `nextMode`.
  async function launchedThenSwitched(sessionId: string, modes: { readonly launch: string; readonly next: string; readonly status?: ChatStatus }, over: Partial<MageApi> = {}) {
    const createSession = vi.fn().mockResolvedValue({ sessionId, configDir: '/cfg', startSeq: 0 });
    const sendMessage = vi.fn().mockResolvedValue(accepted);
    const store = createWorkbenchStore(fakeMage({
      createSession, sendMessage, isFolderTrusted: vi.fn().mockResolvedValue(true),
      saveWorkspace: vi.fn().mockResolvedValue(undefined), saveConversationPrefs: vi.fn().mockResolvedValue(undefined), ...over,
    }));
    store.setState({ tabs: [tab('a', { worktreeOff: true, permissionMode: modes.launch })], activeTabId: 'a', splitLayout: singleLeaf('a') });
    await store.getState().sendMessageToTab('a', 'uno');
    store.setState((s) => ({
      statusByChat: { ...s.statusByChat, a: modes.status ?? 'idle' },
      tabs: s.tabs.map((t) => (t.id === 'a' ? { ...t, permissionMode: modes.next } : t)),
    }));
    return { store, createSession, sendMessage };
  }

  const createParams = (createSession: Mock, call: number): CreateParams => createSession.mock.calls[call]![0] as CreateParams;

  it('sendMessageToTab_modeCrossedBypassAndIdle_releasesAndRelaunchesWithNewMode', async () => {
    // Arrange
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const getSessionIdleState = vi.fn().mockResolvedValue({ keepAliveActive: false, otherClients: 0 });
    const { store, createSession, sendMessage } = await launchedThenSwitched('stale-1', { launch: 'default', next: 'bypassPermissions' }, { closeSession, getSessionIdleState });
    // Act
    await store.getState().sendMessageToTab('a', 'dos');
    // Assert
    expect(getSessionIdleState).toHaveBeenCalledWith('stale-1');
    expect(closeSession).toHaveBeenCalledWith('stale-1');
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(createParams(createSession, 0).permissionMode).toBe('default');
    expect(createParams(createSession, 1)).toMatchObject({ permissionMode: 'bypassPermissions', resumeSessionId: 'stale-1' });
    expect(sendMessage.mock.calls.map(([params]) => (params as { text: string }).text)).toEqual(['uno', 'dos']);
    expect(closeSession.mock.invocationCallOrder[0]!).toBeLessThan(createSession.mock.invocationCallOrder[1]!);
    expect(store.getState().sessionIdByChat.a).toBe('stale-1');
  });

  it('sendMessageToTab_modeCrossedBypassBackToAuto_relaunchesWithRules', async () => {
    // Arrange
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const getSessionIdleState = vi.fn().mockResolvedValue({ keepAliveActive: false, otherClients: 0 });
    const { store, createSession } = await launchedThenSwitched('stale-2', { launch: 'bypassPermissions', next: 'auto' }, { closeSession, getSessionIdleState });
    // Act
    await store.getState().sendMessageToTab('a', 'dos');
    // Assert
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(createParams(createSession, 1)).toMatchObject({ permissionMode: 'auto', resumeSessionId: 'stale-2' });
  });

  it('sendMessageToTab_modeCrossedBypassWhileRunning_sendsOnSameSession', async () => {
    // Arrange
    const { store, createSession, sendMessage } = await launchedThenSwitched('stale-3', { launch: 'default', next: 'bypassPermissions', status: 'streaming' });
    // Act
    await store.getState().sendMessageToTab('a', 'dos');
    // Assert
    expect(createSession).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(2);
    expect((sendMessage.mock.calls[1]![0] as { sessionId: string }).sessionId).toBe('stale-3');
  });

  it('sendMessageToTab_modeChangedWithoutCrossing_sameSession', async () => {
    // Arrange
    const { store, createSession, sendMessage } = await launchedThenSwitched('stale-4', { launch: 'default', next: 'acceptEdits' });
    // Act
    await store.getState().sendMessageToTab('a', 'dos');
    // Assert
    expect(createSession).toHaveBeenCalledTimes(1);
    expect((sendMessage.mock.calls[1]![0] as { sessionId: string }).sessionId).toBe('stale-4');
  });

  it('sendMessageToTab_keepAliveActive_sameSession', async () => {
    // Arrange
    const getSessionIdleState = vi.fn().mockResolvedValue({ keepAliveActive: true, otherClients: 0 });
    const { store, createSession, sendMessage } = await launchedThenSwitched('stale-5', { launch: 'default', next: 'bypassPermissions' }, { getSessionIdleState });
    // Act
    await store.getState().sendMessageToTab('a', 'dos');
    // Assert
    expect(getSessionIdleState).toHaveBeenCalledWith('stale-5');
    expect(createSession).toHaveBeenCalledTimes(1);
    expect((sendMessage.mock.calls[1]![0] as { sessionId: string }).sessionId).toBe('stale-5');
  });

  it('sendMessageToTab_twoSendsWhileReleasing_bothOnRelaunchedSessionInOrder', async () => {
    // Arrange
    let answer: (state: { keepAliveActive: boolean; otherClients: number }) => void = () => undefined;
    const getSessionIdleState = vi.fn().mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    const closeSession = vi.fn().mockResolvedValue({ background: false });
    const { store, createSession, sendMessage } = await launchedThenSwitched('stale-6', { launch: 'default', next: 'bypassPermissions' }, { closeSession, getSessionIdleState });
    // Act
    const second = store.getState().sendMessageToTab('a', 'dos');
    const third = store.getState().sendMessageToTab('a', 'tres');
    answer({ keepAliveActive: false, otherClients: 0 });
    await Promise.all([second, third]);
    // Assert
    expect(getSessionIdleState).toHaveBeenCalledTimes(1);
    expect(closeSession).toHaveBeenCalledTimes(1);
    expect(createSession).toHaveBeenCalledTimes(2);
    expect(sendMessage.mock.calls.map(([params]) => (params as { text: string }).text)).toEqual(['uno', 'dos', 'tres']);
  });

  it('sendMessageToTab_codexTab_neverReleases', async () => {
    // Arrange
    const sendMessage = vi.fn().mockResolvedValue(accepted);
    const store = createWorkbenchStore(fakeMage({ sendMessage, saveWorkspace: vi.fn().mockResolvedValue(undefined) }));
    store.setState({
      tabs: [tab('a', { provider: CODEX_PROVIDER_ID, resumeSessionId: 'thread-1', permissionMode: 'bypassPermissions' })],
      activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 'codex-live' },
    });
    // Act
    await store.getState().sendMessageToTab('a', 'hola');
    // Assert
    expect((sendMessage.mock.calls[0]![0] as { sessionId: string }).sessionId).toBe('codex-live');
  });
});
