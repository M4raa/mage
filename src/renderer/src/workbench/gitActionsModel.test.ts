import { describe, expect, it } from 'vitest';
import type { GitRefs, GitRepoState } from '@shared/git';
import { t } from '../i18n/uiLanguage';
import { gitActionRefusal, gitActionsView, type GitActionsContext, type GitActionState, type GitButtonKind } from './gitActionsModel';

const SNAPSHOT: GitRepoState = {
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
const REFS: GitRefs = { local: [], remote: [], remotes: ['origin'], lastFetchAt: null };

function view(over: Partial<Omit<GitActionsContext, 'snapshot'>> & { readonly snapshot?: Partial<GitRepoState> } = {}): Record<GitButtonKind, GitActionState> {
  const states = gitActionsView({ refs: REFS, turnActive: false, busy: null, worktree: false, ...over, snapshot: { ...SNAPSHOT, ...over.snapshot } });
  return Object.fromEntries(states.map((state) => [state.kind, state])) as Record<GitButtonKind, GitActionState>;
}

describe('gitActionsView', () => {
  it('gitActions_clean_fourActionsInOrderAndEnabled', () => {
    const states = gitActionsView({ snapshot: SNAPSHOT, refs: REFS, turnActive: false, busy: null, worktree: false });

    expect(states.map((state) => state.kind)).toEqual(['fetch', 'pull', 'publish', 'push', 'createBranch']);
    expect(states.filter((state) => state.enabled).map((state) => state.kind)).toEqual(['fetch', 'pull', 'createBranch']);
    expect(states.find((state) => state.kind === 'publish')?.visible).toBe(false);
  });

  it('gitActionsView_upstreamYAhead_pushVisibleConInsignia', () => {
    expect(view({ snapshot: { ahead: 3 } }).push).toMatchObject({ visible: true, enabled: true, reason: null, badge: '↑3' });
  });

  it('gitActionsView_sinUpstream_pushOcultoYPublishVisible', () => {
    const states = view({ snapshot: { upstream: null, ahead: 2 } });

    expect(states.push.visible).toBe(false);
    expect(states.push.enabled).toBe(false);
    expect(states.publish.visible).toBe(true);
  });

  it('gitActionsView_upstreamBorrado_pushOculto', () => {
    expect(view({ snapshot: { upstreamGone: true, ahead: 2 } }).push.visible).toBe(false);
  });

  it('gitActionsView_behind_pushDeshabilitadoConMotivo', () => {
    const states = view({ snapshot: { ahead: 1, behind: 2 } });

    expect(states.push).toMatchObject({ visible: true, enabled: false, reason: t('errors.git.pushBehind', { behind: 2 }), badge: '↑1' });
    expect(gitActionRefusal({ kind: 'push' }, { snapshot: { ...SNAPSHOT, ahead: 1, behind: 2 }, refs: REFS, turnActive: false, busy: null, worktree: false })).toBe(states.push.reason);
  });

  it('gitActionsView_turnoActivo_pushDeshabilitado', () => {
    expect(view({ turnActive: true, snapshot: { ahead: 1 } }).push).toMatchObject({ visible: true, enabled: false, reason: t('history.branchSwitch.turnActive') });
    expect(view({ busy: 'fetch', snapshot: { ahead: 1 } }).push).toMatchObject({ enabled: false, reason: t('chat.git.busy') });
  });

  it('gitActionsView_ahead0_pushOculto', () => {
    expect(view({ snapshot: { ahead: 0, behind: 4 } }).push).toMatchObject({ visible: false, enabled: false, badge: null });
  });

  it('gitActions_turnActive_allDisabledWithTurnReason', () => {
    const states = Object.values(view({ turnActive: true, busy: 'fetch' }));

    expect(states.every((state) => !state.enabled && state.reason === t('history.branchSwitch.turnActive'))).toBe(true);
  });

  it('gitActions_busy_allDisabled', () => {
    const states = Object.values(view({ busy: 'pull' }));

    expect(states.every((state) => !state.enabled && state.reason === t('chat.git.busy'))).toBe(true);
  });

  it('gitActions_noUpstream_publishVisiblePullDisabled', () => {
    const states = view({ snapshot: { upstream: null } });

    expect(states.publish).toMatchObject({ visible: true, enabled: true, reason: null });
    expect(states.pull).toMatchObject({ enabled: false, reason: t('chat.git.noUpstreamAction') });
  });

  it('gitActions_withUpstream_publishHidden', () => {
    expect(view().publish.visible).toBe(false);
  });

  it('gitActions_upstreamGone_pullDisabledPublishHidden', () => {
    const states = view({ snapshot: { upstreamGone: true } });

    expect(states.pull).toMatchObject({ enabled: false, reason: t('chat.git.upstreamGone') });
    expect(states.publish.visible).toBe(false);
  });

  it('gitActions_detached_pullPublishDisabledNewBranchEnabled', () => {
    const states = view({ snapshot: { branch: null, detached: true, upstream: null } });

    expect(states.pull).toMatchObject({ enabled: false, reason: t('chat.git.detachedAction') });
    expect(states.publish).toMatchObject({ visible: true, enabled: false, reason: t('chat.git.detachedAction') });
    expect(states.createBranch.enabled).toBe(true);
  });

  it('gitActions_noRemotes_fetchDisabled', () => {
    const states = view({ refs: { ...REFS, remotes: [] }, snapshot: { upstream: null } });

    expect(states.fetch).toMatchObject({ enabled: false, reason: t('chat.git.noRemote') });
    expect(states.publish).toMatchObject({ enabled: false, reason: t('chat.git.noRemote') });
  });

  it('gitActions_refsNotLoaded_fetchStillEnabled', () => {
    expect(view({ refs: null }).fetch.enabled).toBe(true);
  });

  it('gitActions_unborn_newBranchAndPublishDisabled', () => {
    const states = view({ snapshot: { headShort: null, upstream: null } });

    expect(states.createBranch).toMatchObject({ enabled: false, reason: t('chat.git.unborn') });
    expect(states.publish).toMatchObject({ visible: true, enabled: false, reason: t('chat.git.unborn') });
  });

  it('gitActions_worktree_newBranchDisabledFetchEnabled', () => {
    const states = view({ worktree: true });

    expect(states.createBranch).toMatchObject({ enabled: false, reason: t('history.branchSwitch.worktree') });
    expect(states.fetch.enabled).toBe(true);
  });

  it('gitActions_behindTwo_pullBadge', () => {
    expect(view({ snapshot: { behind: 2 } }).pull).toMatchObject({ enabled: true, badge: '↓2' });
    expect(view().pull.badge).toBeNull();
  });
});

describe('gitActionRefusal', () => {
  const context = (over: Partial<Omit<GitActionsContext, 'snapshot'>> & { readonly snapshot?: Partial<GitRepoState> } = {}): GitActionsContext => ({
    refs: REFS,
    turnActive: false,
    busy: null,
    worktree: false,
    ...over,
    snapshot: { ...SNAPSHOT, ...over.snapshot },
  });

  it('gitActionRefusal_buttonAction_usesItsStateReason', () => {
    expect(gitActionRefusal({ kind: 'fetch' }, context())).toBeNull();
    expect(gitActionRefusal({ kind: 'publish' }, context({ snapshot: { upstream: null, headShort: null } }))).toBe(t('chat.git.unborn'));
    expect(gitActionRefusal({ kind: 'pull' }, context({ turnActive: true }))).toBe(t('history.branchSwitch.turnActive'));
  });

  it('gitActionRefusal_switchAndTrack_followBranchSwitchRule', () => {
    expect(gitActionRefusal({ kind: 'switch', name: 'x' }, context())).toBeNull();
    expect(gitActionRefusal({ kind: 'switch', name: 'x' }, context({ snapshot: { dirty: true } }))).toBe(t('history.branchSwitch.dirty'));
    expect(gitActionRefusal({ kind: 'trackRemote', ref: 'origin/x' }, context({ worktree: true }))).toBe(t('history.branchSwitch.worktree'));
    expect(gitActionRefusal({ kind: 'switch', name: 'x' }, context({ busy: 'fetch' }))).toBe(t('chat.git.busy'));
  });
});
