import { useEffect, useMemo, useState } from 'react';
import { ARTIFACT_VIEWER_SESSION_ID, type AccountArtifacts, type ArtifactRel, type ArtifactSummary } from '@shared/artifactLibrary';
import { useT } from '../../i18n/uiLanguage';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { describeError } from '../describeError';
import {
  filterArtifacts,
  flattenArtifacts,
  itemKey,
  listErrors,
  listKey,
  morePages,
  NO_FILTERS,
  reconcileFilters,
  typeOptions,
  withMorePage,
  type ArtifactFilters,
  type ListFailure,
  type MoreRequest,
} from '../artifactsLibraryModel';
import { artifactsSource } from '../artifactsSource';
import { useWorkbenchStore } from '../workbenchStore';
import { ArtifactsFilters, ArtifactsGrid, ListFailureLine, LoadMoreButton } from './ArtifactsGallery';
import { ViewerPane, type ViewerErrorKind, type ViewerRequest } from './ArtifactsViewerPane';
import { Icon } from './Icon';
import { DIALOG_PANEL_CLASS, DIALOG_SCRIM_CLASS } from './dialogSkin';

// Pantalla «Artifacts»: todos los artifacts de todas las cuentas de Claude por suscripción (los creados y los
// compartidos con cada una) en una galería de tarjetas con filtros, y el visor en un cajón a la derecha. El visor es el
// navegador de Mage (la misma barra y la misma vista aislada) con el id reservado del visor y la sesión web de claude.ai
// de la cuenta: no necesita ninguna conversación. Se abre desde el panel «Artifacts» («Todos los artifacts»).

export function ArtifactsLibraryView(): React.JSX.Element | null {
  const open = useWorkbenchStore((s) => s.artifactsLibraryOpen);
  return open ? <ArtifactsLibraryDialog /> : null;
}

type Load = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly entries: readonly AccountArtifacts[] } | { readonly kind: 'error'; readonly message: string };

function warnClose(err: unknown): void {
  console.warn('No se pudo cerrar el visor de artifacts', describeError(err));
}

function useArtifactLists() {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [round, setRound] = useState({ n: 0, refresh: false });
  const [loadingMore, setLoadingMore] = useState<ReadonlySet<string>>(new Set());
  const [moreErrors, setMoreErrors] = useState<Readonly<Record<string, string>>>({});
  useEffect(() => {
    let alive = true;
    setLoad((current) => (current.kind === 'ready' ? current : { kind: 'loading' }));
    artifactsSource
      .list({ refresh: round.refresh })
      .then((entries) => alive && setLoad({ kind: 'ready', entries }))
      .catch((err: unknown) => alive && setLoad({ kind: 'error', message: describeError(err) }));
    return () => {
      alive = false;
    };
  }, [round]);
  const more = (accountId: string, rel: ArtifactRel, pageToken: string): void => {
    const key = listKey(accountId, rel);
    setLoadingMore((s) => new Set(s).add(key));
    setMoreErrors(({ [key]: _gone, ...rest }) => rest);
    artifactsSource
      .more({ accountId, rel, pageToken })
      .then((page) => setLoad((current) => (current.kind === 'ready' ? { kind: 'ready', entries: withMorePage(current.entries, page) } : current)))
      .catch((err: unknown) => setMoreErrors((errors) => ({ ...errors, [key]: describeError(err) })))
      .finally(() => setLoadingMore((s) => new Set([...s].filter((k) => k !== key))));
  };
  const moreAll = (requests: readonly MoreRequest[]): void => requests.forEach((request) => more(request.accountId, request.rel, request.pageToken));
  return { load, loadingMore, moreErrors, moreAll, refresh: () => setRound((r) => ({ n: r.n + 1, refresh: true })) };
}

// Lo que la galería deriva de las listas y de los filtros (vacío mientras no hay listas).
interface GalleryData {
  readonly filters: ArtifactFilters;
  readonly total: number;
  readonly shown: readonly ArtifactSummary[];
  readonly accounts: readonly string[];
  readonly types: readonly string[];
  readonly errors: readonly ListFailure[];
  readonly more: readonly MoreRequest[];
}

