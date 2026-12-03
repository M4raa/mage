import { describe, expect, it } from 'vitest';
import type { GitChangedFile, GitCommit, GitRepoState } from '@shared/git';
import { t } from '../i18n/uiLanguage';
import { gitPanelView, type GitPanelView } from './gitPanelModel';

const NOW = 1_700_000_000_000;
const MINUTE_MS = 60_000;

const REPO: GitRepoState = {
  kind: 'repo',
  repoRoot: '/r',
  fileStats: {},
  branch: 'main',
  detached: false,
  headShort: 'abc1234',
  upstream: 'origin/main',
  upstreamGone: false,
  ahead: 0,
  behind: 0,
  dirty: false,
  added: 0,
  removed: 0,
  changedFiles: 0,
  untracked: 0,
  files: [],
  filesTruncated: false,
};

function file(path: string, kind: GitChangedFile['kind'], origPath: string | null = null): GitChangedFile {
  return { path, origPath, kind };
}

function repoView(snapshot: Partial<GitRepoState> = {}, log: readonly GitCommit[] | null = [], cwd = '/r'): Extract<GitPanelView, { kind: 'repo' }> {
  const view = gitPanelView({ cwd, snapshot: { ...REPO, ...snapshot }, log, now: NOW });
  if (view.kind !== 'repo') throw new Error(`se esperaba un repo y salió ${JSON.stringify(view)}`);
  return view;
}

describe('gitPanelView header', () => {
  it('gitPanel_header_upstreamAheadBehind', () => {
    const view = repoView({ ahead: 2, behind: 1 });

    expect(view.branch).toBe('main');
    expect(view.sync).toBe(t('chat.git.sync', { ahead: 2, behind: 1, upstream: 'origin/main' }));
    expect(view.sync).toContain('2');
  });

  it('gitPanel_header_noUpstream', () => {
    expect(repoView({ upstream: null }).sync).toBe(t('chat.git.noUpstream'));
  });

  it('gitPanel_header_upstreamGone', () => {
    expect(repoView({ upstreamGone: true }).sync).toBe(t('chat.git.syncGone', { upstream: 'origin/main' }));
  });

  it('gitPanel_header_detachedHead_showsTheCommit', () => {
    expect(repoView({ branch: null, detached: true, upstream: null }).branch).toBe('abc1234');
  });
});

describe('gitPanelView files', () => {
  it('gitPanel_files_countsFromFileStatsByPath', () => {
    const view = repoView({ files: [file('src/a.ts', 'modified')], fileStats: { 'src/a.ts': { added: 2, removed: 0 } } });

    expect(view.files).toEqual([{ path: 'src/a.ts', origin: null, kind: 'modified', letter: 'M', counts: { added: 2, removed: 0 } }]);
    expect(view.changesTitle).toBe(t('chat.git.panel.changes', { count: 1 }));
  });

  it('gitPanel_files_binaryAndUntracked_noCounts', () => {
    const view = repoView({ files: [file('logo.png', 'modified'), file('nuevo.txt', 'untracked')], fileStats: { 'nuevo.txt': { added: 9, removed: 9 } } });

    expect(view.files.map((row) => row.counts)).toEqual([null, null]);
    expect(view.files.map((row) => row.letter)).toEqual(['M', '?']);
  });

  it('gitPanel_files_renamed_showsOrigin', () => {
    const view = repoView({ files: [file('nuevo.ts', 'renamed', 'viejo.ts')], fileStats: { 'nuevo.ts': { added: 1, removed: 1 } } });

    expect(view.files[0]).toMatchObject({ path: 'nuevo.ts', origin: 'viejo.ts', letter: 'R', counts: { added: 1, removed: 1 } });
  });

  it('gitPanel_files_everyKind_hasItsLetter', () => {
    const kinds = ['modified', 'added', 'deleted', 'renamed', 'conflict', 'untracked'] as const;

    const view = repoView({ files: kinds.map((kind) => file(`${kind}.txt`, kind)) });

    expect(view.files.map((row) => row.letter)).toEqual(['M', 'A', 'D', 'R', 'U', '?']);
  });

  it('gitPanel_files_truncated_note', () => {
    const files = Array.from({ length: 3 }, (_, index) => file(`f${index}.txt`, 'modified'));

    expect(repoView({ files, filesTruncated: true }).truncatedNote).toBe(t('chat.git.panel.truncated', { count: 3 }));
    expect(repoView({ files, filesTruncated: false }).truncatedNote).toBeNull();
  });

  it('gitPanel_files_none_emptyListAndZeroTitle', () => {
    const view = repoView();

    expect(view.files).toEqual([]);
    expect(view.changesTitle).toBe(t('chat.git.panel.changes', { count: 0 }));
  });
});

describe('gitPanelView commits', () => {
  it('gitPanel_commits_relativeTime', () => {
    const commit: GitCommit = { hash: 'a'.repeat(40), short: 'aaaaaaa', author: 'Ana', at: NOW - 5 * MINUTE_MS, subject: 'asunto' };

    const view = repoView({}, [commit]);

    expect(view.commits).toEqual([{ hash: commit.hash, short: 'aaaaaaa', subject: 'asunto', author: 'Ana', when: t('format.time.minutesAgo', { count: '5' }) }]);
  });

  it('gitPanel_commits_notLoadedYet_null', () => {
    expect(repoView({}, null).commits).toBeNull();
  });
});

describe('gitPanelView hints', () => {
  const hintOf = (snapshot: Parameters<typeof gitPanelView>[0]['snapshot'], cwd = '/r'): GitPanelView => gitPanelView({ cwd, snapshot, log: null, now: NOW });

  it('gitPanel_untrusted_hint', () => {
    expect(hintOf({ kind: 'untrusted', repoRoot: '/r' })).toEqual({ kind: 'hint', reason: 'untrusted', text: t('chat.git.panel.untrusted') });
  });

  it('gitPanel_noRepo_hint', () => {
    expect(hintOf({ kind: 'no-repo' })).toEqual({ kind: 'hint', reason: 'noRepo', text: t('chat.git.panel.noRepo') });
  });

  it('gitPanel_noCwd_hint', () => {
    expect(hintOf(undefined, '')).toEqual({ kind: 'hint', reason: 'noCwd', text: t('chat.git.panel.noCwd') });
    expect(hintOf({ kind: 'no-repo' }, '  ')).toMatchObject({ reason: 'noCwd' });
  });

  it('gitPanel_unavailable_hint', () => {
    expect(hintOf({ kind: 'unavailable' })).toEqual({ kind: 'hint', reason: 'unavailable', text: t('chat.git.panel.unavailable') });
  });

  it('gitPanel_stateNotReadYet_loadingHint', () => {
    expect(hintOf(undefined)).toEqual({ kind: 'hint', reason: 'loading', text: t('chat.git.panel.loading') });
  });
});
