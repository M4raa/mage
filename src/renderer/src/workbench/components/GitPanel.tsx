import { useEffect, useState } from 'react';
import { worktreeOfCwd } from '@shared/worktree';
import type { GitChangeKind, GitRepoState } from '@shared/git';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import { useT } from '../../i18n/uiLanguage';
import { gitActionsView, type GitActionState } from '../gitActionsModel';
import { gitFileDiffView, gitPanelView, toggleExpandedFile, type GitPanelCommitRow, type GitPanelFileRow } from '../gitPanelModel';
import { markGitPanelMounted } from '../gitPanelPresence';
import { usePaneTabId } from '../paneContext';
import { fileDocId } from '../planReferences';
import { isTurnLive, useWorkbenchStore, type GitView } from '../workbenchStore';
import { ACTION_ROWS } from './BranchMenu';
import { DiffView } from './DiffView';
import { Icon } from './Icon';
import { useFileDiff } from './MarkedViewer';
import { BUTTON, SECTION_TITLE } from './pr/PrPieces';
import { Hint } from './TranscriptHint';
import { useGitActionRunner } from './useGitActionRunner';

// Panel Git de la carpeta de la pestaña: rama y su rama remota, las acciones del selector de rama, los ficheros con
// cambios (estado y +/−) y los últimos commits. Solo lee y lanza acciones de `git:action`; no commitea ni descarta.

const KIND_TONES: Readonly<Record<GitChangeKind, string>> = {
  modified: 'text-mg-warn-text',
  added: 'text-mg-diff-add',
  untracked: 'text-mg-diff-add',
  deleted: 'text-mg-diff-del',
  renamed: 'text-mg-primary',
  conflict: 'text-mg-danger',
};

const KIND_LABELS = {
  modified: 'chat.git.panel.kind.modified',
  added: 'chat.git.panel.kind.added',
  untracked: 'chat.git.panel.kind.untracked',
  deleted: 'chat.git.panel.kind.deleted',
  renamed: 'chat.git.panel.kind.renamed',
  conflict: 'chat.git.panel.kind.conflict',
} as const satisfies Readonly<Record<GitChangeKind, MessageKey>>;

const ROW_CLASS = 'flex items-center gap-[8px] px-[10px] py-[3px] text-[11px]';

export function GitPanel(): React.JSX.Element | null {
  const tabId = usePaneTabId();
  const cwd = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === tabId)?.cwd ?? '');
  const view = useWorkbenchStore((s) => s.gitByCwd[cwd]);
  const snapshot = view?.snapshot;
  useGitPanelLoading(tabId, cwd, snapshot);
  const model = gitPanelView({ cwd, snapshot, log: view?.log ?? null });
  if (model.kind === 'hint') {
    return (
      <div data-git-panel-hint={model.reason}>
        <Hint text={model.text} />
      </div>
    );
  }
  if (view === undefined || snapshot?.kind !== 'repo') return null; // el modelo ya lo descartó: solo estrecha los tipos
  return (
    <div data-git-panel="true" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <Header tabId={tabId} branch={model.branch} sync={model.sync} />
      <ActionsBar tabId={tabId} cwd={cwd} view={view} snapshot={snapshot} />
      {view.error !== null && <ErrorLine tabId={tabId} text={view.error} />}
      <ChangesSection cwd={cwd} repoRoot={snapshot.repoRoot} headShort={snapshot.headShort} title={model.changesTitle} files={model.files} truncatedNote={model.truncatedNote} />
      <CommitsSection commits={model.commits} />
    </div>
  );
}

