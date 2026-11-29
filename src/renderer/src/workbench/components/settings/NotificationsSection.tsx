import { useState } from 'react';
import type { NotificationRule } from '@shared/settings';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { compileSafely } from '../../notify';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import {
  RULE_PRESETS,
  nextRuleId,
  probeResultText,
  validatePattern,
  validateRuleDraft,
  type RuleDraft,
} from './notificationRulesModel';
import { RecordList, type RecordFormContext, type RecordListSpec } from './RecordList';
import { FormField, SettingsGroup, SettingsPage, SwitchField, TextField } from './SettingsKit';

// Avisos que Mage da siempre, sin configurar nada. Solo se enseñan: no hay nada que editar.
const ALWAYS_ON_KEYS = [
  'settings.notifications.always.turnEnd',
  'settings.notifications.always.permission',
  'settings.notifications.always.error',
] as const;

interface RuleListDeps {
  readonly rules: readonly NotificationRule[];
  readonly save: (rules: readonly NotificationRule[]) => void;
  readonly t: Translate;
}

const toDraft = (rule: NotificationRule | null): RuleDraft => ({ label: rule?.label ?? '', pattern: rule?.pattern ?? '', enabled: rule?.enabled ?? true });

// Un nombre vacío (reglas guardadas por versiones anteriores) se enseña como «Sin nombre».
const displayName = (rule: NotificationRule, t: Translate): string => (rule.label.trim() === '' ? t('settings.notifications.unnamed') : rule.label);

function validationMessage(draft: RuleDraft, t: Translate): string | null {
  const error = validateRuleDraft(draft);
  if (error === null) return null;
  if (error.code === 'nameMissing') return t('settings.notifications.nameRequired');
  if (error.code === 'patternMissing') return t('settings.notifications.patternRequired');
  return t('settings.notifications.fixPattern');
}

// La especificación de la lista de avisos por contenido. Guardar, Crear y quitar escriben la lista ENTERA con
// `saveNotificationRules` (el store no cambia); Deshacer devuelve la regla a su sitio.
export function ruleListSpec({ rules, save, t }: RuleListDeps): RecordListSpec<NotificationRule, RuleDraft> {
  const patch = (id: string, changes: Partial<NotificationRule>): void => save(rules.map((rule) => (rule.id === id ? { ...rule, ...changes } : rule)));
  return {
    listKey: 'notifications',
    items: rules,
    idOf: (rule) => rule.id,
    row: (rule) => ({
      title: displayName(rule, t),
      sub: `/${rule.pattern}/`,
      subMono: true,
      dot: rule.enabled ? 'ok' : 'off',
      dim: !rule.enabled,
      toggle: { on: rule.enabled, onChange: (on) => patch(rule.id, { enabled: on }), ariaLabel: t('settings.notifications.toggleAria', { name: displayName(rule, t) }) },
    }),
    toDraft,
    renderForm: (context) => <RuleForm {...context} />,
    validate: (draft) => validationMessage(draft, t),
    save: (rule, draft) => patch(rule.id, { label: draft.label.trim(), pattern: draft.pattern, enabled: draft.enabled }),
    create: (draft) => {
      const id = nextRuleId(rules);
      save([...rules, { id, label: draft.label.trim(), pattern: draft.pattern, enabled: draft.enabled }]);
      return id;
    },
    remove: (rule) => save(rules.filter((candidate) => candidate.id !== rule.id)),
    removeLabel: t('settings.notifications.removeRule'),
    removeText: (rule) => t('settings.notifications.removeConfirm', { name: displayName(rule, t) }),
    undo: {
      message: (rule) => t('settings.notifications.removed', { name: displayName(rule, t) }),
      restore: (rule, index) => save([...rules.slice(0, index), rule, ...rules.slice(index)]),
    },
    addLabel: t('settings.notifications.addRule'),
    createLabel: t('settings.notifications.createRule'),
    templates: RULE_PRESETS.map((preset) => ({ id: preset.label, label: t(preset.label), draft: { label: t(preset.label), pattern: preset.pattern, enabled: true } })),
    empty: { title: t('settings.notifications.emptyTitle'), text: t('settings.notifications.emptyText') },
    state: 'ready',
  };
}

