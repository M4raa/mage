import { describe, expect, it, vi } from 'vitest';
import { IpcChannel } from '@shared/ipc';
import { parseProviderAccountParams, registerProviderCapabilitiesIpc } from './providerCapabilitiesIpc';

type Listener = (event: unknown, arg: unknown) => unknown;

function setup() {
  const handlers = new Map<string, Listener>();
  const service = { plugins: vi.fn(async () => []), cachedPlugins: vi.fn(() => null), hooks: vi.fn(() => ({ file: null })), skills: vi.fn(() => []) };
  registerProviderCapabilitiesIpc({ handle: (channel, listener) => void handlers.set(channel, listener), service });
  return { handlers, service };
}

describe('parseProviderAccountParams', () => {
  it.each(['codex', 'agy'] as const)('parseProviderAccountParams_%s_devuelveLosParametros', (provider) => {
    expect(parseProviderAccountParams({ provider, accountDir: 'C:\\cuenta' })).toEqual({ provider, accountDir: 'C:\\cuenta' });
  });

  it.each([
    [{ provider: 'claude', accountDir: 'x' }],
    [{ provider: 'codex', accountDir: '' }],
    [{ provider: 'codex' }],
    [null],
    ['codex'],
  ])('parseProviderAccountParams_%j_lanzaConLoRecibido', (raw) => {
    expect(() => parseProviderAccountParams(raw)).toThrow(JSON.stringify(raw));
  });
});

describe('registerProviderCapabilitiesIpc', () => {
  it('registerProviderCapabilitiesIpc_registraLosCuatroCanales', () => {
    const { handlers } = setup();

    expect([...handlers.keys()]).toEqual([
      IpcChannel.CapabilitiesProviderPlugins,
      IpcChannel.CapabilitiesProviderPluginsCached,
      IpcChannel.CapabilitiesProviderHooks,
      IpcChannel.CapabilitiesProviderSkills,
    ]);
  });

  it('pluginsCached_parametrosValidos_delegaEnElServicioYDevuelveSuRespuesta', async () => {
    const { handlers, service } = setup();
    const handler = handlers.get(IpcChannel.CapabilitiesProviderPluginsCached);
    service.cachedPlugins.mockReturnValueOnce({ plugins: [], fetchedAt: 3 } as never);

    expect(handler).toBeDefined();
    const result = await (handler as Listener)(null, { provider: 'codex', accountDir: 'a' });

    expect(service.cachedPlugins).toHaveBeenCalledExactlyOnceWith({ provider: 'codex', accountDir: 'a' });
    expect(result).toEqual({ plugins: [], fetchedAt: 3 });
  });

  it('pluginsCached_parametrosInvalidos_llegaComoRechazoYNoLlamaAlServicio', async () => {
    const { handlers, service } = setup();
    const handler = handlers.get(IpcChannel.CapabilitiesProviderPluginsCached);

    expect(handler).toBeDefined();
    await expect((handler as Listener)(null, { provider: 'claude', accountDir: 'a' })).rejects.toThrow('claude');
    expect(service.cachedPlugins).not.toHaveBeenCalled();
  });

  it('skills_parametrosValidos_delegaEnElServicio', async () => {
    const { handlers, service } = setup();

    await (handlers.get(IpcChannel.CapabilitiesProviderSkills) as Listener)(null, { provider: 'codex', accountDir: 'a' });

    expect(service.skills).toHaveBeenCalledExactlyOnceWith({ provider: 'codex', accountDir: 'a' });
  });

  it('skills_parametrosInvalidos_llegaComoRechazoYNoLlamaAlServicio', async () => {
    const { handlers, service } = setup();

    await expect((handlers.get(IpcChannel.CapabilitiesProviderSkills) as Listener)(null, { provider: 'claude', accountDir: 'a' })).rejects.toThrow('claude');
    expect(service.skills).not.toHaveBeenCalled();
  });

  it('plugins_parametrosValidos_delegaEnElServicio', async () => {
    const { handlers, service } = setup();

    await (handlers.get(IpcChannel.CapabilitiesProviderPlugins) as Listener)(null, { provider: 'agy', accountDir: 'a' });

    expect(service.plugins).toHaveBeenCalledExactlyOnceWith({ provider: 'agy', accountDir: 'a' });
  });

  it('plugins_parametrosInvalidos_llegaComoRechazoYNoLlamaAlServicio', async () => {
    const { handlers, service } = setup();

    await expect((handlers.get(IpcChannel.CapabilitiesProviderPlugins) as Listener)(null, { provider: 'claude', accountDir: 'a' })).rejects.toThrow('claude');
    expect(service.plugins).not.toHaveBeenCalled();
  });

  it('hooks_parametrosValidos_delegaEnElServicio', async () => {
    const { handlers, service } = setup();

    await (handlers.get(IpcChannel.CapabilitiesProviderHooks) as Listener)(null, { provider: 'codex', accountDir: 'a' });

    expect(service.hooks).toHaveBeenCalledExactlyOnceWith({ provider: 'codex', accountDir: 'a' });
  });

  it('hooks_parametrosInvalidos_llegaComoRechazo', async () => {
    const { handlers, service } = setup();

    await expect((handlers.get(IpcChannel.CapabilitiesProviderHooks) as Listener)(null, 7)).rejects.toThrow('7');
    expect(service.hooks).not.toHaveBeenCalled();
  });
});
