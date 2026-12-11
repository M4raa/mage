import { useEffect, useState } from 'react';
import type { GhPullRequest, GhRun } from '@shared/gh';
import { Icon } from './Icon';
import { isTurnLive, useWorkbenchStore } from '../workbenchStore';
import { gitActionsView } from '../gitActionsModel';
import { useGitActionRunner } from './useGitActionRunner';
import { ghNoticeView, prBarView } from '../chatInfoView';
import { worktreeOfCwd } from '@shared/worktree';
import { reportActionError } from '../notificationStore';
import { t as translate, useT } from '../../i18n/uiLanguage';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import { describeError } from '../describeError';
import { prKeyFromUrl } from '../prPanelModel';
import { usePanelLayoutStore } from '../panelLayoutStore';
import type { CiFixWork } from '../ciMonitorEvent';

// Barra de PR/CI de la sesión: el PR vinculado con sus checks, «Subir cambios», el arreglo del CI ofrecido y, al desplegarla, los que
// fallan, los runs (relanzar o cancelar), el auto-merge y la casilla de ofrecer el arreglo. Sin PR en la rama no pinta
// nada. Sin gh o sin sesión, un aviso descartable para siempre.
//
// Va en la fila de informacion del chat; el detalle se abre debajo, a lo ancho de la fila.

const CHIP = 'inline-flex max-w-[280px] items-center gap-[5px] rounded-full border border-mg-border-ctrl px-[8px] py-[2px]';
const BUTTON = `${CHIP} text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body`;
const TONES = { add: 'text-mg-diff-add', del: 'text-mg-diff-del', muted: 'text-mg-muted' } as const;

function openExternal(url: string): void {
  void window.mage.openExternal(url).catch((err: unknown) => reportActionError(translate('app.prBar.openLinkFailed'), err, 'pr'));
}

export function PrBar({ tabId }: { readonly tabId: string }): React.JSX.Element | null {
  const t = useT();
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const snapshot = useWorkbenchStore((s) => s.prByTab[tabId]);
  const noticeDismissed = useWorkbenchStore((s) => s.settings.ghNoticeDismissed);
  const setGhNoticeDismissed = useWorkbenchStore((s) => s.setGhNoticeDismissed);
  const unbindPr = useWorkbenchStore((s) => s.unbindPr);
  const ciFixOffer = useWorkbenchStore((s) => s.ciFixOfferByTab[tabId]);
  const selectPr = useWorkbenchStore((s) => s.selectPr);
  const revealPanel = usePanelLayoutStore((s) => s.revealPanelById);
  const [open, setOpen] = useState(false);
  if (tab === undefined || snapshot === undefined) return null;

  const notice = ghNoticeView(snapshot, noticeDismissed);
  if (notice !== null) {
    return (
      <span data-gh-notice className={`${CHIP} border-mg-border-subtle text-mg-muted`}>
        <button data-tip={notice.title} aria-label={notice.title} onClick={() => notice.url !== null && openExternal(notice.url)} className={notice.url === null ? 'cursor-help' : 'hover:text-mg-body'}>
          {notice.label}
        </button>
        <button aria-label={t('app.prBar.dismissNoticeLabel')} data-tip={t('app.prBar.dismissNoticeTip')} onClick={() => setGhNoticeDismissed(true)} className="hover:text-mg-body">
          <Icon name="close" size={10} />
        </button>
      </span>
    );
  }
  if (snapshot.kind !== 'pr' || tab.prNumber !== snapshot.pr.number) return null;

  const view = prBarView(snapshot.pr);
  const panelKey = prKeyFromUrl(snapshot.pr.url);
  const openInPanel = (): void => {
    if (panelKey === null) return;
    revealPanel('pullRequests');
    void selectPr(tabId, panelKey);
  };
  return (
    <>
      <button data-pr-chip aria-expanded={open} aria-label={view.title} data-tip={view.title} onClick={() => setOpen((v) => !v)} className={BUTTON}>
        <Icon name="branch" size={12} />
        <span className="truncate">{view.label}</span>
        {view.counts.map((c) => (
          <span key={c.glyph} className={`font-mono ${TONES[c.tone]}`}>{`${c.glyph}${c.count}`}</span>
        ))}
      </button>
      {panelKey !== null && (
        <button data-pr-open-panel aria-label={t('pr.openInPanel')} data-tip={t('pr.openInPanel')} onClick={openInPanel} className="text-mg-muted hover:text-mg-body">
          <Icon name="panelPullRequests" size={12} />
        </button>
      )}
      <button aria-label={t('app.prBar.unbindLabel', { number: snapshot.pr.number })} data-tip={t('app.prBar.unbindTip')} onClick={() => unbindPr(tabId)} className="text-mg-muted hover:text-mg-body">
        <Icon name="close" size={10} />
      </button>
      <PushButton tabId={tabId} cwd={tab.cwd} />
      {ciFixOffer !== undefined && <CiFixOffer tabId={tabId} offer={ciFixOffer} base={snapshot.pr.baseRefName} />}
      {open && <PrDetails tabId={tabId} pr={snapshot.pr} offerFix={tab.prAutoFix === true} details={view.details} inWorktree={worktreeOfCwd(tab.cwd) !== null} />}
    </>
  );
}

