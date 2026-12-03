import { describe, expect, it, vi } from 'vitest';
import type { AccountInfo } from '@shared/accounts';
import { localized, renderForLog } from '@shared/i18n/localizedText';
import type { VoiceEvent } from '@shared/voice';
import { claudeOauthAccountDirs } from '../accounts/claudeOauthAccounts';
import { VoiceService, type VoiceServiceDeps } from './voiceService';
import { FakeSocket, FakeTimers } from './voiceTestKit';

const SUB = '/acc/sub';
const CWD = '/home/u/mi-proyecto';
const NOW = 1_000_000;
const HOUR_MS = 3_600_000;
const PCM = new Uint8Array(3200);

function account(overrides: Partial<AccountInfo>): AccountInfo {
  return {
    configDir: SUB, name: '.claude', isMain: true, providerId: 'claude', authKind: 'subscription', email: null, org: null,
    loginStatus: 'logged_in', expiresAt: null, defaultModel: null, ...overrides,
  };
}

function response(status: number): Response {
  return { status } as Response;
}

function setup(overrides: Partial<VoiceServiceDeps> = {}) {
  const timers = new FakeTimers();
  const sockets: FakeSocket[] = [];
  const emitted: { senderId: number; event: VoiceEvent }[] = [];
  const gone = new Map<number, () => void>();
  const fetchMock = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => response(404));
  const refreshSession = vi.fn(async (_dir: string): Promise<string | null> => 'tok-2');
  let nextId = 1;
  const deps: VoiceServiceDeps = {
    accountDirs: () => [SUB],
    readAccessToken: () => 'tok-1',
    readOauthExpiry: () => NOW + HOUR_MS,
    refreshSession,
    cliVersion: () => '2.1.333',
    uiLanguage: () => 'es',
    ensureMicrophoneAccess: async () => true,
    endpoint: { kind: 'test', url: 'ws://127.0.0.1:9' },
    fetch: fetchMock as unknown as typeof fetch,
    createSocket: (url, headers, listeners) => {
      const socket = new FakeSocket(url, headers, listeners);
      sockets.push(socket);
      return socket;
    },
    timers,
    now: () => NOW,
    newStreamId: () => `stream-${nextId++}`,
    emit: (senderId, event) => emitted.push({ senderId, event }),
    watchSender: (senderId, release) => gone.set(senderId, release),
    log: () => undefined,
    ...overrides,
  };
  const service = new VoiceService(deps);
  const start = (senderId = 1, accountDir = SUB, cwd = CWD) => service.start({ senderId, accountDir, cwd });
  const events = (senderId = 1): VoiceEvent[] => emitted.filter((e) => e.senderId === senderId).map((e) => e.event);
  return { service, start, sockets, emitted, events, gone, fetchMock, refreshSession, timers };
}

const NOT_AVAILABLE_MESSAGE = renderForLog(localized('voice.errors.notAvailable'));
const MIC_DENIED_MESSAGE = renderForLog(localized('voice.errors.micDenied'));

