// Modelo PURO (sin React, sin IPC) del contenido de settings-common.json (los servidores MCP tienen el
// suyo en `@shared/mcp`, P-028: su texto ya no llega al renderer).
// Existe para que la UI por bloques (hooks y reglas de permisos) no tenga que
// manipular JSON a mano en medio de un componente: aqui se entra desde el TEXTO crudo que devuelve
// `loadSharedConfig` y se sale con el TEXTO crudo que espera `saveSharedConfig`.
//
// El fichero en disco sigue siendo el MISMO JSON que lee el CLI: lo que cambia es como se edita. Por
// eso todo serializador parte del texto actual y solo SUSTITUYE su clave, preservando cualquier otra.

import { t } from '../../../i18n/uiLanguage';

// --- Hooks y permisos (settings-common.json) ----------------------------------------------------

export interface HookDraft {
  readonly event: string;
  // null = sin `matcher` (el hook aplica a todo el evento), que NO es lo mismo que la cadena vacia.
  readonly matcher: string | null;
  readonly command: string;
}

export type PermissionEffect = 'allow' | 'deny';

export interface PermissionDraft {
  readonly effect: PermissionEffect;
  readonly pattern: string;
}

export interface CommonSettingsParse {
  readonly hooks: readonly HookDraft[];
  readonly permissions: readonly PermissionDraft[];
  readonly error: string | null;
}

// Aplana `{evento: [{matcher, hooks: [{command}]}]}` a una fila por comando, que es la unidad que el
// usuario reconoce ("este comando corre en este evento") y la que ya enseña la vista de union.
export function parseCommonSettings(text: string): CommonSettingsParse {
  const root = parseJsonObject(text);
  if (root.value === null) return { hooks: [], permissions: [], error: root.error };
  return {
    hooks: flattenHooks(root.value.hooks),
    permissions: flattenPermissions(root.value.permissions),
    error: null,
  };
}

function flattenHooks(raw: unknown): readonly HookDraft[] {
  if (!isRecord(raw)) return [];
  const drafts: HookDraft[] = [];
  for (const [event, groups] of Object.entries(raw)) {
    if (!Array.isArray(groups)) continue;
    for (const group of groups) {
      if (!isRecord(group) || !Array.isArray(group.hooks)) continue;
      const matcher = typeof group.matcher === 'string' ? group.matcher : null;
      for (const hook of group.hooks) {
        if (isRecord(hook) && typeof hook.command === 'string') drafts.push({ event, matcher, command: hook.command });
      }
    }
  }
  return drafts;
}

function flattenPermissions(raw: unknown): readonly PermissionDraft[] {
  if (!isRecord(raw)) return [];
  const drafts: PermissionDraft[] = [];
  // `deny` primero: es el que manda en el CLI, mismo orden que ya usa la vista de ajustes efectivos.
  for (const effect of ['deny', 'allow'] as const) {
    const list = raw[effect];
    if (!Array.isArray(list)) continue;
    for (const pattern of list) if (typeof pattern === 'string') drafts.push({ effect, pattern });
  }
  return drafts;
}

// Reagrupa los hooks planos a la forma del CLI: un grupo por (evento, matcher), preservando el orden
// de aparicion. Si no queda ninguno se BORRA la clave (dejar `"hooks": {}` es ruido en el fichero).
export function serializeCommonSettings(
  text: string,
  hooks: readonly HookDraft[],
  permissions: readonly PermissionDraft[],
): string {
  const root = requireJsonObject(text, 'settings-common.json');
  const next: Record<string, unknown> = { ...root };
  const grouped = groupHooks(hooks);
  if (Object.keys(grouped).length > 0) next.hooks = grouped;
  else delete next.hooks;

  const rules = groupPermissions(permissions);
  if (rules !== null) next.permissions = rules;
  else delete next.permissions;
  return stringify(next);
}

interface HookGroup {
  matcher?: string;
  readonly hooks: { readonly type: 'command'; readonly command: string }[];
}

function groupHooks(hooks: readonly HookDraft[]): Record<string, unknown> {
  // Indice (evento -> matcher -> grupo): O(n) en vez de re-escanear lo ya escrito por cada hook.
  const byEvent = new Map<string, Map<string, HookGroup>>();
  for (const hook of hooks) {
    if (hook.command.trim().length === 0 || hook.event.trim().length === 0) continue;
    const groups = byEvent.get(hook.event) ?? new Map<string, HookGroup>();
    byEvent.set(hook.event, groups);
    const key = hook.matcher ?? '';
    const group = groups.get(key) ?? (hook.matcher === null ? { hooks: [] } : { matcher: hook.matcher, hooks: [] });
    groups.set(key, group);
    group.hooks.push({ type: 'command', command: hook.command });
  }
  return Object.fromEntries([...byEvent].map(([event, groups]) => [event, [...groups.values()]]));
}

function groupPermissions(permissions: readonly PermissionDraft[]): Record<string, string[]> | null {
  const result: Record<string, string[]> = {};
  for (const effect of ['allow', 'deny'] as const) {
    const patterns = permissions.filter((rule) => rule.effect === effect && rule.pattern.trim().length > 0);
    if (patterns.length > 0) result[effect] = patterns.map((rule) => rule.pattern);
  }
  return Object.keys(result).length > 0 ? result : null;
}

