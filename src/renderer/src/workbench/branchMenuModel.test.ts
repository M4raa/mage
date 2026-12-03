import { describe, expect, it } from 'vitest';
import type { GitLocalBranch, GitRefs, GitRepoState } from '@shared/git';
import { aheadBehindBadge, branchMenuModel, branchMenuPlacement, MENU_MAX_HEIGHT_PX, MENU_WIDTH_PX, type BranchMenuInput } from './branchMenuModel';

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

const local = (name: string, over: Partial<GitLocalBranch> = {}): GitLocalBranch => ({ name, upstream: null, ahead: 0, behind: 0, gone: false, ...over });
const REFS: GitRefs = {
  local: [local('Feature/Login'), local('main', { upstream: 'origin/main' }), local('fix/iva')],
  remote: ['origin/main', 'origin/release/2.4'],
  remotes: ['origin'],
  lastFetchAt: null,
};

function model(over: Partial<Omit<BranchMenuInput, 'snapshot'>> & { readonly snapshot?: Partial<GitRepoState> } = {}) {
  return branchMenuModel({ refs: REFS, query: '', switchReason: null, ...over, snapshot: { ...SNAPSHOT, ...over.snapshot } });
}

describe('branchMenuModel', () => {
  it('branchMenu_query_filtersCaseInsensitive', () => {
    const result = model({ query: 'LOGIN' });

    expect(result.locals.map((row) => row.name)).toEqual(['Feature/Login']);
    expect(result.remotes).toEqual([]);
  });

  it('branchMenu_query_filtersRemotesToo', () => {
    const result = model({ query: 'release' });

    expect(result.locals).toEqual([]);
    expect(result.remotes.map((row) => row.ref)).toEqual(['origin/release/2.4']);
  });

  it('branchMenu_queryNotExisting_offersCreate', () => {
    expect(model({ query: '  vg-nueva  ' }).createName).toBe('vg-nueva');
  });

  it('branchMenu_queryEqualsLocal_noCreate', () => {
    expect(model({ query: 'fix/iva' }).createName).toBeNull();
    expect(model({ query: 'MAIN' }).createName).toBeNull();
  });

  it('branchMenu_emptyQuery_noCreate', () => {
    expect(model({ query: '' }).createName).toBeNull();
    expect(model({ query: '   ' }).createName).toBeNull();
  });

  it('branchMenu_remoteTrackedByLocal_hidden', () => {
    expect(model().remotes.map((row) => row.ref)).toEqual(['origin/release/2.4']);
  });

  it('branchMenu_remoteWithSameNameLocal_hidden', () => {
    const refs: GitRefs = { ...REFS, local: [local('main'), local('release/2.4')], remote: ['origin/main', 'origin/release/2.4', 'origin/otra'] };

    expect(model({ refs }).remotes.map((row) => row.ref)).toEqual(['origin/otra']);
  });

  it('branchMenu_current_firstWithCheck', () => {
    const rows = model().locals;

    expect(rows.map((row) => row.name)).toEqual(['main', 'Feature/Login', 'fix/iva']);
    expect(rows.map((row) => row.current)).toEqual([true, false, false]);
  });

  it('branchMenu_switchBlocked_rowsDisabledWithReason', () => {
    const result = model({ switchReason: 'cambios sin guardar' });

    expect(result.locals.filter((row) => !row.current).every((row) => row.reason === 'cambios sin guardar')).toBe(true);
    expect(result.locals.find((row) => row.current)?.reason).toBeNull();
    expect(result.remotes.every((row) => row.reason === 'cambios sin guardar')).toBe(true);
  });

  it('branchMenu_switchAllowed_rowsEnabled', () => {
    const result = model();

    expect(result.locals.every((row) => row.reason === null)).toBe(true);
    expect(result.remotes.every((row) => row.reason === null)).toBe(true);
  });

  it('branchMenu_aheadBehind_badges', () => {
    const refs: GitRefs = { ...REFS, local: [local('main', { ahead: 1, behind: 2 }), local('a', { behind: 3 }), local('b', { ahead: 4 }), local('c')] };

    expect(model({ refs }).locals.map((row) => row.badge)).toEqual(['↓2 ↑1', '↓3', '↑4', null]);
  });

  it('branchMenu_refsNotLoaded_onlyCurrentFromSnapshot', () => {
    const result = model({ refs: null, snapshot: { ahead: 1, behind: 0 } });

    expect(result.locals).toEqual([{ name: 'main', current: true, badge: '↑1', reason: null }]);
    expect(result.remotes).toEqual([]);
  });

  it('branchMenu_detachedHead_noCurrentRow', () => {
    const result = model({ snapshot: { branch: null, detached: true } });

    expect(result.locals.some((row) => row.current)).toBe(false);
    expect(result.locals).toHaveLength(3);
  });

  it('branchMenu_refsNotLoadedAndDetached_noRows', () => {
    expect(model({ refs: null, snapshot: { branch: null, detached: true } }).locals).toEqual([]);
  });
});

describe('aheadBehindBadge', () => {
  it('aheadBehindBadge_zero_null', () => {
    expect(aheadBehindBadge(0, 0)).toBeNull();
  });

  it('aheadBehindBadge_both_behindFirst', () => {
    expect(aheadBehindBadge(1, 2)).toBe('↓2 ↑1');
  });
});

describe('branchMenuPlacement', () => {
  const viewport = { width: 1000, height: 800 };

  it('branchMenuPlacement_roomBelow_opensDown', () => {
    const placement = branchMenuPlacement({ left: 100, top: 20, bottom: 40 }, viewport);

    expect(placement.direction).toBe('down');
    expect(placement.edge).toBe(44);
    expect(placement.maxHeight).toBe(MENU_MAX_HEIGHT_PX);
  });

  it('branchMenuPlacement_triggerAtBottom_opensUpAnchoredToTrigger', () => {
    const placement = branchMenuPlacement({ left: 100, top: 760, bottom: 780 }, viewport);

    expect(placement.direction).toBe('up');
    expect(placement.edge).toBe(800 - 760 + 4);
    expect(placement.maxHeight).toBe(MENU_MAX_HEIGHT_PX);
  });

  it('branchMenuPlacement_smallWindow_shrinksToFreeSpace', () => {
    const placement = branchMenuPlacement({ left: 100, top: 100, bottom: 120 }, { width: 1000, height: 300 });

    expect(placement.direction).toBe('down');
    expect(placement.maxHeight).toBe(300 - 124 - 8);
  });

  it('branchMenuPlacement_triggerNearRightEdge_clampsLeft', () => {
    const placement = branchMenuPlacement({ left: 950, top: 20, bottom: 40 }, viewport);

    expect(placement.left).toBe(1000 - MENU_WIDTH_PX - 8);
  });
});
