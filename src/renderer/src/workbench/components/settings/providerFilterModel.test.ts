import { describe, expect, it } from 'vitest';
import {
  filterByProvider,
  matchesProviderFilter,
  mcpRowMatchesFilter,
  PROVIDER_FILTER_OPTIONS,
  providerFilterFor,
  sectionHasProviderFilter,
  showsProvider,
} from './providerFilterModel';

describe('providerFilterFor', () => {
  it.each([
    ['claude', 'claude'],
    ['codex', 'codex'],
    ['agy', 'agy'],
    ['custom:ollama', 'other'],
    ['', 'other'],
  ] as const)('providerFilterFor_%s_es_%s', (providerId, expected) => {
    expect(providerFilterFor(providerId)).toBe(expected);
  });
});

describe('matchesProviderFilter', () => {
  it('matchesProviderFilter_todos_aceptaCualquierProveedor', () => {
    for (const id of ['claude', 'codex', 'agy', 'custom:lmstudio']) expect(matchesProviderFilter('all', id)).toBe(true);
  });

  it('matchesProviderFilter_unProveedor_soloAceptaElSuyo', () => {
    expect(matchesProviderFilter('codex', 'codex')).toBe(true);
    expect(matchesProviderFilter('codex', 'claude')).toBe(false);
    expect(matchesProviderFilter('codex', 'custom:ollama')).toBe(false);
  });

  it('matchesProviderFilter_otros_aceptaLosProveedoresDelUsuarioYNingunDeCli', () => {
    expect(matchesProviderFilter('other', 'custom:ollama')).toBe(true);
    expect(matchesProviderFilter('other', 'claude')).toBe(false);
    expect(matchesProviderFilter('other', 'agy')).toBe(false);
  });
});

describe('filterByProvider', () => {
  const items = [{ id: 'a', provider: 'claude' }, { id: 'b', provider: 'codex' }, { id: 'c', provider: 'custom:x' }, { id: 'd', provider: 'claude' }];

  it('filterByProvider_todos_devuelveLaMismaListaSinCopiar', () => {
    expect(filterByProvider(items, 'all', (item) => item.provider)).toBe(items);
  });

  it('filterByProvider_claude_conservaElOrdenDeLosSuyos', () => {
    expect(filterByProvider(items, 'claude', (item) => item.provider).map((item) => item.id)).toEqual(['a', 'd']);
  });

  it('filterByProvider_otros_dejaLosDelUsuario', () => {
    expect(filterByProvider(items, 'other', (item) => item.provider).map((item) => item.id)).toEqual(['c']);
  });

  it('filterByProvider_conElementoAConservar_loDejaAunqueNoCoincida', () => {
    const kept = filterByProvider(items, 'claude', (item) => item.provider, (item) => item.id === 'b');

    expect(kept.map((item) => item.id)).toEqual(['a', 'b', 'd']);
  });

  it('filterByProvider_listaVacia_devuelveVacia', () => {
    expect(filterByProvider([], 'agy', (item: { provider: string }) => item.provider)).toEqual([]);
  });
});

describe('showsProvider', () => {
  it('showsProvider_todos_ensenaCadaProveedor', () => {
    expect(showsProvider('all', 'agy')).toBe(true);
  });

  it('showsProvider_unProveedor_soloEnsenaEse', () => {
    expect(showsProvider('agy', 'agy')).toBe(true);
    expect(showsProvider('agy', 'codex')).toBe(false);
  });

  it('showsProvider_otros_noEnsenaNingunCli', () => {
    expect(showsProvider('other', 'claude')).toBe(false);
    expect(showsProvider('other', 'other')).toBe(true);
  });
});

describe('mcpRowMatchesFilter', () => {
  it('mcpRowMatchesFilter_servidorComun_salePorCualquierFiltro', () => {
    for (const filter of ['all', 'claude', 'codex', 'agy', 'other'] as const) expect(mcpRowMatchesFilter(filter, { ownedBy: null })).toBe(true);
  });

  it('mcpRowMatchesFilter_servidorDeUnCli_soloSaleConsuProveedor', () => {
    expect(mcpRowMatchesFilter('claude', { ownedBy: 'claude' })).toBe(true);
    expect(mcpRowMatchesFilter('codex', { ownedBy: 'claude' })).toBe(false);
    expect(mcpRowMatchesFilter('all', { ownedBy: 'claude' })).toBe(true);
  });

  it('mcpRowMatchesFilter_servidorLocal_correspondeAOtros', () => {
    expect(mcpRowMatchesFilter('other', { ownedBy: 'local' })).toBe(true);
    expect(mcpRowMatchesFilter('claude', { ownedBy: 'local' })).toBe(false);
  });
});

describe('sectionHasProviderFilter', () => {
  it.each(['accounts', 'providers', 'skills', 'mcp', 'plugins', 'hooksPermissions'] as const)('sectionHasProviderFilter_%s_llevaFiltro', (key) => {
    expect(sectionHasProviderFilter(key)).toBe(true);
  });

  it.each(['conversations', 'window', 'notifications', 'keybindings', 'appearance', 'trustedFolders', 'organization', 'releaseNotes', 'about'] as const)(
    'sectionHasProviderFilter_%s_noLlevaFiltro',
    (key) => {
      expect(sectionHasProviderFilter(key)).toBe(false);
    },
  );
});

describe('PROVIDER_FILTER_OPTIONS', () => {
  it('PROVIDER_FILTER_OPTIONS_ordenYEtiquetas_sonLasDelUsuario', () => {
    expect(PROVIDER_FILTER_OPTIONS.map((option) => option.value)).toEqual(['all', 'claude', 'codex', 'agy', 'other']);
    expect(PROVIDER_FILTER_OPTIONS.filter((option) => option.label !== null).map((option) => option.label)).toEqual(['Claude', 'Codex', 'Gemini']);
  });
});
