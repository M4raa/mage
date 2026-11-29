import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LibraryKind } from '@shared/ipc';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import type { Account } from '../../types';
import { accountChoice, useClaudeAccountChoice } from './CapabilityPage';
import { CatalogList } from './CatalogList';
import { RecordList, type RecordListSpec } from './RecordList';
import { BUTTON_CLASS, SettingsPage } from './SettingsKit';
import { SkillDetail } from './SkillDetail';
import { canUninstall, classifySkills, SKILL_GROUP_ORDER, sortByName, type SkillEntry, type SkillOriginKind } from './skillsModel';

// Skills de Ajustes: las skills de UNA cuenta de Claude con su ORIGEN, agrupadas por él. Sale de la caché del catálogo de
// comandos, que llena cada sesión al arrancar, y de los plugins instalados. Las propias y las del proyecto se desinstalan;
// las de la organización y las de los plugins se ven con su candado: se gestionan en su origen.

const SKILL_LIBRARY_KINDS: readonly LibraryKind[] = ['skill', 'agent', 'hook'];
const GROUP_LABELS = {
  user: 'settings.skills.group.user',
  organization: 'settings.skills.group.organization',
  plugin: 'settings.skills.group.plugin',
  project: 'settings.skills.group.project',
} as const satisfies Record<SkillOriginKind, MessageKey>;

type SkillsState = { readonly entries: readonly SkillEntry[] | null; readonly error: string | null };
// Lo cargado es de UNA cuenta: al cambiar de cuenta, hasta que llega la suya, se ve «cargando» y no la lista de la otra.
type LoadedSkills = SkillsState & { readonly dir: string | null };
const LOADING: SkillsState = { entries: null, error: null };

