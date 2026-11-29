import { isMcpSecretRef, mcpScopeKey, mcpSecretRef, type McpSecretRef } from '@shared/mcp';
import { localizedFromError, localizedWithParts, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import type { FileSnapshot } from '../os/atomicFile';
import type { SaveTextOutcome, SharedConfigService } from './sharedConfigService';
import { DISABLED_SERVERS_KEY, ONLY_IN_SERVERS_KEY, parseCommonRoot } from './mcpInventory';

// Los valores de `env` y `headers` de los MCP comunes viven en la boveda de main (`SecretStore`), no en
// `mcp-common.json`: en el fichero queda `{"$secret": "<id>"}`. TODO valor cuenta como secreto (no se
// adivina por el nombre). Aqui esta lo puro de esa costura: mover valores a la boveda, resolver las
// referencias al lanzar, saber cuales sobran tras un cambio y la migracion de lo que habia en claro.
// El esquema es tolerante: un valor en claro (de antes, o escrito a mano) se sigue leyendo.

export const MCP_COMMON_SECRET_PREFIX = 'mcp-common:';

// Lo minimo de la boveda que hace falta aqui (DI: los tests pasan un mapa en memoria).
export interface CommonSecretVault {
  readonly set: (id: string, value: string) => void;
  readonly get: (id: string) => string | null;
  readonly delete: (id: string) => void;
}

export type SecretLookup = (id: string) => string | null;

interface ValueSite {
  readonly server: string;
  readonly key: string;
}

type ValueMapper = (value: unknown, site: ValueSite) => unknown;

const VALUE_FIELDS = ['env', 'headers'] as const;
const SERVER_MAPS = ['mcpServers', DISABLED_SERVERS_KEY] as const;
const CLAUDE_TARGET_PREFIX = `${mcpScopeKey('claude')}|`;

// --- Recorrido de los valores ---------------------------------------------------------------------

// Un valor que hay que llevar a la boveda: texto no vacio (o un numero o booleano escrito a mano). Una
// cadena vacia no guarda nada y la boveda no la admite.
function isPlainValue(value: unknown): value is string | number | boolean {
  if (typeof value === 'string') return value.length > 0;
  return typeof value === 'number' || typeof value === 'boolean';
}

function mapServerValues(name: string, config: unknown, map: ValueMapper): unknown {
  if (!isRecord(config)) return config;
  const next: Record<string, unknown> = { ...config };
  for (const field of VALUE_FIELDS) {
    const values = config[field];
    if (isRecord(values)) next[field] = Object.fromEntries(Object.entries(values).map(([key, value]) => [key, map(value, { server: name, key })]));
  }
  return next;
}

// Cada valor de cada comun, activo o desactivado. El resto del fichero se conserva tal cual.
function mapCommonValues(root: Record<string, unknown>, map: ValueMapper): Record<string, unknown> {
  const next: Record<string, unknown> = { ...root };
  for (const holder of SERVER_MAPS) {
    const servers = root[holder];
    if (isRecord(servers)) next[holder] = Object.fromEntries(Object.entries(servers).map(([name, config]) => [name, mapServerValues(name, config, map)]));
  }
  return next;
}

// Quien escribe ya ha leido el fichero con `parseCommonRoot` (que lanza si no se entiende); el aviso de la
// seccion no debe tumbarla por un fichero ilegible, que ya avisa el inventario.
function collectValues(text: string | null, keep: (value: unknown) => boolean): readonly unknown[] {
  const root = inspectableRoot(text);
  if (root === null) return [];
  const found: unknown[] = [];
  mapCommonValues(root, (value) => {
    if (keep(value)) found.push(value);
    return value;
  });
  return found;
}

// Ids de la boveda a los que apunta el fichero (null = no existe).
export function commonSecretIds(text: string | null): ReadonlySet<string> {
  return new Set(collectValues(text, isMcpSecretRef).map((value) => (value as McpSecretRef).$secret));
}

export function countPlainCommonValues(text: string | null): number {
  return collectValues(text, isPlainValue).length;
}

// Lo que ya no se referencia tras un cambio (un comun o una variable quitados, un valor sustituido).
export function orphanedSecretIds(before: string | null, after: string): readonly string[] {
  const kept = commonSecretIds(after);
  return [...commonSecretIds(before)].filter((id) => !kept.has(id));
}

// Nombres de las variables o cabeceras de UN comun cuyo valor esta en la boveda (las referencias).
export function vaultValueKeys(raw: unknown): readonly string[] {
  const keys: string[] = [];
  mapServerValues('', raw, (value, site) => {
    if (isMcpSecretRef(value)) keys.push(site.key);
    return value;
  });
  return keys;
}

// --- Lo que solo informa (Ajustes) ------------------------------------------------------------------

// Para lo que solo informa: un fichero ilegible ya lo avisa el inventario con su motivo (`readMcpSources`);
// aqui cuenta como sin comunes, para no tumbar la seccion entera por un aviso.
function inspectableRoot(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    return parseCommonRoot(text);
  } catch {
    return null;
  }
}

