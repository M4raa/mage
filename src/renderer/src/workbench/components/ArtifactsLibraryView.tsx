import { useEffect, useState } from 'react';
import { ARTIFACT_VIEWER_SESSION_ID, type AccountArtifacts, type ArtifactRel, type ArtifactSummary } from '@shared/artifactLibrary';
import { useT } from '../../i18n/uiLanguage';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { describeError } from '../describeError';
import { withMorePage } from '../artifactsLibraryModel';
import { artifactsSource } from '../artifactsSource';
import { useWorkbenchStore } from '../workbenchStore';
import { ArtifactsLibraryList, itemKey, listKey } from './ArtifactsLibraryList';
import { ViewerPane, type ViewerErrorKind, type ViewerRequest } from './ArtifactsViewerPane';
import { Icon } from './Icon';

// Pantalla «Artifacts»: todos los artifacts de todas las cuentas de Claude por suscripción (los creados y los
// compartidos con cada una), a la izquierda, y el visor a la derecha. El visor es el navegador de Mage (la misma barra
// y la misma vista aislada) con el id reservado del visor y la sesión web de claude.ai de la cuenta: no necesita
// ninguna conversación. Se abre desde el panel «Artifacts» («Todos los artifacts»).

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
  return { load, loadingMore, moreErrors, more, refresh: () => setRound((r) => ({ n: r.n + 1, refresh: true })) };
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
  const t = useT();
  const closeLibrary = useWorkbenchStore((s) => s.closeArtifactsLibrary);
  const dialogRef = useDialogA11y({ onClose: closeLibrary });
  const lists = useArtifactLists();
  const viewer = useViewer();
  // Cerrar la pantalla libera la vista del visor (y su partición).
  useEffect(() => () => void window.mage.browserClose(ARTIFACT_VIEWER_SESSION_ID).catch(warnClose), []);
  const current = viewer.request?.item ?? null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-mg-scrim" onClick={closeLibrary}>
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="artifacts-library-title" data-artifacts-library="true" onClick={(e) => e.stopPropagation()} className="flex h-[min(90vh,900px)] w-[min(96vw,1400px)] flex-col overflow-hidden rounded-[11px] border border-mg-border-pop bg-mg-panel text-[12px] mg-shadow-modal">
        <LibraryHeader onRefresh={lists.refresh} onClose={closeLibrary} />
        <div className="flex min-h-0 flex-1">
          <nav aria-label={t('artifactsLibrary.listAria')} className="flex w-[320px] flex-none flex-col overflow-y-auto border-r border-mg-border-subtle">
            {lists.load.kind === 'loading' && <p className="p-[12px] text-[11px] text-mg-muted">{t('artifactsLibrary.loading')}</p>}
            {lists.load.kind === 'error' && <p role="alert" className="p-[12px] text-[11px] text-mg-danger">{t('artifactsLibrary.loadError', { error: lists.load.message })}</p>}
            {lists.load.kind === 'ready' && (
              <ArtifactsLibraryList entries={lists.load.entries} selectedKey={current === null ? null : itemKey(current)} loadingMore={lists.loadingMore} moreErrors={lists.moreErrors} onOpen={viewer.open} onOpenOutside={viewer.openOutside} onMore={lists.more} />
            )}
          </nav>
          <ViewerPane
            request={viewer.request}
            onLogin={() => current !== null && viewer.login(current)}
            onOpenAnyway={() => current !== null && viewer.open(current, true)}
            onOpenOutside={() => current !== null && viewer.openOutside(current)}
            onLogout={() => current !== null && viewer.logout(current)}
            onClose={viewer.close}
          />
        </div>
      </div>
    </div>
  );
}

function LibraryHeader({ onRefresh, onClose }: { readonly onRefresh: () => void; readonly onClose: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <header className="flex items-center gap-[10px] border-b border-mg-border-subtle p-[12px_18px]">
      <h2 id="artifacts-library-title" className="flex-1 text-[14px] font-semibold text-mg-text">{t('artifactsLibrary.title')}</h2>
      <button data-artifacts-refresh onClick={onRefresh} className="flex items-center gap-[5px] rounded-[6px] border border-mg-border-emph px-[9px] py-[3px] text-[10.5px] text-mg-body2 hover:bg-mg-hover">
        <Icon name="refresh" size={12} />
        {t('artifactsLibrary.refresh')}
      </button>
      <button onClick={onClose} aria-label={t('artifactsLibrary.close')} className="grid h-[24px] w-[24px] place-items-center rounded-[6px] text-mg-muted hover:bg-mg-hover hover:text-mg-body">
        <Icon name="close" size={13} />
      </button>
    </header>
  );
}

