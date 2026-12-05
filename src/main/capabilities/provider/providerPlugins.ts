import { z } from 'zod';
import { PLUGIN_COMPONENT_KINDS, type ProviderPluginView } from '@shared/providerCapabilities';
import { describeIssues } from '../capabilityPackage';

// Lectura de lo que dicen `agy plugin list --json` y `codex plugin list --json`. Las formas salen de la medición con los
// binarios reales (agy 1.5.24 y Codex 0.164.0, 2026-12-05); los esquemas son tolerantes: un campo que falta o sobra no tira
// el plugin, pero un plugin sin nombre o una salida que no es lo que dice ser lanza con lo recibido.

const PREVIEW_CHARS = 80;
const text = z.string().optional().catch(undefined);
const flag = z.boolean().optional().catch(undefined);
const names = z.array(z.string()).optional().catch(undefined);

const AGY_PLUGIN = z.object({
  name: z.string().min(1),
  enabled: flag,
  version: text,
  source: text,
  skills: names,
  agents: names,
  mcpServers: names,
  hooks: names,
});

const CODEX_PLUGIN = z.object({
  pluginId: text,
  name: z.string().min(1),
  marketplaceName: text,
  version: text,
  installed: flag,
  enabled: flag,
  source: z.object({ source: text }).optional().catch(undefined),
});

const CODEX_LIST = z.object({ installed: z.array(CODEX_PLUGIN) });

function parseJson(stdout: string, what: string): unknown {
  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(`${what} no es JSON: ${JSON.stringify(stdout.slice(0, PREVIEW_CHARS))}`, { cause: error });
  }
}

function fail(what: string, error: z.ZodError, stdout: string): never {
  throw new Error(`${what} no tiene la forma esperada (${describeIssues(error)}): ${JSON.stringify(stdout.slice(0, PREVIEW_CHARS))}`);
}

export function parseAgyPlugins(stdout: string): readonly ProviderPluginView[] {
  const result = z.array(AGY_PLUGIN).safeParse(parseJson(stdout, 'La lista de plugins de agy'));
  if (!result.success) fail('La lista de plugins de agy', result.error, stdout);
  return result.data.map((plugin) => ({
    id: plugin.name,
    name: plugin.name,
    version: plugin.version ?? null,
    enabled: plugin.enabled ?? null,
    source: plugin.source ?? null,
    marketplace: null,
    components: PLUGIN_COMPONENT_KINDS.flatMap((kind) => {
      const list = plugin[kind];
      return list === undefined || list.length === 0 ? [] : [{ kind, names: list }];
    }),
  }));
}

// Solo los instalados: lo disponible en los marketplaces no es del usuario y Mage no instala nada en Codex desde aquí.
export function parseCodexPlugins(stdout: string): readonly ProviderPluginView[] {
  const result = CODEX_LIST.safeParse(parseJson(stdout, 'La lista de plugins de Codex'));
  if (!result.success) fail('La lista de plugins de Codex', result.error, stdout);
  return result.data.installed.map((plugin) => ({
    id: plugin.pluginId ?? plugin.name,
    name: plugin.name,
    version: plugin.version ?? null,
    enabled: plugin.enabled ?? null,
    source: plugin.source?.source ?? null,
    marketplace: plugin.marketplaceName ?? null,
    components: [],
  }));
}
