import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import {
  composePattern,
  effectiveRulesByEffect,
  ruleBaseId,
  familySummary,
  isEditableSource,
  matchesSourceFilter,
  ruleDraftIssue,
  SOURCE_FILTER_IDS,
  toRuleFormDraft,
  type FamilyRecord,
  type RuleDraftIssue,
  type RuleEffect,
  type RuleFormDraft,
  type RuleItem,
  type RuleRecord,
  type RuleSource,
} from './permissionsView';
import type { RecordFilter } from './recordListModel';
import type { RecordDot, RecordFormContext, RecordListSpec, RecordListState, RecordRowView } from './RecordList';
import { parseRulePattern, replaceRow } from './sharedConfigModel';
import { AREA_CLASS, FormField, SegmentedField, TextField, type SegmentedOption } from './SettingsKit';
import { writeCommonSettings } from './useCommonSettings';

// La lista «Reglas» de Permisos y hooks: las reglas efectivas de la conversación elegida, las `ask` fijas de Mage y las
// comunes de Mage (las únicas que se editan, con Guardar/Cancelar), agrupadas por efecto.

export const SOURCE_LABEL = {
  account: 'settings.hooks.origin.account',
  project: 'settings.hooks.origin.project',
  projectLocal: 'settings.hooks.origin.projectLocal',
  mageCommon: 'settings.hooks.origin.mageCommon',
  mageFixed: 'settings.permissions.source.mageFixed',
} as const satisfies Readonly<Record<RuleSource, MessageKey>>;

// El fichero de cada fuente, para decir dónde se edita lo que aquí solo se consulta.
export const SOURCE_FILE: Readonly<Record<Exclude<RuleSource, 'mageFixed'>, string>> = {
  account: 'settings.json',
  project: '.claude/settings.json',
  projectLocal: '.claude/settings.local.json',
  mageCommon: 'settings-common.json',
};

