import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { GIT_REAL_TIMEOUT_MS } from '@testing/realProcess';
import { createGitService, type GitRunner } from './gitService';

// `fileDiff` contra un git REAL: lo que se mide es la pathspec `:(top,literal)` desde una subcarpeta, el fichero entero como
// contexto y los casos sin marcas. El runner solo ejecuta git; todo lo demás es el servicio de verdad.
const runGit: GitRunner = async (bin, args, options) => execFileSync(bin, [...args], { cwd: options.cwd, env: options.env, encoding: 'utf8' });

let root = '';
const git = (...args: string[]): string => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
const write = (relative: string, content: string | Buffer): void => writeFileSync(join(root, relative), content);

const service = () =>
  createGitService({
    findBin: () => 'git',
    run: runGit,
    isTrusted: () => true,
    findRepoRoot: () => root,
    baseEnv: process.env,
    now: Date.now,
    statMtime: (path) => (existsSync(path) ? statSync(path).mtimeMs : null),
    byteLength: (path) => statSync(path).size,
  });

describe('createGitService.fileDiff (git real)', () => {
  beforeAll(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'mage-filediff-')));
    git('init', '-q', '.');
    git('config', 'user.email', 'test@example.com');
    git('config', 'user.name', 'test');
    git('config', 'core.autocrlf', 'false');
    mkdirSync(join(root, 'sub'));
    write('raiz.txt', 'uno\ndos\ntres\n');
    write('sub/dentro.txt', 'a\nb\n');
    write('bin.dat', Buffer.from([0, 1, 2]));
    write('[x].txt', 'k\n');
    git('add', '.');
    git('commit', '-qm', 'inicial');
  }, GIT_REAL_TIMEOUT_MS);

  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('fileDiff_rootFileFromSubfolder_fullFileWithMarkedLines', async () => {
    write('raiz.txt', 'uno\nDOS\ntres\ncuatro');

    const result = await service().fileDiff(join(root, 'sub'), '/acc', join(root, 'raiz.txt'));

    expect(result).toEqual({ kind: 'changes', full: true, hunks: [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 4, lines: [' uno', '-dos', '+DOS', ' tres', '+cuatro'] }] });
  }, GIT_REAL_TIMEOUT_MS);

  it('fileDiff_relativePathFromSubfolder_resolvesAgainstCwd', async () => {
    write('sub/dentro.txt', 'a\nB\n');

    const result = await service().fileDiff(join(root, 'sub'), '/acc', 'dentro.txt');

    expect(result).toMatchObject({ kind: 'changes', hunks: [{ lines: [' a', '-b', '+B'] }] });
  }, GIT_REAL_TIMEOUT_MS);

  it('fileDiff_hunksModeFromSubfolder_threeLinesOfContextAroundTheChange', async () => {
    const lines = Array.from({ length: 40 }, (_, i) => `linea ${i + 1}`);
    write('largo.txt', `${lines.join('\n')}\n`);
    git('add', 'largo.txt');
    git('commit', '-qm', 'largo');
    write('largo.txt', `${lines.map((line, i) => (i === 19 ? 'CAMBIADA' : line)).join('\n')}\n`);

    const result = await service().fileDiff(join(root, 'sub'), '/acc', join(root, 'largo.txt'), 'hunks');

    expect(result).toMatchObject({ kind: 'changes', full: false });
    const hunks = result.kind === 'changes' ? result.hunks : [];
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.lines).toEqual([' linea 17', ' linea 18', ' linea 19', '-linea 20', '+CAMBIADA', ' linea 21', ' linea 22', ' linea 23']);
  }, GIT_REAL_TIMEOUT_MS);

  it('fileDiff_unchangedFile_clean', async () => {
    expect(await service().fileDiff(root, '/acc', 'bin.dat')).toEqual({ kind: 'clean' });
  }, GIT_REAL_TIMEOUT_MS);

  it('fileDiff_newUntrackedFile_untracked', async () => {
    write('nuevo.txt', 'x\n');

    expect(await service().fileDiff(root, '/acc', 'nuevo.txt')).toEqual({ kind: 'untracked' });
  }, GIT_REAL_TIMEOUT_MS);

  it('fileDiff_changedBinary_binary', async () => {
    write('bin.dat', Buffer.from([0, 9, 9]));

    expect(await service().fileDiff(root, '/acc', 'bin.dat')).toEqual({ kind: 'binary' });
  }, GIT_REAL_TIMEOUT_MS);

  it('fileDiff_nameWithGlobCharacters_readAsLiteral', async () => {
    write('[x].txt', 'k2\n');

    expect(await service().fileDiff(root, '/acc', '[x].txt')).toMatchObject({ kind: 'changes', hunks: [{ lines: ['-k', '+k2'] }] });
  }, GIT_REAL_TIMEOUT_MS);
});
