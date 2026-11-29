import { useMemo, useState } from 'react';
import type { LibraryAccountView, LibraryEngine, LibraryEntryView, LibraryInstallView, LibraryKind, LibraryView } from '@shared/ipc';
import type { Translate } from '@shared/i18n/translator';
import { useT } from '../../../i18n/uiLanguage';
import { CardCompatibility, CardSource, CardStatus, NoticeBand } from './LibrarySection';
import { LibraryPreviewDialog } from './LibraryPreviewDialog';
import {
  cardActions,
  entriesOfKinds,
  indexInstalls,
  installKey,
  installStatus,
  kindKey,
  selectedAccount,
  type CardAction,
  type InstallStatus,
} from './libraryModel';
import { RecordList, type RecordListSpec } from './RecordList';
import { BUTTON_CLASS } from './SettingsKit';
import { useLibraryCatalog } from './useLibraryCatalog';

// «Añadir desde el catálogo»: el catálogo de Mage de unos tipos (skills, MCP o plugins) como una lista de registros para
// UNA cuenta (Claude o Codex). La columna maestra cambia a «modo catálogo» con la vuelta a lo del usuario y el selector
// «Para: <cuenta>». La instalación solo se ofrece dentro de la vista previa, que no escribe ni ejecuta nada.

const ENGINE_NAMES: Readonly<Record<LibraryEngine, string>> = { claude: 'Claude', codex: 'Codex' };
const DOT_BY_STATUS = { installed: 'ok', disabled: 'off', none: 'none' } as const satisfies Record<InstallStatus, string>;
const ACTION_KEYS = {
  preview: 'library.action.preview',
  enable: 'library.action.enable',
  disable: 'library.action.disable',
  update: 'library.action.update',
  remove: 'library.action.remove',
} as const satisfies Record<CardAction, string>;

interface CatalogSpecDeps {
  readonly t: Translate;
  readonly entries: readonly LibraryEntryView[];
  readonly installs: ReadonlyMap<string, LibraryInstallView>;
  readonly account: LibraryAccountView | null;
  readonly busy: boolean;
  readonly head: React.ReactNode;
  readonly state: RecordListSpec<LibraryEntryView, null>['state'];
  readonly onAction: (action: CardAction, entry: LibraryEntryView) => void;
}

function installOf(deps: CatalogSpecDeps, entry: LibraryEntryView): LibraryInstallView | null {
  if (deps.account === null) return null;
  return deps.installs.get(installKey(entry.id, deps.account.engine, deps.account.accountDir)) ?? null;
}

function sideText(t: Translate, status: InstallStatus, entry: LibraryEntryView): string {
  if (status === 'installed') return t('settings.catalog.installed');
  if (status === 'disabled') return t('settings.catalog.disabled');
  return entry.version;
}

export function catalogSpec(deps: CatalogSpecDeps): RecordListSpec<LibraryEntryView, null> {
  const { t } = deps;
  return {
    listKey: 'catalog',
    items: deps.entries,
    idOf: (entry) => entry.id,
    row: (entry) => {
      const status = installStatus(installOf(deps, entry));
      return {
        title: entry.title,
        sub: `${t(kindKey(entry.kind))} · ${entry.summary}`,
        dot: DOT_BY_STATUS[status],
        side: sideText(t, status, entry),
        data: { 'data-library-entry': entry.id, 'data-library-status': status },
      };
    },
    searchable: true,
    searchPlaceholder: t('settings.catalog.search'),
    head: deps.head,
    toDraft: () => null,
    renderForm: ({ item }) => (item === null ? null : <CatalogDetail entry={item} install={installOf(deps, item)} />),
    actions: (entry) => (
      <span className="flex flex-wrap items-center gap-[6px]">
        {cardActions(installOf(deps, entry)).map((action) => (
          <button key={action} type="button" data-library-action={action} disabled={deps.busy || deps.account === null} onClick={() => deps.onAction(action, entry)} className={BUTTON_CLASS}>
            {t(ACTION_KEYS[action])}
          </button>
        ))}
      </span>
    ),
    empty: { title: t('settings.catalog.emptyTitle'), text: t('settings.catalog.emptyText') },
    state: deps.state,
  };
}