// Lecturas del panel (sin sondear): el estado al montarlo, las ramas al haber repo y los commits al haberlo y
// cuando cambian la rama o el commit de HEAD (un commit del agente, un pull o un cambio de rama los cambian).
function useGitPanelLoading(tabId: string, cwd: string, snapshot: GitView['snapshot'] | undefined): void {
  const refreshGit = useWorkbenchStore((s) => s.refreshGit);
  const loadGitRefs = useWorkbenchStore((s) => s.loadGitRefs);
  const loadGitLog = useWorkbenchStore((s) => s.loadGitLog);
  const isRepo = snapshot?.kind === 'repo';
  const head = snapshot?.kind === 'repo' ? `${snapshot.branch ?? ''}@${snapshot.headShort ?? ''}` : '';
  useEffect(() => markGitPanelMounted(cwd), [cwd]);
  useEffect(() => {
    if (cwd.length > 0) void refreshGit(tabId);
  }, [tabId, cwd, refreshGit]);
  useEffect(() => {
    if (isRepo) void loadGitRefs(tabId);
  }, [tabId, cwd, isRepo, loadGitRefs]);
  useEffect(() => {
    if (isRepo) void loadGitLog(tabId);
  }, [tabId, cwd, isRepo, head, loadGitLog]);
}

function Header({ tabId, branch, sync }: { readonly tabId: string; readonly branch: string; readonly sync: string }): React.JSX.Element {
  const t = useT();
  const refreshGit = useWorkbenchStore((s) => s.refreshGit);
  const loadGitRefs = useWorkbenchStore((s) => s.loadGitRefs);
  const loadGitLog = useWorkbenchStore((s) => s.loadGitLog);
  const reload = (): void => {
    void refreshGit(tabId);
    void loadGitRefs(tabId);
    void loadGitLog(tabId);
  };
  return (
    <div data-git-header className="flex shrink-0 items-center gap-[8px] border-b border-mg-border-subtle px-[10px] py-[6px] text-[10.5px] text-mg-body2">
      <Icon name="branch" size={12} />
      <span data-git-branch className="min-w-0 truncate font-mono text-mg-body">{branch}</span>
      <span data-git-sync className="min-w-0 flex-1 truncate text-mg-ter">{sync}</span>
      <button aria-label={t('chat.git.panel.reload')} data-tip={t('chat.git.panel.reload')} onClick={reload} className="text-mg-muted hover:text-mg-body">
        <Icon name="refresh" size={12} />
      </button>
    </div>
  );
}

// El fallo de la última acción se queda hasta que empiece otra o se cierre aquí.
function ErrorLine({ tabId, text }: { readonly tabId: string; readonly text: string }): React.JSX.Element {
  const t = useT();
  const dismissGitError = useWorkbenchStore((s) => s.dismissGitError);
  return (
    <div data-git-error role="alert" className="flex items-start gap-[6px] px-[10px] py-[6px] text-[10.5px] text-mg-danger">
      <span className="min-w-0 flex-1">{text}</span>
      <button
        type="button"
        data-git-error-dismiss
        aria-label={t('chat.git.panel.dismissError')}
        data-tip={t('chat.git.panel.dismissError')}
        onClick={() => dismissGitError(tabId)}
        className="shrink-0 text-mg-muted hover:text-mg-body"
      >
        <Icon name="close" size={11} />
      </button>
    </div>
  );
}

interface ActionsBarProps {
  readonly tabId: string;
  readonly cwd: string;
  readonly view: GitView;
  readonly snapshot: GitRepoState;
}

// Los mismos botones, con el mismo modelo y los mismos motivos que el selector de rama.
function ActionsBar({ tabId, cwd, view, snapshot }: ActionsBarProps): React.JSX.Element {
  const t = useT();
  const turnActive = useWorkbenchStore((s) => s.tabs.some((tab) => tab.cwd === cwd && isTurnLive(s.statusByChat[tab.id])));
  const runAction = useGitActionRunner(tabId);
  const [creating, setCreating] = useState(false);
  const states = gitActionsView({ snapshot, refs: view.refs, turnActive, busy: view.busy, worktree: worktreeOfCwd(cwd) !== null });
  const press = (state: GitActionState): void => (state.kind === 'createBranch' ? setCreating((open) => !open) : runAction({ kind: state.kind }));
  return (
    <div className="flex shrink-0 flex-col gap-[6px] border-b border-mg-border-subtle px-[10px] py-[6px]">
      <div role="group" aria-label={t('chat.git.actions')} className="flex flex-wrap gap-[4px]">
        {states.filter((state) => state.visible).map((state) => (
          <ActionButton key={state.kind} state={state} onPress={press} />
        ))}
      </div>
      {creating && <NewBranchForm onCreate={(name) => { setCreating(false); runAction({ kind: 'createBranch', name }); }} onCancel={() => setCreating(false)} />}
    </div>
  );
}

