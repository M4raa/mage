import { describe, expect, it } from 'vitest';
import type { ProviderHookView, ProviderPluginView } from '@shared/providerCapabilities';
import { hookTitle, pluginMeta, providerAccounts } from './providerCapabilitiesModel';

const plugin = (over: Partial<ProviderPluginView> = {}): ProviderPluginView => ({
  id: 'p@m',
  name: 'p',
  version: '1.2.3',
  enabled: true,
  source: 'claude-code',
  marketplace: 'm',
  components: [],
  ...over,
});

const hook = (over: Partial<ProviderHookView> = {}): ProviderHookView => ({ event: 'PreToolUse', matcher: 'Bash', command: 'echo', timeoutSec: null, group: null, ...over });

describe('pluginMeta', () => {
  it('pluginMeta_conTodo_unePorPuntoMedio', () => {
    expect(pluginMeta(plugin())).toBe('1.2.3 · m · claude-code');
  });

  it('pluginMeta_sinNada_devuelveVacio', () => {
    expect(pluginMeta(plugin({ version: null, marketplace: null, source: null }))).toBe('');
  });

  it('pluginMeta_soloVersion_noDejaSeparadoresColgando', () => {
    expect(pluginMeta(plugin({ marketplace: null, source: null }))).toBe('1.2.3');
  });
});

describe('hookTitle', () => {
  it('hookTitle_conMatcher_loAñadeAlEvento', () => {
    expect(hookTitle(hook())).toBe('PreToolUse · Bash');
  });

  it('hookTitle_sinMatcher_esSoloElEvento', () => {
    expect(hookTitle(hook({ matcher: null }))).toBe('PreToolUse');
  });

  it('hookTitle_matcherVacio_esSoloElEvento', () => {
    expect(hookTitle(hook({ matcher: '' }))).toBe('PreToolUse');
  });
});

describe('providerAccounts', () => {
  const accounts = [
    { id: 'c1', providerId: 'claude', alias: 'C' },
    { id: 'x1', providerId: 'codex', alias: 'X1' },
    { id: 'a1', providerId: 'agy', alias: 'A' },
    { id: 'x2', providerId: 'codex', alias: 'X2' },
  ];

  it('providerAccounts_codex_devuelveSoloLasDeCodexEnSuOrden', () => {
    expect(providerAccounts(accounts, 'codex').map((account) => account.id)).toEqual(['x1', 'x2']);
  });

  it('providerAccounts_proveedorSinCuentas_devuelveVacio', () => {
    expect(providerAccounts(accounts.slice(0, 2), 'agy')).toEqual([]);
  });
});
