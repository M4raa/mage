import { describe, expect, it, vi } from 'vitest';
import type { GitAction, GitRefs, GitRepoState } from '@shared/git';
import { foreignText, localized, localizedWithParts, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import { createGitActions, parseGitAction, type GitActionsDeps } from './gitActions';
import type { GitRunner, GitService } from './gitService';

const NETWORK_MS = 120_000;
const LOCAL_MS = 10_000;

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
const LOCAL_BRANCH = { upstream: null, ahead: 0, behind: 0, gone: false };
const REFS: GitRefs = {
  local: [
    { name: 'main', ...LOCAL_BRANCH },
    { name: 'feature', ...LOCAL_BRANCH },
  ],
  remote: ['origin/main', 'origin/release/2.4'],
  remotes: ['origin'],
  lastFetchAt: null,
};

// El `Error` que rechaza `execFile`: con stderr, stdout, el codigo de salida y si lo corto el tiempo.
function processError(stderr: string, over: Record<string, unknown> = {}): Error {
  return Object.assign(new Error('Command failed: git'), { stderr, stdout: '', code: 128, killed: false, ...over });
}

type Spy = ReturnType<typeof vi.fn<GitService['status']>>;

interface Harness {
  readonly actions: ReturnType<typeof createGitActions>;
  readonly run: ReturnType<typeof vi.fn<GitRunner>>;
  readonly reads: { readonly status: Spy; readonly refs: ReturnType<typeof vi.fn<GitService['refs']>>; readonly invalidate: ReturnType<typeof vi.fn<GitService['invalidate']>> };
}

function harness(over: { readonly status?: Spy; readonly refs?: GitRefs; readonly run?: GitRunner; readonly deps?: Partial<Omit<GitActionsDeps, 'reads'>> } = {}): Harness {
  const run = vi.fn<GitRunner>(over.run ?? (async () => ''));
  const reads = {
    status: over.status ?? vi.fn<GitService['status']>(async () => REPO),
    refs: vi.fn<GitService['refs']>(async () => over.refs ?? REFS),
    invalidate: vi.fn<GitService['invalidate']>(),
  };
  const actions = createGitActions({
    findBin: () => 'git',
    run,
    isTrusted: () => true,
    findRepoRoot: () => '/r',
    baseEnv: { PATH: '/bin' },
    reads,
    networkTimeoutMs: NETWORK_MS,
    localTimeoutMs: LOCAL_MS,
    platform: 'linux',
    ...over.deps,
  });
  return { actions, run, reads };
}

const withState = (state: Partial<GitRepoState>): Spy => vi.fn<GitService['status']>(async () => ({ ...REPO, ...state }));
const argsOf = (h: Harness): readonly (readonly string[])[] => h.run.mock.calls.map(([, args]) => args);

async function rejection(promise: Promise<unknown>): Promise<LocalizedText> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof UserFacingError) return err.localized;
    throw err;
  }
  throw new Error('la promesa no rechazo');
}

describe('parseGitAction', () => {
  it('parseGitAction_unknownKind_throwsWithValue', () => {
    expect(() => parseGitAction({ kind: 'rm' })).toThrow("kind: 'rm'");
  });

  it('parseGitAction_nameNotString_throwsWithValue', () => {
    expect(() => parseGitAction({ kind: 'switch', name: 5 })).toThrow('name: 5');
  });

  it('parseGitAction_emptyOrHugeName_throws', () => {
    expect(() => parseGitAction({ kind: 'createBranch', name: '' })).toThrow('name:');
    expect(() => parseGitAction({ kind: 'trackRemote', ref: 'x'.repeat(256) })).toThrow('trackRemote');
  });

  it('parseGitAction_notAnObject_throwsWithValue', () => {
    expect(() => parseGitAction(null)).toThrow('null');
    expect(() => parseGitAction('fetch')).toThrow("'fetch'");
  });

  it('parseGitAction_validKinds_returnedWithoutExtraFields', () => {
    expect(parseGitAction({ kind: 'fetch', extra: 1 })).toEqual({ kind: 'fetch' });
    expect(parseGitAction({ kind: 'pull' })).toEqual({ kind: 'pull' });
    expect(parseGitAction({ kind: 'publish' })).toEqual({ kind: 'publish' });
    expect(parseGitAction({ kind: 'createBranch', name: 'a' })).toEqual({ kind: 'createBranch', name: 'a' });
    expect(parseGitAction({ kind: 'switch', name: 'a' })).toEqual({ kind: 'switch', name: 'a' });
    expect(parseGitAction({ kind: 'trackRemote', ref: 'origin/a' })).toEqual({ kind: 'trackRemote', ref: 'origin/a' });
  });

  it('parseGitAction_push_loAcepta', () => {
    expect(parseGitAction({ kind: 'push', force: true })).toEqual({ kind: 'push' });
  });
});