describe('VoiceService.start', () => {
  it('voiceService_cuentaApiKey_notAvailable', async () => {
    const ctx = setup({ accountDirs: () => claudeOauthAccountDirs([account({ configDir: '/acc/api', authKind: 'api-key' })]) });

    await expect(ctx.start(1, '/acc/api')).rejects.toThrow(NOT_AVAILABLE_MESSAGE);
    expect(ctx.sockets).toHaveLength(0);
  });

  it('voiceService_cuentaSinSesion_notAvailable', async () => {
    const out = account({ configDir: '/acc/out', loginStatus: 'logged_out' });
    const ctx = setup({ accountDirs: () => claudeOauthAccountDirs([out]) });

    await expect(ctx.start(1, '/acc/out')).rejects.toThrow(NOT_AVAILABLE_MESSAGE);
    expect(ctx.sockets).toHaveLength(0);
  });

  it('voiceService_homeDePruebaSinUrl_notAvailableSinRed', async () => {
    const readAccessToken = vi.fn(() => 'tok-1');
    const ctx = setup({ endpoint: { kind: 'closed' }, readAccessToken });

    await expect(ctx.start()).rejects.toThrow(NOT_AVAILABLE_MESSAGE);
    expect(ctx.sockets).toHaveLength(0);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
    expect(readAccessToken).not.toHaveBeenCalled();
  });

  it('voiceService_microfonoDenegado_micDenied', async () => {
    const ctx = setup({ ensureMicrophoneAccess: async () => false });

    await expect(ctx.start()).rejects.toThrow(MIC_DENIED_MESSAGE);
    expect(ctx.sockets).toHaveLength(0);
  });

  it('voiceService_tokenACaducar_renuevaUnaVez', async () => {
    const ctx = setup({ readOauthExpiry: () => NOW + 30_000 });

    await ctx.start();

    expect(ctx.refreshSession).toHaveBeenCalledTimes(1);
    expect(ctx.refreshSession).toHaveBeenCalledWith(SUB);
    expect(ctx.sockets[0]?.headers.Authorization).toBe('Bearer tok-2');
  });

  it('voiceService_tokenVigente_noRenueva', async () => {
    const ctx = setup();

    await ctx.start();

    expect(ctx.refreshSession).not.toHaveBeenCalled();
    expect(ctx.sockets[0]?.headers.Authorization).toBe('Bearer tok-1');
  });

  it('voiceService_dev_noRenueva', async () => {
    const ctx = setup({ readOauthExpiry: () => NOW + 30_000, refreshSession: undefined });

    await ctx.start();

    expect(ctx.sockets[0]?.headers.Authorization).toBe('Bearer tok-1');
  });

  it('voiceService_language_delIdiomaDeLaInterfaz', async () => {
    const ctx = setup({ uiLanguage: () => 'en' });

    await ctx.start();

    expect(new URL(ctx.sockets[0]?.url ?? '').searchParams.get('language')).toBe('en');
  });

  it('voiceService_keyterms_nombreDeLaCarpeta', async () => {
    const ctx = setup();

    await ctx.start(1, SUB, '/home/u/mi-proyecto');

    expect(ctx.sockets[0]?.headers['x-config-keyterms']).toBe('mi-proyecto');
    expect(ctx.sockets[0]?.headers['User-Agent']).toBe('claude-code/2.1.333');
  });

  it('voiceService_segundoStart_cancelaElPrimero', async () => {
    const ctx = setup();

    const first = await ctx.start(1);
    const second = await ctx.start(1);

    expect(first.streamId).not.toBe(second.streamId);
    expect(ctx.sockets[0]?.closedWith).toEqual([1000]);
    expect(ctx.sockets[1]?.closedWith).toEqual([]);
    expect(ctx.service.owns(1, first.streamId)).toBe(false);
    expect(ctx.service.owns(1, second.streamId)).toBe(true);
  });

  it('voiceService_dosVentanas_cadaUnaTieneSuFlujo', async () => {
    const ctx = setup();

    await ctx.start(1);
    await ctx.start(2);

    expect(ctx.sockets.map((s) => s.closedWith)).toEqual([[], []]);
  });

  it('voiceService_startSustituidoMientrasEsperaElMicrofono_lanza', async () => {
    let release: (granted: boolean) => void = () => undefined;
    const gate = new Promise<boolean>((resolve) => (release = resolve));
    const ctx = setup({ ensureMicrophoneAccess: vi.fn().mockReturnValueOnce(gate).mockResolvedValue(true) });

    const first = ctx.start(1);
    const second = await ctx.start(1);
    release(true);

    await expect(first).rejects.toThrow('sustituido');
    expect(ctx.sockets).toHaveLength(1);
    expect(ctx.service.owns(1, second.streamId)).toBe(true);
  });
});