// Lo que dice una ficha: quién la publica, de dónde sale, con qué cuenta y sistema es compatible y qué ejecuta.
function CatalogDetail({ entry, install }: { readonly entry: LibraryEntryView; readonly install: LibraryInstallView | null }): React.JSX.Element {
  return (
    <div data-library-detail={entry.id} className="flex flex-col gap-[4px] text-[10.5px] text-mg-sec">
      <p lang="en" className="text-[11.5px] text-mg-body2">{entry.summary}</p>
      <CardSource entry={entry} />
      <CardCompatibility entry={entry} />
      <CardStatus entry={entry} install={install} />
    </div>
  );
}

function CatalogHead({ account, accounts, backLabel, onBack, onAccount }: {
  readonly account: LibraryAccountView | null;
  readonly accounts: readonly LibraryAccountView[];
  readonly backLabel: string;
  readonly onBack: () => void;
  readonly onAccount: (dir: string) => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex w-full flex-wrap items-center gap-[8px]">
      <button type="button" data-catalog-back="true" onClick={onBack} className="text-[11.5px] text-mg-body2 hover:text-mg-text">{backLabel}</button>
      {account !== null && (
        <label className="ml-auto flex items-center gap-[6px] text-[11px] text-mg-ter">
          {t('settings.catalog.for')}
          <select
            data-library-account
            aria-label={t('library.account.label')}
            value={account.accountDir}
            onChange={(e) => onAccount(e.target.value)}
            className="min-w-0 rounded-[7px] border border-mg-border-ctrl bg-mg-window px-[7px] py-[4px] text-[11.5px] text-mg-body"
          >
            {accounts.map((item) => (
              <option key={item.accountDir} value={item.accountDir}>{t('library.account.option', { engine: ENGINE_NAMES[item.engine], label: item.label })}</option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

function listState(view: LibraryView | null, error: string | null): CatalogSpecDeps['state'] {
  if (view !== null) return 'ready';
  return error === null ? 'loading' : { error };
}

export interface CatalogListProps {
  readonly kinds: readonly LibraryKind[];
  // La cuenta con la que se abre el selector «Para:» si el catálogo la conoce; si no, la primera.
  readonly preferredAccountDir: string | null;
  readonly backLabel: string;
  readonly onBack: () => void;
}

export function CatalogList({ kinds, preferredAccountDir, backLabel, onBack }: CatalogListProps): React.JSX.Element {
  const t = useT();
  const { view, notice, busy, apply } = useLibraryCatalog();
  const [picked, setPicked] = useState<string | null>(null);
  const [previewOf, setPreviewOf] = useState<string | null>(null);
  const account = view === null ? null : selectedAccount(view, picked ?? preferredAccountDir);
  const entries = useMemo(() => (view === null ? [] : entriesOfKinds(view.entries, kinds)), [view, kinds]);
  const installs = useMemo(() => indexInstalls(view?.installs ?? []), [view]);
  const install = async (id: string, secrets?: Readonly<Record<string, string>>): Promise<void> => {
    if (account === null) return;
    await apply('install', account, id, secrets);
    setPreviewOf(null);
  };
  const onAction = (action: CardAction, entry: LibraryEntryView): void => {
    if (action === 'preview') setPreviewOf(entry.id);
    else if (account !== null) void apply(action, account, entry.id);
  };
  const head = <CatalogHead account={account} accounts={view?.accounts ?? []} backLabel={backLabel} onBack={onBack} onAccount={setPicked} />;
  const spec = catalogSpec({ t, entries, installs, account, busy, head, state: listState(view, notice?.kind === 'error' ? notice.text : null), onAction });
  const previewEntry = view?.entries.find((entry) => entry.id === previewOf) ?? null;
  return (
    <div data-catalog-list="true" className="flex flex-col gap-[10px]">
      {notice !== null && <NoticeBand notice={notice} />}
      {view !== null && account === null && <p className="text-[11px] text-mg-muted">{t('library.account.none')}</p>}
      <RecordList spec={spec} />
      {previewEntry !== null && account !== null && (
        <LibraryPreviewDialog entry={previewEntry} account={account} busy={busy} onInstall={(secrets) => void install(previewEntry.id, secrets)} onClose={() => setPreviewOf(null)} />
      )}
    </div>
  );
}