describe('createGitActions.run (comun)', () => {
  it('run_untrusted_runsNothing', async () => {
    const h = harness({ deps: { isTrusted: () => false } });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'fetch' }))).toEqual(localized('errors.git.unavailable', { cwd: '/r', reason: 'untrusted' }));
    expect(h.run).not.toHaveBeenCalled();
    expect(h.reads.status).not.toHaveBeenCalled();
  });

  it('run_noGitOrNoRepo_throwsWithReason', async () => {
    expect(await rejection(harness({ deps: { findBin: () => null } }).actions.run('/r', '/acc', { kind: 'fetch' }))).toEqual(localized('errors.git.unavailable', { cwd: '/r', reason: 'unavailable' }));
    expect(await rejection(harness({ deps: { findRepoRoot: () => null } }).actions.run('/r', '/acc', { kind: 'fetch' }))).toEqual(localized('errors.git.unavailable', { cwd: '/r', reason: 'no-repo' }));
  });

  it('run_sameRepoTwice_secondBusy', async () => {
    let release: () => void = () => undefined;
    const h = harness({ run: () => new Promise<string>((resolve) => (release = () => resolve(''))) });

    const first = h.actions.run('/r', '/acc', { kind: 'fetch' });
    await vi.waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));
    const second = await rejection(h.actions.run('/r/sub', '/acc', { kind: 'pull' }));

    expect(second).toEqual(localized('errors.git.busy', { action: 'fetch' }));
    release();
    await first;
    expect(h.run).toHaveBeenCalledTimes(1);
  });

  it('run_otherRepoWhileBusy_runsToo', async () => {
    const roots: Record<string, string> = { '/a': '/a', '/b': '/b' };
    const releases: (() => void)[] = [];
    const h = harness({ run: () => new Promise<string>((resolve) => releases.push(() => resolve(''))), deps: { findRepoRoot: (cwd) => roots[cwd] ?? null } });

    const first = h.actions.run('/a', '/acc', { kind: 'fetch' });
    const second = h.actions.run('/b', '/acc', { kind: 'fetch' });
    await vi.waitFor(() => expect(releases).toHaveLength(2));
    releases.forEach((release) => release());

    await expect(Promise.all([first, second])).resolves.toBeDefined();
  });

  it('run_failure_releasesLock', async () => {
    const h = harness({ run: vi.fn<GitRunner>().mockRejectedValueOnce(processError('fatal: x')).mockResolvedValue('') });

    await rejection(h.actions.run('/r', '/acc', { kind: 'fetch' }));

    await expect(h.actions.run('/r', '/acc', { kind: 'fetch' })).resolves.toBeUndefined();
  });

  it('run_anyOutcome_invalidatesStatus', async () => {
    const ok = harness();
    const failing = harness({ run: async () => Promise.reject(processError('fatal: x')) });

    await ok.actions.run('/r', '/acc', { kind: 'fetch' });
    await rejection(failing.actions.run('/r', '/acc', { kind: 'fetch' }));

    for (const h of [ok, failing]) {
      const lastInvalidate = Math.max(...h.reads.invalidate.mock.invocationCallOrder);
      const lastRun = Math.max(...h.run.mock.invocationCallOrder);
      expect(lastInvalidate).toBeGreaterThan(lastRun);
    }
  });

  it('run_killedByTimeout_timeoutMessage', async () => {
    const h = harness({ run: async () => Promise.reject(processError('', { killed: true, code: null })) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'fetch' }))).toEqual(localized('errors.git.timeout', { seconds: 120 }));
  });

  it('run_processErrorWithoutOutput_usesItsMessage', async () => {
    const h = harness({ run: async () => Promise.reject(Object.assign(new Error('spawn git ENOENT'), { code: 'ENOENT' })) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'fetch' }))).toEqual(localizedWithParts('errors.git.remoteFailed', {}, { detail: foreignText('spawn git ENOENT') }));
  });

  it('run_windowsRepoRootCase_sameLock', async () => {
    let release: () => void = () => undefined;
    const h = harness({
      run: () => new Promise<string>((resolve) => (release = () => resolve(''))),
      deps: { platform: 'win32', findRepoRoot: (cwd) => cwd },
    });

    const first = h.actions.run('C:/Repo', '/acc', { kind: 'fetch' });
    await vi.waitFor(() => expect(h.run).toHaveBeenCalledTimes(1));

    expect(await rejection(h.actions.run('c:/repo', '/acc', { kind: 'fetch' }))).toEqual(localized('errors.git.busy', { action: 'fetch' }));
    release();
    await first;
  });
});

