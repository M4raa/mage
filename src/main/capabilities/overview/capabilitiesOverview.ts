// Lector de las capacidades de una cuenta de Claude: políticas de la organización, plugins instalados, skills del disco y
// ajustes gestionados del equipo. Solo lee; el FS se inyecta. Ver `policyFiles.ts`, `pluginFiles.ts` y `skillsOnDisk.ts`.
import { dirname, join, relative } from 'node:path';
import type { CapabilitiesOverview, InstalledPluginView, ManagedSettingsView, PluginCatalogView } from '@shared/capabilities';
import type { CapabilityFs } from '../capabilityFs';
import {
  PLUGIN_COMPONENT_DIRS,
  PLUGIN_MANIFEST,
  buildPluginCatalog,
  parseCatalogStats,
  parseInstalledPlugins,
  parseKnownMarketplaces,
  parseMarketplaceManifest,
  summarizePluginComponents,
} from './pluginFiles';
import { parseManagedFile, parsePolicyLimits, parseRemoteSettings } from './policyFiles';
import { skillsOnDisk, type SkillDiskFs, type SkillsOnDiskDeps } from './skillsOnDisk';

export type OverviewFs = Pick<CapabilityFs, 'exists' | 'readFile' | 'listFiles'>;
export interface OverviewDeps { readonly fs: OverviewFs; readonly managedDir: string }

export const POLICY_LIMITS_FILE = 'policy-limits.json';
export const REMOTE_SETTINGS_FILE = 'remote-settings.json';
export const MANAGED_SETTINGS_FILE = 'managed-settings.json';
export const MANAGED_DROP_IN_DIR = 'managed-settings.d';
const JSON_EXTENSION = '.json';

// Carpeta de los ajustes gestionados del equipo. MEDIDA en las cadenas del binario de Claude Code 2.1.319: el CLI la fija
// así, sin variables de entorno. Con el HOME de prueba de verify:gui, una carpeta dentro de él: la tanda nunca escribe en
// la del sistema.
export function managedSettingsDir(platform: NodeJS.Platform, testHome: string | null): string {
  if (testHome !== null) return join(testHome, 'managed-settings');
  if (platform === 'win32') return 'C:\\Program Files\\ClaudeCode';
  if (platform === 'darwin') return '/Library/Application Support/ClaudeCode';
  return '/etc/claude-code';
}

function readTextOrNull(fs: OverviewFs, path: string): string | null {
  return fs.exists(path) ? fs.readFile(path).toString('utf8') : null;
}

// managed-settings.json y los .json directos de managed-settings.d, en ese orden.
export function readManagedSettings(deps: OverviewDeps): ManagedSettingsView {
  const main = join(deps.managedDir, MANAGED_SETTINGS_FILE);
  const dropInDir = join(deps.managedDir, MANAGED_DROP_IN_DIR);
  const dropIns = deps.fs
    .listFiles(dropInDir)
    .filter((file) => dirname(file) === dropInDir && file.endsWith(JSON_EXTENSION))
    .sort();
  const files = [main, ...dropIns]
    .filter((file) => deps.fs.exists(file))
    .map((file) => parseManagedFile(relative(deps.managedDir, file), readTextOrNull(deps.fs, file)));
  return { dir: deps.managedDir, files };
}

// El resumen lee además las skills del disco: necesita listar carpetas y el proyecto de la última sesión de la cuenta.
export interface CapabilitiesOverviewDeps extends OverviewDeps, SkillsOnDiskDeps { readonly fs: SkillDiskFs }

// Todo lo que Mage enseña de UNA cuenta de Claude, ya resumido y sin valores que puedan ser secretos.
export function readCapabilitiesOverview(deps: CapabilitiesOverviewDeps, accountDir: string): CapabilitiesOverview {
  const read = (...parts: string[]): string | null => readTextOrNull(deps.fs, join(accountDir, ...parts));
  const installed = parseInstalledPlugins(read('plugins', 'installed_plugins.json'), read('settings.json'));
  const pluginRoots = installed.plugins.flatMap((plugin) => {
    const root = installed.installPaths.get(plugin.id);
    return root === undefined ? [] : [{ plugin, root }];
  });
  return {
    accountDir,
    policies: { ...parsePolicyLimits(read(POLICY_LIMITS_FILE)), ...parseRemoteSettings(read(REMOTE_SETTINGS_FILE)) },
    managed: readManagedSettings(deps),
    pluginsState: installed.state,
    plugins: installed.plugins.map((plugin) => withComponents(deps.fs, plugin, installed.installPaths.get(plugin.id))),
    skills: skillsOnDisk(deps, accountDir, pluginRoots),
  };
}

// Lo que trae un plugin, leído de su carpeta instalada (solo sus carpetas de componentes, no todo el árbol). Sin
// carpeta, se queda sin `components` y el detalle no dice nada.
function withComponents(fs: OverviewFs, plugin: InstalledPluginView, root: string | undefined): InstalledPluginView {
  if (root === undefined || !fs.exists(root)) return plugin;
  const components = summarizePluginComponents({
    root,
    manifestText: readTextOrNull(fs, join(root, ...PLUGIN_MANIFEST)),
    mcpText: readTextOrNull(fs, join(root, '.mcp.json')),
    hooksFileExists: fs.exists(join(root, 'hooks', 'hooks.json')),
    files: PLUGIN_COMPONENT_DIRS.flatMap((dir) => fs.listFiles(join(root, dir))),
  });
  return { ...plugin, components };
}

export const MARKETPLACE_MANIFEST = join('.claude-plugin', 'marketplace.json');

// «Descubrir» de Plugins (D-3 de la 094): un catálogo por marketplace que la cuenta YA conoce. El directorio web
// (plugin-directory-cache-v2.json) no se lee.
export function readPluginCatalog(deps: OverviewDeps, accountDir: string): PluginCatalogView {
  const read = (...parts: string[]): string | null => readTextOrNull(deps.fs, join(accountDir, ...parts));
  const marketplaces = parseKnownMarketplaces(read('plugins', 'known_marketplaces.json'));
  const manifests = new Map(
    marketplaces.map((m) => [
      m.name,
      parseMarketplaceManifest(m.installLocation === null ? null : readTextOrNull(deps.fs, join(m.installLocation, MARKETPLACE_MANIFEST))),
    ]),
  );
  const installed = parseInstalledPlugins(read('plugins', 'installed_plugins.json'), null);
  return buildPluginCatalog({
    marketplaces,
    manifests,
    stats: parseCatalogStats(read('plugins', 'plugin-catalog-cache.json')),
    installedIds: new Set(installed.plugins.map((p) => p.id)),
  });
}