const EFFECT_LABEL = {
  allow: 'settings.permissions.effect.allow',
  ask: 'settings.permissions.effect.ask',
  deny: 'settings.permissions.effect.deny',
} as const satisfies Readonly<Record<RuleEffect, MessageKey>>;
const EFFECT_DOT = { allow: 'ok', ask: 'warn', deny: 'err' } as const satisfies Readonly<Record<RuleEffect, RecordDot>>;
const ISSUE_LABEL = {
  toolMissing: 'settings.permissions.issue.toolMissing',
  toolInvalid: 'settings.permissions.issue.toolInvalid',
  argMultiline: 'settings.permissions.issue.argMultiline',
} as const satisfies Readonly<Record<RuleDraftIssue, MessageKey>>;
const FILTER_LABEL = {
  mage: 'settings.permissions.filter.mage',
  account: 'settings.permissions.filter.account',
  project: 'settings.permissions.filter.project',
} as const satisfies Readonly<Record<(typeof SOURCE_FILTER_IDS)[number], MessageKey>>;
// Sugerencias del campo «Herramienta»; no es una lista cerrada (un MCP trae las suyas).
const TOOL_SUGGESTIONS: readonly string[] = ['Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'WebFetch', 'WebSearch', 'Artifact'];
const TOOL_LIST_ID = 'permission-rule-tools';
const VALUE_CLASS = 'break-all font-mono text-[12px] text-mg-body';

export function sourceFilters<T extends { readonly source: RuleSource }>(t: Translate): RecordFilter<T>[] {
  return SOURCE_FILTER_IDS.map((id) => ({ id, label: t(FILTER_LABEL[id]), test: (item) => matchesSourceFilter(item.source, id) }));
}

function ruleRow(t: Translate, item: RuleItem): RecordRowView {
  const side = t(SOURCE_LABEL[item.source]);
  const data = { 'data-rule-row': item.kind, 'data-rule-effect': item.effect, 'data-rule-source': item.source, 'data-rule-pattern': item.kind === 'rule' ? item.pattern : item.prefix } as const;
  if (item.kind === 'family') {
    const summary = familySummary(item);
    const lead = <span className="shrink-0 rounded-[5px] border border-mg-border-ctrl px-[6px] py-[1px] font-mono text-[10.5px] text-mg-body2">×{item.rules.length}</span>;
    return { title: item.prefix, mono: true, lead, sub: `${summary.tools.join(', ')} · ${summary.variants.join(', ')}`, side, data };
  }
  const { tool, args } = parseRulePattern(item.pattern);
  return { title: args ?? tool, mono: true, sub: args === null ? t('settings.permissions.anyUse') : tool, dot: EFFECT_DOT[item.effect], side, data };
}

// Por qué una regla no se edita desde aquí (null si sí).
function lockText(t: Translate, item: RuleItem): string | null {
  if (isEditableSource(item.source)) return null;
  if (item.source === 'mageFixed') return t('settings.permissions.lock.fixed');
  return t('settings.permissions.lock.file', { source: t(SOURCE_LABEL[item.source]), file: SOURCE_FILE[item.source] });
}

function ReadOnlyRule({ rule }: { readonly rule: RuleRecord }): React.JSX.Element {
  const t = useT();
  const { tool, args } = parseRulePattern(rule.pattern);
  return (
    <>
      <FormField labelKey="settings.permissions.field.effect"><div className="text-[12px] text-mg-body">{t(EFFECT_LABEL[rule.effect])}</div></FormField>
      <FormField labelKey="settings.permissions.field.tool"><div className={VALUE_CLASS}>{tool}</div></FormField>
      <FormField labelKey="settings.permissions.field.pattern"><div className={VALUE_CLASS}>{args ?? t('settings.permissions.anyUse')}</div></FormField>
    </>
  );
}

function FamilyMembers({ family }: { readonly family: FamilyRecord }): React.JSX.Element {
  const t = useT();
  return (
    <FormField label={t('settings.permissions.familyMembers', { count: family.rules.length })}>
      <ul data-rule-family-members={family.rules.length} className="flex flex-col gap-[3px] rounded-mg-ctl border border-mg-border-subtle bg-mg-code p-[8px]">
        {family.rules.map((rule) => (
          <li key={rule.id} className={VALUE_CLASS}>{rule.pattern}</li>
        ))}
      </ul>
    </FormField>
  );
}

function RuleFields({ draft, setDraft }: Pick<RecordFormContext<RuleItem, RuleFormDraft>, 'draft' | 'setDraft'>): React.JSX.Element {
  const t = useT();
  const effects: SegmentedOption<RuleFormDraft['effect']>[] = [
    { value: 'allow', label: t('settings.permissions.option.allow') },
    { value: 'deny', label: t('settings.permissions.option.deny') },
  ];
  return (
    <>
      <FormField labelKey="settings.permissions.field.effect">
        <SegmentedField value={draft.effect} options={effects} onChange={(effect) => setDraft({ ...draft, effect })} ariaLabel={t('settings.permissions.field.effectAria')} />
      </FormField>
      <FormField labelKey="settings.permissions.field.tool">
        <input
          list={TOOL_LIST_ID}
          value={draft.tool}
          onChange={(e) => setDraft({ ...draft, tool: e.target.value })}
          aria-label={t('settings.permissions.field.toolAria')}
          className={AREA_CLASS}
        />
        <datalist id={TOOL_LIST_ID}>{TOOL_SUGGESTIONS.map((tool) => <option key={tool} value={tool} />)}</datalist>
      </FormField>
      <FormField labelKey="settings.permissions.field.pattern" hint={t('settings.permissions.field.patternHint')}>
        <TextField value={draft.arg} onChange={(arg) => setDraft({ ...draft, arg })} ariaLabel={t('settings.permissions.field.patternAria')} placeholder="git status, pnpm test:*, ~/.ssh/**" mono />
      </FormField>
    </>
  );
}

function RuleForm({ item, draft, setDraft }: RecordFormContext<RuleItem, RuleFormDraft>): React.JSX.Element {
  if (item?.kind === 'family') return <FamilyMembers family={item} />;
  if (item !== null && !isEditableSource(item.source)) return <ReadOnlyRule rule={item} />;
  return <RuleFields draft={draft} setDraft={setDraft} />;
}

// Lo que se escribe en el fichero común al guardar, quitar o crear. Cada una relee el fichero y lo reescribe entero.
export const ruleWrites = {
  save: (record: RuleRecord, draft: RuleFormDraft): Promise<void> =>
    writeCommonSettings((current) => ({
      hooks: current.hooks,
      permissions: replaceRow(current.permissions, record.index ?? -1, (row) => row.pattern === record.pattern && row.effect === record.effect, { effect: draft.effect, pattern: composePattern(draft) }),
    })),
  create: (draft: RuleFormDraft): Promise<void> =>
    writeCommonSettings((current) => ({ hooks: current.hooks, permissions: [...current.permissions, { effect: draft.effect, pattern: composePattern(draft) }] })),
  remove: (item: RuleItem): Promise<void> => {
    const records = item.kind === 'family' ? item.rules : [item];
    const indexes = new Set(records.map((record) => record.index));
    return writeCommonSettings((current) => {
      // `replaceRow` solo comprueba aquí que cada regla sigue donde estaba; lo que se quita lo decide `indexes`.
      records.forEach((record) => replaceRow(current.permissions, record.index ?? -1, (row) => row.pattern === record.pattern && row.effect === record.effect, null));
      return { hooks: current.hooks, permissions: current.permissions.filter((_, position) => !indexes.has(position)) };
    });
  },
};

export interface RulesDeps {
  readonly t: Translate;
  readonly items: readonly RuleItem[];
  readonly state: RecordListState;
  readonly head: React.ReactNode;
  readonly onRetry: () => void;
}

export function ruleListSpec(deps: RulesDeps): RecordListSpec<RuleItem, RuleFormDraft> {
  const { t } = deps;
  const byEffect = effectiveRulesByEffect(deps.items);
  return {
    listKey: 'permission-rules',
    items: byEffect.flatMap((group) => group.rules),
    idOf: (item) => item.id,
    row: (item) => ruleRow(t, item),
    groupOf: (item) => t(EFFECT_LABEL[item.effect]),
    groupOrder: byEffect.map((group) => t(EFFECT_LABEL[group.effect])),
    filters: sourceFilters<RuleItem>(t),
    searchable: true,
    searchPlaceholder: t('settings.permissions.rules.search'),
    head: deps.head,
    readOnly: (item) => lockText(t, item),
    toDraft: (item) => toRuleFormDraft(item?.kind === 'rule' ? item : null),
    renderForm: (context) => <RuleForm {...context} />,
    validate: (draft) => {
      const issue = ruleDraftIssue(draft);
      return issue === null ? null : t(ISSUE_LABEL[issue]);
    },
    canSave: (item) => item.kind === 'rule',
    save: (item, draft) => (item.kind === 'rule' ? ruleWrites.save(item, draft) : undefined),
    create: async (draft) => {
      await ruleWrites.create(draft);
      return ruleBaseId('mageCommon', draft.effect, composePattern(draft));
    },
    remove: ruleWrites.remove,
    removeLabel: t('settings.permissions.rules.remove'),
    removeText: (item) =>
      item.kind === 'family' ? t('settings.permissions.rules.removeFamilyText', { count: item.rules.length, prefix: item.prefix }) : t('settings.permissions.rules.removeText', { pattern: item.pattern }),
    addLabel: t('settings.permissions.rules.add'),
    createLabel: t('settings.permissions.rules.create'),
    empty: { title: t('settings.permissions.rules.emptyTitle'), text: t('settings.permissions.rules.emptyText') },
    state: deps.state,
    onRetry: deps.onRetry,
  };
}