describe('createGitActions.run (fetch)', () => {
  it('fetch_noRemotes_throwsWithoutRunning', async () => {
    const h = harness({ refs: { ...REFS, remotes: [] } });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'fetch' }))).toEqual(localized('errors.git.noRemote'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('fetch_usesNetworkTimeout', async () => {
    const h = harness();

    await h.actions.run('/r', '/acc', { kind: 'fetch' });

    expect(argsOf(h)).toEqual([['fetch']]);
    expect(h.run.mock.calls[0]?.[2]).toMatchObject({ cwd: '/r', timeoutMs: NETWORK_MS, env: { PATH: '/bin', GIT_TERMINAL_PROMPT: '0' } });
  });
});

describe('createGitActions.run (pull)', () => {
  it('pull_noUpstream_throwsWithoutRunning', async () => {
    const h = harness({ status: withState({ upstream: null }) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'pull' }))).toEqual(localized('chat.git.noUpstreamAction'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('pull_upstreamGone_throws', async () => {
    const h = harness({ status: withState({ upstreamGone: true }) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'pull' }))).toEqual(localized('chat.git.upstreamGone'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('pull_detached_throws', async () => {
    const h = harness({ status: withState({ branch: null, detached: true, upstream: null }) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'pull' }))).toEqual(localized('chat.git.detachedAction'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('pull_args_fetchThenMergeFfOnlyUpstream', async () => {
    const h = harness();

    await h.actions.run('/r', '/acc', { kind: 'pull' });

    expect(argsOf(h)).toEqual([['fetch'], ['merge', '--ff-only', '@{upstream}']]);
    expect(h.run.mock.calls.map(([, , options]) => options.timeoutMs)).toEqual([NETWORK_MS, LOCAL_MS]);
  });

  it('pull_mergeFailsAndDiverged_pullDiverged', async () => {
    const status = vi.fn<GitService['status']>().mockResolvedValueOnce(REPO).mockResolvedValueOnce({ ...REPO, ahead: 1, behind: 2 });
    const h = harness({ status, run: async (_bin, args) => (args[0] === 'merge' ? Promise.reject(processError('fatal: Not possible to fast-forward, aborting.')) : '') });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'pull' }))).toEqual(localized('errors.git.pullDiverged', { upstream: 'origin/main', ahead: 1, behind: 2 }));
  });

  it('pull_mergeFailsNotDiverged_localFailedWithGitText', async () => {
    const stderr = 'error: Your local changes to the following files would be overwritten by merge:\n\tb.txt\nPlease commit your changes or stash them before you merge.\nAborting';
    const h = harness({ run: async (_bin, args) => (args[0] === 'merge' ? Promise.reject(processError(stderr, { code: 1 })) : '') });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'pull' }))).toEqual(localizedWithParts('errors.git.localFailed', {}, { detail: foreignText(stderr) }));
  });

  it('pull_fetchFails_remoteFailedWithHint', async () => {
    const h = harness({ run: async () => Promise.reject(processError("fatal: 'x' does not appear to be a git repository\nhint: mira la configuracion")) });

    const text = await rejection(h.actions.run('/r', '/acc', { kind: 'pull' }));

    expect(text).toEqual(localizedWithParts('errors.git.remoteFailed', {}, { detail: foreignText("fatal: 'x' does not appear to be a git repository") }));
    expect(argsOf(h)).toEqual([['fetch']]);
  });
});

