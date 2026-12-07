import { AGY_MCP_ANY_TOOL } from '@shared/agyRules';
import { renderLocalized } from '@shared/i18n/localizedText';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { agyRuleDraftIssue, agyRuleItems, saveAgyRule, savedAgyRule, type AgyRuleDraft, type AgyRuleItem } from './agyRulesModel';
import { RecordList, type RecordFormContext, type RecordListSpec, type RecordRowView } from './RecordList';
import { FormField, SegmentedField, SettingsGroup, TextField, type SegmentedOption } from './SettingsKit';

// Las reglas de agy en Ajustes › Hooks y permisos (grupo «Gemini (agy)»), junto a las reglas de Claude y con la misma lista (ver, editar, quitar y
// añadir). Son de Mage y comunes a todas las cuentas de agy: los guarda «Siempre» en un permiso y los aplica Mage a cada
// petición de agy (agy por ACP no aplica las reglas del settings.json de su carpeta). Un comando casa solo con la línea
// exacta; una regla MCP es `mcp(<servidor>/<herramienta>)`; una de carpeta, `edit(<carpeta>)` (editar dentro de ella).

const EMPTY_DRAFT: AgyRuleDraft = { rule: '', verdict: 'allow' };

function ruleRow(t: Translate, item: AgyRuleItem): RecordRowView {
  const data = { 'data-agy-rule': item.rule, 'data-agy-rule-verdict': item.verdict } as const;
  const dot = item.verdict === 'allow' ? 'ok' : 'err';
  if (item.folder !== null) return { title: item.folder, mono: true, sub: t('settings.permissions.always.kindEditFolder'), dot, data };
  if (item.mcp === null) return { title: item.rule, mono: true, sub: t('settings.permissions.agy.kindCommand'), dot, data };
  const tool = item.mcp.tool === AGY_MCP_ANY_TOOL ? t('settings.agyCommands.mcp.allTools', { server: item.mcp.server }) : `${item.mcp.server}/${item.mcp.tool}`;
  return { title: tool, mono: true, sub: t('settings.permissions.agy.kindMcp'), dot, data };
}

function AgyRuleForm({ draft, setDraft }: Pick<RecordFormContext<AgyRuleItem, AgyRuleDraft>, 'draft' | 'setDraft'>): React.JSX.Element {
  const t = useT();
  const verdicts: SegmentedOption<AgyRuleDraft['verdict']>[] = [
    { value: 'allow', label: t('settings.agyCommands.allow') },
    { value: 'deny', label: t('settings.agyCommands.deny') },
  ];
  return (
    <>
      <FormField labelKey="settings.permissions.field.effect">
        <SegmentedField value={draft.verdict} options={verdicts} onChange={(verdict) => setDraft({ ...draft, verdict })} ariaLabel={t('settings.permissions.field.effectAria')} />
      </FormField>
      <FormField labelKey="settings.permissions.agy.field.rule" hint={t('settings.permissions.agy.field.ruleHint', { any: AGY_MCP_ANY_TOOL })}>
        <TextField value={draft.rule} onChange={(rule) => setDraft({ ...draft, rule })} ariaLabel={t('settings.agyCommands.commandAria')} placeholder={t('settings.agyCommands.commandPlaceholder')} mono />
      </FormField>
    </>
  );
}

function agyRuleListSpec(t: Translate, items: readonly AgyRuleItem[], setVerdict: (rule: string, verdict: AgyRuleDraft['verdict'] | null) => void): RecordListSpec<AgyRuleItem, AgyRuleDraft> {
  const groupLabel = (verdict: AgyRuleDraft['verdict']): string => (verdict === 'allow' ? t('settings.agyCommands.allowed') : t('settings.agyCommands.denied'));
  return {
    listKey: 'agy-rules',
    items,
    idOf: (item) => item.id,
    row: (item) => ruleRow(t, item),
    groupOf: (item) => groupLabel(item.verdict),
    groupOrder: [groupLabel('allow'), groupLabel('deny')],
    searchable: true,
    searchPlaceholder: t('settings.permissions.rules.search'),
    toDraft: (item) => (item === null ? EMPTY_DRAFT : { rule: item.rule, verdict: item.verdict }),
    renderForm: (context) => <AgyRuleForm draft={context.draft} setDraft={context.setDraft} />,
    validate: (draft) => {
      const issue = agyRuleDraftIssue(draft.rule);
      return issue === null ? null : renderLocalized(t, issue);
    },
    save: (item, draft) => {
      saveAgyRule(setVerdict, item, draft);
      return `${draft.verdict}:${savedAgyRule(draft.rule)}`;
    },
    create: (draft) => {
      saveAgyRule(setVerdict, null, draft);
      return `${draft.verdict}:${savedAgyRule(draft.rule)}`;
    },
    remove: (item) => setVerdict(item.rule, null),
    removeLabel: t('settings.permissions.rules.remove'),
    removeText: (item) => t('settings.permissions.rules.removeText', { pattern: item.rule }),
    addLabel: t('settings.permissions.rules.add'),
    createLabel: t('settings.permissions.rules.create'),
    empty: { title: t('settings.permissions.agy.emptyTitle'), text: t('settings.permissions.agy.emptyText') },
    state: 'ready',
  };
}

export function AgyRulesGroup(): React.JSX.Element {
  const t = useT();
  const rules = useWorkbenchStore((s) => s.settings.agyCommandRules);
  const setVerdict = useWorkbenchStore((s) => s.setAgyCommandVerdict);
  return (
    <SettingsGroup labelKey="settings.permissions.agy.title" note={t('settings.permissions.agy.note')}>
      <div data-provider-group="rules:agy" className="pt-[8px]">
        <RecordList spec={agyRuleListSpec(t, agyRuleItems(rules), setVerdict)} />
      </div>
    </SettingsGroup>
  );
}
