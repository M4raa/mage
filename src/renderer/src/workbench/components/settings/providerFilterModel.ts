import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { McpProviderFamily } from '@shared/mcp';
import type { ProviderFilter } from '@shared/settings';
import type { SectionKey } from './settingsSections';

// Filtro por proveedor de Ajustes: lógica pura, sin React ni disco. `agy` es Gemini; `other` son los modelos sin CLI de
// fabricante (los endpoints del usuario). Lo común a todos los proveedores no pasa por aquí: sale siempre.

export type ProviderChoice = Exclude<ProviderFilter, 'all'>;

export interface ProviderFilterOption {
  readonly value: ProviderFilter;
  // Claude, Codex y Gemini son nombres de producto y no se traducen; Todos y Otros llevan clave.
  readonly label: string | null;
  readonly labelKey: Extract<MessageKey, 'settings.providerFilter.all' | 'settings.providerFilter.other'> | null;
}

export const PROVIDER_FILTER_OPTIONS: readonly ProviderFilterOption[] = [
  { value: 'all', label: null, labelKey: 'settings.providerFilter.all' },
  { value: 'claude', label: 'Claude', labelKey: null },
  { value: 'codex', label: 'Codex', labelKey: null },
  { value: 'agy', label: 'Gemini', labelKey: null },
  { value: 'other', label: null, labelKey: 'settings.providerFilter.other' },
];

// Las secciones que listan cosas de varios proveedores. Las demás (Organización, por ejemplo, que es de Claude) no.
const FILTERED_SECTIONS: ReadonlySet<SectionKey> = new Set<SectionKey>(['accounts', 'providers', 'skills', 'mcp', 'plugins', 'hooksPermissions']);

export function sectionHasProviderFilter(key: SectionKey): boolean {
  return FILTERED_SECTIONS.has(key);
}

// A qué opción del filtro pertenece un proveedor de Mage (`claude`, `codex`, `agy` o `custom:<id>`).
export function providerFilterFor(providerId: string): ProviderChoice {
  if (providerId === 'claude' || providerId === 'codex' || providerId === 'agy') return providerId;
  return 'other';
}

export function matchesProviderFilter(filter: ProviderFilter, providerId: string): boolean {
  return filter === 'all' || filter === providerFilterFor(providerId);
}

// «Todos» devuelve la misma lista (sin copiar): un `useMemo` aguas abajo no se invalida por nada. `keep` marca lo que se
// ve aunque no coincida (la cuenta a la que se navega expresamente desde otro sitio).
export function filterByProvider<T>(items: readonly T[], filter: ProviderFilter, providerOf: (item: T) => string, keep?: (item: T) => boolean): readonly T[] {
  if (filter === 'all') return items;
  return items.filter((item) => matchesProviderFilter(filter, providerOf(item)) || keep?.(item) === true);
}

// Si una parte de una sección, que es de un solo proveedor, debe verse con este filtro.
export function showsProvider(filter: ProviderFilter, provider: ProviderChoice): boolean {
  return filter === 'all' || filter === provider;
}

// Un servidor MCP que solo carga el CLI de un proveedor sale con ese filtro; el de Mage o el que cargan varios
// (`ownedBy: null`) es común y sale siempre.
export function mcpRowMatchesFilter(filter: ProviderFilter, row: { readonly ownedBy: McpProviderFamily | null }): boolean {
  if (row.ownedBy === null || filter === 'all') return true;
  // `local` es la familia de los modelos sin CLI; el resto de familias comparte el id del proveedor.
  return filter === (row.ownedBy === 'local' ? 'other' : row.ownedBy);
}