// Un valor guardado que no se puede leer (falta en la boveda o no se descifra: copia de otro usuario, sin
// llavero…) cuenta como ausente. Es justo lo que Ajustes tiene que decir; al lanzar, ese comun se omite.
export function readSecretOrNull(vault: Pick<CommonSecretVault, 'get'>, id: string): string | null {
  try {
    return vault.get(id);
  } catch {
    return null;
  }
}

// Por comun (activo o desactivado), las variables o cabeceras cuyo valor guardado no se puede leer. Solo
// nombres: ni valores ni ids.
export function missingValueKeys(text: string | null, lookup: SecretLookup): ReadonlyMap<string, readonly string[]> {
  const missing = new Map<string, string[]>();
  const root = inspectableRoot(text);
  if (root === null) return missing;
  mapCommonValues(root, (value, site) => {
    if (isMcpSecretRef(value) && lookup(value.$secret) === null) missing.set(site.server, [...(missing.get(site.server) ?? []), site.key]);
    return value;
  });
  return missing;
}

// Comunes ACTIVOS (los que se copian a agy) con algun valor en la boveda.
export function activeCommonsWithVaultValues(text: string | null): readonly string[] {
  const servers = inspectableRoot(text)?.mcpServers;
  if (!isRecord(servers)) return [];
  return Object.entries(servers)
    .filter(([, config]) => vaultValueKeys(config).length > 0)
    .map(([name]) => name);
}

// La declaracion de un comun con cada referencia cambiada por su valor si se puede leer (si no, se queda la
// referencia). Solo para comparar en main (la vista previa de importar): nunca sale hacia el renderer.
export function withReadableSecretValues(name: string, raw: unknown, lookup: SecretLookup): unknown {
  return mapServerValues(name, raw, (value) => (isMcpSecretRef(value) ? (lookup(value.$secret) ?? value) : value));
}

// --- Guardar y resolver ---------------------------------------------------------------------------

// Lleva a la boveda cada valor en claro y deja su referencia. Si la boveda falla a mitad, borra lo que
// ya habia guardado y lanza: el fichero no se toca y no quedan secretos sueltos.
function externalize(root: Record<string, unknown>, vault: CommonSecretVault, newId: () => string): { readonly root: Record<string, unknown>; readonly created: readonly string[] } {
  const created: string[] = [];
  try {
    const next = mapCommonValues(root, (value) => {
      if (!isPlainValue(value)) return value;
      const id = `${MCP_COMMON_SECRET_PREFIX}${newId()}`;
      vault.set(id, String(value));
      created.push(id);
      return mcpSecretRef(id);
    });
    return { root: next, created };
  } catch (error) {
    return rollbackAndThrow(vault, created, error);
  }
}

// Deshace los secretos recien creados y relanza el error original. Si deshacer tambien falla, el error que
// sube lleva las DOS causas (y la original en `cause`): perder una esconderia por que quedaron secretos sueltos.
function rollbackAndThrow(vault: CommonSecretVault | null, created: readonly string[], error: unknown): never {
  try {
    forgetSecrets(vault, created);
  } catch (rollbackError) {
    const parts = { detail: localizedFromError(error), rollback: localizedFromError(rollbackError) };
    const combined = new UserFacingError(localizedWithParts('errors.config.commonVaultRollbackFailed', {}, parts));
    combined.cause = error;
    throw combined;
  }
  throw error;
}

export interface CommonWritePlan {
  readonly text: string;
  readonly created: readonly string[];
}