describe('createGitActions.run (publish)', () => {
  it('publish_hasUpstream_throws', async () => {
    const h = harness();

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'publish' }))).toEqual(localized('errors.git.publishHasUpstream', { upstream: 'origin/main' }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('publish_unborn_throws', async () => {
    const h = harness({ status: withState({ upstream: null, headShort: null }) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'publish' }))).toEqual(localized('chat.git.unborn'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('publish_detached_throws', async () => {
    const h = harness({ status: withState({ upstream: null, branch: null, detached: true }) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'publish' }))).toEqual(localized('chat.git.detachedAction'));
  });

  it('publish_refspecStartsWithRefsHeads', async () => {
    const h = harness({ status: withState({ upstream: null, branch: '+evil' }) });

    await h.actions.run('/r', '/acc', { kind: 'publish' });

    expect(argsOf(h)).toEqual([['push', '--porcelain', '--set-upstream', 'origin', 'refs/heads/+evil']]);
    expect(h.run.mock.calls[0]?.[2]).toMatchObject({ timeoutMs: NETWORK_MS });
  });

  it('publish_noUsableRemote_throws', async () => {
    const h = harness({ status: withState({ upstream: null }), refs: { ...REFS, remotes: ['fork', 'upstream'] } });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'publish' }))).toEqual(localized('errors.git.publishNoRemote'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('publish_rejectedByRemote_remoteFailedWithRejection', async () => {
    const error = processError('error: failed to push some refs to x\nhint: Updates were rejected', { code: 1, stdout: '!\trefs/heads/otra:refs/heads/otra\t[rejected] (fetch first)\n' });
    const h = harness({ status: withState({ upstream: null }), run: async () => Promise.reject(error) });

    expect(await rejection(h.actions.run('/r', '/acc', { kind: 'publish' }))).toEqual(
      localizedWithParts('errors.git.remoteFailed', {}, { detail: foreignText('!\trefs/heads/otra:refs/heads/otra\t[rejected] (fetch first)\nerror: failed to push some refs to x') }),
    );
  });
});