function useSkillEntries(accountDir: string | null): SkillsState & { readonly reload: () => void } {
  const [loaded, setLoaded] = useState<LoadedSkills>({ dir: null, ...LOADING });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (accountDir === null) return undefined;
    let cancelled = false;
    Promise.all([window.mage.loadCommandCatalog(accountDir), window.mage.capabilitiesOverview(accountDir)])
      .then(([commands, overview]) => {
        if (!cancelled) setLoaded({ dir: accountDir, entries: classifySkills(commands, overview.plugins), error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoaded({ dir: accountDir, entries: null, error: describeError(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [accountDir, nonce]);
  const reload = useCallback(() => setNonce((value) => value + 1), []);
  return { ...(loaded.dir === accountDir ? loaded : LOADING), reload };
}

function skillOriginText(t: Translate, entry: SkillEntry): string {
  if (entry.origin === 'user') return t('capabilities.skills.origin.user');
  if (entry.origin === 'project') return t('capabilities.skills.origin.project');
  if (entry.origin === 'organization') return t('capabilities.skills.origin.organization');
  const plugin = entry.plugin ?? entry.name;
  if (entry.marketplace === null) return t('capabilities.skills.origin.plugin', { plugin });
  return t('capabilities.skills.origin.pluginMarketplace', { plugin, marketplace: entry.marketplace });
}

interface SkillListDeps {
  readonly t: Translate;
  readonly entries: readonly SkillEntry[];
  readonly state: RecordListSpec<SkillEntry, null>['state'];
  readonly accountDir: string;
  readonly head: React.ReactNode;
  readonly uninstall: (entry: SkillEntry) => Promise<void>;
}

// El motivo por el que una skill no se puede quitar desde aquí (su candado), o null si se puede.
function lockReason(t: Translate, entry: SkillEntry): string | null {
  if (canUninstall(entry.origin)) return null;
  if (entry.origin === 'plugin') return t('settings.skills.lock.plugin', { plugin: entry.plugin ?? entry.name });
  return t('settings.skills.lock.organization');
}

export function skillListSpec(deps: SkillListDeps): RecordListSpec<SkillEntry, null> {
  const { t } = deps;
  return {
    listKey: 'skills',
    items: deps.entries,
    idOf: (entry) => entry.name,
    row: (entry) => ({
      title: `/${entry.name}`,
      mono: true,
      sub: entry.description,
      side: entry.origin === 'plugin' ? entry.plugin : undefined,
      data: { 'data-capability-row': entry.name, 'data-skill-origin': entry.origin },
    }),
    groupOf: (entry) => t(GROUP_LABELS[entry.origin]),
    groupOrder: SKILL_GROUP_ORDER.map((origin) => t(GROUP_LABELS[origin])),
    searchable: true,
    searchPlaceholder: t('capabilities.skills.searchPlaceholder'),
    head: deps.head,
    readOnly: (entry) => lockReason(t, entry),
    toDraft: () => null,
    renderForm: ({ item }) => (item === null ? null : <SkillDetail entry={item} accountDir={deps.accountDir} originText={skillOriginText(t, item)} />),
    remove: deps.uninstall,
    removeLabel: t('settings.skills.uninstall'),
    removeConfirmLabel: t('settings.skills.uninstallConfirm'),
    removeText: (entry) => t('settings.skills.uninstallText', { name: entry.name }),
    empty: { title: t('capabilities.skills.empty'), text: t('settings.skills.emptyText') },
    state: deps.state,
  };
}

function SkillsHead({ accounts, accountDir, onAccount, onCatalog }: {
  readonly accounts: readonly Account[];
  readonly accountDir: string;
  readonly onAccount: (dir: string) => void;
  readonly onCatalog: () => void;
}): React.JSX.Element {
  const t = useT();
  const choice = accountChoice(t, accounts, accountDir, onAccount);
  return (
    <>
      <select
        data-capability-choice={choice.id}
        aria-label={choice.ariaLabel}
        value={choice.value}
        onChange={(e) => choice.onChange(e.target.value)}
        className="min-w-0 rounded-[7px] border border-mg-border-ctrl bg-mg-window px-[7px] py-[5px] text-[11.5px] text-mg-body"
      >
        {choice.options.map((option) => (
          <option key={option.id} value={option.id}>{option.label}</option>
        ))}
      </select>
      <button type="button" data-skills-catalog="true" data-setting-label="settings.skills.addFromCatalog" onClick={onCatalog} className={BUTTON_CLASS}>{t('settings.skills.addFromCatalog')}</button>
    </>
  );
}

function listState(state: SkillsState): SkillListDeps['state'] {
  if (state.error !== null) return { error: state.error };
  return state.entries === null ? 'loading' : 'ready';
}

export function SkillsPage(): React.JSX.Element {
  const t = useT();
  const { accounts, accountDir, setAccountDir } = useClaudeAccountChoice();
  const [catalog, setCatalog] = useState(false);
  const state = useSkillEntries(accountDir);
  const entries = useMemo(() => sortByName(state.entries ?? []), [state.entries]);
  if (accountDir === null) return <SettingsPage wide><p className="text-[11.5px] text-mg-muted">{t('capabilities.noClaudeAccounts')}</p></SettingsPage>;
  // Quitarla borra su carpeta (main) y la saca del catálogo cacheado; se vuelve a leer para que desaparezca de la lista.
  const uninstall = async (entry: SkillEntry): Promise<void> => {
    await window.mage.capabilitiesUninstallSkill({ accountDir, name: entry.name, origin: entry.origin });
    state.reload();
  };
  const head = <SkillsHead accounts={accounts} accountDir={accountDir} onAccount={setAccountDir} onCatalog={() => setCatalog(true)} />;
  const spec = skillListSpec({ t, entries, state: listState(state), accountDir, head, uninstall });
  return (
    <SettingsPage wide>
      <div data-capabilities-page="skills" className="flex flex-col gap-[10px]">
        {catalog ? (
          <CatalogList kinds={SKILL_LIBRARY_KINDS} preferredAccountDir={accountDir} backLabel={t('settings.skills.backToMine')} onBack={() => setCatalog(false)} />
        ) : (
          <RecordList spec={spec} />
        )}
      </div>
    </SettingsPage>
  );
}
