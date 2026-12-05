import type { ProviderHookView } from '@shared/providerCapabilities';

// Lectura de un `hooks.json` de un proveedor (solo lectura: Mage no lo escribe ni lo traduce). La forma MEDIDA es la que agy
// escribe al convertir los hooks de un plugin (agy 1.5.24, 2026-12-05): `{ "<plugin>": { "<Evento>": [ { matcher, hooks:
// [ { type, command, timeout } ] } ] } }`. El `hooks.json` del propio usuario (agy y Codex) no se midió; se admiten también
// los eventos sueltos y la envoltura `hooks`, y lo que no encaja se cuenta en `unrecognized` en vez de tirarse.

export interface ParsedHooks {
  readonly hooks: readonly ProviderHookView[];
  readonly unrecognized: number;
}

const PREVIEW_CHARS = 80;

type JsonObject = Readonly<Record<string, unknown>>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseRoot(text: string): JsonObject {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    throw new Error(`El fichero de hooks no es JSON: ${JSON.stringify(text.slice(0, PREVIEW_CHARS))}`, { cause: error });
  }
  if (!isObject(parsed)) throw new Error(`El fichero de hooks no es un objeto JSON: ${JSON.stringify(text.slice(0, PREVIEW_CHARS))}`);
  return parsed;
}

// Los hooks de un grupo `{ matcher?, hooks: [...] }`. Lo que no es un hook de comando suma a `unrecognized`.
function readGroup(group: unknown, event: string, owner: string | null): ParsedHooks {
  if (!isObject(group) || !Array.isArray(group.hooks)) return { hooks: [], unrecognized: 1 };
  const matcher = typeof group.matcher === 'string' ? group.matcher : null;
  const hooks: ProviderHookView[] = [];
  let unrecognized = 0;
  for (const hook of group.hooks) {
    if (!isObject(hook) || hook.type !== 'command' || typeof hook.command !== 'string') {
      unrecognized += 1;
      continue;
    }
    const timeoutSec = typeof hook.timeout === 'number' && Number.isFinite(hook.timeout) ? hook.timeout : null;
    hooks.push({ event, matcher, command: hook.command, timeoutSec, group: owner });
  }
  return { hooks, unrecognized };
}

function readEvent(groups: unknown, event: string, owner: string | null): ParsedHooks {
  if (!Array.isArray(groups)) return { hooks: [], unrecognized: 1 };
  return merge(groups.map((group) => readGroup(group, event, owner)));
}

function merge(parts: readonly ParsedHooks[]): ParsedHooks {
  return { hooks: parts.flatMap((part) => part.hooks), unrecognized: parts.reduce((sum, part) => sum + part.unrecognized, 0) };
}

// Una clave de primer nivel es un evento (su valor es una lista) o un plugin (su valor es un objeto de eventos).
function readEntry(key: string, value: unknown): ParsedHooks {
  if (Array.isArray(value)) return readEvent(value, key, null);
  if (!isObject(value)) return { hooks: [], unrecognized: 1 };
  return merge(Object.entries(value).map(([event, groups]) => readEvent(groups, event, key)));
}

export function parseHooksFile(text: string): ParsedHooks {
  const root = parseRoot(text);
  const events = isObject(root.hooks) ? root.hooks : root;
  return merge(Object.entries(events).map(([key, value]) => readEntry(key, value)));
}