// El texto que se va a escribir, con sus valores ya en la boveda. Sin boveda usable (null) se escribe tal
// cual: los valores se quedan en claro, como antes, y la seccion MCP lo avisa.
export function storeCommonValues(text: string, vault: CommonSecretVault | null, newId: () => string): CommonWritePlan {
  if (vault === null) return { text, created: [] };
  const { root, created } = externalize(parseCommonRoot(text), vault, newId);
  return { text: serialize(root), created };
}

export function forgetSecrets(vault: CommonSecretVault | null, ids: readonly string[]): void {
  if (vault === null) return;
  for (const id of ids) vault.delete(id);
}

export interface CommonSaveContext {
  readonly service: Pick<SharedConfigService, 'saveMcpCommonText'>;
  readonly path: string;
  // Bytes leidos antes de preparar el plan: la base del compare-and-swap.
  readonly baseline: FileSnapshot;
  readonly vault: CommonSecretVault | null;
}

// Escribe el plan (temporal + rename, con compare-and-swap). Si no se escribe, porque el fichero cambio o
// porque falla, borra los secretos recien creados: sin fichero que los nombre, sobrarian.
export function saveCommonPlan(ctx: CommonSaveContext, plan: CommonWritePlan): SaveTextOutcome<LocalizedText> {
  try {
    const outcome = ctx.service.saveMcpCommonText(ctx.path, plan.text, ctx.baseline);
    if (outcome.status === 'stale') forgetSecrets(ctx.vault, plan.created);
    return outcome;
  } catch (error) {
    return rollbackAndThrow(ctx.vault, plan.created, error);
  }
}

// --- Borrados pendientes ----------------------------------------------------------------------------

// Ids de la boveda que dejaron de usarse y que hay que borrar. Se apuntan en el MISMO fichero y en la misma
// escritura que los deja sin uso: asi el borrado no se pierde si la boveda no se puede usar en ese momento
// (sin llavero, `secrets.json` ilegible) ni si Mage se cierra entre medias. Se borran al arrancar con boveda.
export const PENDING_SECRET_DELETES_KEY = 'magePendingSecretDeletes';

// Solo ids de los comunes: aunque alguien escriba otro id en el fichero, nunca se borra la clave de una cuenta.
function pendingDeletes(root: Record<string, unknown>): readonly string[] {
  const list = root[PENDING_SECRET_DELETES_KEY];
  if (!Array.isArray(list)) return [];
  return list.filter((id): id is string => typeof id === 'string' && id.startsWith(MCP_COMMON_SECRET_PREFIX));
}

// El texto que se va a escribir con `ids` añadidos a los pendientes (sin repetir).
export function withPendingDeletes(text: string, ids: readonly string[]): string {
  if (ids.length === 0) return text;
  const root = parseCommonRoot(text);
  return serialize({ ...root, [PENDING_SECRET_DELETES_KEY]: [...new Set([...pendingDeletes(root), ...ids])] });
}

// Al arrancar con boveda: borra los pendientes que nada referencia. Si falla, lanza ANTES de crear ningun
// secreto ni tocar el fichero, y el siguiente arranque lo reintenta.
function forgetPendingDeletes(text: string, vault: CommonSecretVault | null): void {
  if (vault === null) return;
  const referenced = commonSecretIds(text);
  forgetSecrets(vault, pendingDeletes(parseCommonRoot(text)).filter((id) => !referenced.has(id)));
}

function withoutPendingDeletes(root: Record<string, unknown>): Record<string, unknown> {
  const { [PENDING_SECRET_DELETES_KEY]: _pending, ...rest } = root;
  return rest;
}

// La declaracion de un comun con cada referencia cambiada por su valor, justo al lanzar. Si falta en la
// boveda lanza con el servidor y el NOMBRE de la variable o cabecera: nunca con un valor ni con el id.
export function resolveCommonSecretRefs(name: string, raw: unknown, lookup: SecretLookup): unknown {
  return mapServerValues(name, raw, (value, site) => (isMcpSecretRef(value) ? lookupOrThrow(value.$secret, site, lookup) : value));
}

function lookupOrThrow(id: string, site: ValueSite, lookup: SecretLookup): string {
  const value = lookup(id);
  if (value === null) throw new Error(`El valor de «${site.key}» del común "${site.server}" no está en la bóveda: vuelve a escribirlo en Ajustes`);
  return value;
}