describe('createGitActions.run (push)', () => {
  const PUSH: GitAction = { kind: 'push' };
  const AHEAD = withState({ ahead: 2 });
  // `git config --get` con la configuracion dada: una clave que falta sale con 1, como el git real.
  const configRun =
    (config: Readonly<Record<string, string>>): GitRunner =>
    async (_bin, args) => {
      if (args[0] !== 'config') return '';
      const value = config[args[3] ?? ''];
      return value === undefined ? Promise.reject(processError('', { code: 1 })) : `${value}\n`;
    };
  const TRACKING = { 'branch.main.remote': 'origin', 'branch.main.merge': 'refs/heads/main' };

  it('run_pushSinUpstream_lanzaSinEjecutarGit', async () => {
    const h = harness({ status: withState({ upstream: null, ahead: 2 }) });

    expect(await rejection(h.actions.run('/r', '/acc', PUSH))).toEqual(localized('chat.git.noUpstreamAction'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('run_pushDetachedOUpstreamBorrado_lanzaSinEjecutarGit', async () => {
    const detached = harness({ status: withState({ branch: null, detached: true, ahead: 2 }) });
    const gone = harness({ status: withState({ upstreamGone: true, ahead: 2 }) });

    expect(await rejection(detached.actions.run('/r', '/acc', PUSH))).toEqual(localized('chat.git.detachedAction'));
    expect(await rejection(gone.actions.run('/r', '/acc', PUSH))).toEqual(localized('chat.git.upstreamGone'));
    expect(detached.run).not.toHaveBeenCalled();
    expect(gone.run).not.toHaveBeenCalled();
  });

  it('run_pushSinNadaQueSubir_lanzaPushNothing', async () => {
    const h = harness({ status: withState({ ahead: 0, behind: 3 }) });

    expect(await rejection(h.actions.run('/r', '/acc', PUSH))).toEqual(localized('errors.git.pushNothing', { upstream: 'origin/main' }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('run_pushConCommitsPorTraer_lanzaPushBehind', async () => {
    const h = harness({ status: withState({ ahead: 1, behind: 2 }) });

    expect(await rejection(h.actions.run('/r', '/acc', PUSH))).toEqual(localized('errors.git.pushBehind', { behind: 2 }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('run_push_usaRemotoYMergeDeLaConfigYNuncaForce', async () => {
    const config = { 'branch.main.remote': 'team/fork', 'branch.main.merge': 'refs/heads/trunk' };
    const h = harness({ status: withState({ upstream: 'team/fork/trunk', ahead: 2 }), refs: { ...REFS, remotes: ['origin', 'team/fork'] }, run: configRun(config) });

    await h.actions.run('/r', '/acc', PUSH);

    expect(argsOf(h)).toEqual([
      ['config', '--local', '--get', 'branch.main.remote'],
      ['config', '--local', '--get', 'branch.main.merge'],
      ['push', '--porcelain', 'team/fork', 'refs/heads/main:refs/heads/trunk'],
    ]);
    expect(argsOf(h).flat().some((arg) => arg.startsWith('--force') || arg.startsWith('+'))).toBe(false);
    expect(h.run.mock.calls[2]?.[2]).toMatchObject({ timeoutMs: NETWORK_MS });
  });

  it('run_pushConMergeQueNoEsUnaRama_lanzaConElValor', async () => {
    const h = harness({ status: AHEAD, run: configRun({ ...TRACKING, 'branch.main.merge': 'refs/tags/v1' }) });

    expect(await rejection(h.actions.run('/r', '/acc', PUSH))).toEqual(localized('errors.git.pushTargetInvalid', { key: 'branch.main.merge', value: 'refs/tags/v1' }));
    expect(argsOf(h).some((args) => args[0] === 'push')).toBe(false);
  });

  it('run_pushConRemotoDesconocidoOAusente_lanzaConElValor', async () => {
    const unknown = harness({ status: AHEAD, run: configRun({ ...TRACKING, 'branch.main.remote': '.' }) });
    const missing = harness({ status: AHEAD, run: configRun({ 'branch.main.merge': 'refs/heads/main' }) });

    expect(await rejection(unknown.actions.run('/r', '/acc', PUSH))).toEqual(localized('errors.git.pushTargetInvalid', { key: 'branch.main.remote', value: '.' }));
    expect(await rejection(missing.actions.run('/r', '/acc', PUSH))).toEqual(localized('errors.git.pushTargetInvalid', { key: 'branch.main.remote', value: '' }));
    expect(argsOf(unknown).some((args) => args[0] === 'push')).toBe(false);
  });

  it('run_pushConfigFallaDeVerdad_localFailed', async () => {
    const h = harness({ status: AHEAD, run: async () => Promise.reject(processError('fatal: bad config line 3', { code: 128 })) });

    expect((await rejection(h.actions.run('/r', '/acc', PUSH))).key).toBe('errors.git.localFailed');
  });

  it('run_pushRechazadoPorElRemoto_remoteFailed', async () => {
    const config = configRun(TRACKING);
    const h = harness({ status: AHEAD, run: async (bin, args, options) => (args[0] === 'push' ? Promise.reject(processError('! [rejected] main -> main (fetch first)', { code: 1 })) : config(bin, args, options)) });

    expect((await rejection(h.actions.run('/r', '/acc', PUSH))).key).toBe('errors.git.remoteFailed');
  });
});

describe('createGitActions.run (createBranch)', () => {
  const create = (name: string): GitAction => ({ kind: 'createBranch', name });

  it('createBranch_invalidName_throwsWithName', async () => {
    const h = harness();

    expect(await rejection(h.actions.run('/r', '/acc', create('-x')))).toEqual(localized('errors.git.branchNameInvalid', { name: '-x' }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('createBranch_gitRejectsName_throwsWithName', async () => {
    const h = harness({ run: async () => Promise.reject(processError("fatal: 'a..b' is not a valid branch name")) });

    expect(await rejection(h.actions.run('/r', '/acc', create('a..b')))).toEqual(localized('errors.git.branchNameInvalid', { name: 'a..b' }));
    expect(argsOf(h)).toEqual([['check-ref-format', '--branch', 'a..b']]);
  });

  it('createBranch_gitExpandsTheName_throwsWithName', async () => {
    const h = harness({ run: async () => 'main\n' });

    expect(await rejection(h.actions.run('/r', '/acc', create('@{-1}')))).toEqual(localized('errors.git.branchNameInvalid', { name: '@{-1}' }));
    expect(argsOf(h)).toEqual([['check-ref-format', '--branch', '@{-1}']]);
  });

  it('createBranch_checkTimesOut_timeoutNotInvalidName', async () => {
    const h = harness({ run: async () => Promise.reject(processError('', { killed: true, code: null })) });

    expect(await rejection(h.actions.run('/r', '/acc', create('ok')))).toEqual(localized('errors.git.timeout', { seconds: 10 }));
  });

  it('createBranch_unborn_throws', async () => {
    const h = harness({ status: withState({ headShort: null }) });

    expect(await rejection(h.actions.run('/r', '/acc', create('nueva')))).toEqual(localized('chat.git.unborn'));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('createBranch_exists_throws', async () => {
    const h = harness({ run: async (_bin, args) => (args[0] === 'check-ref-format' ? 'feature\n' : '') });

    expect(await rejection(h.actions.run('/r', '/acc', create('feature')))).toEqual(localized('errors.git.branchExists', { name: 'feature' }));
    expect(argsOf(h)).toEqual([['check-ref-format', '--branch', 'feature']]);
  });

  it('createBranch_valid_switchC', async () => {
    const h = harness({ run: async (_bin, args) => (args[0] === 'check-ref-format' ? 'ñandú/日本\n' : '') });

    await h.actions.run('/r', '/acc', create('ñandú/日本'));

    expect(argsOf(h)).toEqual([
      ['check-ref-format', '--branch', 'ñandú/日本'],
      ['switch', '-c', 'ñandú/日本'],
    ]);
  });

  it('createBranch_dirtyTree_stillCreates', async () => {
    const h = harness({ status: withState({ dirty: true }), run: async (_bin, args) => (args[0] === 'check-ref-format' ? 'nueva\n' : '') });

    await h.actions.run('/r', '/acc', create('nueva'));

    expect(argsOf(h).at(-1)).toEqual(['switch', '-c', 'nueva']);
  });
});

describe('createGitActions.run (trackRemote)', () => {
  const track = (ref: string): GitAction => ({ kind: 'trackRemote', ref });

  it('trackRemote_refNotListed_throws', async () => {
    const h = harness();

    expect(await rejection(h.actions.run('/r', '/acc', track('origin/no-existe')))).toEqual(
      localizedWithParts('errors.git.switchRejected', {}, { detail: localized('errors.git.branchMissing', { name: 'origin/no-existe' }) }),
    );
    expect(h.run).not.toHaveBeenCalled();
  });

  it('trackRemote_localExists_throws', async () => {
    const h = harness();

    expect(await rejection(h.actions.run('/r', '/acc', track('origin/main')))).toEqual(localized('errors.git.branchExists', { name: 'main' }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('trackRemote_dirty_throws', async () => {
    const h = harness({ status: withState({ dirty: true }) });

    expect(await rejection(h.actions.run('/r', '/acc', track('origin/release/2.4')))).toEqual(localized('errors.git.switchDirty', { cwd: '/r' }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('trackRemote_valid_switchTrackWithSlashedBranch', async () => {
    const h = harness();

    await h.actions.run('/r', '/acc', track('origin/release/2.4'));

    expect(argsOf(h)).toEqual([['switch', '--track', 'origin/release/2.4']]);
  });
});

describe('createGitActions.run (switch)', () => {
  const to = (name: string): GitAction => ({ kind: 'switch', name });

  it('switch_validAndClean_switchWithoutReadFlags', async () => {
    const h = harness();

    await h.actions.run('/r', '/acc', to('feature'));

    expect(argsOf(h)).toEqual([['switch', 'feature']]);
    expect(h.run.mock.calls[0]?.[2]).toMatchObject({ timeoutMs: LOCAL_MS });
  });

  it('switch_branchNotListed_throwsWithoutSwitch', async () => {
    const h = harness();

    expect(await rejection(h.actions.run('/r', '/acc', to('otra')))).toEqual(localizedWithParts('errors.git.switchRejected', {}, { detail: localized('errors.git.branchMissing', { name: 'otra' }) }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('switch_leadingDash_throwsWithoutSwitch', async () => {
    const h = harness();

    expect(await rejection(h.actions.run('/r', '/acc', to('-c')))).toEqual(localizedWithParts('errors.git.switchRejected', {}, { detail: foreignText('rama no válida: "-c"') }));
    expect(h.run).not.toHaveBeenCalled();
  });

  it('switch_dirty_throws', async () => {
    const h = harness({ status: withState({ dirty: true }) });

    expect(await rejection(h.actions.run('/r', '/acc', to('feature')))).toEqual(localized('errors.git.switchDirty', { cwd: '/r' }));
    expect(h.run).not.toHaveBeenCalled();
  });
});
