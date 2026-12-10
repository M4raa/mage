import { useCallback, useEffect, useMemo, useState } from 'react';
import type { LibraryKind } from '@shared/ipc';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import type { Account } from '../../types';
import { accountChoice, useClaudeAccountChoice } from './useClaudeAccountChoice';
import { CatalogList } from './CatalogList';
import { useCatalogOffersKinds } from './useLibraryCatalog';
import { ProviderSkillsGroup } from './ProviderCapabilityGroups';
import { NothingForProvider, useProviderFilter } from './ProviderFilterBar';
import { showsProvider } from './providerFilterModel';
import { RecordList, type RecordListSpec } from './RecordList';
import { BUTTON_CLASS, InlineConfirm, SettingsPage } from './SettingsKit';
import { SkillDetail } from './SkillDetail';
import { canUninstall, SKILL_GROUP_ORDER, sortByName, type SkillEntry, type SkillOriginKind } from './skillsModel';
import { useWorkbenchStore } from '../../workbenchStore';

// Las lee main del disco (el resumen de capacidades): una skill añadida sale sin reiniciar nada. Las propias y las
// del proyecto se desinstalan; las de la organización y las de los plugins se ven con su candado: se gestionan en su origen.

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

// Se vuelve a leer al cambiar de cuenta, al pedirlo (`reload`) y cuando main avisa de que se añadió o quitó una skill en ella.
function useSkillEntries(accountDir: string | null): SkillsState & { readonly reload: () => void } {
  const [loaded, setLoaded] = useState<LoadedSkills>({ dir: null, ...LOADING });
  const [nonce, setNonce] = useState(0);
  const skillChanges = useWorkbenchStore((s) => (accountDir === null ? undefined : s.skillChangesByAccount[accountDir]));
  useEffect(() => {
    if (accountDir === null) return undefined;
    let cancelled = false;
    window.mage
      .capabilitiesOverview(accountDir)
      .then((overview) => {
        if (!cancelled) setLoaded({ dir: accountDir, entries: overview.skills, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoaded({ dir: accountDir, entries: null, error: describeError(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [accountDir, nonce, skillChanges]);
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
  // La skill del catálogo editada a mano que espera la segunda confirmación (perder los cambios), si la hay.
  readonly discard: React.ReactNode;
  readonly discardFor: string | null;
  // Si el catálogo de Mage trae skills: sin ellas no se nombra en el estado vacío.
  readonly catalogOffered: boolean;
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
    renderForm: ({ item }) =>
      item === null ? null : (
        <>
          {deps.discardFor === item.name && deps.discard}
          <SkillDetail entry={item} accountDir={deps.accountDir} originText={skillOriginText(t, item)} />
        </>
      ),
    remove: deps.uninstall,
    removeLabel: t('settings.skills.uninstall'),
    removeConfirmLabel: t('settings.skills.uninstallConfirm'),
    removeText: (entry) => t('settings.skills.uninstallText', { name: entry.name }),
    empty: { title: t('capabilities.skills.empty'), ...(deps.catalogOffered ? { text: t('settings.skills.emptyText') } : {}) },
    state: deps.state,
  };
}

function SkillsHead({ accounts, accountDir, onAccount, onCatalog }: {
  readonly accounts: readonly Account[];
  readonly accountDir: string;
  readonly onAccount: (dir: string) => void;
  // null: el catálogo no trae skills y no se ofrece.
  readonly onCatalog: (() => void) | null;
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
        className="min-w-0 rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[7px] py-[5px] text-ui-lg text-mg-body"
      >
        {choice.options.map((option) => (
          <option key={option.id} value={option.id}>{option.label}</option>
        ))}
      </select>
      {onCatalog !== null && <button type="button" data-skills-catalog="true" data-setting-label="settings.skills.addFromCatalog" onClick={onCatalog} className={BUTTON_CLASS}>{t('settings.skills.addFromCatalog')}</button>}
    </>
  );
}

interface DiscardChangesProps {
  readonly name: string;
  readonly items: readonly string[];
  readonly onConfirm: () => Promise<void>;
  readonly onCancel: () => void;
}

// Segunda confirmación, en la línea: la skill vino del catálogo y el usuario cambió sus ficheros; desinstalarla los pierde.
function DiscardChangesConfirm({ name, items, onConfirm, onCancel }: DiscardChangesProps): React.JSX.Element {
  const t = useT();
  const [failure, setFailure] = useState<string | null>(null);
  const confirm = (): void => {
    setFailure(null);
    onConfirm().catch((err: unknown) => setFailure(describeError(err)));
  };
  return (
    <div data-skill-discard-changes={name} className="flex flex-col gap-[6px]">
      <InlineConfirm
        text={t('settings.skills.discardText', { name, items: items.join(', ') })}
        confirmLabel={t('settings.skills.discardConfirm')}
        cancelLabel={t('settings.records.no')}
        onConfirm={confirm}
        onCancel={onCancel}
      />
      {failure !== null && <span role="alert" className="text-ui-md text-mg-danger">{failure}</span>}
    </div>
  );
}

function listState(state: SkillsState): SkillListDeps['state'] {
  if (state.error !== null) return { error: state.error };
  return state.entries === null ? 'loading' : 'ready';
}

// Las skills de Claude: las propias, las del proyecto, las de la organización y las de sus plugins.
function ClaudeSkills(): React.JSX.Element {
  const t = useT();
  const { accounts, accountDir, setAccountDir } = useClaudeAccountChoice();
  const [catalog, setCatalog] = useState(false);
  const [discard, setDiscard] = useState<{ readonly name: string; readonly items: readonly string[] } | null>(null);
  const catalogOffered = useCatalogOffersKinds(SKILL_LIBRARY_KINDS);
  const state = useSkillEntries(accountDir);
  const entries = useMemo(() => sortByName(state.entries ?? []), [state.entries]);
  if (accountDir === null) return <p className="text-ui-lg text-mg-muted">{t('capabilities.noClaudeAccounts')}</p>;
  // Quitarla borra su carpeta (main) y la saca del catálogo cacheado; se vuelve a leer para que desaparezca de la lista.
  // Una del catálogo editada a mano no se toca: queda esperando la segunda confirmación y el pie dice por qué.
  const uninstall = async (entry: SkillEntry, discardChanges = false): Promise<void> => {
    const result = await window.mage.capabilitiesUninstallSkill({ accountDir, name: entry.name, origin: entry.origin, folder: entry.folder, discardChanges });
    if (result.status === 'modifiedByUser') {
      setDiscard({ name: entry.name, items: result.items });
      throw new Error(t('settings.skills.modifiedFailure'));
    }
    setDiscard(null);
    state.reload();
  };
  const pending = discard === null ? null : (entries.find((entry) => entry.name === discard.name) ?? null);
  const discardNode = pending === null || discard === null ? null : (
    <DiscardChangesConfirm name={pending.name} items={discard.items} onConfirm={() => uninstall(pending, true)} onCancel={() => setDiscard(null)} />
  );
  const head = <SkillsHead accounts={accounts} accountDir={accountDir} onAccount={setAccountDir} onCatalog={catalogOffered ? () => setCatalog(true) : null} />;
  const spec = skillListSpec({ t, entries, state: listState(state), accountDir, head, uninstall, discard: discardNode, discardFor: discard?.name ?? null, catalogOffered });
  return (
    <div data-capabilities-page="skills" className="flex flex-col gap-[10px]">
      {catalog ? (
        <CatalogList
          kinds={SKILL_LIBRARY_KINDS}
          preferredAccountDir={accountDir}
          backLabel={t('settings.skills.backToMine')}
          onBack={() => {
            setCatalog(false);
            state.reload();
          }}
        />
      ) : (
        <RecordList spec={spec} />
      )}
    </div>
  );
}

// Cada proveedor enseña SOLO sus skills, en su sitio y sin mezclar: las de Claude como siempre y las de Codex en solo lectura.
// Con «Todos» salen una debajo de otra con su título. Gemini y los modelos sin CLI no tienen lista que enseñar.
export function SkillsPage(): React.JSX.Element {
  const filter = useProviderFilter();
  const all = filter === 'all';
  if (!showsProvider(filter, 'claude') && !showsProvider(filter, 'codex')) return <SettingsPage wide><NothingForProvider filter={filter} /></SettingsPage>;
  return (
    <SettingsPage wide>
      {showsProvider(filter, 'claude') && (
        <div data-skills-provider="claude" className="flex flex-col gap-[6px]">
          {all && <h3 className="text-ui-base font-medium text-mg-ter">Claude</h3>}
          <ClaudeSkills />
        </div>
      )}
      {showsProvider(filter, 'codex') && <ProviderSkillsGroup />}
    </SettingsPage>
  );
}
