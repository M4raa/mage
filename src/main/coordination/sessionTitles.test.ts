import { describe, expect, it, vi } from 'vitest';
import type { EngineRequest } from '../engine/providerAdapter';
import type { EngineResponse } from './sessionCoordinator';
import { SESSION_TITLE_TIMEOUT_MS, SessionTitles } from './sessionTitles';

const ok = (title: unknown): EngineResponse => ({ kind: 'engine_response', requestId: 'r', ok: true, result: { title }, error: null });

function mounted(response: () => Promise<EngineResponse>) {
  const requests: Array<{ sessionId: string; request: EngineRequest; timeoutMs: number }> = [];
  const titles = new SessionTitles({
    request: (sessionId, request, timeoutMs) => {
      requests.push({ sessionId, request, timeoutMs });
      return response();
    },
    providerOf: () => 'claude',
    nativeIdOf: () => 'nativo-1',
  });
  return { titles, requests };
}

describe('SessionTitles', () => {
  it('rename_mandaRenameSessionConElIdNativo', async () => {
    const { titles, requests } = mounted(() => Promise.resolve(ok(null)));

    await titles.rename('s1', 'Mi nombre');

    expect(requests).toEqual([{ sessionId: 's1', request: { kind: 'rename_session', title: 'Mi nombre', nativeSessionId: 'nativo-1' }, timeoutMs: SESSION_TITLE_TIMEOUT_MS }]);
  });

  it('rename_rechazado_lanzaConElError', async () => {
    const { titles } = mounted(() => Promise.resolve({ kind: 'engine_response', requestId: 'r', ok: false, result: null, error: 'boom' }));

    await expect(titles.rename('s1', 'Mi nombre')).rejects.toThrow('boom');
  });

  it('rename_sesionQueNoEsDeClaude_lanza', async () => {
    const titles = new SessionTitles({ request: vi.fn(), providerOf: () => 'codex', nativeIdOf: () => null });

    await expect(titles.rename('s1', 'Mi nombre')).rejects.toThrow('codex');
  });
});
