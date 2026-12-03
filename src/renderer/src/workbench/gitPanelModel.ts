import type { GitChangedFile, GitChangeKind, GitCommit, GitFileDiff, GitRepoState, GitSnapshot, LineDelta } from '@shared/git';
import { t } from '../i18n/uiLanguage';
import { gitChip, gitSyncText } from './chatInfoView';
import { relativeTime } from './conversationList';
import { parseStructuredPatch, type DiffLine } from './diffLines';

// Lo que pinta el panel Git: la cabecera de la rama, los ficheros con cambios (estado y +/−) y los últimos commits,
// o el aviso de por qué no hay nada que enseñar. PURO: datos del estado de git -> filas.

export type GitPanelHintReason = 'noCwd' | 'loading' | 'unavailable' | 'noRepo' | 'untrusted';

export interface GitPanelFileRow {
  readonly path: string; // relativa a la raíz del repo, con '/'
  readonly origin: string | null; // solo en un renombrado: de dónde viene
  readonly kind: GitChangeKind;
  readonly letter: string;
  readonly counts: LineDelta | null; // null en lo que git no cuenta: sin seguir y binarios
}

export interface GitPanelCommitRow {
  readonly hash: string;
  readonly short: string;
  readonly subject: string;
  readonly author: string;
  readonly when: string;
}

export interface GitPanelInput {
  readonly cwd: string;
  readonly snapshot: GitSnapshot | undefined; // undefined: todavía no se ha leído
  readonly log: readonly GitCommit[] | null; // null: todavía no se han leído
  readonly now?: number;
}

export type GitPanelView =
  | { readonly kind: 'hint'; readonly reason: GitPanelHintReason; readonly text: string }
  | {
      readonly kind: 'repo';
      readonly branch: string;
      readonly sync: string;
      readonly changesTitle: string;
      readonly files: readonly GitPanelFileRow[];
      readonly truncatedNote: string | null;
      readonly commits: readonly GitPanelCommitRow[] | null;
    };

const KIND_LETTERS: Readonly<Record<GitChangeKind, string>> = {
  modified: 'M',
  added: 'A',
  deleted: 'D',
  renamed: 'R',
  conflict: 'U',
  untracked: '?',
};

const HINT_TEXTS = {
  noCwd: () => t('chat.git.panel.noCwd'),
  loading: () => t('chat.git.panel.loading'),
  unavailable: () => t('chat.git.panel.unavailable'),
  noRepo: () => t('chat.git.panel.noRepo'),
  untrusted: () => t('chat.git.panel.untrusted'),
} as const satisfies Readonly<Record<GitPanelHintReason, () => string>>;

function hint(reason: GitPanelHintReason): GitPanelView {
  return { kind: 'hint', reason, text: HINT_TEXTS[reason]() };
}

// Sin repo, sin git o sin confianza no hay vista de repo: solo el aviso de por qué.
const NOT_A_REPO_REASONS: Readonly<Record<Exclude<GitSnapshot['kind'], 'repo'>, GitPanelHintReason>> = {
  unavailable: 'unavailable',
  'no-repo': 'noRepo',
  untrusted: 'untrusted',
};

// El fichero desplegado tras pulsar la fila de `path`: una sola a la vez; pulsar la ya abierta la cierra.
export function toggleExpandedFile(current: string | null, path: string): string | null {
  return current === path ? null : path;
}

export type GitFileDiffNoteReason = 'untracked' | 'binary' | 'clean' | GitPanelHintReason;

// Lo que se ve bajo la fila de un fichero desplegado: esperando a main, una línea que dice por qué no hay diff, o las
// líneas del diff para el visor común.
export type GitFileDiffView =
  | { readonly kind: 'loading' }
  | { readonly kind: 'note'; readonly reason: GitFileDiffNoteReason; readonly text: string }
  | { readonly kind: 'lines'; readonly lines: readonly DiffLine[] };

// `diff` es lo que contestó main (null: aún no ha llegado o no se pidió). Un fichero sin seguir no tiene contra qué
// comparar: la fila basta para decirlo, sin preguntar a main.
export function gitFileDiffView(diff: GitFileDiff | null, fileKind: GitChangeKind): GitFileDiffView {
  if (fileKind === 'untracked') return diffNote('untracked');
  if (diff === null) return { kind: 'loading' };
  if (diff.kind === 'changes') {
    const lines = parseStructuredPatch(diff.hunks);
    return lines === null ? diffNote('clean') : { kind: 'lines', lines };
  }
  return diffNote(NOTE_OF_ANSWER[diff.kind]);
}

// Lo que dice la línea según la respuesta de main (sin git, sin repo o sin confianza dicen lo mismo que el panel).
const NOTE_OF_ANSWER: Readonly<Record<Exclude<GitFileDiff['kind'], 'changes'>, GitFileDiffNoteReason>> = {
  untracked: 'untracked',
  binary: 'binary',
  clean: 'clean',
  unavailable: 'unavailable',
  'no-repo': 'noRepo',
  untrusted: 'untrusted',
};

const DIFF_NOTE_TEXTS = {
  untracked: () => t('chat.git.panel.diffUntracked'),
  binary: () => t('chat.git.panel.diffBinary'),
  clean: () => t('chat.git.panel.diffClean'),
  ...HINT_TEXTS,
} as const satisfies Readonly<Record<GitFileDiffNoteReason, () => string>>;

function diffNote(reason: GitFileDiffNoteReason): GitFileDiffView {
  return { kind: 'note', reason, text: DIFF_NOTE_TEXTS[reason]() };
}

function fileRow(file: GitChangedFile, stats: GitRepoState['fileStats']): GitPanelFileRow {
  // Lo sin seguir no tiene contra qué contar y los binarios no entran en `fileStats`.
  const counts = file.kind === 'untracked' ? null : (stats[file.path] ?? null);
  return { path: file.path, origin: file.origPath, kind: file.kind, letter: KIND_LETTERS[file.kind], counts };
}

function commitRow(commit: GitCommit, now: number | undefined): GitPanelCommitRow {
  return { hash: commit.hash, short: commit.short, subject: commit.subject, author: commit.author, when: relativeTime(commit.at, now) };
}

export function gitPanelView(input: GitPanelInput): GitPanelView {
  const { snapshot } = input;
  if (input.cwd.trim().length === 0) return hint('noCwd');
  if (snapshot === undefined) return hint('loading');
  if (snapshot.kind !== 'repo') return hint(NOT_A_REPO_REASONS[snapshot.kind]);
  const files = snapshot.files.map((file) => fileRow(file, snapshot.fileStats));
  return {
    kind: 'repo',
    branch: gitChip(snapshot)?.label ?? '',
    sync: gitSyncText(snapshot),
    changesTitle: t('chat.git.panel.changes', { count: files.length }),
    files,
    truncatedNote: snapshot.filesTruncated ? t('chat.git.panel.truncated', { count: files.length }) : null,
    commits: input.log === null ? null : input.log.map((commit) => commitRow(commit, input.now)),
  };
}
