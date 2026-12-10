import { useCallback, useEffect, useMemo, useState } from 'react';
import type { CapabilitiesOverview, DiscoverPluginView, InstalledPluginView, PluginAction, PluginCatalogView } from '@shared/capabilities';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';
import type { LibraryKind } from '@shared/ipc';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import type { Account } from '../../types';
import { accountChoice, useClaudeAccountChoice, type CapabilityChoice } from './useClaudeAccountChoice';
import { CatalogList } from './CatalogList';
import { useCatalogOffersKinds } from './useLibraryCatalog';
import { ProviderPluginsGroup } from './ProviderCapabilityGroups';
import { NothingForProvider, useProviderFilter } from './ProviderFilterBar';
import { showsProvider } from './providerFilterModel';
import {
  ALL_CATEGORIES,
  canUninstall,
  categoriesOf,
  DISCOVER_SORTS,
  filterByCategory,
  parseDiscoverSort,
  pluginBrings,
  pluginRow,
  sortDiscover,
  type BringsKind,
  type BringsLine,
  type DiscoverSort,
} from './pluginsModel';
import { RecordList, type RecordListSpec, type RecordListState, type RecordRowView } from './RecordList';
import { BUTTON_CLASS, Note, PRIMARY_BUTTON_CLASS, SettingsPage } from './SettingsKit';

// «Instalados» es `installed_plugins.json` de la cuenta y «Descubrir» los marketplaces que ya conoce el CLI. Toda
// acción la hace el CLI de la cuenta y se aplica en su siguiente conversación.

const SORT_LABELS = {
  installs: 'capabilities.plugins.sort.installs',
  name: 'capabilities.plugins.sort.name',
} as const satisfies Record<DiscoverSort, MessageKey>;
const PLUGIN_LIBRARY_KINDS: readonly LibraryKind[] = ['plugin'];
const TABS = [
  { id: 'mine', label: 'settings.plugins.tab.installed' },
  { id: 'discover', label: 'settings.plugins.tab.discover' },
] as const;
type PluginTab = (typeof TABS)[number]['id'];
const SELECT_CLASS = 'min-w-0 rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[7px] py-[5px] text-ui-lg text-mg-body';

type PluginData = {
  readonly overview: CapabilitiesOverview | null;
  readonly catalog: PluginCatalogView | null;
  readonly error: string | null;
  readonly reload: () => void;
};
// Lo cargado es de UNA cuenta: al cambiar de cuenta, hasta que llega la suya, se ve «cargando» y no los plugins de la otra
// (una acción sobre ellos iría a la cuenta nueva).
type LoadedPlugins = Omit<PluginData, 'reload'> & { readonly dir: string | null };
const NO_DATA: Omit<PluginData, 'reload'> = { overview: null, catalog: null, error: null };
type PluginNotice = { readonly ok: boolean; readonly text: string } | null;
type RunPlugin = (action: PluginAction, plugin: string, marketplace: string) => void;
interface PluginActionState {
  readonly busy: boolean;
  readonly notice: PluginNotice;
  readonly run: RunPlugin;
  // Propaga el fallo a quien la pidió (el pie del detalle lo dice) en vez de dejarlo en el aviso.
  readonly runStrict: (action: PluginAction, plugin: string, marketplace: string) => Promise<void>;
}

