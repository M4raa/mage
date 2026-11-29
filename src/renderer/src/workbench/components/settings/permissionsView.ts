import type { HookEntry, PermissionRule, SettingsOrigin } from '@shared/ipc';
import { groupRuleFamilies, parseRulePattern, type HookDraft, type PermissionDraft } from './sharedConfigModel';

// Lógica pura de «Permisos y hooks» de Ajustes: de dónde sale cada regla y cada hook, cómo se ordenan, cómo se
// filtran por fuente y qué borrador de formulario les corresponde. `HooksPermissionsSection.tsx` solo lo pinta.
//
// Las reglas y hooks de Mage (`settings-common.json`) se leen del FICHERO, no de la lectura efectiva de la
// conversación: así se ven y se editan aunque no haya ninguna abierta, y nunca salen duplicados.

// Las cuatro fuentes del CLI más las reglas `ask` fijas que Mage pasa siempre a Claude (no salen de ningún fichero).
export type RuleSource = SettingsOrigin | 'mageFixed';
export type RuleEffect = PermissionRule['effect'];

const EFFECT_ORDER: readonly RuleEffect[] = ['allow', 'ask', 'deny'];

export interface EffectGroup<R extends { readonly effect: RuleEffect }> {
  readonly effect: RuleEffect;
  readonly rules: readonly R[];
}

// Agrupa por efecto en el orden Permitir → Preguntar → Bloquear, conservando el orden de llegada dentro de cada uno.
// Los efectos sin reglas no salen.
export function effectiveRulesByEffect<R extends { readonly effect: RuleEffect }>(rules: readonly R[]): EffectGroup<R>[] {
  return EFFECT_ORDER.map((effect) => ({ effect, rules: rules.filter((rule) => rule.effect === effect) })).filter((group) => group.rules.length > 0);
}

// --- Filtro por fuente ---------------------------------------------------------------------------

export type SourceFilterId = 'mage' | 'account' | 'project';
export const SOURCE_FILTER_IDS: readonly SourceFilterId[] = ['mage', 'account', 'project'];

const FILTER_SOURCES: Readonly<Record<SourceFilterId, readonly RuleSource[]>> = {
  mage: ['mageCommon', 'mageFixed'],
  account: ['account'],
  project: ['project', 'projectLocal'],
};

export function matchesSourceFilter(source: RuleSource, filterId: SourceFilterId): boolean {
  return FILTER_SOURCES[filterId].includes(source);
}

export function ruleSourceFilter<T extends { readonly source: RuleSource }>(items: readonly T[], filterId: SourceFilterId): T[] {
  return items.filter((item) => matchesSourceFilter(item.source, filterId));
}

// Solo lo común de Mage se edita desde aquí: lo demás es de la cuenta o del proyecto, y lo fijo no cambia.
export function isEditableSource(source: RuleSource): boolean {
  return source === 'mageCommon';
}

// --- Registros -----------------------------------------------------------------------------------

export interface RuleRecord {
  readonly kind: 'rule';
  readonly id: string;
  readonly pattern: string;
  readonly effect: RuleEffect;
  readonly source: RuleSource;
  // Posición en las reglas del fichero común (las únicas editables); null en las demás.
  readonly index: number | null;
}

export interface FamilyRecord {
  readonly kind: 'family';
  readonly id: string;
  readonly prefix: string;
  readonly effect: RuleEffect;
  readonly source: RuleSource;
  readonly rules: readonly RuleRecord[];
}

export type RuleItem = RuleRecord | FamilyRecord;

export interface HookRecord {
  readonly id: string;
  readonly event: string;
  readonly matcher: string | null;
  readonly command: string;
  readonly source: SettingsOrigin;
  readonly index: number | null;
}

// Da a cada elemento un id único: lo que se repite (la misma regla dos veces en un fichero) lleva un `#n` detrás.
function uniqueIds<T>(items: readonly T[], baseId: (item: T) => string): string[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = baseId(item);
    const count = seen.get(base) ?? 0;
    seen.set(base, count + 1);
    return count === 0 ? base : `${base}#${count}`;
  });
}

// El id de una regla antes de desambiguar repeticiones: su fuente, su efecto y su patrón.
export function ruleBaseId(source: RuleSource, effect: RuleEffect, pattern: string): string {
  return `${source}|${effect}|${pattern}`;
}

export interface RuleSources {
  readonly effective: readonly PermissionRule[];
  readonly common: readonly PermissionDraft[];
  readonly fixed: readonly string[];
}

// Primero lo de Mage (lo común, que se edita, y lo fijo) y después lo de la conversación elegida.
export function buildRuleRecords({ effective, common, fixed }: RuleSources): RuleRecord[] {
  const raw = [
    ...common.map((draft, index) => ({ pattern: draft.pattern, effect: draft.effect as RuleEffect, source: 'mageCommon' as RuleSource, index: index as number | null })),
    ...fixed.map((pattern) => ({ pattern, effect: 'ask' as RuleEffect, source: 'mageFixed' as RuleSource, index: null as number | null })),
    ...effective
      .filter((rule) => rule.origin !== 'mageCommon')
      .map((rule) => ({ pattern: rule.pattern, effect: rule.effect, source: rule.origin as RuleSource, index: null as number | null })),
  ];
  const ids = uniqueIds(raw, (rule) => ruleBaseId(rule.source, rule.effect, rule.pattern));
  return raw.map((rule, position) => ({ kind: 'rule', id: ids[position] ?? '', ...rule }));
}