// Cambia la fila `index` de una lista por `replacement`, o la quita si es null. Falla si la fila ya no es la que se abrió
// (`matches` la reconoce): el fichero cambió por fuera y la lista aún no lo ha releído.
export function replaceRow<T>(rows: readonly T[], index: number, matches: (row: T) => boolean, replacement: T | null): T[] {
  const row = rows[index];
  if (row === undefined || !matches(row)) throw new Error(t('settings.permissions.rowChanged'));
  return replacement === null ? rows.filter((_, position) => position !== index) : rows.map((candidate, position) => (position === index ? replacement : candidate));
}

// --- Familias de reglas ---------------------------------------------------------------------------

export interface RuleLike {
  readonly pattern: string;
  readonly effect: string;
  readonly source: string;
}

export type RuleEntry<R extends RuleLike> =
  | { readonly kind: 'single'; readonly rule: R }
  | { readonly kind: 'family'; readonly prefix: string; readonly rules: readonly R[] };

// Cuántas reglas casi iguales hacen falta para plegarlas en una fila «×N».
const MIN_FAMILY_SIZE = 3;
// Para agrupar, Bash y PowerShell cuentan como la misma herramienta: la misma orden suele permitirse en las dos.
const SHELL_TOOLS: ReadonlySet<string> = new Set(['Bash', 'PowerShell']);
const ALL_ARGUMENTS_SUFFIX = ':*';

// `Bash(git status:*)` → herramienta `Bash` y argumentos `git status:*`; `Artifact` → sin argumentos. Un patrón que no
// encaja (corchetes sin cerrar) se toma entero como herramienta: no se reinterpreta.
export function parseRulePattern(pattern: string): { readonly tool: string; readonly args: string | null } {
  const match = /^([^()\s]+)\(([\s\S]*)\)$/.exec(pattern);
  if (match === null) return { tool: pattern, args: null };
  return { tool: match[1] ?? pattern, args: match[2] ?? '' };
}

interface FamilyKey {
  readonly key: string;
  readonly prefix: string;
}

// La familia de una regla: lo que comparten las que solo difieren en el último token de los argumentos y en el
// sufijo `:*`. Sin argumentos, o con un solo token (nada en común), no tiene familia.
function familyKeyOf(rule: RuleLike): FamilyKey | null {
  const { tool, args } = parseRulePattern(rule.pattern);
  if (args === null) return null;
  const tokens = args.trim().replace(/:\*$/, '').trim().split(/\s+/);
  const prefix = tokens.slice(0, -1).join(' ');
  if (prefix === '') return null;
  const toolKey = SHELL_TOOLS.has(tool) ? 'shell' : tool;
  return { key: JSON.stringify([toolKey, rule.source, rule.effect, prefix]), prefix };
}

// Pliega las reglas casi iguales (misma fuente y mismo efecto) en una familia, desde `MIN_FAMILY_SIZE`. La familia
// ocupa el sitio de su primera regla; el resto conserva su orden. Una pasada para contar y otra para emitir: O(n).
export function groupRuleFamilies<R extends RuleLike>(rules: readonly R[]): RuleEntry<R>[] {
  const members = new Map<string, R[]>();
  const keys = rules.map(familyKeyOf);
  rules.forEach((rule, index) => {
    const key = keys[index]?.key;
    if (key === undefined) return;
    const bucket = members.get(key);
    if (bucket === undefined) members.set(key, [rule]);
    else bucket.push(rule);
  });
  const emitted = new Set<string>();
  const entries: RuleEntry<R>[] = [];
  rules.forEach((rule, index) => {
    const family = keys[index];
    const bucket = family === null || family === undefined ? undefined : members.get(family.key);
    if (family === null || family === undefined || bucket === undefined || bucket.length < MIN_FAMILY_SIZE) {
      entries.push({ kind: 'single', rule });
      return;
    }
    if (emitted.has(family.key)) return;
    emitted.add(family.key);
    entries.push({ kind: 'family', prefix: family.prefix, rules: bucket });
  });
  return entries;
}

// --- Utilidades comunes -------------------------------------------------------------------------

interface JsonObjectParse {
  readonly value: Record<string, unknown> | null;
  readonly error: string | null;
}

function parseJsonObject(text: string): JsonObjectParse {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    return { value: null, error: t('settings.sharedConfig.invalidJson', { detail: error instanceof Error ? error.message : String(error) }) };
  }
  if (!isRecord(parsed)) return { value: null, error: t('settings.sharedConfig.notAnObject', { type: describeType(parsed) }) };
  return { value: parsed, error: null };
}

function requireJsonObject(text: string, label: string): Record<string, unknown> {
  const { value, error } = parseJsonObject(text);
  if (value === null) throw new Error(t('settings.sharedConfig.cannotEdit', { file: label, reason: error ?? t('settings.sharedConfig.unknownContent') }));
  return value;
}

function stringify(value: Record<string, unknown>): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// Tipo tecnico (`array` o el de `typeof`); el articulo lo pone el mensaje del catalogo.
function describeType(value: unknown): string {
  return Array.isArray(value) ? 'array' : typeof value;
}
