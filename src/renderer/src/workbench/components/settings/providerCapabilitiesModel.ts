import type { PluginProvider, ProviderHookView, ProviderPluginView } from '@shared/providerCapabilities';

// Modelo puro de las secciones de plugins y hooks por proveedor (Codex y agy): qué texto lleva cada fila. Nada se traduce
// entre proveedores: se enseña lo que dijo cada CLI o cada fichero.

// «versión · marketplace · origen», sin separadores colgando cuando falta alguno.
export function pluginMeta(plugin: ProviderPluginView): string {
  return [plugin.version, plugin.marketplace, plugin.source].filter((part): part is string => part !== null && part !== '').join(' · ');
}

export function hookTitle(hook: ProviderHookView): string {
  return hook.matcher === null || hook.matcher === '' ? hook.event : `${hook.event} · ${hook.matcher}`;
}

export function providerAccounts<T extends { readonly providerId: string }>(accounts: readonly T[], provider: PluginProvider): readonly T[] {
  return accounts.filter((account) => account.providerId === provider);
}