// «Subir cambios ↑N»: con la misma regla que el menú de rama. Un clic, sin confirmación: subir sin forzar no destruye
// nada y el remoto rechaza lo que no avance. Es el único camino de la barra que sube la rama.
function PushButton({ tabId, cwd }: { readonly tabId: string; readonly cwd: string }): React.JSX.Element | null {
  const t = useT();
  const view = useWorkbenchStore((s) => s.gitByCwd[cwd]);
  const turnActive = useWorkbenchStore((s) => s.tabs.some((other) => other.cwd === cwd && isTurnLive(s.statusByChat[other.id])));
  const refreshPr = useWorkbenchStore((s) => s.refreshPr);
  const runGitAction = useGitActionRunner(tabId);
  const snapshot = view?.snapshot;
  if (view === undefined || snapshot?.kind !== 'repo') return null;
  const state = gitActionsView({ snapshot, refs: view.refs, turnActive, busy: view.busy, worktree: worktreeOfCwd(cwd) !== null }).find((s) => s.kind === 'push');
  if (state === undefined || !state.visible) return null;
  const tip = state.reason ?? t('app.prBar.pushTip', { branch: snapshot.branch ?? '', target: snapshot.upstream ?? '' });
  const push = (): void => runGitAction({ kind: 'push' }, () => void refreshPr(tabId).catch((err: unknown) => console.warn('No se pudo leer el PR:', describeError(err))));
  return (
    <button data-pr-push aria-disabled={state.enabled ? undefined : true} data-tip={tip} onClick={state.enabled ? push : undefined} className={`${BUTTON} ${state.enabled ? '' : 'cursor-not-allowed opacity-50'}`}>
      <Icon name="arrowUp" size={12} />
      <span>{t('app.prBar.push')}</span>
      {state.badge !== null && <span className="font-mono text-mg-muted">{state.badge}</span>}
    </button>
  );
}

// «El CI ha fallado · Intentar arreglarlo»: el turno al agente solo sale de este clic, y el agente no hace push.
function CiFixOffer({ tabId, offer, base }: { readonly tabId: string; readonly offer: CiFixWork; readonly base: string }): React.JSX.Element {
  const t = useT();
  const sendCiFix = useWorkbenchStore((s) => s.sendCiFix);
  const label = offer.failing.length > 0 ? t('app.prBar.ciFailed') : t('app.prBar.ciConflict', { base });
  const ask = (): void => {
    void sendCiFix(tabId).catch((err: unknown) => reportActionError(translate('app.prBar.tryFixFailed'), err, 'pr'));
  };
  return (
    <span data-pr-ci-fix role="status" className={`${CHIP} border-mg-border-subtle text-mg-danger`}>
      <span className="truncate">{label}</span>
      <span aria-hidden="true">·</span>
      <button data-tip={t('app.prBar.tryFixTip')} onClick={ask} className="font-semibold text-mg-body2 hover:text-mg-body">
        {t('app.prBar.tryFix')}
      </button>
    </span>
  );
}