describe('VoiceService.start con un token que no se puede enviar', () => {
  const MARKER = 'tok-FAKE-secreto';
  const CONNECT_FAILED_MESSAGE = renderForLog(localized('voice.errors.connectFailed', { status: '—' }));

  it('voiceService_tokenConSaltoDeLinea_rechazaSinElValorYNoDejaFlujo', async () => {
    const log = vi.fn();
    const ctx = setup({ readAccessToken: () => `${MARKER}\nX`, log });

    const error = await ctx.start().catch((caught: unknown) => caught as Error);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(CONNECT_FAILED_MESSAGE);
    expect((error as Error).message).not.toContain(MARKER);
    expect(JSON.stringify(log.mock.calls)).not.toContain(MARKER);
    expect(ctx.sockets).toHaveLength(0);
    expect(ctx.service.owns(1, 'stream-1')).toBe(false);
  });

  it('voiceService_socketQueLanzaConElTokenEnElMensaje_rechazaSinElValorYNoDejaFlujo', async () => {
    const log = vi.fn();
    const createSocket = (): never => {
      throw new TypeError(`Headers.append: "Bearer ${MARKER}" is an invalid header value.`);
    };
    const ctx = setup({ createSocket, log });

    const error = await ctx.start().catch((caught: unknown) => caught as Error);

    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toContain(CONNECT_FAILED_MESSAGE);
    expect((error as Error).message).not.toContain(MARKER);
    expect(JSON.stringify(log.mock.calls)).not.toContain(MARKER);
    expect(ctx.service.owns(1, 'stream-1')).toBe(false);
  });
});

describe('VoiceService.start con la ventana recargada durante una espera', () => {
  it('voiceService_recargaMientrasEsperaElMicrofono_noAbreElFlujo', async () => {
    let grant: (granted: boolean) => void = () => undefined;
    const ctx = setup({ ensureMicrophoneAccess: () => new Promise<boolean>((resolve) => (grant = resolve)) });

    const pending = ctx.start();
    const outcome = pending.catch((caught: unknown) => caught as Error);
    ctx.gone.get(1)?.();
    grant(true);

    expect(((await outcome) as Error).message).toContain('sustituido');
    expect(ctx.sockets).toHaveLength(0);
    expect(ctx.service.owns(1, 'stream-1')).toBe(false);
  });

  it('voiceService_recargaMientrasRenuevaElToken_noAbreElFlujo', async () => {
    let renewed: (token: string | null) => void = () => undefined;
    const refreshSession = () => new Promise<string | null>((resolve) => (renewed = resolve));
    const ctx = setup({ readOauthExpiry: () => NOW + 30_000, refreshSession });

    const outcome = ctx.start().catch((caught: unknown) => caught as Error);
    await vi.waitFor(() => expect(ctx.gone.has(1)).toBe(true));
    ctx.gone.get(1)?.();
    renewed('tok-2');

    expect(((await outcome) as Error).message).toContain('sustituido');
    expect(ctx.sockets).toHaveLength(0);
    expect(ctx.service.owns(1, 'stream-1')).toBe(false);
  });
});

