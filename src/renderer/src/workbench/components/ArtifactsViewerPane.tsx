import { ARTIFACT_VIEWER_SESSION_ID, type ArtifactSummary } from '@shared/artifactLibrary';
import { useT } from '../../i18n/uiLanguage';
import { viewerPhase, type ViewerPhase, type ViewerStep } from '../artifactsLibraryModel';
import { BrowserPanelBody } from '../browser/BrowserPanel';
import { useBrowserStore } from '../browser/browserStore';
import { useAccountLabel } from './ArtifactsLibraryList';
import { Icon } from './Icon';

// Lado derecho de la pantalla «Artifacts»: el visor. Carga la URL real del artifact en el navegador de Mage con la sesión
// web de claude.ai de la cuenta. Sin esa sesión no enseña la vista nativa (va encima del DOM y taparía el panel): explica
// cómo iniciarla. La lógica de las fases vive en `artifactsLibraryModel.ts`.

export type ViewerErrorKind = 'open' | 'logout';

// Lo que se pidió abrir y en qué punto está.
export interface ViewerRequest {
  readonly item: ArtifactSummary;
  readonly step: ViewerStep;
  readonly error: { readonly kind: ViewerErrorKind; readonly message: string } | null;
}

export interface ViewerPaneProps {
  readonly request: ViewerRequest | null;
  readonly onLogin: () => void;
  readonly onOpenAnyway: () => void;
  readonly onOpenOutside: () => void;
  readonly onLogout: () => void;
  readonly onClose: () => void;
}

// Valor de `data-artifacts-viewer` de cada fase (`empty` = nada pedido todavía).
const PHASE_ATTRIBUTE: Readonly<Record<ViewerPhase, string>> = {
  idle: 'empty',
  checking: 'checking',
  needsLogin: 'needs-login',
  loggingIn: 'logging-in',
  open: 'open',
  error: 'error',
};

const BUTTON = 'rounded-[6px] border border-mg-border-ctrl px-[9px] py-[3px] text-[10.5px] text-mg-body2 hover:bg-mg-hover';

export function ViewerPane(props: ViewerPaneProps): React.JSX.Element {
  const state = useBrowserStore((s) => s.states[ARTIFACT_VIEWER_SESSION_ID] ?? null);
  const { request, ...handlers } = props;
  const phase: ViewerPhase =
    request === null ? 'idle' : viewerPhase({ step: request.step, artifactUrl: request.item.openUrl, browserUrl: state?.url ?? null });
  return (
    <main data-artifacts-viewer={PHASE_ATTRIBUTE[phase]} className="flex min-w-0 flex-1 flex-col">
      {request !== null && <ViewerHeader request={request} phase={phase} {...handlers} />}
      {request !== null && <ViewerFailure request={request} />}
      <ViewerBody phase={phase} request={request} state={state} {...handlers} />
    </main>
  );
}

type ViewerHandlers = Omit<ViewerPaneProps, 'request'>;

function ViewerHeader({ request, phase, onOpenOutside, onLogout, onClose }: ViewerHandlers & { readonly request: ViewerRequest; readonly phase: ViewerPhase }): React.JSX.Element {
  const t = useT();
  const account = useAccountLabel(request.item.accountId);
  const title = request.item.title.length === 0 ? t('artifactsLibrary.untitled') : request.item.title;
  return (
    <header className="flex flex-col gap-[2px] border-b border-mg-border-subtle p-[8px_12px]">
      <div className="flex items-center gap-[8px]">
        <h3 data-artifacts-viewer-title className="min-w-0 flex-1 truncate text-[12px] font-semibold text-mg-text">{title}</h3>
        <button data-artifacts-open-outside onClick={onOpenOutside} className={BUTTON}>{t('artifactsLibrary.openOutside')}</button>
        <button onClick={onClose} aria-label={t('artifactsLibrary.closeViewer')} className="grid h-[22px] w-[22px] place-items-center rounded-[6px] text-mg-muted hover:bg-mg-hover hover:text-mg-body">
          <Icon name="close" size={12} />
        </button>
      </div>
      <p className="flex items-center gap-[8px] text-[10.5px] text-mg-muted">
        <span data-artifacts-viewer-account>{t('artifactsLibrary.accountSession', { account })}</span>
        {phase === 'open' && <button data-artifacts-web-logout onClick={onLogout} className="underline hover:text-mg-body">{t('artifactsLibrary.webLogout')}</button>}
      </p>
    </header>
  );
}

interface ViewerBodyProps extends ViewerHandlers {
  readonly request: ViewerRequest | null;
  readonly phase: ViewerPhase;
  readonly state: Parameters<typeof BrowserPanelBody>[0]['state'];
}

function ViewerBody({ phase, request, state, ...props }: ViewerBodyProps): React.JSX.Element | null {
  const t = useT();
  if (request === null) return <p className="m-auto max-w-[420px] p-[14px] text-center text-[11px] text-mg-muted">{t('artifactsLibrary.viewerHint')}</p>;
  const title = request.item.title.length === 0 ? t('artifactsLibrary.untitled') : request.item.title;
  if (phase === 'checking') return <p role="status" className="px-[12px] py-[6px] text-[11px] text-mg-muted">{t('artifactsLibrary.opening', { title })}</p>;
  if (phase === 'needsLogin') return <NeedsLoginPanel accountId={request.item.accountId} {...props} />;
  if (phase === 'error') return null;
  return (
    <>
      {phase === 'loggingIn' && <p role="status" className="px-[12px] py-[6px] text-[11px] text-mg-muted">{t('artifactsLibrary.loggingIn')}</p>}
      {state !== null && <BrowserPanelBody sessionId={ARTIFACT_VIEWER_SESSION_ID} state={state} place="viewer" />}
    </>
  );
}

// El fallo de abrir el artifact o de cerrar la sesión, sobre el cuerpo (que sigue donde estaba).
function ViewerFailure({ request }: { readonly request: ViewerRequest }): React.JSX.Element | null {
  const t = useT();
  const failure = request.error;
  if (failure === null) return null;
  const title = request.item.title.length === 0 ? t('artifactsLibrary.untitled') : request.item.title;
  const text = failure.kind === 'logout'
    ? t('artifactsLibrary.webLogoutError', { error: failure.message })
    : t('artifactsLibrary.openError', { title, error: failure.message });
  return <p role="alert" className="px-[12px] py-[6px] text-[11px] text-mg-danger">{text}</p>;
}

function NeedsLoginPanel({ accountId, onLogin, onOpenAnyway }: Pick<ViewerPaneProps, 'onLogin' | 'onOpenAnyway'> & { readonly accountId: string }): React.JSX.Element {
  const t = useT();
  const account = useAccountLabel(accountId);
  return (
    <div className="m-auto flex max-w-[460px] flex-col items-center gap-[10px] p-[16px] text-center">
      <h4 className="text-[12.5px] font-semibold text-mg-text">{t('artifactsLibrary.needsLogin.title', { account })}</h4>
      <p className="text-[11px] text-mg-muted">{t('artifactsLibrary.needsLogin.body')}</p>
      <div className="flex flex-wrap justify-center gap-[8px]">
        <button data-artifacts-web-login onClick={onLogin} className={BUTTON}>{t('artifactsLibrary.needsLogin.login')}</button>
        <button data-artifacts-open-anyway onClick={onOpenAnyway} className={BUTTON}>{t('artifactsLibrary.needsLogin.openAnyway')}</button>
      </div>
    </div>
  );
}