// Con `grouped`, las reglas casi iguales se pliegan en una familia (una fila «×N»); sin él, cada una va suelta.
export function ruleItems(records: readonly RuleRecord[], grouped: boolean): RuleItem[] {
  if (!grouped) return [...records];
  return groupRuleFamilies(records).map((entry): RuleItem => {
    if (entry.kind === 'single') return entry.rule;
    const first = entry.rules[0];
    if (first === undefined) throw new Error(`Familia de reglas sin ninguna regla: ${JSON.stringify(entry.prefix)}`);
    return { kind: 'family', id: `family|${first.source}|${first.effect}|${entry.prefix}`, prefix: entry.prefix, effect: first.effect, source: first.source, rules: entry.rules };
  });
}

export interface FamilySummary {
  readonly tools: readonly string[];
  // El último token de cada regla (sin el `:*`), sin repetir y en el orden en que salen.
  readonly variants: readonly string[];
}

export function familySummary(family: FamilyRecord): FamilySummary {
  const tools = new Set<string>();
  const variants = new Set<string>();
  for (const rule of family.rules) {
    const { tool, args } = parseRulePattern(rule.pattern);
    tools.add(tool);
    const last = (args ?? '').trim().replace(/:\*$/, '').trim().split(/\s+/).at(-1);
    if (last !== undefined && last !== '') variants.add(last);
  }
  return { tools: [...tools], variants: [...variants] };
}

export interface HookSources {
  readonly effective: readonly HookEntry[];
  readonly common: readonly HookDraft[];
}

export function buildHookRecords({ effective, common }: HookSources): HookRecord[] {
  const raw = [
    ...common.map((draft, index) => ({ ...draft, source: 'mageCommon' as SettingsOrigin, index: index as number | null })),
    ...effective
      .filter((hook) => hook.origin !== 'mageCommon')
      .map((hook) => ({ event: hook.event, matcher: hook.matcher, command: hook.command, source: hook.origin, index: null as number | null })),
  ];
  const ids = uniqueIds(raw, (hook) => `${hook.source}|${hook.event}|${hook.matcher ?? ''}|${hook.command}`);
  return raw.map((hook, position) => ({ id: ids[position] ?? '', ...hook }));
}

// --- Conversación elegida ------------------------------------------------------------------------

export interface TabLike {
  readonly id: string;
  readonly title: string;
  readonly provider: string;
}

export interface ConversationChoices {
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly selectedId: string | null;
}

// Las conversaciones de las que se pueden leer reglas efectivas: las de Claude y, aunque no lo sea, la activa (para poder
// decir que las de su proveedor se consultan en su CLI). Por defecto la elegida si sigue abierta, si no la activa y,
// si no, la primera.
export function conversationChoices(tabs: readonly TabLike[], activeTabId: string | null, chosenId: string | null): ConversationChoices {
  const options = tabs.filter((tab) => tab.provider === 'claude' || tab.id === activeTabId).map((tab) => ({ id: tab.id, label: tab.title }));
  const has = (id: string | null): id is string => id !== null && options.some((option) => option.id === id);
  if (has(chosenId)) return { options, selectedId: chosenId };
  if (has(activeTabId)) return { options, selectedId: activeTabId };
  return { options, selectedId: options[0]?.id ?? null };
}

// --- Borradores de formulario ---------------------------------------------------------------------

export interface RuleFormDraft {
  // Desde aquí solo se escriben `allow` y `deny`: es lo que admite `settings-common.json`.
  readonly effect: 'allow' | 'deny';
  readonly tool: string;
  readonly arg: string;
}

export const EMPTY_RULE_DRAFT: RuleFormDraft = { effect: 'allow', tool: 'Bash', arg: '' };

export function toRuleFormDraft(record: RuleRecord | null): RuleFormDraft {
  if (record === null) return EMPTY_RULE_DRAFT;
  const { tool, args } = parseRulePattern(record.pattern);
  return { effect: record.effect === 'deny' ? 'deny' : 'allow', tool, arg: args ?? '' };
}

export function composePattern(draft: RuleFormDraft): string {
  const tool = draft.tool.trim();
  const arg = draft.arg.trim();
  return arg === '' ? tool : `${tool}(${arg})`;
}

export type RuleDraftIssue = 'toolMissing' | 'toolInvalid' | 'argMultiline';

export function ruleDraftIssue(draft: RuleFormDraft): RuleDraftIssue | null {
  const tool = draft.tool.trim();
  if (tool === '') return 'toolMissing';
  if (/[()\s]/.test(tool)) return 'toolInvalid';
  if (/[\r\n]/.test(draft.arg)) return 'argMultiline';
  return null;
}

export type HookDraftIssue = 'eventMissing' | 'commandMissing';

export function hookDraftIssue(draft: HookDraft): HookDraftIssue | null {
  if (draft.event.trim() === '') return 'eventMissing';
  if (draft.command.trim() === '') return 'commandMissing';
  return null;
}
