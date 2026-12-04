import { isTurnLive, useWorkbenchStore } from '../workbenchStore';
import { diffChip, gitChip } from '../chatInfoView';
import { worktreeOfCwd } from '@shared/worktree';
import { useT } from '../../i18n/uiLanguage';
import { BranchMenu } from './BranchMenu';
import { CHIP_ACTION_CLASS, CHIP_CLASS } from './chipSkin';

// Rama y cambios (P-026 3.5, D25–D27). «Pedir commit al agente» vive ahora en el menú «+» del prompt
// (PromptBar). Sin repo, sin git o sin confianza, nada.
export function GitChips({ tabId, cwd }: { readonly tabId: string; readonly cwd: string }): React.JSX.Element | null {
  const view = useWorkbenchStore((s) => s.gitByCwd[cwd]);
  const turnActive = useWorkbenchStore((s) => s.tabs.some((t) => t.cwd === cwd && isTurnLive(s.statusByChat[t.id])));
  const snapshot = view?.snapshot;
  const branch = gitChip(snapshot);
  if (view === undefined || branch === null || snapshot?.kind !== 'repo') return null;
  const diff = diffChip(snapshot);
  const worktree = worktreeOfCwd(cwd);
  // Un fallo de cualquier acción de git sale UNA vez, como aviso (lo emite BranchMenu): aquí no se repite.
  return (
    <>
      <BranchMenu tabId={tabId} view={view} snapshot={snapshot} label={branch.label} title={branch.title} turnActive={turnActive} worktree={worktree !== null} />
      <WorktreeToggle tabId={tabId} isWorktree={worktree !== null} canBranch={snapshot.branch !== null} />
      {diff !== null && (
        <span data-git-diff data-tip={diff.title} aria-label={diff.title} className={`${CHIP_CLASS} cursor-help font-mono`}>
          <span className="text-mg-diff-add">{diff.added}</span>
          <span className="text-mg-diff-del">{diff.removed}</span>
        </span>
      )}
    </>
  );
}

// Casilla «Worktree» (DN-6: marcada por defecto) mientras la conversacion no ha empezado; despues, si
// trabaja en uno, un chip que lo dice. Al archivar (cerrar la pestaña) el worktree se borra si esta limpio.
function WorktreeToggle({ tabId, isWorktree, canBranch }: { readonly tabId: string; readonly isWorktree: boolean; readonly canBranch: boolean }): React.JSX.Element | null {
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const started = useWorkbenchStore((s) => s.sessionIdByChat[tabId] !== undefined || (s.blocksByChat[tabId]?.length ?? 0) > 0);
  const setWorktreeOff = useWorkbenchStore((s) => s.setWorktreeOff);
  const t = useT();
  if (tab === undefined) return null;
  if (isWorktree) {
    const tip = t('chat.worktree.chipTip');
    return (
      <span data-worktree-chip data-tip={tip} aria-label={tip} className={`${CHIP_CLASS} cursor-help`}>
        {t('chat.worktree.chip')}
      </span>
    );
  }
  if (started || tab.resumeSessionId !== undefined || !canBranch) return null;
  return (
    <label data-worktree-toggle data-tip={t('chat.worktree.toggleTip')} className={`${CHIP_ACTION_CLASS} cursor-pointer`}>
      <input type="checkbox" checked={tab.worktreeOff !== true} onChange={(e) => setWorktreeOff(tabId, !e.target.checked)} />
      {t('chat.worktree.toggle')}
    </label>
  );
}