function usePluginData(accountDir: string | null): PluginData {
  const [round, setRound] = useState(0);
  const [loaded, setLoaded] = useState<LoadedPlugins>({ dir: null, ...NO_DATA });
  useEffect(() => {
    if (accountDir === null) return undefined;
    let cancelled = false;
    Promise.all([window.mage.capabilitiesOverview(accountDir), window.mage.capabilitiesPluginCatalog(accountDir)])
      .then(([overview, catalog]) => {
        if (!cancelled) setLoaded({ dir: accountDir, overview, catalog, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled) setLoaded({ dir: accountDir, overview: null, catalog: null, error: describeError(err) });
      });
    return () => {
      cancelled = true;
    };
  }, [accountDir, round]);
  const reload = useCallback(() => setRound((n) => n + 1), []);
  return { ...(loaded.dir === accountDir ? loaded : NO_DATA), reload };
}

function usePluginAction(accountDir: string | null, reload: () => void): PluginActionState {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<PluginNotice>(null);
  const runStrict = async (action: PluginAction, plugin: string, marketplace: string): Promise<void> => {
    if (accountDir === null || busy) return;
    setBusy(true);
    setNotice(null);
    try {
      await window.mage.capabilitiesPluginAction({ accountDir, action, plugin, marketplace });
      setNotice({ ok: true, text: t('capabilities.plugins.done') });
    } finally {
      setBusy(false);
      reload();
    }
  };
  const run: RunPlugin = (action, plugin, marketplace) => {
    runStrict(action, plugin, marketplace).catch((err: unknown) =>
      setNotice({ ok: false, text: t('capabilities.plugins.failed', { error: describeError(err) }) }),
    );
  };
  return { busy, notice, run, runStrict };
}

function copyId(id: string): void {
  void navigator.clipboard.writeText(id).catch((err: unknown) => console.warn('No se pudo copiar el id del plugin:', describeError(err)));
}

function ActionNotice({ busy, notice }: { readonly busy: boolean; readonly notice: PluginNotice }): React.JSX.Element | null {
  const t = useT();
  if (busy) return <p data-plugin-busy="true" className="text-ui-md text-mg-sec">{t('capabilities.plugins.running')}</p>;
  if (notice === null) return null;
  return (
    <div role="status" data-plugin-notice={notice.ok ? 'done' : 'error'}>
      <Note kind={notice.ok ? 'info' : 'err'}>{notice.text}</Note>
    </div>
  );
}

interface FieldRow {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly mono?: boolean;
}

function FieldList({ rows }: { readonly rows: readonly FieldRow[] }): React.JSX.Element {
  return (
    <dl className="grid grid-cols-[120px_minmax(0,1fr)] gap-x-[12px] gap-y-[8px] text-ui-md">
      {rows.map((row) => (
        <div key={row.id} data-plugin-field={row.id} className="contents">
          <dt className="text-mg-ter">{row.label}</dt>
          <dd className={`min-w-0 break-words text-mg-body ${row.mono === true ? 'font-mono' : ''}`}>{row.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function HeadSelect({ choice }: { readonly choice: CapabilityChoice }): React.JSX.Element {
  return (
    <select data-capability-choice={choice.id} aria-label={choice.ariaLabel} value={choice.value} onChange={(e) => choice.onChange(e.target.value)} className={SELECT_CLASS}>
      {choice.options.map((option) => (
        <option key={option.id} value={option.id}>{option.label}</option>
      ))}
    </select>
  );
}

function listState(t: Translate, error: string | null, ready: boolean): RecordListState {
  if (error !== null) return { error: t('capabilities.loadError', { error }) };
  return ready ? 'ready' : 'loading';
}


interface InstalledDeps {
  readonly t: Translate;
  readonly plugins: readonly InstalledPluginView[];
  readonly state: RecordListState;
  readonly accountLabel: string;
  readonly head: React.ReactNode;
  readonly toggle: (plugin: InstalledPluginView, on: boolean) => void;
  readonly uninstall: (plugin: InstalledPluginView) => Promise<void>;
  readonly onRetry: () => void;
  // Si el catálogo de Mage trae plugins: sin ellos el estado vacío no lo nombra.
  readonly catalogOffered: boolean;
}

function installedRow(deps: InstalledDeps, plugin: InstalledPluginView): RecordRowView {
  const { t } = deps;
  const parts = pluginRow(plugin);
  return {
    title: plugin.name,
    sub: parts.project ? `${parts.marketplace} · ${t('capabilities.plugins.origin.project')}` : parts.marketplace,
    side: parts.version === null ? undefined : `v${parts.version}`,
    dot: plugin.enabled ? 'ok' : 'off',
    dim: !plugin.enabled,
    toggle: canUninstall(plugin)
      ? { on: plugin.enabled, onChange: (on) => deps.toggle(plugin, on), ariaLabel: t('settings.plugins.toggleAria', { name: plugin.name }) }
      : undefined,
    data: { 'data-capability-row': plugin.id, 'data-plugin-enabled': String(plugin.enabled) },
  };
}

function InstalledDetail({ plugin, accountLabel }: { readonly plugin: InstalledPluginView; readonly accountLabel: string }): React.JSX.Element {
  const t = useT();
  const parts = pluginRow(plugin);
  const rows: FieldRow[] = [
    { id: 'marketplace', label: t('settings.plugins.field.marketplace'), value: plugin.marketplace },
    { id: 'id', label: t('settings.plugins.field.id'), value: plugin.id, mono: true },
    { id: 'account', label: t('settings.plugins.field.account'), value: accountLabel },
    { id: 'origin', label: t('settings.plugins.field.origin'), value: t(parts.project ? 'capabilities.plugins.origin.project' : 'capabilities.plugins.origin.user') },
  ];
  if (parts.version !== null) rows.splice(1, 0, { id: 'version', label: t('settings.plugins.field.version'), value: parts.version });
  return (
    <div data-plugin-detail={plugin.id} className="flex flex-col gap-[14px]">
      <FieldList rows={rows} />
      <PluginBrings lines={pluginBrings(plugin.components)} />
    </div>
  );
}

const BRINGS_LABELS = {
  skills: 'settings.plugins.brings.skills',
  commands: 'settings.plugins.brings.commands',
  agents: 'settings.plugins.brings.agents',
  hooks: 'settings.plugins.brings.hooks',
  mcp: 'settings.plugins.brings.mcp',
} as const satisfies Record<BringsKind, MessageKey>;

// «Trae»: los componentes del plugin, leídos de su carpeta por main. Sin carpeta legible no se dice nada.
function PluginBrings({ lines }: { readonly lines: readonly BringsLine[] | null }): React.JSX.Element | null {
  const t = useT();
  if (lines === null) return null;
  const rows: FieldRow[] = lines.map((line) => ({
    id: `brings-${line.kind}`,
    label: t(BRINGS_LABELS[line.kind]),
    value: line.kind === 'hooks' ? t('settings.plugins.brings.hooksYes') : line.items.join(', '),
  }));
  return (
    <section data-plugin-brings="true" className="flex flex-col gap-[8px]">
      <h4 className="text-ui-base font-medium text-mg-ter">{t('settings.plugins.brings.title')}</h4>
      {rows.length === 0 ? <p className="text-ui-md text-mg-ter">{t('settings.plugins.brings.nothing')}</p> : <FieldList rows={rows} />}
    </section>
  );
}

function CopyIdButton({ id }: { readonly id: string }): React.JSX.Element {
  const t = useT();
  return <button type="button" data-plugin-copy="true" onClick={() => copyId(id)} className={BUTTON_CLASS}>{t('capabilities.plugins.action.copyId', { id })}</button>;
}

export function installedListSpec(deps: InstalledDeps): RecordListSpec<InstalledPluginView, null> {
  const { t } = deps;
  return {
    listKey: 'plugins',
    items: deps.plugins,
    idOf: (plugin) => plugin.id,
    row: (plugin) => installedRow(deps, plugin),
    filters: [
      { id: 'disabled', label: t('capabilities.plugins.filter.disabled'), test: (plugin) => !plugin.enabled },
      { id: 'project', label: t('capabilities.plugins.filter.project'), test: (plugin) => !canUninstall(plugin) },
    ],
    searchable: true,
    searchPlaceholder: t('capabilities.plugins.searchPlaceholder'),
    head: deps.head,
    readOnly: (plugin) => (canUninstall(plugin) ? null : t('settings.plugins.lock.project')),
    toDraft: () => null,
    renderForm: ({ item }) => (item === null ? null : <InstalledDetail plugin={item} accountLabel={deps.accountLabel} />),
    actions: (plugin) => <CopyIdButton id={plugin.id} />,
    remove: deps.uninstall,
    removeLabel: t('capabilities.plugins.action.uninstall'),
    removeConfirmLabel: t('settings.plugins.uninstallConfirm'),
    removeText: (plugin) => t('settings.plugins.uninstallText', { name: plugin.name }),
    empty: { title: t('capabilities.plugins.empty'), text: t(deps.catalogOffered ? 'settings.plugins.emptyText' : 'settings.plugins.emptyTextNoCatalog') },
    state: deps.state,
    onRetry: deps.onRetry,
  };
}

interface TabProps {
  readonly accounts: readonly Account[];
  readonly accountDir: string;
  readonly onAccount: (dir: string) => void;
  readonly data: PluginData;
  readonly action: PluginActionState;
}

function InstalledTab({ accounts, accountDir, onAccount, data, action }: TabProps): React.JSX.Element {
  const t = useT();
  const [catalog, setCatalog] = useState(false);
  const catalogOffered = useCatalogOffersKinds(PLUGIN_LIBRARY_KINDS);
  if (catalog) {
    const back = (): void => {
      setCatalog(false);
      data.reload();
    };
    return <CatalogList kinds={PLUGIN_LIBRARY_KINDS} preferredAccountDir={accountDir} backLabel={t('settings.plugins.backToInstalled')} onBack={back} />;
  }
  const head = (
    <>
      <HeadSelect choice={accountChoice(t, accounts, accountDir, onAccount)} />
      {catalogOffered && <button type="button" data-plugins-catalog="true" data-setting-label="settings.plugins.addFromCatalog" onClick={() => setCatalog(true)} className={BUTTON_CLASS}>{t('settings.plugins.addFromCatalog')}</button>}
    </>
  );
  const spec = installedListSpec({
    t,
    plugins: data.overview?.plugins ?? [],
    state: listState(t, data.error, data.overview !== null),
    accountLabel: accounts.find((account) => account.id === accountDir)?.alias ?? accountDir,
    head,
    toggle: (plugin, on) => action.run(on ? 'enable' : 'disable', plugin.name, plugin.marketplace),
    uninstall: (plugin) => action.runStrict('uninstall', plugin.name, plugin.marketplace),
    onRetry: data.reload,
    catalogOffered,
  });
  return <RecordList spec={spec} />;
}


interface DiscoverDeps {
  readonly t: Translate;
  readonly plugins: readonly DiscoverPluginView[];
  readonly state: RecordListState;
  readonly accountLabel: string;
  readonly busy: boolean;
  readonly head: React.ReactNode;
  readonly install: (plugin: DiscoverPluginView) => void;
  readonly onRetry: () => void;
}

function discoverRow(t: Translate, plugin: DiscoverPluginView): RecordRowView {
  const installs = plugin.installs === null ? undefined : t('capabilities.plugins.discover.installs', { count: plugin.installs });
  return {
    title: plugin.name,
    sub: plugin.description === '' ? undefined : plugin.description,
    side: plugin.installed ? t('capabilities.plugins.installed') : installs,
    dot: plugin.installed ? 'ok' : 'none',
    data: { 'data-discover-plugin': plugin.id, 'data-discover-installed': String(plugin.installed) },
  };
}

function DiscoverDetail({ plugin }: { readonly plugin: DiscoverPluginView }): React.JSX.Element {
  const t = useT();
  const rows: FieldRow[] = [{ id: 'marketplace', label: t('settings.plugins.field.marketplace'), value: plugin.marketplace }];
  if (plugin.author !== null) rows.unshift({ id: 'author', label: t('settings.plugins.field.author'), value: plugin.author });
  if (plugin.category !== null) rows.push({ id: 'category', label: t('settings.plugins.field.category'), value: plugin.category });
  if (plugin.installs !== null) rows.push({ id: 'installs', label: t('settings.plugins.field.installs'), value: String(plugin.installs) });
  return (
    <div data-plugin-detail={plugin.id} className="flex flex-col gap-[12px]">
      <FieldList rows={rows} />
      <p className="text-ui-md leading-[1.5] text-mg-ter">{t('capabilities.plugins.discover.note')}</p>
    </div>
  );
}

function DiscoverActions({ plugin, deps }: { readonly plugin: DiscoverPluginView; readonly deps: DiscoverDeps }): React.JSX.Element {
  const { t } = deps;
  const { homepage } = plugin;
  return (
    <span className="flex flex-wrap items-center gap-[6px]">
      {!plugin.installed && (
        <button type="button" data-plugin-install="true" disabled={deps.busy} onClick={() => deps.install(plugin)} className={PRIMARY_BUTTON_CLASS}>
          {t('settings.plugins.installIn', { account: deps.accountLabel })}
        </button>
      )}
      {homepage !== null && (
        <button type="button" data-plugin-homepage="true" onClick={() => void window.mage.openExternal(homepage)} className={BUTTON_CLASS}>
          {t('capabilities.plugins.action.homepage')}
        </button>
      )}
      <CopyIdButton id={plugin.id} />
    </span>
  );
}

export function discoverListSpec(deps: DiscoverDeps): RecordListSpec<DiscoverPluginView, null> {
  const { t } = deps;
  return {
    listKey: 'plugins-discover',
    items: deps.plugins,
    idOf: (plugin) => plugin.id,
    row: (plugin) => discoverRow(t, plugin),
    searchable: true,
    searchPlaceholder: t('settings.plugins.discoverSearch'),
    searchText: (plugin) => `${plugin.author ?? ''} ${plugin.marketplace}`,
    head: deps.head,
    toDraft: () => null,
    renderForm: ({ item }) => (item === null ? null : <DiscoverDetail plugin={item} />),
    actions: (plugin) => <DiscoverActions plugin={plugin} deps={deps} />,
    empty: { title: t('capabilities.plugins.discover.empty') },
    state: deps.state,
    onRetry: deps.onRetry,
  };
}

// Las dos cosas que el usuario debe saber antes de instalar: la carpeta es compartida y un marketplace sin catálogo.
function DiscoverNotes({ catalog }: { readonly catalog: PluginCatalogView }): React.JSX.Element {
  const t = useT();
  return (
    <>
      <div data-plugins-shared-warning="true"><Note kind="warn">{t('capabilities.plugins.discover.sharedFolder')}</Note></div>
      {catalog.marketplaces
        .filter((market) => market.state !== 'ok')
        .map((market) => (
          <div key={market.name} data-marketplace-missing={market.name}>
            <Note kind="warn">{t('capabilities.plugins.discover.marketplaceMissing', { name: market.name })}</Note>
          </div>
        ))}
    </>
  );
}

function DiscoverTab({ accounts, accountDir, onAccount, data, action }: TabProps): React.JSX.Element {
  const t = useT();
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [sort, setSort] = useState<DiscoverSort>('installs');
  const plugins = useMemo(() => (data.catalog === null ? [] : sortDiscover(filterByCategory(data.catalog.plugins, category), sort)), [data.catalog, category, sort]);
  const categories = categoriesOf(data.catalog?.plugins ?? []).map((id) => ({ id, label: id }));
  const head = (
    <>
      <HeadSelect choice={accountChoice(t, accounts, accountDir, onAccount)} />
      <HeadSelect choice={{ id: 'category', ariaLabel: t('capabilities.filter.aria'), value: category, options: [{ id: ALL_CATEGORIES, label: t('capabilities.plugins.category.all') }, ...categories], onChange: setCategory }} />
      <HeadSelect choice={{ id: 'sort', ariaLabel: t('capabilities.sort.aria'), value: sort, options: DISCOVER_SORTS.map((id) => ({ id, label: t(SORT_LABELS[id]) })), onChange: (value) => setSort(parseDiscoverSort(value)) }} />
    </>
  );
  const spec = discoverListSpec({
    t,
    plugins,
    state: listState(t, data.error, data.catalog !== null),
    accountLabel: accounts.find((account) => account.id === accountDir)?.alias ?? accountDir,
    busy: action.busy,
    head,
    install: (plugin) => action.run('install', plugin.name, plugin.marketplace),
    onRetry: data.reload,
  });
  return (
    <div className="flex flex-col gap-[10px]">
      {data.catalog !== null && <DiscoverNotes catalog={data.catalog} />}
      <RecordList spec={spec} />
    </div>
  );
}


// Flechas izquierda/derecha entre las dos pestañas. Se para el evento: el tablist de Ajustes, que envuelve a este,
// también escucha flechas.
function moveTab(e: React.KeyboardEvent<HTMLDivElement>, current: PluginTab, setTab: (id: PluginTab) => void): void {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  e.preventDefault();
  e.stopPropagation();
  const next: PluginTab = current === 'mine' ? 'discover' : 'mine';
  setTab(next);
  e.currentTarget.querySelector<HTMLElement>(`[data-capability-tab="${next}"]`)?.focus();
}

function PluginTabs({ tab, onTab, counts }: { readonly tab: PluginTab; readonly onTab: (tab: PluginTab) => void; readonly counts: Readonly<Record<PluginTab, number | null>> }): React.JSX.Element {
  const t = useT();
  return (
    <div role="tablist" aria-label={t('settings.plugins.tabsAria')} onKeyDown={(e) => moveTab(e, tab, onTab)} className="flex gap-[4px] border-b border-mg-border-subtle">
      {TABS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="tab"
          aria-selected={tab === item.id}
          tabIndex={tab === item.id ? 0 : -1}
          data-capability-tab={item.id}
          onClick={() => onTab(item.id)}
          className={`-mb-px border-b-2 px-[10px] py-[5px] text-ui-lg ${tab === item.id ? 'border-mg-focus font-semibold text-mg-body' : 'border-transparent text-mg-sec hover:text-mg-body'}`}
        >
          {t(item.label)} {counts[item.id] !== null && <span className="font-mono text-ui-sm text-mg-muted">{counts[item.id]}</span>}
        </button>
      ))}
    </div>
  );
}

// Los plugins de Claude: instalados y «Descubrir», con los gestores de su CLI.
function ClaudePlugins(): React.JSX.Element {
  const t = useT();
  const { accounts, accountDir, setAccountDir } = useClaudeAccountChoice();
  const [tab, setTab] = useState<PluginTab>('mine');
  const data = usePluginData(accountDir);
  const action = usePluginAction(accountDir, data.reload);
  if (accountDir === null) return <p className="text-ui-lg text-mg-muted">{t('capabilities.noClaudeAccounts')}</p>;
  const counts = { mine: data.overview?.plugins.length ?? null, discover: data.catalog?.plugins.length ?? null };
  const tabProps: TabProps = { accounts, accountDir, onAccount: setAccountDir, data, action };
  return (
    <div data-capabilities-page="plugins" className="flex flex-col gap-[10px]">
      <PluginTabs tab={tab} onTab={setTab} counts={counts} />
      <ActionNotice busy={action.busy} notice={action.notice} />
      <div role="tabpanel" className="flex flex-col gap-[10px]">
        {tab === 'mine' ? <InstalledTab {...tabProps} /> : <DiscoverTab {...tabProps} />}
      </div>
    </div>
  );
}

// Cada proveedor muestra SOLO sus plugins, en su formato: Claude como siempre y Codex y Gemini en solo lectura. Con «Todos» salen
// uno debajo de otro con su título, nunca mezclados en una lista.
export function PluginsPage(): React.JSX.Element {
  const filter = useProviderFilter();
  const all = filter === 'all';
  return (
    <SettingsPage wide>
      {filter === 'other' && <NothingForProvider filter={filter} />}
      {showsProvider(filter, 'claude') && (
        <div data-plugins-provider="claude" className="flex flex-col gap-[6px]">
          {all && <h3 className="text-ui-base font-medium text-mg-ter">Claude</h3>}
          <ClaudePlugins />
        </div>
      )}
      {showsProvider(filter, 'codex') && <ProviderPluginsGroup provider="codex" />}
      {showsProvider(filter, 'agy') && <ProviderPluginsGroup provider="agy" />}
    </SettingsPage>
  );
}
