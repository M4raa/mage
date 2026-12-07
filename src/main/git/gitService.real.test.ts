import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { GIT_REAL_TIMEOUT_MS } from '@testing/realProcess';
import { createGitService, findRepoRootWith, type GitRunner } from './gitService';

// De punta a punta con el git REAL en carpetas temporales (se salta sin git): lo que miden las salidas
// del diseño. El remoto es un repo bare local, sin red.
const HAS_GIT = spawnSync('git', ['--version'], { windowsHide: true }).status === 0;
const IDENTITY = ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgsign=false'];
const MAIN = ['-c', 'init.defaultBranch=main'];
const realRun: GitRunner = async (bin, args, options) => execFileSync(bin, [...args], { cwd: options.cwd, env: options.env, encoding: 'utf8', windowsHide: true });

function git(cwd: string, args: readonly string[]): string {
  return execFileSync('git', [...IDENTITY, ...args], { cwd, encoding: 'utf8', windowsHide: true });
}

function realService() {
  return createGitService({
    findBin: () => 'git',
    run: realRun,
    isTrusted: () => true,
    findRepoRoot: (cwd) => findRepoRootWith(cwd, existsSync),
    baseEnv: process.env,
    now: Date.now,
    statMtime: (path) => (existsSync(path) ? statSync(path).mtimeMs : null),
    byteLength: (path) => statSync(path).size,
  });
}

describe.skipIf(!HAS_GIT)('createGitService (git real)', { timeout: GIT_REAL_TIMEOUT_MS }, () => {
  let base = '';
  afterEach(() => rmSync(base, { recursive: true, force: true }));

  // Remoto bare + un clon de trabajo con un commit ya publicado en `main`.
  function setup(): { readonly remote: string; readonly work: string } {
    base = realpathSync.native(mkdtempSync(join(tmpdir(), 'mage-gitsvc-test-')));
    const remote = join(base, 'remote.git');
    const work = join(base, 'work');
    mkdirSync(work);
    git(base, [...MAIN, 'init', '--bare', '-q', remote]);
    git(work, [...MAIN, 'init', '-q']);
    git(work, ['remote', 'add', 'origin', remote]);
    writeFileSync(join(work, 'a.txt'), 'uno\n');
    writeFileSync(join(work, 'ñandú 日本.md'), 'hola\n');
    git(work, ['add', '.']);
    git(work, ['commit', '-qm', 'primero']);
    git(work, ['push', '-q', '-u', 'origin', 'main']);
    return { remote, work };
  }

  it('real_status_spacesAndNonAscii_filesMatch', async () => {
    const { work } = setup();
    writeFileSync(join(work, 'ñandú 日本.md'), 'hola\notra línea\n');
    git(work, ['mv', 'a.txt', 'renombrado con espacio.txt']);
    writeFileSync(join(work, 'suelto ñ.txt'), 'x\n');

    const snapshot = await realService().status(work, '/acc');

    expect(snapshot.kind).toBe('repo');
    if (snapshot.kind !== 'repo') return;
    expect(snapshot.upstreamGone).toBe(false);
    const byPath = [...snapshot.files].sort((a, b) => a.path.localeCompare(b.path));
    expect(byPath).toEqual([
      { path: 'ñandú 日本.md', origPath: null, kind: 'modified' },
      { path: 'renombrado con espacio.txt', origPath: 'a.txt', kind: 'renamed' },
      { path: 'suelto ñ.txt', origPath: null, kind: 'untracked' },
    ]);
  });

  it('real_refs_behindAfterRemoteCommit_trackAndRemoteListed', async () => {
    const { remote, work } = setup();
    const other = join(base, 'other');
    git(base, ['clone', '-q', remote, other]);
    writeFileSync(join(other, 'b.txt'), 'dos\n');
    git(other, ['add', '.']);
    git(other, ['commit', '-qm', 'segundo']);
    git(other, ['push', '-q']);
    git(work, ['fetch', '-q']);

    const refs = await realService().refs(work, '/acc');

    expect(refs.local).toEqual([{ name: 'main', upstream: 'origin/main', ahead: 0, behind: 1, gone: false }]);
    expect(refs.remote).toEqual(['origin/main']);
    expect(refs.remotes).toEqual(['origin']);
    expect(refs.lastFetchAt).not.toBeNull();
  });

  it('real_log_moreThanTwenty_returnsTwenty', async () => {
    const { work } = setup();
    for (let i = 1; i <= 21; i += 1) git(work, ['commit', '-q', '--allow-empty', '-m', `commit ${i}`]);

    const commits = await realService().log(work, '/acc');

    expect(commits).toHaveLength(20);
    expect(commits[0]).toMatchObject({ subject: 'commit 21', short: expect.stringMatching(/^[0-9a-f]{7,}$/) });
    expect(commits[19]?.subject).toBe('commit 2');
  });

  it('real_refs_subfolderCwd_lastFetchFromAbsoluteGitPath', async () => {
    const { work } = setup();
    git(work, ['fetch', '-q']);
    const sub = join(work, 'sub');
    mkdirSync(sub);
    // Se fija una hora conocida: la lectura tiene que salir del FETCH_HEAD de la raíz, no de `sub/.git`.
    const fixed = new Date('2026-01-02T03:04:05Z');
    utimesSync(join(work, '.git', 'FETCH_HEAD'), fixed, fixed);

    const refs = await realService().refs(sub, '/acc');

    expect(refs.lastFetchAt).toBe(fixed.getTime());
  });
});