// --- Migracion (al arrancar) ----------------------------------------------------------------------

// El dialogo antiguo de «Solo en…» ofrecia las cuentas de Codex bajo Claude y guardaba `claude|<carpeta>`,
// que no cargaba nada. Se corrige al destino de Codex de esa cuenta (el de `mcpTargetFor`); una carpeta que
// no es de ninguna cuenta de Codex conocida se deja como esta.
function fixCodexTargets(root: Record<string, unknown>, codexDirs: ReadonlySet<string>): Record<string, unknown> {
  const onlyIn = root[ONLY_IN_SERVERS_KEY];
  if (!isRecord(onlyIn)) return root;
  const fixed = Object.fromEntries(Object.entries(onlyIn).map(([name, scope]) => [name, Array.isArray(scope) ? [...new Set(scope.map((key) => codexTargetOf(key, codexDirs)))] : scope]));
  return { ...root, [ONLY_IN_SERVERS_KEY]: fixed };
}

function codexTargetOf(key: unknown, codexDirs: ReadonlySet<string>): unknown {
  if (typeof key !== 'string' || !key.startsWith(CLAUDE_TARGET_PREFIX)) return key;
  const dir = key.slice(CLAUDE_TARGET_PREFIX.length);
  return codexDirs.has(dir) ? mcpScopeKey('codex', dir) : key;
}

export interface CommonMigrationContext {
  // null = la boveda no se puede usar en este proceso: los valores se quedan donde estan.
  readonly vault: CommonSecretVault | null;
  readonly newId: () => string;
  readonly codexAccountDirs: readonly string[];
}

export interface CommonMigration {
  // Texto nuevo, o null si no hay nada que cambiar (idempotente).
  readonly text: string | null;
  readonly created: readonly string[];
  // Valores que siguen en claro tras migrar (solo sin boveda).
  readonly plainLeft: number;
}

// Con boveda, la lista de borrados pendientes se quita: `migrateMcpCommonFile` ya los ha borrado.
export function migrateMcpCommonText(text: string, ctx: CommonMigrationContext): CommonMigration {
  const root = parseCommonRoot(text);
  const fixed = fixCodexTargets(root, new Set(ctx.codexAccountDirs));
  const { root: next, created } = ctx.vault === null ? { root: fixed, created: [] } : externalize(withoutPendingDeletes(fixed), ctx.vault, ctx.newId);
  const changed = JSON.stringify(next) !== JSON.stringify(root);
  const nextText = changed ? serialize(next) : null;
  return { text: nextText, created, plainLeft: countPlainCommonValues(nextText ?? text) };
}

export interface CommonFileMigrationDeps extends CommonMigrationContext {
  readonly path: string;
  readonly service: Pick<SharedConfigService, 'readBaseline' | 'saveMcpCommonText'>;
  readonly log: (level: 'info' | 'warn', message: string, data: Readonly<Record<string, number>>) => void;
}

// La migracion sobre el fichero: primero los borrados pendientes; despues los secretos se guardan ANTES de
// reescribirlo (`saveCommonPlan`). Si el fichero cambio entre medias o no se puede escribir, se queda como
// estaba y el siguiente arranque lo vuelve a intentar (borrar otra vez un id que ya no esta no hace nada).
export function migrateMcpCommonFile(deps: CommonFileMigrationDeps): void {
  const baseline: FileSnapshot = deps.service.readBaseline(deps.path);
  if (baseline === null) return;
  forgetPendingDeletes(baseline, deps.vault);
  const plan = migrateMcpCommonText(baseline, deps);
  if (plan.plainLeft > 0) deps.log('warn', 'Valores de MCP comunes en claro: la bóveda del sistema no está disponible', { count: plan.plainLeft });
  if (plan.text === null) return;
  const outcome = saveCommonPlan({ service: deps.service, path: deps.path, baseline, vault: deps.vault }, { text: plan.text, created: plan.created });
  if (outcome.status === 'stale') {
    deps.log('warn', 'mcp-common.json cambió mientras se migraba: se reintenta en el próximo arranque', { count: plan.created.length });
    return;
  }
  deps.log('info', 'Valores de los MCP comunes movidos a la bóveda', { count: plan.created.length });
}

function serialize(root: Record<string, unknown>): string {
  return `${JSON.stringify(root, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