// Un botón sin `disabled`: así conserva el foco y su motivo sale en el tooltip.
function ActionButton({ state, onPress }: { readonly state: GitActionState; readonly onPress: (state: GitActionState) => void }): React.JSX.Element {
  const t = useT();
  const spec = ACTION_ROWS[state.kind];
  return (
    <button
      type="button"
      data-git-action={spec.mark}
      aria-disabled={state.enabled ? undefined : true}
      data-tip={state.reason ?? undefined}
      onClick={state.enabled ? () => onPress(state) : undefined}
      className={`${BUTTON} inline-flex items-center gap-[5px] ${state.enabled ? '' : 'cursor-not-allowed opacity-50'}`}
    >
      <Icon name={spec.icon} size={11} />
      <span>{t(spec.label)}</span>
      {state.badge !== null && <small className="text-mg-muted">{state.badge}</small>}
    </button>
  );
}

function NewBranchForm({ onCreate, onCancel }: { readonly onCreate: (name: string) => void; readonly onCancel: () => void }): React.JSX.Element {
  const t = useT();
  const [name, setName] = useState('');
  const trimmed = name.trim();
  const submit = (): void => {
    if (trimmed.length > 0) onCreate(trimmed);
  };
  return (
    <div data-git-new-branch className="flex items-center gap-[6px]">
      <input
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit();
          if (e.key === 'Escape') onCancel();
        }}
        aria-label={t('chat.git.panel.newBranchName')}
        placeholder={t('chat.git.panel.newBranchName')}
        className="min-w-0 flex-1 rounded-mg-ctl border border-mg-border-ctrl bg-transparent px-[8px] py-[3px] text-[11px] text-mg-text outline-none placeholder:text-mg-muted"
      />
      <button type="button" data-git-create-branch disabled={trimmed.length === 0} onClick={submit} className={BUTTON}>
        {t('chat.git.panel.createBranch')}
      </button>
    </div>
  );
}

interface ChangesProps {
  readonly cwd: string;
  readonly repoRoot: string;
  readonly headShort: string | null;
  readonly title: string;
  readonly files: readonly GitPanelFileRow[];
  readonly truncatedNote: string | null;
}

// Una fila desplegada a la vez (pulsar la abierta la cierra). Si el fichero deja de estar en la lista (un commit, un
// descarte), su despliegue deja de verse.
function ChangesSection({ cwd, repoRoot, headShort, title, files, truncatedNote }: ChangesProps): React.JSX.Element {
  const t = useT();
  const [expanded, setExpanded] = useState<string | null>(null);
  const open = files.some((row) => row.path === expanded) ? expanded : null;
  return (
    <section data-git-section="changes">
      <h3 className={SECTION_TITLE}>{title}</h3>
      {files.length === 0 && <p className="px-[10px] py-[4px] text-[11px] text-mg-muted">{t('chat.git.panel.noChanges')}</p>}
      <ul className="flex flex-col">
        {files.map((row) => (
          <FileRow key={`${row.kind}:${row.path}`} row={row} expanded={open === row.path} onToggle={() => setExpanded(toggleExpandedFile(open, row.path))}>
            <FileDiff cwd={cwd} repoRoot={repoRoot} headShort={headShort} row={row} />
          </FileRow>
        ))}
      </ul>
      {truncatedNote !== null && <p data-git-truncated className="px-[10px] py-[4px] text-[10px] text-mg-ter">{truncatedNote}</p>}
    </section>
  );
}

interface FileRowProps {
  readonly row: GitPanelFileRow;
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly children: React.ReactNode; // el diff, que solo se monta con la fila abierta
}

