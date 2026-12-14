// Los MCP con clave que instaló el catálogo de versiones anteriores los añadía Mage en cada lanzamiento,
// con la clave en su bóveda. Sin catálogo, Mage no añade ninguno por su cuenta: cada uno pasa UNA vez a los MCP comunes
// del usuario, limitado a la cuenta y el motor donde se instaló y con su clave en claro, que el guardado lleva a la bóveda
// (`storeCommonValues`). Desde ahí es un MCP del usuario: lo ve, lo cambia o lo quita en Ajustes › MCP y conectores. Módulo PURO.
import { mcpScopeKey } from '@shared/mcp';
import { DISABLED_SERVERS_KEY, ONLY_IN_SERVERS_KEY, parseCommonRoot } from '../../config/mcpInventory';
import { installRouteFor } from '../installRoute';
import { withPlatformLauncher } from '../nativeCommands';
import { librarySecretId } from './librarySecrets';
import type { LibraryInstallRecord } from './libraryState';

export interface LegacyMcpContext {
  readonly lookup: (secretId: string) => string | null;
  readonly platform: NodeJS.Platform;
  readonly caseInsensitive: boolean;
}

export interface LegacyMcpMigration {
  // mcp-common.json con los servidores añadidos; null = no hay ninguno que añadir.
  readonly text: string | null;
  // Registros que salen de library.json: los pasados a comunes y los que ya no se cargaban (sin clave o con el nombre
  // de un común, que siempre ganaba).
  readonly done: readonly LibraryInstallRecord[];
  // Ids de la bóveda de la biblioteca que dejan de usarse.
  readonly secretIds: readonly string[];
  readonly moved: number;
  readonly dropped: number;
}

interface CommonDraft {
  readonly active: Record<string, unknown>;
  readonly disabled: Record<string, unknown>;
  readonly onlyIn: Record<string, string[]>;
  readonly userNames: ReadonlySet<string>;
}

export function isLegacyKeyedMcp(record: LibraryInstallRecord): boolean {
  return record.package.kind === 'mcp' && installRouteFor(record.package, record.engine) === 'mageMcp';
}

export function migrateLegacyLibraryMcp(commonText: string | null, installs: readonly LibraryInstallRecord[], ctx: LegacyMcpContext): LegacyMcpMigration {
  const keyed = installs.filter(isLegacyKeyedMcp);
  const root = commonText === null ? {} : parseCommonRoot(commonText);
  const draft = draftOf(root);
  const moved = keyed.filter((record) => moveRecord(draft, record, ctx)).length;
  return {
    text: moved === 0 ? null : serialize(root, draft),
    done: keyed,
    secretIds: keyed.flatMap((record) => secretNames(record).map((name) => librarySecretId(record, name, ctx.caseInsensitive))),
    moved,
    dropped: keyed.length - moved,
  };
}

function draftOf(root: Record<string, unknown>): CommonDraft {
  const active = { ...recordOrEmpty(root['mcpServers']) };
  const disabled = { ...recordOrEmpty(root[DISABLED_SERVERS_KEY]) };
  const onlyIn = { ...recordOrEmpty(root[ONLY_IN_SERVERS_KEY]) } as Record<string, string[]>;
  return { active, disabled, onlyIn, userNames: new Set([...Object.keys(active), ...Object.keys(disabled)]) };
}

// false = no se pasa: falta su clave o un común del usuario ya tiene su nombre.
function moveRecord(draft: CommonDraft, record: LibraryInstallRecord, ctx: LegacyMcpContext): boolean {
  const declaration = declarationOf(record, ctx);
  if (declaration === null) return false;
  const name = record.package.native?.type === 'mcpStdio' ? record.package.native.name : record.packageId;
  if (draft.userNames.has(name)) return false;
  const scope = mcpScopeKey(record.engine, record.accountDir);
  const holder = record.enabled ? draft.active : draft.disabled;
  const same = holder[name] !== undefined && JSON.stringify(holder[name]) === JSON.stringify(declaration);
  if (same) {
    draft.onlyIn[name] = [...(draft.onlyIn[name] ?? []), scope];
    return true;
  }
  const free = freeName(draft, name);
  holder[free] = declaration;
  draft.onlyIn[free] = [scope];
  return true;
}

// La declaración stdio con la clave en claro, o null si falta alguna clave (ese MCP ya no se cargaba).
function declarationOf(record: LibraryInstallRecord, ctx: LegacyMcpContext): Record<string, unknown> | null {
  const { native } = record.package;
  if (native?.type !== 'mcpStdio') return null;
  const launched = withPlatformLauncher(native, ctx.platform);
  if (launched.type !== 'mcpStdio') return null;
  const env: Record<string, string> = {};
  for (const name of secretNames(record)) {
    const value = ctx.lookup(librarySecretId(record, name, ctx.caseInsensitive));
    if (value === null) return null;
    env[name] = value;
  }
  return { type: 'stdio', command: launched.command, args: [...launched.args], env };
}

// Dos instalaciones del mismo MCP con claves distintas no comparten nombre: la segunda va como `<nombre>-2`.
function freeName(draft: CommonDraft, name: string): string {
  const taken = (candidate: string): boolean => draft.active[candidate] !== undefined || draft.disabled[candidate] !== undefined;
  if (!taken(name)) return name;
  let index = 2;
  while (taken(`${name}-${index}`)) index += 1;
  return `${name}-${index}`;
}

function secretNames(record: LibraryInstallRecord): readonly string[] {
  return record.package.requires.secrets ?? [];
}

function serialize(root: Record<string, unknown>, draft: CommonDraft): string {
  const next: Record<string, unknown> = { ...root, mcpServers: draft.active };
  if (Object.keys(draft.disabled).length > 0) next[DISABLED_SERVERS_KEY] = draft.disabled;
  if (Object.keys(draft.onlyIn).length > 0) next[ONLY_IN_SERVERS_KEY] = draft.onlyIn;
  return `${JSON.stringify(next, null, 2)}\n`;
}

function recordOrEmpty(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}