interface DetailsProps {
  readonly tabId: string;
  readonly pr: GhPullRequest;
  readonly offerFix: boolean;
  readonly details: readonly string[];
  readonly inWorktree: boolean;
}

// Confirmacion en dos pasos dentro del propio panel: lo que escribe en GitHub nunca sale de un clic.
type Pending = { readonly kind: 'run'; readonly run: GhRun; readonly action: 'rerun' | 'cancel' } | { readonly kind: 'merge'; readonly enabled: boolean };

function PrDetails({ tabId, pr, offerFix, details, inWorktree }: DetailsProps): React.JSX.Element {
  const t = useT();
  const runs = useWorkbenchStore((s) => s.ghRunsByTab[tabId]);
  const loadGhRuns = useWorkbenchStore((s) => s.loadGhRuns);
  const setPrAutoFix = useWorkbenchStore((s) => s.setPrAutoFix);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void loadGhRuns(tabId).catch((err: unknown) => setError(describeError(err)));
  }, [tabId, pr.headSha, loadGhRuns]);

  const finish = (err: string | null): void => {
    setPending(null);
    setError(err);
  };
  const failing = pr.checks.filter((check) => check.state === 'fail');
  return (
    <div data-pr-details role="region" aria-label={t('app.prBar.regionLabel', { number: pr.number })} className="flex basis-full flex-col gap-[6px] rounded-mg-card border border-mg-border-subtle p-[8px_10px] text-ui-sm">
      <div className="flex flex-wrap items-center gap-[8px]">
        <span className="font-semibold text-mg-body">{pr.title}</span>
        {details.map((detail) => (
          <span key={detail} className="text-mg-ter">{detail}</span>
        ))}
        <button onClick={() => openExternal(pr.url)} className="ml-auto inline-flex items-center gap-[4px] hover:text-mg-body">
          {t('app.prBar.openOnGithub')} <Icon name="external" size={10} />
        </button>
      </div>
      {failing.length > 0 && (
        <ul data-pr-failing aria-label={t('app.prBar.failingLabel')} className="flex flex-col gap-[2px] text-mg-danger">
          {failing.map((check) => (
            <li key={check.name}>✗ {check.name}</li>
          ))}
        </ul>
      )}
      {runs?.kind === 'runs' && <RunList runs={runs.runs} onAsk={(run, action) => setPending({ kind: 'run', run, action })} />}
      <AutoToggles pr={pr} offerFix={offerFix} onOfferFix={(on) => setPrAutoFix(tabId, on)} onAutoMerge={(enabled) => setPending({ kind: 'merge', enabled })} />
      {inWorktree && pr.state === 'open' && <MergeBaseButton tabId={tabId} base={pr.baseRefName} onError={setError} />}
      {pending !== null && <Confirm tabId={tabId} pending={pending} onDone={(err) => finish(err)} />}
      {error !== null && (
        <span role="alert" className="text-mg-danger">
          {error}
        </span>
      )}
    </div>
  );
}

// «Traer {base}»: fetch de la rama base y merge en la del worktree, nunca rebase. Con
// cambios sin confirmar main se niega; los conflictos se quedan para el agente.
function MergeBaseButton({ tabId, base, onError }: { readonly tabId: string; readonly base: string; readonly onError: (error: string | null) => void }): React.JSX.Element {
  const t = useT();
  const mergeBaseIntoWorktree = useWorkbenchStore((s) => s.mergeBaseIntoWorktree);
  const [result, setResult] = useState<string | null>(null);
  const run = (): void => {
    onError(null);
    void mergeBaseIntoWorktree(tabId, base)
      .then((outcome) => setResult(outcome === 'merged' ? t('app.prBar.mergedIntoBranch', { base }) : t('app.prBar.mergeConflicts', { base })))
      .catch((err: unknown) => onError(err instanceof Error ? describeError(err) : String(err)));
  };
  return (
    <div className="flex items-center gap-[8px]">
      <button onClick={run} data-tip={t('app.prBar.pullBaseTip', { base })} className="hover:text-mg-body">
        {t('app.prBar.pullBase', { base })}
      </button>
      {result !== null && <span className="text-mg-ter">{result}</span>}
    </div>
  );
}