export function NotificationsSection(): React.JSX.Element {
  const t = useT();
  const rules = useWorkbenchStore((s) => s.settings.notificationRules);
  const save = useWorkbenchStore((s) => s.saveNotificationRules);
  return (
    <SettingsPage wide>
      <SettingsGroup title={t('settings.notifications.group.always')}>
        <ul className="flex flex-wrap gap-[8px] py-[12px]">
          {ALWAYS_ON_KEYS.map((key) => (
            <li key={key} className="inline-flex items-center gap-[6px] rounded-full border border-dashed border-mg-border-ctrl px-[10px] py-[3px] text-[11.5px] text-mg-ter">
              <Icon name="lock" />
              {t(key)}
            </li>
          ))}
        </ul>
      </SettingsGroup>
      <SettingsGroup title={t('settings.notifications.group.content')} note={t('settings.notifications.contentNote')}>
        <div className="pt-[10px]">
          <RecordList spec={ruleListSpec({ rules, save, t })} />
        </div>
      </SettingsGroup>
    </SettingsPage>
  );
}

// Formulario del detalle: nombre, activo, patrón (con su error en vivo) y el banco de pruebas, que no se guarda.
function RuleForm({ draft, setDraft }: RecordFormContext<NotificationRule, RuleDraft>): React.JSX.Element {
  const t = useT();
  const patternError = validatePattern(draft.pattern);
  return (
    <>
      <FormField labelKey="settings.notifications.field.name">
        <TextField value={draft.label} onChange={(label) => setDraft({ ...draft, label })} ariaLabel={t('settings.notifications.ruleName')} placeholder={t('settings.notifications.namePlaceholder')} />
      </FormField>
      <FormField labelKey="settings.notifications.field.enabled">
        <SwitchField checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} ariaLabel={t('settings.notifications.ruleEnabled')} />
      </FormField>
      <FormField labelKey="settings.notifications.field.pattern" hint={t('settings.notifications.patternHint')}>
        <TextField
          value={draft.pattern}
          onChange={(pattern) => setDraft({ ...draft, pattern })}
          ariaLabel={t('settings.notifications.patternAria')}
          placeholder={t('settings.notifications.patternPlaceholder')}
          mono
          invalid={patternError !== null}
          describedBy={patternError !== null ? 'rule-pattern-error' : undefined}
        />
        {patternError !== null && (
          <div id="rule-pattern-error" role="alert" className="text-[10.5px] text-mg-danger">
            {t('settings.notifications.invalidPattern', { error: patternError })}
          </div>
        )}
      </FormField>
      <FormField labelKey="settings.notifications.field.probe">
        <RuleProbe pattern={draft.pattern} />
      </FormField>
    </>
  );
}

// Banco de pruebas: solo feedback en vivo, no se guarda. Usa el MISMO compilador que el matcher real, para que lo
// que se ve aquí sea lo que pasará.
function RuleProbe({ pattern }: { readonly pattern: string }): React.JSX.Element {
  const t = useT();
  const [probe, setProbe] = useState('');
  const matches = probe.length > 0 && compileSafely(pattern)?.test(probe) === true;
  return (
    <div className="flex items-center gap-[8px]">
      <TextField value={probe} onChange={setProbe} ariaLabel={t('settings.notifications.probeAria')} placeholder={t('settings.notifications.probePlaceholder')} />
      <span role="status" className={`shrink-0 text-[11px] ${probe.length === 0 ? 'text-mg-muted' : matches ? 'text-mg-focus' : 'text-mg-ter'}`}>
        {probeResultText(probe, matches, t)}
      </span>
    </div>
  );
}
