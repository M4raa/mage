// Capacidades de una cuenta de Claude (skills, plugins y políticas de la organización) tal y como las deja el CLI en su
// config dir. Medido con Claude Code 2.1.319 el 2026-11-13. Main lee y resume; el renderer solo pinta. Ningún valor que
// pueda ser un secreto cruza el IPC (`safeValueText`, main\capabilities\overview\policyFiles.ts).
export type CapabilityFileState = 'absent' | 'ok' | 'unreadable';
// Un dato ajeno ya convertido a texto seguro: un objeto viaja como la lista de sus claves, nunca con sus valores.
export interface PolicyEntryView { readonly name: string; readonly value: string }
export interface PolicyRestrictionView { readonly name: string; readonly allowed: boolean }
// policy-limits.json + remote-settings.json de UNA cuenta.
export interface AccountPoliciesView {
  readonly state: CapabilityFileState;
  readonly restrictions: readonly PolicyRestrictionView[];
  readonly defaults: readonly PolicyEntryView[];
  readonly complianceTaints: readonly string[];
  readonly monitoringNotice: readonly PolicyEntryView[] | null;
  readonly extra: readonly PolicyEntryView[];
  readonly remoteState: CapabilityFileState;
  readonly remote: readonly PolicyEntryView[];
}
export interface ManagedFileView { readonly file: string; readonly state: CapabilityFileState; readonly entries: readonly PolicyEntryView[] }
// Ajustes gestionados del EQUIPO (managed-settings.json y managed-settings.d/*.json). Sin ficheros, `files` vacío.
export interface ManagedSettingsView { readonly dir: string; readonly files: readonly ManagedFileView[] }
export type PluginScope = 'user' | 'project' | 'local';
export interface InstalledPluginView {
  readonly id: string; // nombre@marketplace, la clave de installed_plugins.json
  readonly name: string;
  readonly marketplace: string;
  readonly scopes: readonly PluginScope[];
  readonly version: string | null;
  readonly enabled: boolean; // settings.json → enabledPlugins[id] === true
  // Lo que trae (de su carpeta instalada y su manifiesto); ausente si la carpeta no se encuentra.
  readonly components?: PluginComponentsView;
}
export interface PluginComponentsView {
  readonly skills: readonly string[];
  readonly commands: readonly string[];
  readonly agents: readonly string[];
  readonly hooks: boolean;
  readonly mcpServers: readonly string[];
}
export interface CapabilitiesOverview {
  readonly accountDir: string;
  readonly policies: AccountPoliciesView;
  readonly managed: ManagedSettingsView;
  readonly pluginsState: CapabilityFileState;
  readonly plugins: readonly InstalledPluginView[];
  readonly skills: readonly SkillView[];
}
export interface MarketplaceView { readonly name: string; readonly sourceKind: string; readonly state: CapabilityFileState; readonly count: number }
export interface DiscoverPluginView {
  readonly id: string; readonly name: string; readonly marketplace: string; readonly description: string;
  readonly category: string | null; readonly author: string | null; readonly homepage: string | null;
  readonly installs: number | null; readonly skills: number | null; readonly installed: boolean;
}
export interface PluginCatalogView { readonly marketplaces: readonly MarketplaceView[]; readonly plugins: readonly DiscoverPluginView[] }
export type PluginAction = 'install' | 'uninstall' | 'enable' | 'disable';
export interface PluginActionParams { readonly accountDir: string; readonly action: PluginAction; readonly plugin: string; readonly marketplace: string }
// Detalle de una skill: su origen (el que da el catálogo) y su SKILL.md tal como lo lee main (solo bajo raíces conocidas).
export const SKILL_ORIGINS = ['user', 'project', 'plugin', 'organization'] as const;
export type SkillOrigin = (typeof SKILL_ORIGINS)[number];
// Una skill de una cuenta tal como está en el DISCO (Ajustes › Skills). `name` es el del frontmatter (el que usa el CLI como
// comando, medido con 2.1.319) o, sin él, el de la carpeta; `folder` es la carpeta. `plugin`/`marketplace`, solo en las de plugin.
export interface SkillView {
  readonly name: string;
  readonly folder: string;
  readonly description: string;
  readonly origin: SkillOrigin;
  readonly plugin: string | null;
  readonly marketplace: string | null;
}
// `folder`: la carpeta de la skill (`SkillView.folder`). Puede no coincidir con `name` (el del frontmatter); sin ella se busca por el nombre.
export interface SkillFileParams { readonly accountDir: string; readonly name: string; readonly origin: SkillOrigin; readonly folder?: string }
// `discardChanges`: una skill instalada desde el catálogo y editada a mano se quita igualmente, con los cambios del
// usuario. Solo tras una segunda confirmación explícita en Ajustes › Skills.
export interface SkillUninstallParams extends SkillFileParams { readonly discardChanges?: boolean }
export type SkillUninstallResult =
  | { readonly status: 'uninstalled' }
  | { readonly status: 'modifiedByUser'; readonly items: readonly string[] };
export type SkillFileView =
  | { readonly state: 'ok'; readonly path: string; readonly content: string }
  | { readonly state: 'too_large'; readonly path: string; readonly sizeBytes: number }
  | { readonly state: 'missing' };
