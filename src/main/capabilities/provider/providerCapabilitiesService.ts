import { join } from 'node:path';
import type { PluginProvider, ProviderAccountParams, ProviderHooksView, ProviderPluginView } from '@shared/providerCapabilities';
import { parseHooksFile } from './providerHooks';
import { parseAgyPlugins, parseCodexPlugins } from './providerPlugins';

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
}

const PLUGIN_LIST_ARGS = ['plugin', 'list', '--json'] as const;
const HOOKS_FILE_NAME = 'hooks.json';
// agy lee los hooks de SU config del perfil (`~/.gemini/config/hooks.json`, medido en las cadenas del binario 1.5.24).
const AGY_CONFIG_PARTS = ['.gemini', 'config'] as const;

export class ProviderCapabilitiesService {
  constructor(private readonly deps: ProviderCapabilitiesDeps) {}

  async plugins(params: ProviderAccountParams): Promise<readonly ProviderPluginView[]> {
    const home = this.homeOf(params);
    const stdout = await this.deps.runCli(params.provider, home, PLUGIN_LIST_ARGS);
    return params.provider === 'agy' ? parseAgyPlugins(stdout) : parseCodexPlugins(stdout);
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

  private homeOf(params: ProviderAccountParams): string {
    const home = this.deps.accountHome(params.provider, params.accountDir);
    if (home === null) throw new Error(`Cuenta de ${params.provider} desconocida: ${JSON.stringify(params.accountDir)}`);
    return home;
  }
}

function hooksPath(provider: PluginProvider, home: string): string {
  return provider === 'agy' ? join(home, ...AGY_CONFIG_PARTS, HOOKS_FILE_NAME) : join(home, HOOKS_FILE_NAME);
}
