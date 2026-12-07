import { renderLocalized } from '@shared/i18n/localizedText';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { codexRuleDraftIssue, codexRuleGroups, codexRuleItems, saveCodexRule, type CodexRuleDraft, type CodexRuleGroup, type CodexRuleItem, type SetCodexVerdict } from './codexRulesModel';
import { RecordList, type RecordFormContext, type RecordListSpec, type RecordRowView } from './RecordList';
import { FormField, SegmentedField, SettingsGroup, TextField, type SegmentedOption } from './SettingsKit';

// Las reglas de «Siempre» de Codex en Ajustes › Hooks y permisos, junto a las de Claude y Gemini y con la misma lista (ver,
// editar, quitar y añadir). Son de Mage y de cada CUENTA de Codex (Codex app-server no tiene «permitir siempre»): las
// guarda «Siempre» en una tarjeta y el adapter las aplica a cada petición. Un comando casa solo con la línea exacta; una
// regla de carpeta, `edit(<carpeta>)`, deja editar ficheros dentro de ella.

function ruleRow(t: Translate, item: CodexRuleItem): RecordRowView {
  const data = { 'data-codex-rule': item.rule, 'data-codex-rule-verdict': item.verdict, 'data-codex-rule-account': item.accountDir } as const;
  const verdict = item.verdict === 'allow' ? t('settings.agyCommands.allowed') : t('settings.agyCommands.denied');
  const kind = item.folder === null ? t('settings.permissions.agy.kindCommand') : t('settings.permissions.always.kindEditFolder');
  return { title: item.folder ?? item.rule, mono: true, sub: `${kind} · ${verdict}`, dot: item.verdict === 'allow' ? 'ok' : 'err', data };
}

function CodexRuleForm({ draft, setDraft, accounts }: Pick<RecordFormContext<CodexRuleItem, CodexRuleDraft>, 'draft' | 'setDraft'> & { readonly accounts: readonly CodexRuleGroup[] }): React.JSX.Element {
  const t = useT();
  const verdicts: SegmentedOption<CodexRuleDraft['verdict']>[] = [
    { value: 'allow', label: t('settings.agyCommands.allow') },
    { value: 'deny', label: t('settings.agyCommands.deny') },
  ];
  const accountOptions: SegmentedOption<string>[] = accounts.map((group) => ({ value: group.accountDir, label: group.label }));
  return (
    <>
      {accountOptions.length > 1 && (
        <FormField labelKey="settings.permissions.codex.field.account">
          <SegmentedField value={draft.accountDir} options={accountOptions} onChange={(accountDir) => setDraft({ ...draft, accountDir })} ariaLabel={t('settings.permissions.codex.field.account')} />
        </FormField>
      )}
      <FormField labelKey="settings.permissions.field.effect">
        <SegmentedField value={draft.verdict} options={verdicts} onChange={(verdict) => setDraft({ ...draft, verdict })} ariaLabel={t('settings.permissions.field.effectAria')} />
      </FormField>
      <FormField labelKey="settings.permissions.agy.field.rule" hint={t('settings.permissions.codex.field.ruleHint')}>
        <TextField value={draft.rule} onChange={(rule) => setDraft({ ...draft, rule })} ariaLabel={t('settings.agyCommands.commandAria')} placeholder={t('settings.agyCommands.commandPlaceholder')} mono />
      </FormField>
    </>
  );
}

function codexRuleListSpec(t: Translate, groups: readonly CodexRuleGroup[], setVerdict: SetCodexVerdict): RecordListSpec<CodexRuleItem, CodexRuleDraft> {
  const firstAccount = groups[0]?.accountDir ?? '';
  return {
    listKey: 'codex-rules',
    items: codexRuleItems(groups),
    idOf: (item) => item.id,
    row: (item) => ruleRow(t, item),
    groupOf: (item) => item.accountLabel,
    groupOrder: groups.map((group) => group.label),
    searchable: true,
    searchPlaceholder: t('settings.permissions.rules.search'),
    toDraft: (item) => (item === null ? { accountDir: firstAccount, rule: '', verdict: 'allow' } : { accountDir: item.accountDir, rule: item.rule, verdict: item.verdict }),
    renderForm: (context) => <CodexRuleForm draft={context.draft} setDraft={context.setDraft} accounts={groups} />,
    validate: (draft) => {
      if (draft.accountDir.length === 0) return t('settings.permissions.codex.noAccount');
      const issue = codexRuleDraftIssue(draft.rule);
      return issue === null ? null : renderLocalized(t, issue);
    },
    save: (item, draft) => saveCodexRule(setVerdict, item, draft),
    create: (draft) => saveCodexRule(setVerdict, null, draft),
    remove: (item) => setVerdict(item.accountDir, item.rule, null),
    removeLabel: t('settings.permissions.rules.remove'),
    removeText: (item) => t('settings.permissions.rules.removeText', { pattern: item.rule }),
    addLabel: t('settings.permissions.rules.add'),
    createLabel: t('settings.permissions.rules.create'),
    empty: { title: t('settings.permissions.codex.emptyTitle'), text: t('settings.permissions.codex.emptyText') },
    state: 'ready',
  };
}

export function CodexRulesGroup(): React.JSX.Element {
  const t = useT();
  const byAccount = useWorkbenchStore((s) => s.settings.codexAlwaysRules);
  const accounts = useWorkbenchStore((s) => s.accounts);
  const setVerdict = useWorkbenchStore((s) => s.setCodexAlwaysVerdict);
  const groups = codexRuleGroups(byAccount, accounts);
  return (
    <SettingsGroup labelKey="settings.permissions.codex.title" note={t('settings.permissions.codex.note')}>
      <div data-provider-group="rules:codex" className="pt-[8px]">
        <RecordList spec={codexRuleListSpec(t, groups, setVerdict)} />
      </div>
    </SettingsGroup>
  );
}
