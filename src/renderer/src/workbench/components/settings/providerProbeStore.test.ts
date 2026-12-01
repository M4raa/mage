import { describe, expect, it, vi } from 'vitest';
import type { ProviderProbeResult } from '@shared/ipc';
import { createProviderProbeStore } from './providerProbeStore';

const FOUND: ProviderProbeResult = { kind: 'cli', endpoint: '/usr/bin/claude', models: null, error: null };

describe('providerProbeStore', () => {
  it('probeAll_twiceSameOpen_probesOnce', async () => {
    const probeProvider = vi.fn().mockResolvedValue(FOUND);
    const store = createProviderProbeStore({ probeProvider });
    const entries = [{ id: 'claude', baseUrl: null }];

    await store.getState().probeAll(entries);
    await store.getState().probeAll(entries);

    expect(probeProvider).toHaveBeenCalledOnce();
    expect(store.getState().probes.claude?.result?.endpoint).toBe('/usr/bin/claude');
  });

  it('probeAll_baseUrlChanged_probesAgain', async () => {
    const probeProvider = vi.fn().mockResolvedValue(FOUND);
    const store = createProviderProbeStore({ probeProvider });

    await store.getState().probeAll([{ id: 'custom:a', baseUrl: 'http://localhost:1/v1' }]);
    await store.getState().probeAll([{ id: 'custom:a', baseUrl: 'http://localhost:2/v1' }]);

    expect(probeProvider).toHaveBeenCalledTimes(2);
    expect(probeProvider).toHaveBeenLastCalledWith({ providerId: 'custom:a', baseUrl: 'http://localhost:2/v1' });
  });

  it('probe_rejects_storesFailureWithMessage', async () => {
    const probeProvider = vi.fn().mockRejectedValue(new Error('canal roto: ECONNRESET'));
    const store = createProviderProbeStore({ probeProvider });

    await store.getState().probe({ id: 'custom:a', baseUrl: 'http://127.0.0.1:9/v1' });

    // El fallo no se traga: queda en el estado con su mensaje, que es lo que la interfaz enseña y lo que cuenta el contador.
    const slot = store.getState().probes['custom:a'];
    expect(slot?.loading).toBe(false);
    expect(slot?.result).toBeNull();
    expect(slot?.failure).toContain('canal roto: ECONNRESET');
  });

  it('probe_inFlight_marksLoadingUntilItResolves', async () => {
    let finish: (value: ProviderProbeResult) => void = () => undefined;
    const probeProvider = vi.fn(() => new Promise<ProviderProbeResult>((resolve) => { finish = resolve; }));
    const store = createProviderProbeStore({ probeProvider });

    const pending = store.getState().probe({ id: 'claude', baseUrl: null });
    expect(store.getState().probes.claude?.loading).toBe(true);
    finish(FOUND);
    await pending;

    expect(store.getState().probes.claude?.loading).toBe(false);
  });

  it('reset_probeResolvesAfterwards_isIgnored', async () => {
    let finish: (value: ProviderProbeResult) => void = () => undefined;
    const probeProvider = vi.fn(() => new Promise<ProviderProbeResult>((resolve) => { finish = resolve; }));
    const store = createProviderProbeStore({ probeProvider });

    const pending = store.getState().probe({ id: 'claude', baseUrl: null });
    store.getState().reset();
    finish(FOUND);
    await pending;

    // La respuesta de una apertura anterior de Ajustes no pisa el estado de la siguiente.
    expect(store.getState().probes).toEqual({});
  });

  it('reset_afterProbing_nextProbeAllProbesAgain', async () => {
    const probeProvider = vi.fn().mockResolvedValue(FOUND);
    const store = createProviderProbeStore({ probeProvider });
    const entries = [{ id: 'claude', baseUrl: null }];

    await store.getState().probeAll(entries);
    store.getState().reset();
    await store.getState().probeAll(entries);

    expect(probeProvider).toHaveBeenCalledTimes(2);
  });
});
