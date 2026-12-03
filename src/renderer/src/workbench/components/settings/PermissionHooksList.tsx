import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { hookDraftIssue, isEditableSource, type HookDraftIssue, type HookRecord } from './permissionsView';
import { SOURCE_FILE, SOURCE_LABEL, sourceFilters } from './PermissionRulesList';
import type { RecordFormContext, RecordListSpec, RecordListState, RecordRowView } from './RecordList';
import { replaceRow, type HookDraft } from './sharedConfigModel';
import { AREA_CLASS, FormField, TextField } from './SettingsKit';
import { writeCommonSettings } from './useCommonSettings';

// La lista «Hooks» de Permisos y hooks: los hooks de las cuatro fuentes agrupados por evento. Solo los comunes de Mage
// se editan (con Guardar/Cancelar); cada Guardar reescribe `settings-common.json`.

// Eventos del CLI, para las sugerencias y para el orden de los grupos. NO es una lista cerrada: si el CLI añade uno,
// escribirlo a mano tiene que seguir funcionando (y sale al final).
export const HOOK_EVENTS: readonly string[] = [
  'PreToolUse',
  'PostToolUse',
  'UserPromptSubmit',
  'Notification',
  'Stop',
  'SubagentStop',
  'SessionStart',
  'SessionEnd',
  'PreCompact',
];
const EVENT_LIST_ID = 'permission-hook-events';
const NEW_HOOK: HookDraft = { event: 'PreToolUse', matcher: null, command: '' };
const ISSUE_LABEL = {
  eventMissing: 'settings.permissions.issue.eventMissing',
  commandMissing: 'settings.permissions.issue.commandMissing',
} as const satisfies Readonly<Record<HookDraftIssue, MessageKey>>;
const VALUE_CLASS = 'break-all font-mono text-ui-base text-mg-body';

function hookRow(t: Translate, hook: HookRecord): RecordRowView {
  return {
    title: hook.command,
    mono: true,
    sub: hook.matcher ?? t('settings.permissions.hooks.allTools'),
    side: t(SOURCE_LABEL[hook.source]),
    data: { 'data-hook-row': hook.source, 'data-hook-event': hook.event },
  };
}

function lockText(t: Translate, hook: HookRecord): string | null {
  if (isEditableSource(hook.source)) return null;
  return t('settings.permissions.lock.file', { source: t(SOURCE_LABEL[hook.source]), file: SOURCE_FILE[hook.source] });
}

function ReadOnlyHook({ hook }: { readonly hook: HookRecord }): React.JSX.Element {
  const t = useT();
  return (
    <>
      <FormField labelKey="settings.permissions.field.event"><div className={VALUE_CLASS}>{hook.event}</div></FormField>
      <FormField labelKey="settings.permissions.field.matcher"><div className={VALUE_CLASS}>{hook.matcher ?? t('settings.permissions.hooks.allTools')}</div></FormField>
      <FormField labelKey="settings.permissions.field.command"><div className={VALUE_CLASS}>{hook.command}</div></FormField>
    </>
  );
}

function HookFields({ draft, setDraft }: Pick<RecordFormContext<HookRecord, HookDraft>, 'draft' | 'setDraft'>): React.JSX.Element {
  const t = useT();
  return (
    <>
      <FormField labelKey="settings.permissions.field.event">
        <input list={EVENT_LIST_ID} value={draft.event} onChange={(e) => setDraft({ ...draft, event: e.target.value })} aria-label={t('settings.permissions.field.eventAria')} className={AREA_CLASS} />
        <datalist id={EVENT_LIST_ID}>{HOOK_EVENTS.map((event) => <option key={event} value={event} />)}</datalist>
      </FormField>
      <FormField labelKey="settings.permissions.field.matcher" hint={t('settings.permissions.field.matcherHint')}>
        <TextField value={draft.matcher ?? ''} onChange={(matcher) => setDraft({ ...draft, matcher: matcher === '' ? null : matcher })} ariaLabel={t('settings.permissions.field.matcherAria')} placeholder="Bash, Edit…" mono />
      </FormField>
      <FormField labelKey="settings.permissions.field.command" hint={t('settings.permissions.field.commandHint')}>
        <TextField value={draft.command} onChange={(command) => setDraft({ ...draft, command })} ariaLabel={t('settings.permissions.field.commandAria')} placeholder="./scripts/mi-hook.sh" mono />
      </FormField>
    </>
  );
}

function HookForm({ item, draft, setDraft }: RecordFormContext<HookRecord, HookDraft>): React.JSX.Element {
  if (item !== null && !isEditableSource(item.source)) return <ReadOnlyHook hook={item} />;
  return <HookFields draft={draft} setDraft={setDraft} />;
}

const sameHook = (hook: HookRecord) => (row: HookDraft): boolean => row.event === hook.event && row.matcher === hook.matcher && row.command === hook.command;

// Lo que se escribe en el fichero común al guardar, quitar o crear un hook.
export const hookWrites = {
  save: (hook: HookRecord, draft: HookDraft): Promise<void> =>
    writeCommonSettings((current) => ({ permissions: current.permissions, hooks: replaceRow(current.hooks, hook.index ?? -1, sameHook(hook), draft) })),
  create: (draft: HookDraft): Promise<void> => writeCommonSettings((current) => ({ permissions: current.permissions, hooks: [...current.hooks, draft] })),
  remove: (hook: HookRecord): Promise<void> =>
    writeCommonSettings((current) => ({ permissions: current.permissions, hooks: replaceRow(current.hooks, hook.index ?? -1, sameHook(hook), null) })),
};

export interface HooksDeps {
  readonly t: Translate;
  readonly hooks: readonly HookRecord[];
  readonly state: RecordListState;
  readonly onRetry: () => void;
}

export function hookListSpec(deps: HooksDeps): RecordListSpec<HookRecord, HookDraft> {
  const { t } = deps;
  return {
    listKey: 'permission-hooks',
    items: deps.hooks,
    idOf: (hook) => hook.id,
    row: (hook) => hookRow(t, hook),
    groupOf: (hook) => hook.event,
    groupOrder: HOOK_EVENTS,
    filters: sourceFilters<HookRecord>(t),
    searchable: true,
    searchPlaceholder: t('settings.permissions.hooks.search'),
    readOnly: (hook) => lockText(t, hook),
    toDraft: (hook) => (hook === null ? NEW_HOOK : { event: hook.event, matcher: hook.matcher, command: hook.command }),
    renderForm: (context) => <HookForm {...context} />,
    validate: (draft) => {
      const issue = hookDraftIssue(draft);
      return issue === null ? null : t(ISSUE_LABEL[issue]);
    },
    save: hookWrites.save,
    create: async (draft) => {
      await hookWrites.create(draft);
      return undefined;
    },
    remove: hookWrites.remove,
    removeLabel: t('settings.permissions.hooks.remove'),
    removeText: (hook) => t('settings.permissions.hooks.removeText', { command: hook.command }),
    addLabel: t('settings.permissions.hooks.add'),
    createLabel: t('settings.permissions.hooks.create'),
    empty: { title: t('settings.permissions.hooks.emptyTitle'), text: t('settings.permissions.hooks.emptyText') },
    state: deps.state,
    onRetry: deps.onRetry,
  };
}
