// Modelo PURO de la página Plugins: lo que dice la fila de un plugin instalado, si se puede quitar desde aquí y la
// categoría y el orden de «Descubrir». El texto buscado lo filtra la lista de registros (`RecordList`).
import type { DiscoverPluginView, InstalledPluginView, PluginComponentsView } from '@shared/capabilities';

export const DISCOVER_SORTS = ['installs', 'name'] as const;
export type DiscoverSort = (typeof DISCOVER_SORTS)[number];
export const ALL_CATEGORIES = '';
// Un plugin sin dato de instalaciones va después de cualquiera que lo tenga (incluido 0).
const NO_INSTALLS = -1;

export type BringsKind = 'skills' | 'commands' | 'agents' | 'hooks' | 'mcp';
export interface BringsLine {
  readonly kind: BringsKind;
  // Nombres de lo que trae; vacío en `hooks`, que solo dice si los trae.
  readonly items: readonly string[];
}

// «Trae» del detalle de un instalado: solo los tipos que tiene, en un orden fijo. null si main no pudo leer su carpeta.
export function pluginBrings(components: PluginComponentsView | undefined): readonly BringsLine[] | null {
  if (components === undefined) return null;
  const lines: readonly BringsLine[] = [
    { kind: 'skills', items: components.skills },
    { kind: 'commands', items: components.commands },
    { kind: 'agents', items: components.agents },
    { kind: 'hooks', items: [] },
    { kind: 'mcp', items: components.mcpServers },
  ];
  return lines.filter((line) => (line.kind === 'hooks' ? components.hooks : line.items.length > 0));
}

export function parseDiscoverSort(value: string): DiscoverSort {
  return DISCOVER_SORTS.find((sort) => sort === value) ?? 'installs';
}

export function isUserInstalled(plugin: InstalledPluginView): boolean {
  return plugin.scopes.includes('user');
}

// Solo lo instalado por el usuario se activa, se desactiva y se desinstala desde Ajustes: lo que llega solo con un
// proyecto se gestiona en su proyecto.
export function canUninstall(plugin: InstalledPluginView): boolean {
  return isUserInstalled(plugin);
}

export interface PluginRowParts {
  readonly version: string | null;
  readonly marketplace: string;
  // Instalado solo en un proyecto (ninguna instalación del usuario).
  readonly project: boolean;
}

export function pluginRow(plugin: InstalledPluginView): PluginRowParts {
  return { version: plugin.version, marketplace: plugin.marketplace, project: !isUserInstalled(plugin) };
}

export function filterByCategory(plugins: readonly DiscoverPluginView[], category: string): readonly DiscoverPluginView[] {
  if (category === ALL_CATEGORIES) return plugins;
  return plugins.filter((plugin) => plugin.category === category);
}

export function sortDiscover(plugins: readonly DiscoverPluginView[], sort: DiscoverSort): readonly DiscoverPluginView[] {
  const byName = (a: DiscoverPluginView, b: DiscoverPluginView): number => a.name.localeCompare(b.name, 'en');
  const byInstalls = (a: DiscoverPluginView, b: DiscoverPluginView): number =>
    (b.installs ?? NO_INSTALLS) - (a.installs ?? NO_INSTALLS) || byName(a, b);
  return [...plugins].sort(sort === 'name' ? byName : byInstalls);
}

export function categoriesOf(plugins: readonly DiscoverPluginView[]): readonly string[] {
  const categories = new Set<string>();
  for (const plugin of plugins) if (plugin.category !== null) categories.add(plugin.category);
  return [...categories].sort((a, b) => a.localeCompare(b, 'en'));
}