function useGalleryData(load: Load, filters: ArtifactFilters): GalleryData {
  return useMemo(() => {
    if (load.kind !== 'ready') return { filters, total: 0, shown: [], accounts: [], types: [], errors: [], more: [] };
    const all = flattenArtifacts(load.entries);
    const effective = reconcileFilters(filters, load.entries);
    return {
      filters: effective,
      total: all.length,
      shown: filterArtifacts(all, effective),
      accounts: load.entries.map((entry) => entry.accountId),
      types: typeOptions(all),
      errors: listErrors(load.entries),
      more: morePages(load.entries, effective),
    };
  }, [load, filters]);
}

// Cambia el estado de la petición solo si sigue siendo la del artifact `key`: una respuesta tardía de otro no la pisa.
type SetRequest = React.Dispatch<React.SetStateAction<ViewerRequest | null>>;
function updateRequest(set: SetRequest, key: string, change: (request: ViewerRequest) => ViewerRequest): void {
  set((current) => (current !== null && itemKey(current.item) === key ? change(current) : current));
}

function useViewer() {
  const [request, setRequest] = useState<ViewerRequest | null>(null);
  const failWith = (key: string, kind: ViewerErrorKind) => (err: unknown): void =>
    updateRequest(setRequest, key, (r) => ({ ...r, step: kind === 'open' ? 'error' : r.step, error: { kind, message: describeError(err) } }));
  // `skipSessionCheck`: «Ya he iniciado sesión: abrir» navega aunque main no vea la cookie.
  const open = (item: ArtifactSummary, skipSessionCheck = false): void => {
    const key = itemKey(item);
    setRequest({ item, step: 'checking', error: null });
    artifactsSource
      .open({ accountId: item.accountId, url: item.openUrl, skipSessionCheck })
      .then(({ webSession }) => updateRequest(setRequest, key, (r) => ({ ...r, step: webSession || skipSessionCheck ? 'opened' : 'needs-login' })))
      .catch(failWith(key, 'open'));
  };
  const login = (item: ArtifactSummary): void => {
    const key = itemKey(item);
    updateRequest(setRequest, key, (r) => ({ ...r, step: 'logging-in', error: null }));
    artifactsSource.webLogin({ accountId: item.accountId, url: item.openUrl }).catch(failWith(key, 'open'));
  };
  const logout = (item: ArtifactSummary): void => {
    const key = itemKey(item);
    artifactsSource
      .webLogout({ accountId: item.accountId })
      .then(() => updateRequest(setRequest, key, (r) => ({ ...r, step: 'needs-login', error: null })))
      .catch(failWith(key, 'logout'));
  };
  const close = (): void => {
    setRequest(null);
    window.mage.browserClose(ARTIFACT_VIEWER_SESSION_ID).catch(warnClose);
  };
  // La URL real en el navegador del sistema; un fallo se enseña en el visor.
  const openOutside = (item: ArtifactSummary): void => {
    artifactsSource.openOutside(item.openUrl).catch((err: unknown) => {
      const error = { kind: 'open', message: describeError(err) } as const;
      setRequest((current) => (current !== null && itemKey(current.item) === itemKey(item) ? { ...current, error } : { item, step: 'error', error }));
    });
  };
  return { request, open, login, logout, close, openOutside };
}

function ArtifactsLibraryDialog(): React.JSX.Element {
  const closeLibrary = useWorkbenchStore((s) => s.closeArtifactsLibrary);
  const dialogRef = useDialogA11y({ onClose: closeLibrary });
  const lists = useArtifactLists();
  const viewer = useViewer();
  const [filters, setFilters] = useState<ArtifactFilters>(NO_FILTERS);
  const data = useGalleryData(lists.load, filters);
  // Cerrar la pantalla libera la vista del visor (y su partición).
  useEffect(() => () => void window.mage.browserClose(ARTIFACT_VIEWER_SESSION_ID).catch(warnClose), []);
  const current = viewer.request?.item ?? null;
  return (
    <div className={`${DIALOG_SCRIM_CLASS} z-50 flex items-center justify-center`} onClick={closeLibrary}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="artifacts-library-title" data-artifacts-library="true" onClick={(e) => e.stopPropagation()} className={`flex h-[min(90vh,900px)] w-[min(96vw,1400px)] flex-col overflow-hidden ${DIALOG_PANEL_CLASS}`}>
        <LibraryHeader count={lists.load.kind === 'ready' ? { shown: data.shown.length, total: data.total } : null} onRefresh={lists.refresh} onClose={closeLibrary} />
        <div className="flex min-h-0 flex-1">
          <GalleryPane lists={lists} data={data} selectedKey={current === null ? null : itemKey(current)} onFilters={setFilters} onOpen={viewer.open} />
          {viewer.request !== null && (
            <aside className="flex w-[540px] max-w-[60%] flex-none border-l border-mg-border-subtle">
              <ViewerPane
                request={viewer.request}
                onLogin={() => current !== null && viewer.login(current)}
                onOpenAnyway={() => current !== null && viewer.open(current, true)}
                onOpenOutside={() => current !== null && viewer.openOutside(current)}
                onLogout={() => current !== null && viewer.logout(current)}
                onClose={viewer.close}
              />
            </aside>
          )}
        </div>
      </div>
    </div>
  );
}