// Guarda la CLAVE del estado: se traduce al pintar.
const RUN_LABELS = {
  pending: 'app.prBar.runPending',
  pass: 'app.prBar.runPass',
  fail: 'app.prBar.runFail',
  skip: 'app.prBar.runSkip',
  cancel: 'app.prBar.runCancel',
} as const satisfies Readonly<Record<GhRun['state'], MessageKey>>;

function RunList({ runs, onAsk }: { readonly runs: readonly GhRun[]; readonly onAsk: (run: GhRun, action: 'rerun' | 'cancel') => void }): React.JSX.Element {
  const t = useT();
  if (runs.length === 0) return <span className="text-mg-ter">{t('app.prBar.noRuns')}</span>;
  return (
    <ul data-pr-runs aria-label={t('app.prBar.runsLabel')} className="flex flex-col gap-[2px]">
      {runs.map((run) => (
        <li key={run.id} className="flex items-center gap-[8px]">
          <span className="text-mg-body2">{run.name}</span>
          <span className="text-mg-ter">{t(RUN_LABELS[run.state])}</span>
          {(run.state === 'fail' || run.state === 'cancel') && (
            <button onClick={() => onAsk(run, 'rerun')} className="hover:text-mg-body">
              {t('app.prBar.rerun')}
            </button>
          )}
          {run.state === 'pending' && (
            <button onClick={() => onAsk(run, 'cancel')} className="hover:text-mg-body">
              {t('app.prBar.cancelRun')}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

interface TogglesProps {
  readonly pr: GhPullRequest;
  readonly offerFix: boolean;
  readonly onOfferFix: (enabled: boolean) => void;
  readonly onAutoMerge: (enabled: boolean) => void;
}

function AutoToggles({ pr, offerFix, onOfferFix, onAutoMerge }: TogglesProps): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex flex-wrap items-center gap-[14px] text-mg-body2">
      <label className="inline-flex items-center gap-[5px]" data-tip={t('app.prBar.offerFixTip')}>
        <input type="checkbox" checked={offerFix} onChange={(e) => onOfferFix(e.target.checked)} />
        {t('app.prBar.offerFix')}
      </label>
      <label className="inline-flex items-center gap-[5px]" data-tip={t('app.prBar.autoMergeTip')}>
        <input type="checkbox" checked={pr.autoMerge} disabled={pr.state !== 'open'} onChange={(e) => onAutoMerge(e.target.checked)} />
        {t('app.prBar.autoMerge')}
      </label>
    </div>
  );
}

function confirmText(pending: Pending): string {
  if (pending.kind === 'run') {
    const name = pending.run.name;
    return pending.action === 'rerun' ? translate('app.prBar.confirmRerun', { name }) : translate('app.prBar.confirmCancelRun', { name });
  }
  if (pending.enabled) return translate('app.prBar.confirmEnableAutoMerge');
  return translate('app.prBar.confirmDisableAutoMerge');
}

function Confirm({ tabId, pending, onDone }: { readonly tabId: string; readonly pending: Pending; readonly onDone: (error: string | null) => void }): React.JSX.Element {
  const t = useT();
  const ghRunAction = useWorkbenchStore((s) => s.ghRunAction);
  const setPrAutoMerge = useWorkbenchStore((s) => s.setPrAutoMerge);
  const [busy, setBusy] = useState(false);
  const text = confirmText(pending);
  const run = async (): Promise<void> => {
    setBusy(true);
    try {
      if (pending.kind === 'run') await ghRunAction(tabId, pending.run.id, pending.action);
      else await setPrAutoMerge(tabId, pending.enabled);
      onDone(null);
    } catch (err) {
      onDone(err instanceof Error ? describeError(err) : String(err));
    }
  };
  return (
    <div data-pr-confirm role="alertdialog" aria-label={text} className="flex flex-wrap items-center gap-[8px] rounded-mg-ctl bg-mg-hover p-[6px_8px] text-mg-body">
      <span>{text}</span>
      <button disabled={busy} onClick={() => void run()} className="font-semibold hover:underline">
        {t('app.prBar.confirm')}
      </button>
      <button disabled={busy} onClick={() => onDone(null)} className="hover:underline">
        {t('app.prBar.no')}
      </button>
    </div>
  );
}
