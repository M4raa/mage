import { join } from 'node:path';
import type { CachedProviderPlugins, PluginProvider, ProviderAccountParams, ProviderHooksView, ProviderPluginView, ProviderSkillView } from '@shared/providerCapabilities';
import { pluginsCacheKey, type PluginsCacheStore } from './providerPluginsCache';
import { parseHooksFile } from './providerHooks';
import { parseAgyPlugins, parseCodexPlugins } from './providerPlugins';
import { readCodexSkills } from './providerSkills';

// Plugins y hooks de Codex y agy, en solo lectura. Cada uno se lee de SU cuenta (el `CODEX_HOME` de la de Codex, el perfil
// `USERPROFILE` de la de agy) y en SU formato: nada se copia ni se traduce entre proveedores, y Mage no instala, activa ni
// quita nada aquí. Las dependencias entran por el constructor: resolver la cuenta, lanzar el CLI y leer un fichero.

export interface ProviderCapabilitiesDeps {
  // La carpeta de la cuenta, o null si no es una cuenta de ese proveedor que Mage conozca.
  readonly accountHome: (provider: PluginProvider, accountDir: string) => string | null;
  // Lanza el CLI del proveedor con el entorno saneado y esa carpeta; devuelve su stdout o lanza con el motivo.
  readonly runCli: (provider: PluginProvider, home: string, args: readonly string[]) => Promise<string>;
  // El contenido del fichero, o null si no existe; cualquier otro fallo lanza.
  readonly readFile: (path: string) => string | null;
  // Nombres de las carpetas (o enlaces a carpetas) directas de `dir`; [] si no existe.
  readonly listDirs: (dir: string) => readonly string[];
  // La última lista de plugins buena de cada cuenta de Codex, para enseñarla sin esperar al CLI.
  readonly pluginsCache: PluginsCacheStore;
  // Epoch ms; inyectado para que la fecha de la caché sea comprobable.
  readonly now: () => number;
}

const PLUGIN_LIST_ARGS = ['plugin', 'list', '--json'] as const;
const HOOKS_FILE_NAME = 'hooks.json';
const SKILLS_DIR_NAME = 'skills';
// agy lee los hooks de SU config del perfil (`~/.gemini/config/hooks.json`, medido en las cadenas del binario 1.5.24).
const AGY_CONFIG_PARTS = ['.gemini', 'config'] as const;

export class ProviderCapabilitiesService {
  constructor(private readonly deps: ProviderCapabilitiesDeps) {}

  // Lanza el CLI. La lista de Codex buena se guarda en la caché (la primera vez tarda más de un minuto) y una que falla no la toca.
  async plugins(params: ProviderAccountParams): Promise<readonly ProviderPluginView[]> {
    const home = this.homeOf(params);
    const stdout = await this.deps.runCli(params.provider, home, PLUGIN_LIST_ARGS);
    if (params.provider === 'agy') return parseAgyPlugins(stdout);
    const plugins = parseCodexPlugins(stdout);
    this.deps.pluginsCache.write(pluginsCacheKey(params.provider, home), { plugins, fetchedAt: this.deps.now() });
    return plugins;
  }

  // La última lista buena de la cuenta, al instante; null si no hay (agy no se cachea: su lista es rápida).
  cachedPlugins(params: ProviderAccountParams): CachedProviderPlugins | null {
    const home = this.homeOf(params);
    return params.provider === 'codex' ? this.deps.pluginsCache.read(pluginsCacheKey(params.provider, home)) : null;
  }

  hooks(params: ProviderAccountParams): ProviderHooksView {
    const path = hooksPath(params.provider, this.homeOf(params));
    const text = this.deps.readFile(path);
    if (text === null) return { file: null };
    try {
      const parsed = parseHooksFile(text);
      return { file: { path, hooks: parsed.hooks, unrecognized: parsed.unrecognized, error: null } };
    } catch (error) {
      return { file: { path, hooks: [], unrecognized: 0, error: error instanceof Error ? error.message : String(error) } };
    }
  }

  // Solo Codex: las skills de agy viajan dentro de sus plugins y Mage no las lista aparte.
  skills(params: ProviderAccountParams): readonly ProviderSkillView[] {
    if (params.provider !== 'codex') throw new Error(`Mage no lista las skills de ${params.provider}: solo las de Codex`);
    return readCodexSkills(this.deps, join(this.homeOf(params), SKILLS_DIR_NAME));
  }

  private homeOf(params: ProviderAccountParams): string {
    const home = this.deps.accountHome(params.provider, params.accountDir);
    if (home === null) throw new Error(`Cuenta de ${params.provider} desconocida: ${JSON.stringify(params.accountDir)}`);
    return home;
  }
}

function hooksPath(provider: PluginProvider, home: string): string {
  return provider === 'agy' ? join(home, ...AGY_CONFIG_PARTS, HOOKS_FILE_NAME) : join(home, HOOKS_FILE_NAME);
}
