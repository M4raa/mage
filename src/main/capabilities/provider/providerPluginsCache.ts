import { z } from 'zod';
import { PLUGIN_COMPONENT_KINDS, type CachedProviderPlugins } from '@shared/providerCapabilities';

// La última lista de plugins buena de cada cuenta, en disco (`<userData>/provider-plugins-cache.json`). Es una caché: ausente,
// ilegible o con otra forma se trata como vacía (se dice en el aviso, sin el contenido) y perderla solo obliga a volver a
// leer del CLI. Ver docs/arquitectura/capacidades.md, «Plugins y hooks por proveedor».

export type PluginsCacheFile = Readonly<Record<string, CachedProviderPlugins>>;

export interface PluginsCacheStore {
  // La entrada de esa cuenta, o null si no hay (o el fichero no se pudo leer: se avisa).
  readonly read: (key: string) => CachedProviderPlugins | null;
  // Guarda la entrada. Un fallo al escribir se avisa y no se propaga: la lista buena ya está en pantalla.
  readonly write: (key: string, entry: CachedProviderPlugins) => void;
}

export interface PluginsCacheStoreDeps {
  readonly path: string;
  // El contenido del fichero, o null si no existe; cualquier otro fallo lanza.
  readonly readFile: (path: string) => string | null;
  readonly writeFile: (path: string, text: string) => void;
  readonly warn: (message: string) => void;
}

const PLUGIN = z.object({
  id: z.string(),
  name: z.string(),
  version: z.string().nullable(),
  enabled: z.boolean().nullable(),
  source: z.string().nullable(),
  marketplace: z.string().nullable(),
  components: z.array(z.object({ kind: z.enum(PLUGIN_COMPONENT_KINDS), names: z.array(z.string()) })),
});
const CACHE = z.record(z.string(), z.object({ plugins: z.array(PLUGIN), fetchedAt: z.number().finite() }));

// La cuenta se identifica por su carpeta: dos cuentas del mismo proveedor no comparten lista.
export function pluginsCacheKey(provider: string, home: string): string {
  return `${provider}|${home}`;
}

export function parsePluginsCache(text: string | null, warn: (message: string) => void): PluginsCacheFile {
  if (text === null) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    warn(`La caché de plugins de proveedores es ilegible (${text.length} caracteres), se ignora: ${error instanceof Error ? error.message : String(error)}`);
    return {};
  }
  const result = CACHE.safeParse(parsed);
  if (result.success) return result.data;
  warn(`La caché de plugins de proveedores tiene una forma inesperada, se ignora: ${result.error.issues.length} problemas`);
  return {};
}

export function createPluginsCacheStore(deps: PluginsCacheStoreDeps): PluginsCacheStore {
  const load = (): PluginsCacheFile => {
    try {
      return parsePluginsCache(deps.readFile(deps.path), deps.warn);
    } catch (error) {
      deps.warn(`No se pudo leer la caché de plugins de proveedores: ${error instanceof Error ? error.message : String(error)}`);
      return {};
    }
  };
  return {
    read: (key) => load()[key] ?? null,
    write: (key, entry) => {
      try {
        deps.writeFile(deps.path, `${JSON.stringify({ ...load(), [key]: entry }, null, 2)}\n`);
      } catch (error) {
        deps.warn(`No se pudo guardar la caché de plugins de proveedores: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
  };
}
