import { join, resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { createGitService, findRepoRootWith, type GitRunner, type GitServiceDeps } from './gitService';

const Z = '\u0000';
const OID = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';
const CLEAN_STATUS = [`# branch.oid ${OID}`, '# branch.head main', ''].join(Z);
const DIRTY_STATUS = [`# branch.oid ${OID}`, '# branch.head main', `1 .M N... 100644 100644 100644 ${OID} ${OID} a.ts`, '? b.txt', ''].join(Z);

// Runner falso: contesta por subcomando (el primer argumento que no es de `-c`).
function fakeRunner(replies: Readonly<Record<string, string>>): ReturnType<typeof vi.fn<GitRunner>> {
  return vi.fn<GitRunner>(async (_bin, args) => {
    const sub = args.find((a, i) => !a.startsWith('-') && args[i - 1] !== '-c') ?? '';
    const reply = replies[sub];
    if (reply === undefined) throw new Error(`subcomando no esperado: ${sub}`);
    return reply;
  });
}

function deps(over: Partial<GitServiceDeps> = {}): GitServiceDeps {
  return {
    findBin: () => 'git',
    run: fakeRunner({ status: CLEAN_STATUS, diff: '', 'for-each-ref': 'main\nfeature\n', switch: '' }),
    isTrusted: () => true,
    findRepoRoot: (cwd) => cwd,
    baseEnv: { PATH: '/bin' },
    now: () => 0,
    statMtime: () => null,
    byteLength: () => 100,
    ...over,
  };
}

describe('createGitService.status', () => {
  it('status_sinGit_unavailable', async () => {
    expect(await createGitService(deps({ findBin: () => null })).status('/r', '/acc')).toEqual({ kind: 'unavailable' });
  });

  it('status_sinRepo_noRepoYNoEjecutaNada', async () => {
    const run = fakeRunner({});

    expect(await createGitService(deps({ run, findRepoRoot: () => null })).status('/r', '/acc')).toEqual({ kind: 'no-repo' });
    expect(run).not.toHaveBeenCalled();
  });

  it('status_carpetaSinConfianza_untrustedYNoEjecutaNada', async () => {
    const run = fakeRunner({});

    expect(await createGitService(deps({ run, isTrusted: () => false })).status('/r', '/acc')).toEqual({ kind: 'untrusted', repoRoot: '/r' });
    expect(run).not.toHaveBeenCalled();
  });

  it('status_sucio_sumaNumstatYCuentaNoSeguidos', async () => {
    const run = fakeRunner({ status: DIRTY_STATUS, diff: ['5\t2\ta.ts', ''].join(Z) });

    const snapshot = await createGitService(deps({ run })).status('/r', '/acc');

    expect(snapshot).toMatchObject({ kind: 'repo', branch: 'main', headShort: '1a2b3c4', dirty: true, added: 5, removed: 2, changedFiles: 1, untracked: 1 });
  });

  it('status_repo_fillsRepoRootAndFileStats', async () => {
    const run = fakeRunner({ status: DIRTY_STATUS, diff: ['5\t2\tsrc/a.ts', '-\t-\tlogo.png', ''].join(Z) });

    const snapshot = await createGitService(deps({ run, findRepoRoot: () => '/raiz' })).status('/raiz/sub', '/acc');

    expect(snapshot).toMatchObject({ kind: 'repo', repoRoot: '/raiz', fileStats: { 'src/a.ts': { added: 5, removed: 2 } } });
    expect(Object.keys((snapshot as { fileStats: object }).fileStats)).toEqual(['src/a.ts']);
  });

  it('status_repoSinCommits_fileStatsVacio', async () => {
    const run = fakeRunner({ status: ['# branch.oid (initial)', '# branch.head main', '? a.txt', ''].join(Z) });

    expect(await createGitService(deps({ run })).status('/r', '/acc')).toMatchObject({ fileStats: {} });
  });

  it('status_lecturas_desactivanFsmonitorYVanEnArraySinShell', async () => {
    const run = fakeRunner({ status: DIRTY_STATUS, diff: '' });

    await createGitService(deps({ run })).status('/r', '/acc');

    for (const [, args, options] of run.mock.calls) {
      expect(args.slice(0, 2)).toEqual(['-c', 'core.fsmonitor=false']);
      expect(options).toMatchObject({ cwd: '/r', env: { PATH: '/bin', GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } });
    }
    expect(run.mock.calls[1]?.[1]).toEqual(['-c', 'core.fsmonitor=false', 'diff', '--numstat', '-z', '--no-textconv', '--no-ext-diff', 'HEAD']);
  });

  it('status_repoSinCommits_noPideDiff', async () => {
    const run = fakeRunner({ status: ['# branch.oid (initial)', '# branch.head main', '? a.txt', ''].join(Z) });

    expect(await createGitService(deps({ run })).status('/r', '/acc')).toMatchObject({ headShort: null, added: 0, untracked: 1 });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('status_dosPeticionesSeguidas_unaSolaLectura', async () => {
    const run = fakeRunner({ status: CLEAN_STATUS, diff: '' });
    const service = createGitService(deps({ run }));

    await Promise.all([service.status('/r', '/acc'), service.status('/r', '/acc')]);

    expect(run).toHaveBeenCalledTimes(2); // status + diff, una vez
  });

  it('status_pasadaLaVentana_vuelveALeer', async () => {
    let now = 0;
    const run = fakeRunner({ status: CLEAN_STATUS, diff: '' });
    const service = createGitService(deps({ run, now: () => now }));

    await service.status('/r', '/acc');
    now = 10_000;
    await service.status('/r', '/acc');

    expect(run).toHaveBeenCalledTimes(4);
  });
});

describe('createGitService.status (ficheros)', () => {
  it('status_repo_fillsFilesAndUpstreamGone', async () => {
    const out = [`# branch.oid ${OID}`, '# branch.head main', '# branch.upstream origin/main', `1 .M N... 100644 100644 100644 ${OID} ${OID} a.ts`, '? b.txt', ''].join(Z);
    const run = fakeRunner({ status: out, diff: '' });

    const snapshot = await createGitService(deps({ run })).status('/r', '/acc');

    expect(snapshot).toMatchObject({
      kind: 'repo',
      upstreamGone: true,
      filesTruncated: false,
      files: [
        { path: 'a.ts', origPath: null, kind: 'modified' },
        { path: 'b.txt', origPath: null, kind: 'untracked' },
      ],
    });
  });
});

const REFS_REPLY = [
  ['refs/heads/main', 'origin/main', 'behind 1', ''],
  ['refs/remotes/origin/HEAD', '', '', 'refs/remotes/origin/main'],
  ['refs/remotes/origin/main', '', '', ''],
]
  .map((fields) => fields.join(Z))
  .join('\n');

function refsRunner(): ReturnType<typeof vi.fn<GitRunner>> {
  return fakeRunner({ 'for-each-ref': REFS_REPLY, remote: 'origin\nfork\n', 'rev-parse': '/r/.git/FETCH_HEAD\n' });
}

describe('createGitService.refs', () => {
  it('refs_untrusted_runsNothing', async () => {
    const run = refsRunner();

    const refs = await createGitService(deps({ run, isTrusted: () => false })).refs('/r', '/acc');

    expect(refs).toEqual({ local: [], remote: [], remotes: [], lastFetchAt: null });
    expect(run).not.toHaveBeenCalled();
  });

  it('refs_headsRemotesAndRemoteNames_combined', async () => {
    const run = refsRunner();
    const statMtime = vi.fn(() => 1_700_000_000_000);

    const refs = await createGitService(deps({ run, statMtime })).refs('/r', '/acc');

    expect(refs).toEqual({
      local: [{ name: 'main', upstream: 'origin/main', ahead: 0, behind: 1, gone: false }],
      remote: ['origin/main'],
      remotes: ['origin', 'fork'],
      lastFetchAt: 1_700_000_000_000,
    });
    const listing = run.mock.calls.find(([, args]) => args.includes('for-each-ref'))?.[1] ?? [];
    expect(listing.slice(-2)).toEqual(['refs/heads', 'refs/remotes']);
    expect(statMtime).toHaveBeenCalledWith('/r/.git/FETCH_HEAD');
  });

  it('refs_fetchHeadPath_resolvedOncePerCwd', async () => {
    const run = refsRunner();
    const service = createGitService(deps({ run }));

    await service.refs('/r', '/acc');
    await service.refs('/r', '/acc');
    await service.refs('/otro', '/acc');

    const resolved = run.mock.calls.filter(([, args]) => args.includes('rev-parse'));
    expect(resolved.map(([, , options]) => options.cwd)).toEqual(['/r', '/otro']);
    expect(resolved[0]?.[1]).toEqual(['-c', 'core.fsmonitor=false', 'rev-parse', '--path-format=absolute', '--git-path', 'FETCH_HEAD']);
  });

  it('refs_noFetchHead_lastFetchNull', async () => {
    const refs = await createGitService(deps({ run: refsRunner(), statMtime: () => null })).refs('/r', '/acc');

    expect(refs.lastFetchAt).toBeNull();
  });

  // Runner cuyo `rev-parse` falla (o contesta) según el flag `--path-format`, como un git anterior a 2.31.
  function revParseRunner(onRevParse: (args: readonly string[]) => string): ReturnType<typeof vi.fn<GitRunner>> {
    const base = refsRunner();
    return vi.fn<GitRunner>(async (bin, args, options) => (args.includes('rev-parse') ? onRevParse(args) : base(bin, args, options)));
  }

  it('fetchHeadPath_gitSinPathFormat_resuelveRelativaContraCwd', async () => {
    const run = revParseRunner((args) => {
      if (args.includes('--path-format=absolute')) throw new Error('unknown option: --path-format=absolute');
      return '.git/FETCH_HEAD\n';
    });
    const statMtime = vi.fn(() => 1_700_000_000_000);

    await createGitService(deps({ run, statMtime })).refs('/r', '/acc');

    expect(statMtime).toHaveBeenCalledWith(resolve('/r', '.git/FETCH_HEAD'));
    const retry = run.mock.calls.filter(([, args]) => args.includes('rev-parse')).map(([, args]) => args);
    expect(retry.at(-1)).toEqual(['-c', 'core.fsmonitor=false', 'rev-parse', '--git-path', 'FETCH_HEAD']);
  });

  it('fetchHeadPath_lasDosFallan_propagaElError', async () => {
    const run = revParseRunner((args) => {
      throw new Error(args.includes('--path-format=absolute') ? 'primera' : 'segunda');
    });

    await expect(createGitService(deps({ run })).refs('/r', '/acc')).rejects.toThrow('segunda');
  });
});

describe('createGitService.log', () => {
  it('log_unbornRepo_emptyWithoutRunning', async () => {
    const run = fakeRunner({ status: ['# branch.oid (initial)', '# branch.head main', ''].join(Z) });

    expect(await createGitService(deps({ run })).log('/r', '/acc')).toEqual([]);
    expect(run.mock.calls.some(([, args]) => args.includes('log'))).toBe(false);
  });

  it('log_args_showSignatureOffAndFsmonitorOff', async () => {
    const hash = 'd'.repeat(40);
    const run = fakeRunner({ status: CLEAN_STATUS, diff: '', log: `${[hash, 'ddddddd', 'Ana', '1700000000', 'asunto'].join('\u001f')}${Z}` });

    const commits = await createGitService(deps({ run })).log('/r', '/acc');

    const args = run.mock.calls.find(([, a]) => a.includes('log'))?.[1] ?? [];
    expect(args).toEqual(['-c', 'core.fsmonitor=false', '-c', 'log.showSignature=false', 'log', '-n', '20', '-z', '--no-color', '--format=%H%x1f%h%x1f%an%x1f%at%x1f%s']);
    expect(commits).toEqual([{ hash, short: 'ddddddd', author: 'Ana', at: 1_700_000_000_000, subject: 'asunto' }]);
  });
});

const FILE_DIFF = ['diff --git a/a.txt b/a.txt', '--- a/a.txt', '+++ b/a.txt', '@@ -1,2 +1,2 @@', ' uno', '-dos', '+DOS', ''].join('\n');
const TRACKED_STATUS = [`# branch.oid ${OID}`, '# branch.head main', ''].join(Z);
const FULL_CONTEXT_FLAG = '-U1000000';

describe('createGitService.fileDiff', () => {
  it('fileDiff_changes_fullContextWithTopLiteralPathspecFromRepoRoot', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });

    const result = await createGitService(deps({ run, findRepoRoot: () => '/raiz' })).fileDiff('/raiz/sub', '/acc', 'a.txt');

    expect(result).toEqual({ kind: 'changes', full: true, hunks: [{ oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' uno', '-dos', '+DOS'] }] });
    const diffArgs = run.mock.calls.map((call) => call[1]).find((args) => args.includes('diff'));
    expect(diffArgs).toEqual(['-c', 'core.fsmonitor=false', 'diff', '--no-color', '--no-textconv', '--no-ext-diff', FULL_CONTEXT_FLAG, 'HEAD', '--', ':(top,literal)sub/a.txt']);
  });

  it('fileDiff_withOrigPath_asksRenameDetectionWithBothTopLiteralPathspecs', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });

    await createGitService(deps({ run, findRepoRoot: () => '/raiz' })).fileDiff('/raiz/sub', '/acc', 'b.txt', { origPath: 'viejo/a.txt' });

    const diffArgs = run.mock.calls.map((call) => call[1]).find((args) => args.includes('diff'));
    expect(diffArgs).toEqual(['-c', 'core.fsmonitor=false', 'diff', '--no-color', '--no-textconv', '--no-ext-diff', '-M', FULL_CONTEXT_FLAG, 'HEAD', '--', ':(top,literal)viejo/a.txt', ':(top,literal)sub/b.txt']);
  });

  it('fileDiff_originPathInvalid_throwsWithValueAndRunsNothing', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });
    const service = createGitService(deps({ run }));

    await expect(service.fileDiff('/r', '/acc', 'a.txt', { origPath: '../x.txt' })).rejects.toThrow('../x.txt');
    await expect(service.fileDiff('/r', '/acc', 'a.txt', { origPath: '/etc/x' })).rejects.toThrow('/etc/x');
    await expect(service.fileDiff('/r', '/acc', 'a.txt', { origPath: '' })).rejects.toThrow(/Ruta de origen/);
    expect(run).not.toHaveBeenCalled();
  });

  it('fileDiff_untracked_untracked', async () => {
    const run = fakeRunner({ status: [`# branch.oid ${OID}`, '# branch.head main', '? a.txt', ''].join(Z), diff: FILE_DIFF });

    expect(await createGitService(deps({ run })).fileDiff('/r', '/acc', 'a.txt')).toEqual({ kind: 'untracked' });
    expect(run.mock.calls.some((call) => call[1].includes('diff'))).toBe(false);
  });

  it('fileDiff_noChanges_clean', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: '' });

    expect(await createGitService(deps({ run })).fileDiff('/r', '/acc', 'a.txt')).toEqual({ kind: 'clean' });
  });

  it('fileDiff_pathOutsideRepo_throwsWithPath', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });
    const outside = process.platform === 'win32' ? 'C:\\otro\\x.txt' : '/otro/x.txt';

    await expect(createGitService(deps({ run, findRepoRoot: () => (process.platform === 'win32' ? 'C:\\raiz' : '/raiz') })).fileDiff(process.platform === 'win32' ? 'C:\\raiz' : '/raiz', '/acc', outside)).rejects.toThrow(outside);
    expect(run).not.toHaveBeenCalled();
  });

  it('fileDiff_pathEmpty_throwsWithValue', async () => {
    await expect(createGitService(deps()).fileDiff('/r', '/acc', '  ')).rejects.toThrow(/Ruta de fichero vacía/);
  });

  it('fileDiff_overFullBytes_usesU3AndFullFalse', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });

    const result = await createGitService(deps({ run, byteLength: () => 512 * 1024 + 1 })).fileDiff('/r', '/acc', 'a.txt');

    expect(result).toMatchObject({ kind: 'changes', full: false });
    const diffArgs = run.mock.calls.map((call) => call[1]).find((args) => args.includes('diff'));
    expect(diffArgs).toContain('-U3');
    expect(diffArgs).not.toContain(FULL_CONTEXT_FLAG);
  });

  it('fileDiff_hunksMode_usesU3WithoutMeasuringTheFile', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });
    const byteLength = vi.fn(() => 10);

    const result = await createGitService(deps({ run, byteLength })).fileDiff('/r', '/acc', 'a.txt', { mode: 'hunks' });

    expect(result).toMatchObject({ kind: 'changes', full: false });
    const diffArgs = run.mock.calls.map((call) => call[1]).find((args) => args.includes('diff'));
    expect(diffArgs).toEqual(['-c', 'core.fsmonitor=false', 'diff', '--no-color', '--no-textconv', '--no-ext-diff', '-U3', 'HEAD', '--', ':(top,literal)a.txt']);
    expect(byteLength).not.toHaveBeenCalled();
  });

  it('fileDiff_explicitFullMode_sameAsDefault', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });

    const result = await createGitService(deps({ run })).fileDiff('/r', '/acc', 'a.txt', { mode: 'full' });

    expect(result).toMatchObject({ kind: 'changes', full: true });
    expect(run.mock.calls.map((call) => call[1]).find((args) => args.includes('diff'))).toContain(FULL_CONTEXT_FLAG);
  });

  it('fileDiff_atFullBytesLimit_stillFull', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: FILE_DIFF });

    expect(await createGitService(deps({ run, byteLength: () => 512 * 1024 })).fileDiff('/r', '/acc', 'a.txt')).toMatchObject({ kind: 'changes', full: true });
  });

  it('fileDiff_untrusted_runsNothing', async () => {
    const run = fakeRunner({});

    expect(await createGitService(deps({ run, isTrusted: () => false })).fileDiff('/r', '/acc', 'a.txt')).toEqual({ kind: 'untrusted' });
    expect(run).not.toHaveBeenCalled();
  });

  it('fileDiff_noRepoOrNoGit_reportsTheReasonAndRunsNothing', async () => {
    const run = fakeRunner({});

    expect(await createGitService(deps({ run, findRepoRoot: () => null })).fileDiff('/r', '/acc', 'a.txt')).toEqual({ kind: 'no-repo' });
    expect(await createGitService(deps({ run, findBin: () => null })).fileDiff('/r', '/acc', 'a.txt')).toEqual({ kind: 'unavailable' });
    expect(run).not.toHaveBeenCalled();
  });

  it('fileDiff_binaryOutput_binary', async () => {
    const run = fakeRunner({ status: TRACKED_STATUS, diff: 'diff --git a/b.dat b/b.dat\nindex bdc955b..8835708 100644\nBinary files a/b.dat and b/b.dat differ\n' });

    expect(await createGitService(deps({ run })).fileDiff('/r', '/acc', 'b.dat')).toEqual({ kind: 'binary' });
  });

  it('fileDiff_repoWithoutCommits_noDiffAsked', async () => {
    const run = fakeRunner({ status: ['# branch.oid (initial)', '# branch.head main', ''].join(Z) });

    expect(await createGitService(deps({ run })).fileDiff('/r', '/acc', 'a.txt')).toEqual({ kind: 'clean' });
    expect(run.mock.calls.some((call) => call[1].includes('diff'))).toBe(false);
  });
});

