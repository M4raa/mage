import type { CachedProviderPlugins, PluginProvider, ProviderHookView, ProviderPluginView } from '@shared/providerCapabilities';

// Modelo puro de las secciones de plugins y hooks por proveedor (Codex y agy): qué texto lleva cada fila. Nada se traduce
// entre proveedores: se enseña lo que dijo cada CLI o cada fichero.

// «versión · marketplace · origen», sin separadores colgando cuando falta alguno.
export function pluginMeta(plugin: ProviderPluginView): string {
  return [plugin.version, plugin.marketplace, plugin.source].filter((part): part is string => part !== null && part !== '').join(' · ');
}

export function hookTitle(hook: ProviderHookView): string {
  return hook.matcher === null || hook.matcher === '' ? hook.event : `${hook.event} · ${hook.matcher}`;
}

// Lo que se ve de la lista de plugins de una cuenta mientras llega la lectura del CLI, que en Codex puede tardar más de un
// minuto. `fetchedAt` es la fecha de la lista guardada que se está enseñando, o null si la lista es la recién leída.
export type PluginsView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'error'; readonly error: string }
  | { readonly kind: 'shown'; readonly plugins: readonly ProviderPluginView[]; readonly fetchedAt: number | null; readonly refreshing: boolean; readonly error: string | null };

export interface PluginsLoadState {
  // La lista guardada de la cuenta; null si no hay o aún no ha llegado.
  readonly cached: CachedProviderPlugins | null;
  // La lista recién leída del CLI; null mientras no llega.
  readonly fresh: readonly ProviderPluginView[] | null;
  // Por qué falló la lectura del CLI; null si no ha fallado.
  readonly error: string | null;
}

// La lista recién leída manda siempre (llegue antes o después de la guardada). Sin ella se enseña la guardada, «actualizando»
// mientras se espera y con su fecha y el motivo si la lectura falló; sin ninguna de las dos, «leyendo» o el error.
export function pluginsView({ cached, fresh, error }: PluginsLoadState): PluginsView {
  if (fresh !== null) return { kind: 'shown', plugins: fresh, fetchedAt: null, refreshing: false, error: null };
  if (cached !== null) return { kind: 'shown', plugins: cached.plugins, fetchedAt: cached.fetchedAt, refreshing: error === null, error };
  return error === null ? { kind: 'loading' } : { kind: 'error', error };
}

export function providerAccounts<T extends { readonly providerId: string }>(accounts: readonly T[], provider: PluginProvider): readonly T[] {
  return accounts.filter((account) => account.providerId === provider);
}