interface GalleryPaneProps {
  readonly lists: ReturnType<typeof useArtifactLists>;
  readonly data: GalleryData;
  readonly selectedKey: string | null;
  readonly onFilters: (filters: ArtifactFilters) => void;
  readonly onOpen: (item: ArtifactSummary) => void;
}

// Filtros, líneas de error, cuadrícula y «Cargar más» (o el estado de carga / error / sin cuentas).
function GalleryPane({ lists, data, selectedKey, onFilters, onOpen }: GalleryPaneProps): React.JSX.Element {
  const t = useT();
  const { load } = lists;
  if (load.kind === 'loading') return <p className="flex-1 p-[18px] text-ui-md text-mg-muted">{t('artifactsLibrary.loading')}</p>;
  if (load.kind === 'error') return <p role="alert" className="flex-1 p-[18px] text-ui-md text-mg-danger">{t('artifactsLibrary.loadError', { error: load.message })}</p>;
  if (load.entries.length === 0) return <p className="flex-1 p-[18px] text-ui-md text-mg-muted">{t('artifactsLibrary.noAccounts')}</p>;
  const busy = data.more.some((request) => lists.loadingMore.has(listKey(request.accountId, request.rel)));
  return (
    <section data-artifacts-gallery className="flex min-w-0 flex-1 flex-col">
      <ArtifactsFilters filters={data.filters} accounts={data.accounts} types={data.types} onChange={onFilters} />
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {data.errors.map((failure) => <ListFailureLine key={listKey(failure.accountId, failure.rel)} failure={failure} />)}
        {Object.entries(lists.moreErrors).map(([key, message]) => <p key={key} role="alert" className="px-[18px] py-[4px] text-ui-md text-mg-danger">{message}</p>)}
        <ArtifactsGrid items={data.shown} selectedKey={selectedKey} onOpen={onOpen} />
        {data.more.length > 0 && <LoadMoreButton busy={busy} onClick={() => lists.moreAll(data.more)} />}
      </div>
    </section>
  );
}

interface LibraryCount {
  readonly shown: number;
  readonly total: number;
}

function LibraryHeader({ count, onRefresh, onClose }: { readonly count: LibraryCount | null; readonly onRefresh: () => void; readonly onClose: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <header className="flex items-center gap-[10px] border-b border-mg-border-subtle p-[12px_18px]">
      <h2 id="artifacts-library-title" className="text-ui-2xl font-semibold text-mg-text">{t('artifactsLibrary.title')}</h2>
      {count !== null && <span data-artifacts-count className="text-ui-md text-mg-muted">{t('artifactsLibrary.countOf', { shown: count.shown, total: count.total })}</span>}
      <span className="flex-1" />
      <button data-artifacts-refresh onClick={onRefresh} className="flex items-center gap-[5px] rounded-mg-ctl border border-mg-border-emph px-[9px] py-[3px] text-ui-sm text-mg-body2 hover:bg-mg-hover">
        <Icon name="refresh" size={12} />
        {t('artifactsLibrary.refresh')}
      </button>
      <button onClick={onClose} aria-label={t('artifactsLibrary.close')} className="grid h-[24px] w-[24px] place-items-center rounded-mg-ctl text-mg-muted hover:bg-mg-hover hover:text-mg-body">
        <Icon name="close" size={13} />
      </button>
    </header>
  );
}