describe('findRepoRootWith', () => {
  const root = join('/', 'repo');

  it('findRepoRootWith_subcarpeta_devuelveLaRaiz', () => {
    expect(findRepoRootWith(join(root, 'src', 'a'), (p) => p === join(root, '.git'))).toBe(root);
  });

  it('findRepoRootWith_sinGitEnNingunPadre_null', () => {
    expect(findRepoRootWith(join(root, 'src'), () => false)).toBeNull();
  });
});

describe('createGitService.status (cache)', () => {
  it('status_sinConfianzaYLuegoConcedida_noSeQuedaCacheado', async () => {
    let trusted = false;
    const service = createGitService(deps({ isTrusted: () => trusted }));

    expect((await service.status('/r', '/acc')).kind).toBe('untrusted');
    trusted = true;

    expect((await service.status('/r', '/acc')).kind).toBe('repo');
  });
});

describe('createGitService.remote', () => {
  const REMOTES = ['origin\thttps://tok@github.com/acme/demo.git (fetch)', 'origin\thttps://tok@github.com/acme/demo.git (push)', 'fork\tgit@github.com:yo/demo.git (fetch)', ''].join('\n');

  function remoteRunner(upstream: string): ReturnType<typeof vi.fn<GitRunner>> {
    return vi.fn<GitRunner>(async (_bin, args) => {
      if (args.includes('status')) return CLEAN_STATUS;
      if (args.includes('diff')) return '';
      if (args.includes('for-each-ref')) return `${upstream}\n`;
      if (args.includes('remote')) return REMOTES;
      throw new Error(`no esperado: ${args.join(' ')}`);
    });
  }

  it('remote_ramaConUpstream_usaSuRemotoSinCredenciales', async () => {
    const run = remoteRunner('fork');

    const ref = await createGitService(deps({ run })).remote('/r', '/acc');

    expect(ref).toEqual({ host: 'github.com', owner: 'yo', repo: 'demo' });
    expect(run.mock.calls.find(([, a]) => a.includes('for-each-ref'))?.[1]).toContain('refs/heads/main');
  });

  it('remote_sinUpstream_caeAOriginYNoDevuelveElToken', async () => {
    const ref = await createGitService(deps({ run: remoteRunner('') })).remote('/r', '/acc');

    expect(ref).toEqual({ host: 'github.com', owner: 'acme', repo: 'demo' });
    expect(JSON.stringify(ref)).not.toContain('tok');
  });

  it('remote_sinConfianza_nullSinEjecutar', async () => {
    const run = remoteRunner('');

    expect(await createGitService(deps({ run, isTrusted: () => false })).remote('/r', '/acc')).toBeNull();
    expect(run).not.toHaveBeenCalled();
  });
});