describe('VoiceService con el flujo abierto', () => {
  it('voiceService_webContentsDestruido_cancela', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);

    ctx.gone.get(1)?.();

    expect(ctx.sockets[0]?.closedWith).toEqual([1000]);
    expect(ctx.service.owns(1, streamId)).toBe(false);
  });

  it('voiceService_transcripcion_llegaSoloAlDueno', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);
    await ctx.start(2);

    ctx.sockets[0]?.listeners.onOpen();
    ctx.sockets[0]?.listeners.onMessage(JSON.stringify({ type: 'TranscriptInterim', data: 'hola' }));

    expect(ctx.events(1)).toEqual([{ streamId, kind: 'transcript', text: '', interim: 'hola' }]);
    expect(ctx.events(2)).toEqual([]);
  });

  it('voiceService_stopSinDescartar_entregaDone', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);
    ctx.sockets[0]?.listeners.onOpen();
    ctx.sockets[0]?.listeners.onMessage(JSON.stringify({ type: 'TranscriptText', data: 'hola Mage' }));

    ctx.service.stop(1, streamId, false);
    ctx.sockets[0]?.listeners.onMessage(JSON.stringify({ type: 'TranscriptEndpoint' }));

    expect(ctx.events(1).at(-1)).toEqual({ streamId, kind: 'done', text: 'hola Mage' });
    expect(ctx.service.owns(1, streamId)).toBe(false);
  });

  it('voiceService_stopDescartando_noEntregaNada', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);
    ctx.sockets[0]?.listeners.onOpen();

    ctx.service.stop(1, streamId, true);

    expect(ctx.events(1)).toEqual([]);
    expect(ctx.sockets[0]?.closedWith).toEqual([1000]);
    expect(ctx.service.owns(1, streamId)).toBe(false);
  });

  it('voiceService_cierreAnormalTrasStopConTexto_doneConAviso', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);
    ctx.sockets[0]?.listeners.onOpen();
    ctx.sockets[0]?.listeners.onMessage(JSON.stringify({ type: 'TranscriptText', data: 'hola' }));
    ctx.service.stop(1, streamId, false);

    ctx.sockets[0]?.listeners.onClose(1011);

    expect(ctx.events(1).at(-1)).toEqual({ streamId, kind: 'done', text: 'hola', localized: localized('voice.warnings.incomplete') });
  });

  it('voiceService_errorDelServidor_llegaLocalizado', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);
    ctx.sockets[0]?.listeners.onOpen();

    ctx.sockets[0]?.listeners.onMessage(JSON.stringify({ type: 'TranscriptError', error_code: 'rate_limited' }));

    expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.server', { code: 'rate_limited' }) }]);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('voiceService_cortePasadoElOpen_noDiagnostica', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);
    ctx.sockets[0]?.listeners.onOpen();

    ctx.sockets[0]?.listeners.onClose(1011);

    expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.dropped', { code: 1011 }) }]);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('voiceService_connectTimeout_noDiagnostica', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);

    ctx.timers.advance(10_000);

    expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.connectTimeout') }]);
    expect(ctx.fetchMock).not.toHaveBeenCalled();
  });

  it('voiceService_chunk_llegaAlSocketYSeAcumulaAntesDeAbrir', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);

    ctx.service.chunk(1, streamId, PCM);
    ctx.sockets[0]?.listeners.onOpen();
    ctx.service.chunk(1, streamId, PCM);

    expect(ctx.sockets[0]?.sent.filter((d) => typeof d !== 'string')).toHaveLength(2);
  });
});

