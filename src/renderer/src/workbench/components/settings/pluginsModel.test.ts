import { describe, expect, it } from 'vitest';
import type { DiscoverPluginView, InstalledPluginView } from '@shared/capabilities';
import { ALL_CATEGORIES, canUninstall, categoriesOf, filterByCategory, parseDiscoverSort, pluginBrings, pluginRow, sortDiscover } from './pluginsModel';

const installed = (patch: Partial<InstalledPluginView>): InstalledPluginView => ({
  id: 'a@m',
  name: 'a',
  marketplace: 'm',
  scopes: ['user'],
  version: null,
  enabled: true,
  ...patch,
});

const discover = (patch: Partial<DiscoverPluginView>): DiscoverPluginView => ({
  id: 'a@m',
  name: 'a',
  marketplace: 'm',
  description: '',
  category: null,
  author: null,
  homepage: null,
  installs: null,
  skills: null,
  installed: false,
  ...patch,
});

describe('pluginRow', () => {
  it('pluginRow_projectInstalled_marksProject', () => {
    const plugin = installed({ marketplace: 'oficial', version: '2.0.0', scopes: ['project'] });

    expect(pluginRow(plugin)).toEqual({ version: '2.0.0', marketplace: 'oficial', project: true });
  });

  it('pluginRow_userInstalled_notProject', () => {
    expect(pluginRow(installed({ scopes: ['user'] })).project).toBe(false);
  });

  it('pluginRow_userAndProject_notProject', () => {
    expect(pluginRow(installed({ scopes: ['project', 'user'] })).project).toBe(false);
  });

  it('pluginRow_noVersion_keepsNull', () => {
    expect(pluginRow(installed({ version: null })).version).toBeNull();
  });
});

describe('canUninstall', () => {
  it('canUninstall_notUserInstalled_false', () => {
    expect(canUninstall(installed({ scopes: ['project'] }))).toBe(false);
  });

  it('canUninstall_noScopes_false', () => {
    expect(canUninstall(installed({ scopes: [] }))).toBe(false);
  });

  it('canUninstall_userInstalled_true', () => {
    expect(canUninstall(installed({ scopes: ['user'] }))).toBe(true);
  });
});

describe('filterByCategory', () => {
  it('filterByCategory_category_onlyThatOne', () => {
    const plugins = [discover({ name: 'a', category: 'dev' }), discover({ name: 'b', category: 'ops' })];

    expect(filterByCategory(plugins, 'ops').map((p) => p.name)).toEqual(['b']);
  });

  it('filterByCategory_allCategories_keepsEverything', () => {
    const plugins = [discover({ name: 'a', category: 'dev' }), discover({ name: 'b' })];

    expect(filterByCategory(plugins, ALL_CATEGORIES)).toHaveLength(2);
  });
});

describe('sortDiscover', () => {
  it('sortDiscover_instalaciones_sinDatoAlFinal', () => {
    const plugins = [discover({ name: 'z' }), discover({ name: 'b', installs: 3 }), discover({ name: 'a', installs: 900 }), discover({ name: 'c', installs: 0 })];

    expect(sortDiscover(plugins, 'installs').map((p) => p.name)).toEqual(['a', 'b', 'c', 'z']);
  });

  it('sortDiscover_nombre_alfabetico', () => {
    const plugins = [discover({ name: 'b' }), discover({ name: 'a' })];

    expect(sortDiscover(plugins, 'name').map((p) => p.name)).toEqual(['a', 'b']);
  });
});

describe('categoriesOf', () => {
  it('categoriesOf_repetidasYNulas_unicasOrdenadas', () => {
    const plugins = [discover({ category: 'ops' }), discover({ category: null }), discover({ category: 'dev' }), discover({ category: 'ops' })];

    expect(categoriesOf(plugins)).toEqual(['dev', 'ops']);
  });
});

describe('parseDiscoverSort', () => {
  it('parseDiscoverSort_desconocido_installs', () => {
    expect(parseDiscoverSort('raro')).toBe('installs');
  });
});

describe('pluginBrings', () => {
  it('pluginBrings_someComponents_listsOnlyTheKindsItHasInOrder', () => {
    const components = { skills: ['tdd'], commands: [], agents: ['planner'], hooks: true, mcpServers: ['github'] };

    expect(pluginBrings(components)).toEqual([
      { kind: 'skills', items: ['tdd'] },
      { kind: 'agents', items: ['planner'] },
      { kind: 'hooks', items: [] },
      { kind: 'mcp', items: ['github'] },
    ]);
  });

  it('pluginBrings_nothing_returnsEmpty', () => {
    expect(pluginBrings({ skills: [], commands: [], agents: [], hooks: false, mcpServers: [] })).toEqual([]);
  });

  it('pluginBrings_unknown_returnsNull', () => {
    expect(pluginBrings(undefined)).toBeNull();
  });
});
