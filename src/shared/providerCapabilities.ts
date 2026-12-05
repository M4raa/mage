// Plugins y hooks de los proveedores que no son Claude. Cada proveedor tiene su formato y Mage no copia ni traduce
// nada entre ellos: lo lee de su CLI o de su fichero y lo enseña tal cual, en solo lectura.

export const PLUGIN_PROVIDERS = ['codex', 'agy'] as const;
export type PluginProvider = (typeof PLUGIN_PROVIDERS)[number];

// Lo que trae un plugin, por tipo de componente (los nombres que dice el CLI).
export const PLUGIN_COMPONENT_KINDS = ['skills', 'agents', 'mcpServers', 'hooks'] as const;
export type PluginComponentKind = (typeof PLUGIN_COMPONENT_KINDS)[number];

export interface ProviderPluginView {
  readonly id: string;
  readonly name: string;
  readonly version: string | null;
  // null = el CLI no lo dice (nunca se supone que está activado).
  readonly enabled: boolean | null;
  // De dónde salió: `claude-code` en un plugin que agy convirtió, `local` o `remote` en Codex. Dato del CLI, sin traducir.
  readonly source: string | null;
  readonly marketplace: string | null;
  readonly components: readonly { readonly kind: PluginComponentKind; readonly names: readonly string[] }[];
}

// La última lista de plugins que dio bien el CLI de una cuenta, con el momento (epoch ms) en que se leyó. Mage la guarda en
// disco para enseñarla al instante: `codex plugin list` tarda más de un minuto la primera vez.
export interface CachedProviderPlugins {
  readonly plugins: readonly ProviderPluginView[];
  readonly fetchedAt: number;
}

// Una skill de Codex, tal como está en `<CODEX_HOME>/skills`. `system` marca las que trae el propio CLI (`skills/.system`).
export interface ProviderSkillView {
  readonly name: string;
  readonly folder: string;
  readonly description: string;
  readonly system: boolean;
}

export interface ProviderAccountParams {
  readonly provider: PluginProvider;
  readonly accountDir: string;
}

export interface ProviderHookView {
  readonly event: string;
  readonly matcher: string | null;
  readonly command: string;
  readonly timeoutSec: number | null;
  // El plugin que lo declara, cuando el fichero agrupa los hooks por plugin; null si son del propio usuario.
  readonly group: string | null;
}

// Un `hooks.json` que existe. `unrecognized` cuenta lo que no encajó con ninguna forma conocida (nunca se tira en silencio).
export interface ProviderHooksFile {
  readonly path: string;
  readonly hooks: readonly ProviderHookView[];
  readonly unrecognized: number;
  // El fichero no es JSON o no es un objeto: el motivo, para enseñarlo en vez de callar.
  readonly error: string | null;
}

export interface ProviderHooksView {
  // null = el fichero no existe (el proveedor no tiene hooks propios).
  readonly file: ProviderHooksFile | null;
}