describe('VoiceService: diagnóstico de una apertura fallida', () => {
  it('voiceService_diagnostico403_policyDisabled', async () => {
    const ctx = setup();
    ctx.fetchMock.mockResolvedValueOnce(response(403));
    const { streamId } = await ctx.start(1);

    ctx.sockets[0]?.listeners.onClose(1006);

    await vi.waitFor(() => expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.policyDisabled') }]));
    const [url, init] = ctx.fetchMock.mock.calls[0] ?? [];
    expect(String(url)).toMatch(/^http:\/\/127\.0\.0\.1:9\/api\/ws\/speech_to_text\/voice_stream\?/);
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tok-1');
  });

  it('voiceService_diagnosticoOtroEstado_connectFailedConElEstado', async () => {
    const ctx = setup();
    const { streamId } = await ctx.start(1);

    ctx.sockets[0]?.listeners.onClose(1006);

    await vi.waitFor(() => expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.connectFailed', { status: 404 }) }]));
  });

  it('voiceService_diagnosticoSinRespuesta_connectFailedConGuion', async () => {
    const ctx = setup();
    ctx.fetchMock.mockRejectedValueOnce(new Error('red caída'));
    const { streamId } = await ctx.start(1);

    ctx.sockets[0]?.listeners.onClose(1006);

    await vi.waitFor(() => expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.connectFailed', { status: '—' }) }]));
  });

  it('voiceService_diagnostico401_renuevaYReintentaUnaVez', async () => {
    const ctx = setup();
    ctx.fetchMock.mockResolvedValue(response(401));
    const { streamId } = await ctx.start(1);
    ctx.service.chunk(1, streamId, PCM);

    ctx.sockets[0]?.listeners.onClose(1006);
    await vi.waitFor(() => expect(ctx.sockets).toHaveLength(2));

    expect(ctx.refreshSession).toHaveBeenCalledTimes(1);
    expect(ctx.sockets[1]?.headers.Authorization).toBe('Bearer tok-2');
    expect(ctx.events(1)).toEqual([]);

    ctx.sockets[1]?.listeners.onClose(1006);
    await vi.waitFor(() => expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.sessionExpired') }]));
    expect(ctx.refreshSession).toHaveBeenCalledTimes(1);
    expect(ctx.sockets).toHaveLength(2);
  });

  it('voiceService_diagnostico401_reintentoRepiteElAudioDicho', async () => {
    const ctx = setup();
    ctx.fetchMock.mockResolvedValue(response(401));
    const { streamId } = await ctx.start(1);
    ctx.service.chunk(1, streamId, PCM);

    ctx.sockets[0]?.listeners.onClose(1006);
    await vi.waitFor(() => expect(ctx.sockets).toHaveLength(2));
    ctx.service.chunk(1, streamId, PCM);
    ctx.sockets[1]?.listeners.onOpen();

    expect(ctx.sockets[1]?.sent.filter((d) => typeof d !== 'string')).toEqual([PCM, PCM]);
  });

  it('voiceService_diagnostico401SinRenovador_sessionExpired', async () => {
    const ctx = setup({ refreshSession: undefined });
    ctx.fetchMock.mockResolvedValue(response(401));
    const { streamId } = await ctx.start(1);

    ctx.sockets[0]?.listeners.onClose(1006);

    await vi.waitFor(() => expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.sessionExpired') }]));
    expect(ctx.sockets).toHaveLength(1);
  });

  it('voiceService_diagnostico401NoSePuedeRenovar_sessionExpired', async () => {
    const ctx = setup({ refreshSession: vi.fn(async () => null) });
    ctx.fetchMock.mockResolvedValue(response(401));
    const { streamId } = await ctx.start(1);

    ctx.sockets[0]?.listeners.onClose(1006);

    await vi.waitFor(() => expect(ctx.events(1)).toEqual([{ streamId, kind: 'error', localized: localized('voice.errors.sessionExpired') }]));
    expect(ctx.sockets).toHaveLength(1);
  });

  it('voiceService_cancelarMientrasDiagnostica_noEmiteNada', async () => {
    const ctx = setup();
    let answer: (value: Response) => void = () => undefined;
    ctx.fetchMock.mockReturnValueOnce(new Promise<Response>((resolve) => (answer = resolve)));
    const { streamId } = await ctx.start(1);
    ctx.sockets[0]?.listeners.onClose(1006);

    ctx.service.stop(1, streamId, true);
    answer(response(403));
    await Promise.resolve();
    await Promise.resolve();

    expect(ctx.events(1)).toEqual([]);
  });

  it('voiceService_stopMientrasDiagnostica_trasElReintentoParaElNuevoSocket', async () => {
    const ctx = setup();
    ctx.fetchMock.mockResolvedValue(response(401));
    const { streamId } = await ctx.start(1);
    ctx.sockets[0]?.listeners.onClose(1006);
    ctx.service.stop(1, streamId, false);

    await vi.waitFor(() => expect(ctx.sockets).toHaveLength(2));
    ctx.sockets[1]?.listeners.onOpen();

    expect(ctx.sockets[1]?.texts).toContain('{"type":"CloseStream"}');
  });
});
