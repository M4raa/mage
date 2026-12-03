import { useWorkbenchStore } from '../workbenchStore';
import { diffChip, gitChip } from '../chatInfoView';
import { worktreeOfCwd } from '@shared/worktree';
import { useT } from '../../i18n/uiLanguage';
import { BranchMenu } from './BranchMenu';

export const CHIP_CLASS = 'inline-flex max-w-[280px] items-center gap-[5px] rounded-full border border-mg-border-ctrl px-[8px] py-[2px]';
const BARE_CHIP_CLASS = 'inline-flex max-w-[280px] items-center gap-[5px] rounded-[4px] px-[3px]';

// Rama y cambios (P-026 3.5, D25–D27). «Pedir commit al agente» vive ahora en el menú «+» del prompt
// (PromptBar). Sin repo, sin git o sin confianza, nada.
// `bare` quita la píldora (borde y relleno de las etiquetas encima del input): en la sublínea de la pestaña van como texto.
export function GitChips({ tabId, cwd, bare = false }: { readonly tabId: string; readonly cwd: string; readonly bare?: boolean }): React.JSX.Element | null {
  const chipClass = bare ? BARE_CHIP_CLASS : CHIP_CLASS;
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
      <BranchMenu tabId={tabId} view={view} snapshot={snapshot} label={branch.label} title={branch.title} turnActive={turnActive} worktree={worktree !== null} bare={bare} />
      <WorktreeToggle tabId={tabId} isWorktree={worktree !== null} canBranch={snapshot.branch !== null} chipClass={chipClass} />
      {diff !== null && (
        <span data-git-diff data-tip={diff.title} aria-label={diff.title} className={`${chipClass} cursor-help font-mono`}>
          <span className="text-mg-diff-add">{diff.added}</span>
          <span className="text-mg-diff-del">{diff.removed}</span>
        </span>
      )}
    </>
  );
}

// Casilla «Worktree» (DN-6: marcada por defecto) mientras la conversacion no ha empezado; despues, si
// trabaja en uno, un chip que lo dice. Al archivar (cerrar la pestaña) el worktree se borra si esta limpio.
function WorktreeToggle({ tabId, isWorktree, canBranch, chipClass }: { readonly tabId: string; readonly isWorktree: boolean; readonly canBranch: boolean; readonly chipClass: string }): React.JSX.Element | null {
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const started = useWorkbenchStore((s) => s.sessionIdByChat[tabId] !== undefined || (s.blocksByChat[tabId]?.length ?? 0) > 0);
  const setWorktreeOff = useWorkbenchStore((s) => s.setWorktreeOff);
  const t = useT();
  if (tab === undefined) return null;
  if (isWorktree) {
    const tip = t('chat.worktree.chipTip');
    return (
      <span data-worktree-chip data-tip={tip} aria-label={tip} className={`${chipClass} cursor-help`}>
        {t('chat.worktree.chip')}
      </span>
    );
  }
  if (started || tab.resumeSessionId !== undefined || !canBranch) return null;
  return (
    <label data-worktree-toggle data-tip={t('chat.worktree.toggleTip')} className={`${chipClass} cursor-pointer`}>
      <input type="checkbox" checked={tab.worktreeOff !== true} onChange={(e) => setWorktreeOff(tabId, !e.target.checked)} />
      {t('chat.worktree.toggle')}
    </label>
  );
}

function isTurnLive(status: string | undefined): boolean {
  return status === 'streaming' || status === 'needs_permission';
}
