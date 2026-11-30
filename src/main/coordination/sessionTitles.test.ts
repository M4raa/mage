import { describe, expect, it, vi } from 'vitest';
import type { MageEvent } from '@shared/events';
import type { EngineRequest } from '../engine/providerAdapter';
import type { EngineResponse } from './sessionCoordinator';
import { SESSION_TITLE_TIMEOUT_MS, SessionTitles, TITLE_DESCRIPTION_MAX_CHARS } from './sessionTitles';

const result = (numTurns: number): MageEvent => ({ kind: 'result', result: { isError: false, subtype: 'success', numTurns } as never });
const ok = (title: unknown): EngineResponse => ({ kind: 'engine_response', requestId: 'r', ok: true, result: { title }, error: null });
const NEW_CLAUDE = { provider: 'claude' };

function mounted(response: () => Promise<EngineResponse> = () => Promise.resolve(ok('Arreglo del login'))) {
  const requests: Array<{ sessionId: string; request: EngineRequest; timeoutMs: number }> = [];
  const announced: Array<{ sessionId: string; event: MageEvent }> = [];
  const log = vi.fn();
  const titles = new SessionTitles({
    request: (sessionId, request, timeoutMs) => {
      requests.push({ sessionId, request, timeoutMs });
      return response();
    },
    announce: (sessionId, event) => announced.push({ sessionId, event }),
    providerOf: () => 'claude',
    nativeIdOf: () => 'nativo-1',
    log,
  });
  return { titles, requests, announced, log };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('SessionTitles', () => {
  it('onEvent_primerResultSinTitulo_pideElTituloConElPrimerMensajeYLoAnuncia', async () => {
    const { titles, requests, announced } = mounted();
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', 'Arregla el login');
    titles.onSend('s1', 'y de paso los tests');

    titles.onEvent('s1', result(1));
    await flush();

    expect(requests).toEqual([{ sessionId: 's1', request: { kind: 'generate_session_title', description: 'Arregla el login' }, timeoutMs: SESSION_TITLE_TIMEOUT_MS }]);
    expect(announced).toEqual([{ sessionId: 's1', event: { kind: 'session_title', title: 'Arreglo del login' } }]);
  });

  it('onEvent_primerMensajeLargo_recortaLaDescripcion', () => {
    const { titles, requests } = mounted();
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', 'x'.repeat(TITLE_DESCRIPTION_MAX_CHARS + 50));

    titles.onEvent('s1', result(1));

    expect(requests[0]?.request).toEqual({ kind: 'generate_session_title', description: 'x'.repeat(TITLE_DESCRIPTION_MAX_CHARS) });
  });

  it('onEvent_segundoResult_noVuelveAPedir', async () => {
    const { titles, requests } = mounted();
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', 'Arregla el login');

    titles.onEvent('s1', result(1));
    await flush();
    titles.onSend('s1', 'otra cosa');
    titles.onEvent('s1', result(1));

    expect(requests).toHaveLength(1);
  });

  it('onEvent_resultDeComandoLocal_esperaAlPrimerTurnoDeVerdad', () => {
    const { titles, requests } = mounted();
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', '/context');
    titles.onEvent('s1', result(0));
    expect(requests).toHaveLength(0);

    titles.onSend('s1', 'Arregla el login');
    titles.onEvent('s1', result(1));

    expect(requests[0]?.request).toEqual({ kind: 'generate_session_title', description: 'Arregla el login' });
  });

  it.each([
    ['con título de arranque', { provider: 'claude', title: 'Encargo' }],
    ['reanudada', { provider: 'claude', resumeSessionId: 'abc' }],
    ['divergida', { provider: 'claude', forkFrom: { sessionId: 'a', atUuid: 'b' } }],
    ['de Codex', { provider: 'codex' }],
    ['del runtime propio', { provider: 'custom:ollama' }],
  ])('onEvent_sesion%s_noPideTitulo', (_label, launch) => {
    const { titles, requests } = mounted();
    titles.register('s1', launch);
    titles.onSend('s1', 'Arregla el login');

    titles.onEvent('s1', result(1));

    expect(requests).toHaveLength(0);
  });

  it('onEvent_sesionNoRegistrada_noPideTitulo', () => {
    const { titles, requests } = mounted();
    titles.onSend('s1', 'Arregla el login');

    titles.onEvent('s1', result(1));

    expect(requests).toHaveLength(0);
  });

  it('onEvent_fallaLaPeticion_loAnotaYNoReintenta', async () => {
    const { titles, requests, announced, log } = mounted(() => Promise.reject(new Error('engine_request_timeout generate_session_title')));
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', 'Arregla el login');

    titles.onEvent('s1', result(1));
    await flush();
    titles.onEvent('s1', result(1));

    expect(requests).toHaveLength(1);
    expect(announced).toHaveLength(0);
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('título'), expect.objectContaining({ sessionId: 's1', error: 'engine_request_timeout generate_session_title' }));
  });

  it.each([
    ['rechazada', { kind: 'engine_response', requestId: 'r', ok: false, result: null, error: 'boom' } as EngineResponse],
    ['sin título', ok('  ')],
    ['con forma rara', ok(42)],
  ])('onEvent_respuesta%s_noAnunciaYLoAnota', async (_label, response) => {
    const { titles, announced, log } = mounted(() => Promise.resolve(response));
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', 'Arregla el login');

    titles.onEvent('s1', result(1));
    await flush();

    expect(announced).toHaveLength(0);
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ sessionId: 's1' }));
  });

  it('rename_mandaRenameSessionConElIdNativo', async () => {
    const { titles, requests } = mounted(() => Promise.resolve(ok(null)));

    await titles.rename('s1', 'Mi nombre');

    expect(requests).toEqual([{ sessionId: 's1', request: { kind: 'rename_session', title: 'Mi nombre', nativeSessionId: 'nativo-1' }, timeoutMs: SESSION_TITLE_TIMEOUT_MS }]);
  });

  it('rename_rechazado_lanzaConElError', async () => {
    const { titles } = mounted(() => Promise.resolve({ kind: 'engine_response', requestId: 'r', ok: false, result: null, error: 'boom' }));

    await expect(titles.rename('s1', 'Mi nombre')).rejects.toThrow('boom');
  });

  it('rename_antesDelPrimerTurno_yaNoSePideTitulo', async () => {
    const { titles, requests } = mounted(() => Promise.resolve(ok(null)));
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', 'Arregla el login');

    await titles.rename('s1', 'Mi nombre');
    titles.onEvent('s1', result(1));

    expect(requests.map((r) => r.request.kind)).toEqual(['rename_session']);
  });

  it('rename_conElTituloEnVuelo_descartaElGenerado', async () => {
    let answer: (response: EngineResponse) => void = () => undefined;
    const { titles, announced } = mounted(() => new Promise((resolve) => { answer = resolve; }));
    titles.register('s1', NEW_CLAUDE);
    titles.onSend('s1', 'Arregla el login');
    titles.onEvent('s1', result(1));
    const pendingGenerate = answer;

    const renamed = titles.rename('s1', 'Mi nombre');
    answer(ok(null));
    await renamed;
    pendingGenerate(ok('Arreglo del login'));
    await flush();

    expect(announced).toHaveLength(0);
  });

  it('rename_runtimePropio_mandaRenameSession', async () => {
    const request = vi.fn(() => Promise.resolve(ok(null)));
    const titles = new SessionTitles({ request, announce: vi.fn(), providerOf: () => 'custom:ollama', nativeIdOf: () => null, log: vi.fn() });

    await titles.rename('s1', 'Mi nombre');

    expect(request).toHaveBeenCalledWith('s1', { kind: 'rename_session', title: 'Mi nombre', nativeSessionId: 's1' }, SESSION_TITLE_TIMEOUT_MS);
  });

  it.each(['codex', 'agy'])('rename_%s_lanza', async (provider) => {
    const request = vi.fn();
    const titles = new SessionTitles({ request, announce: vi.fn(), providerOf: () => provider, nativeIdOf: () => null, log: vi.fn() });

    await expect(titles.rename('s1', 'Mi nombre')).rejects.toThrow(provider);
    expect(request).not.toHaveBeenCalled();
  });
});