function FileRow({ row, expanded, onToggle, children }: FileRowProps): React.JSX.Element {
  const t = useT();
  const kindLabel = t(KIND_LABELS[row.kind]);
  const name = row.origin === null ? row.path : `${row.origin} → ${row.path}`;
  return (
    <li data-git-file={row.path} data-git-file-state={row.kind} className="flex flex-col">
      <button type="button" data-git-file-toggle aria-expanded={expanded} onClick={onToggle} className={`${ROW_CLASS} w-full text-left hover:bg-mg-hover`}>
        <Icon name="chevron" size={9} className={`shrink-0 text-mg-muted transition-transform ${expanded ? 'rotate-90' : ''}`} />
        <span aria-label={kindLabel} data-tip={kindLabel} className={`w-[10px] shrink-0 text-center font-mono ${KIND_TONES[row.kind]}`}>
          {row.letter}
        </span>
        <span data-tip={name} className="min-w-0 flex-1 truncate font-mono text-mg-body">{name}</span>
        {row.counts !== null && (
          <span data-git-file-counts className="inline-flex shrink-0 gap-[5px] font-mono text-[10px]">
            <span className="text-mg-diff-add">{`+${row.counts.added}`}</span>
            <span className="text-mg-diff-del">{`−${row.counts.removed}`}</span>
          </span>
        )}
      </button>
      {expanded && children}
    </li>
  );
}

interface FileDiffProps {
  readonly cwd: string;
  readonly repoRoot: string;
  readonly headShort: string | null;
  readonly row: GitPanelFileRow;
}

// El diff de un fichero (con 3 líneas de contexto) en el visor común. Se vuelve a pedir cuando cambia el commit de
// HEAD o lo que git cuenta del fichero. Un fichero sin seguir no pregunta a main: la fila ya dice por qué no hay diff.
function FileDiff({ cwd, repoRoot, headShort, row }: FileDiffProps): React.JSX.Element {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const docId = fileDocId(row.path, repoRoot);
  const refreshKey = `${headShort ?? ''}|${row.kind}|${row.counts?.added ?? ''}|${row.counts?.removed ?? ''}`;
  const diff = useFileDiff({ docId, cwd, path: docId, enabled: row.kind !== 'untracked', refreshKey, setError, mode: 'hunks', origPath: row.origin ?? undefined });
  const view = gitFileDiffView(diff, row.kind);
  return (
    <div data-git-file-diff className="border-y border-mg-border-subtle">
      {error !== null && <p role="alert" data-git-diff-note="error" className="px-[10px] py-[4px] text-[10.5px] text-mg-danger">{error}</p>}
      {error === null && view.kind === 'loading' && <p data-git-diff-note="loading" className="px-[10px] py-[4px] text-[10.5px] text-mg-muted">{t('chat.git.panel.diffLoading')}</p>}
      {error === null && view.kind === 'note' && <p data-git-diff-note={view.reason} className="px-[10px] py-[4px] text-[10.5px] text-mg-muted">{view.text}</p>}
      {error === null && view.kind === 'lines' && <DiffView lines={view.lines} path={row.path} />}
    </div>
  );
}

function CommitsSection({ commits }: { readonly commits: readonly GitPanelCommitRow[] | null }): React.JSX.Element {
  const t = useT();
  return (
    <section data-git-section="commits">
      <h3 className={SECTION_TITLE}>{t('chat.git.panel.commits')}</h3>
      {commits === null && <p className="px-[10px] py-[4px] text-[11px] text-mg-muted">{t('chat.git.panel.commitsLoading')}</p>}
      {commits?.length === 0 && <p className="px-[10px] py-[4px] text-[11px] text-mg-muted">{t('chat.git.unborn')}</p>}
      <ul className="flex flex-col">
        {commits?.map((commit) => (
          <li key={commit.hash} data-git-commit={commit.short} className={ROW_CLASS}>
            <span className="shrink-0 font-mono text-mg-ter">{commit.short}</span>
            <span data-tip={commit.subject} className="min-w-0 flex-1 truncate text-mg-body">{commit.subject}</span>
            <span className="shrink-0 truncate text-[10px] text-mg-ter">{`${commit.author} · ${commit.when}`}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
