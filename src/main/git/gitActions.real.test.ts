import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { localized, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import { GIT_REAL_TIMEOUT_MS } from '@testing/realProcess';
import { execCapturingStdout } from '../os/execCapture';
import { createGitActions } from './gitActions';
import { createGitService, findRepoRootWith } from './gitService';

// De punta a punta con el git REAL en carpetas temporales (se salta sin git). El remoto es un repo bare local,
// sin red. Los textos que escribe git no se comparan (salen en el idioma del usuario): solo la clase de error
// de Mage y el estado en que queda el repositorio.
const HAS_GIT = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'];
const MAIN = ['-c', 'init.defaultBranch=main'];
const PROCESS_TIMEOUT_MS = 30_000;

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

// Los mismos runner y servicio que usa main, contra git de verdad.
function realActions() {
  const service = createGitService({
    findBin: () => 'git',
    run: (bin, args, options) => execCapturingStdout(bin, args, { ...options, timeoutMs: options.timeoutMs ?? PROCESS_TIMEOUT_MS }),
    isTrusted: () => true,
    findRepoRoot: (cwd) => findRepoRootWith(cwd, existsSync),
    baseEnv: process.env,
    now: Date.now,
    statMtime: (path) => (existsSync(path) ? statSync(path).mtimeMs : null),
    byteLength: (path) => statSync(path).size,
  });
  const actions = createGitActions({
    findBin: () => 'git',
    run: (bin, args, options) => execCapturingStdout(bin, args, { ...options, timeoutMs: options.timeoutMs ?? PROCESS_TIMEOUT_MS }),
    isTrusted: () => true,
    findRepoRoot: (cwd) => findRepoRootWith(cwd, existsSync),
    baseEnv: process.env,
    reads: service,
    networkTimeoutMs: PROCESS_TIMEOUT_MS,
    localTimeoutMs: PROCESS_TIMEOUT_MS,
    platform: process.platform,
  });
  return { service, actions };
}

async function localizedRejection(promise: Promise<unknown>): Promise<LocalizedText> {
  try {
    await promise;
  } catch (err) {
    if (err instanceof UserFacingError) return err.localized;
    throw err;
  }
  throw new Error('la promesa no rechazo');
}

describe.skipIf(!HAS_GIT)('createGitActions (git real)', { timeout: GIT_REAL_TIMEOUT_MS }, () => {
  let base = '';
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  // Remoto bare, un clon de trabajo con `main` publicado y otro clon («other») para empujar cosas al remoto.
  function setup(): { readonly remote: string; readonly work: string; readonly other: string } {
    base = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-gitact-test-')));
    const remote = join(base, 'remote.git');
    const work = join(base, 'work');
    mkdirSync(work);
    git(base, [...MAIN, 'init', '--bare', '-q', remote]);
    git(work, [...MAIN, 'init', '-q']);
    git(work, ['remote', 'add', 'origin', remote]);
    writeFileSync(join(work, 'a.txt'), 'uno\n');
    git(work, ['add', '.']);
    git(work, ['commit', '-qm', 'primero']);
    git(work, ['push', '-q', '-u', 'origin', 'main']);
    const other = join(base, 'other');
    git(base, ['clone', '-q', remote, other]);
    return { remote, work, other };
  }

  function commitFile(repo: string, file: string, content: string): void {
    writeFileSync(join(repo, file), content);
    git(repo, ['add', '.']);
    git(repo, ['commit', '-qm', `cambia ${file}`]);
  }

  it('real_fetchThenPull_fastForwards', async () => {
    const { work, other } = setup();
    commitFile(other, 'b.txt', 'dos\n');
    git(other, ['push', '-q']);
    const { service, actions } = realActions();

    await actions.run(work, '/acc', { kind: 'pull' });

    expect(readFileSync(join(work, 'b.txt'), 'utf8').trim()).toBe('dos'); // `.trim()`: con `core.autocrlf` el fichero baja con CRLF
    expect(await service.status(work, '/acc')).toMatchObject({ ahead: 0, behind: 0 });
  });

  it('real_fetch_updatesRemoteTrackingRefs', async () => {
    const { work, other } = setup();
    commitFile(other, 'b.txt', 'dos\n');
    git(other, ['push', '-q']);
    const { service, actions } = realActions();

    await actions.run(work, '/acc', { kind: 'fetch' });

    expect(await service.status(work, '/acc')).toMatchObject({ ahead: 0, behind: 1 });
  });

  it('real_pullDiverged_headUnchangedAndDivergedError', async () => {
    const { work, other } = setup();
    commitFile(work, 'local.txt', 'l\n');
    commitFile(other, 'remoto.txt', 'r\n');
    git(other, ['push', '-q']);
    const head = git(work, ['rev-parse', 'HEAD']);
    const { actions } = realActions();

    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'pull' }));

    expect(text).toEqual(localized('errors.git.pullDiverged', { upstream: 'origin/main', ahead: 1, behind: 1 }));
    expect(git(work, ['rev-parse', 'HEAD'])).toBe(head);
  });

  it('real_pullWithPullRebaseTrue_stillFastForward', async () => {
    const { work, other } = setup();
    git(work, ['config', 'pull.rebase', 'true']);
    git(work, ['config', 'merge.ff', 'false']);
    commitFile(other, 'b.txt', 'dos\n');
    git(other, ['push', '-q']);
    const { actions } = realActions();

    await actions.run(work, '/acc', { kind: 'pull' });

    expect(readFileSync(join(work, 'b.txt'), 'utf8').trim()).toBe('dos');
    // Un avance rapido deja un commit de un solo padre (con `merge.ff=false` un merge normal tendria dos).
    expect(git(work, ['rev-list', '--parents', '-n', '1', 'HEAD']).trim().split(' ')).toHaveLength(2);
  });

  it('real_pullDivergedWithPullRebaseTrue_notRebased', async () => {
    const { work, other } = setup();
    git(work, ['config', 'pull.rebase', 'true']);
    commitFile(work, 'local.txt', 'l\n');
    commitFile(other, 'remoto.txt', 'r\n');
    git(other, ['push', '-q']);
    const head = git(work, ['rev-parse', 'HEAD']);
    const { actions } = realActions();

    // Con `pull.rebase=true`, `git pull --ff-only` intentaria un rebase; aqui sigue siendo un avance rapido o nada.
    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'pull' }));

    expect(text.key).toBe('errors.git.pullDiverged');
    expect(git(work, ['rev-parse', 'HEAD'])).toBe(head);
    expect(git(work, ['status', '--porcelain'])).toBe('');
  });

  it('real_pullWouldOverwrite_localFailedAndFileKept', async () => {
    const { work, other } = setup();
    commitFile(other, 'a.txt', 'cambio remoto\n');
    git(other, ['push', '-q']);
    writeFileSync(join(work, 'a.txt'), 'cambio local sin confirmar\n');
    const { actions } = realActions();

    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'pull' }));

    expect(text.key).toBe('errors.git.localFailed');
    expect(readFileSync(join(work, 'a.txt'), 'utf8')).toBe('cambio local sin confirmar\n');
  });

  it('real_publish_setsUpstream', async () => {
    const { work } = setup();
    git(work, ['switch', '-q', '-c', 'nueva']);
    commitFile(work, 'n.txt', 'n\n');
    const { service, actions } = realActions();

    await actions.run(work, '/acc', { kind: 'publish' });

    expect(await service.status(work, '/acc')).toMatchObject({ branch: 'nueva', upstream: 'origin/nueva', ahead: 0, behind: 0 });
  });

  it('real_publishRejected_noUpstreamAndRemoteFailed', async () => {
    const { work, other } = setup();
    git(other, ['switch', '-q', '-c', 'otra']);
    commitFile(other, 'x.txt', 'x\n');
    git(other, ['push', '-q', 'origin', 'otra']);
    git(work, ['switch', '-q', '-c', 'otra']);
    commitFile(work, 'y.txt', 'y\n');
    const { service, actions } = realActions();

    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'publish' }));

    expect(text.key).toBe('errors.git.remoteFailed');
    expect(await service.status(work, '/acc')).toMatchObject({ branch: 'otra', upstream: null });
  });

  const remoteHead = (remote: string, branch: string): string => git(remote, ['rev-parse', `refs/heads/${branch}`]).trim();

  it('real_push_ramaConUpstreamYCommits_lleganAlRemoto', async () => {
    const { remote, work } = setup();
    commitFile(work, 'b.txt', 'dos\n');
    const { service, actions } = realActions();

    await actions.run(work, '/acc', { kind: 'push' });

    expect(remoteHead(remote, 'main')).toBe(git(work, ['rev-parse', 'HEAD']).trim());
    expect(await service.status(work, '/acc')).toMatchObject({ upstream: 'origin/main', ahead: 0, behind: 0 });
  });

  it('real_push_upstreamConOtroNombre_subeALaRamaDelMerge', async () => {
    const { remote, work } = setup();
    git(work, ['switch', '-q', '-c', 'local-name', '--track', 'origin/main']);
    commitFile(work, 'b.txt', 'dos\n');
    const { actions } = realActions();

    await actions.run(work, '/acc', { kind: 'push' });

    expect(remoteHead(remote, 'main')).toBe(git(work, ['rev-parse', 'HEAD']).trim());
    expect(git(remote, ['branch', '--list', 'local-name'])).toBe('');
  });

  it('real_push_conCommitsPorTraer_noTocaElRemoto', async () => {
    const { remote, work, other } = setup();
    commitFile(other, 'r.txt', 'r\n');
    git(other, ['push', '-q']);
    commitFile(work, 'l.txt', 'l\n');
    const { actions } = realActions();
    await actions.run(work, '/acc', { kind: 'fetch' });
    const before = remoteHead(remote, 'main');

    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'push' }));

    expect(text).toEqual(localized('errors.git.pushBehind', { behind: 1 }));
    expect(remoteHead(remote, 'main')).toBe(before);
  });

  it('real_push_carreraSinFetch_rechazadoSinForzar', async () => {
    const { remote, work, other } = setup();
    commitFile(other, 'r.txt', 'r\n');
    git(other, ['push', '-q']);
    commitFile(work, 'l.txt', 'l\n');
    const before = remoteHead(remote, 'main');
    const { actions } = realActions();

    // Sin fetch, Mage cree que solo va por delante: el remoto rechaza y no se fuerza.
    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'push' }));

    expect(text.key).toBe('errors.git.remoteFailed');
    expect(remoteHead(remote, 'main')).toBe(before);
  });

  it('real_createBranch_nonAscii_switches', async () => {
    const { work } = setup();
    const { service, actions } = realActions();

    await actions.run(work, '/acc', { kind: 'createBranch', name: 'ñandú/日本' });

    expect(await service.status(work, '/acc')).toMatchObject({ branch: 'ñandú/日本' });
  });

  it('real_createBranch_atBraceMinusOne_rejected', async () => {
    const { work } = setup();
    git(work, ['switch', '-q', '-c', 'otra']);
    git(work, ['switch', '-q', 'main']);
    const { service, actions } = realActions();

    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'createBranch', name: '@{-1}' }));

    expect(text).toEqual(localized('errors.git.branchNameInvalid', { name: '@{-1}' }));
    expect(await service.status(work, '/acc')).toMatchObject({ branch: 'main' });
  });

  it('real_fetchMissingRemote_remoteFailedWithHint', async () => {
    const { work } = setup();
    git(work, ['remote', 'set-url', 'origin', join(base, 'no-existe.git')]);
    const { actions } = realActions();

    const text = await localizedRejection(actions.run(work, '/acc', { kind: 'fetch' }));

    expect(text.key).toBe('errors.git.remoteFailed');
    expect(text.parts?.detail?.values?.detail).toEqual(expect.any(String));
  });

  it('real_trackRemote_createsTrackingBranch', async () => {
    const { work, other } = setup();
    git(other, ['switch', '-q', '-c', 'release/2.4']);
    commitFile(other, 'r.txt', 'r\n');
    git(other, ['push', '-q', 'origin', 'release/2.4']);
    const { service, actions } = realActions();
    await actions.run(work, '/acc', { kind: 'fetch' });

    await actions.run(work, '/acc', { kind: 'trackRemote', ref: 'origin/release/2.4' });

    expect(await service.status(work, '/acc')).toMatchObject({ branch: 'release/2.4', upstream: 'origin/release/2.4', ahead: 0, behind: 0 });
  });
});
