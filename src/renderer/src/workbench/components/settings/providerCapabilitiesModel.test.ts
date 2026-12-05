import { describe, expect, it } from 'vitest';
import type { CachedProviderPlugins, ProviderHookView, ProviderPluginView } from '@shared/providerCapabilities';
import { hookTitle, pluginMeta, pluginsView, providerAccounts } from './providerCapabilitiesModel';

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

describe('pluginsView', () => {
  const old = plugin({ id: 'viejo@m', name: 'viejo' });
  const nuevo = plugin({ id: 'nuevo@m', name: 'nuevo' });
  const cached: CachedProviderPlugins = { plugins: [old], fetchedAt: 1_700_000_000_000 };

  it('pluginsView_sinCacheNiRespuesta_diceLeyendo', () => {
    expect(pluginsView({ cached: null, fresh: null, error: null })).toEqual({ kind: 'loading' });
  });

  it('pluginsView_conCacheYSinRespuesta_enseñaLaGuardadaActualizando', () => {
    expect(pluginsView({ cached, fresh: null, error: null })).toEqual({ kind: 'shown', plugins: [old], fetchedAt: cached.fetchedAt, refreshing: true, error: null });
  });

  it('pluginsView_llegaLaNueva_reemplazaALaGuardada', () => {
    expect(pluginsView({ cached, fresh: [nuevo], error: null })).toEqual({ kind: 'shown', plugins: [nuevo], fetchedAt: null, refreshing: false, error: null });
  });

  it('pluginsView_llegaLaNuevaVacia_reemplazaALaGuardadaConUnaListaVacia', () => {
    expect(pluginsView({ cached, fresh: [], error: null })).toEqual({ kind: 'shown', plugins: [], fetchedAt: null, refreshing: false, error: null });
  });

  it('pluginsView_laNuevaFallaConCache_seQuedaLaViejaConSuFechaYElError', () => {
    expect(pluginsView({ cached, fresh: null, error: 'sin red' })).toEqual({ kind: 'shown', plugins: [old], fetchedAt: cached.fetchedAt, refreshing: false, error: 'sin red' });
  });

  it('pluginsView_laNuevaFallaSinCache_esUnError', () => {
    expect(pluginsView({ cached: null, fresh: null, error: 'sin red' })).toEqual({ kind: 'error', error: 'sin red' });
  });

  it('pluginsView_laNuevaLlegaAntesQueLaCache_ganaLaNueva', () => {
    expect(pluginsView({ cached: null, fresh: [nuevo], error: null })).toEqual({ kind: 'shown', plugins: [nuevo], fetchedAt: null, refreshing: false, error: null });
  });

  it('pluginsView_cacheVaciaConRespuestaPendiente_enseñaListaVaciaActualizando', () => {
    expect(pluginsView({ cached: { plugins: [], fetchedAt: 5 }, fresh: null, error: null })).toEqual({ kind: 'shown', plugins: [], fetchedAt: 5, refreshing: true, error: null });
  });
});
