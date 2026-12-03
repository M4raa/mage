import { describe, expect, it } from 'vitest';
import { foreignText, localized, renderForLog } from '@shared/i18n/localizedText';
import { parseBranches, parseNumstat, parseNumstatFiles, parseRemoteUrl, parseStatusV2, parseUnifiedDiff, parseWorktreeList, pickRemoteUrl, switchTargetError, worktreeSlug } from './gitParse';

const Z = '\u0000';
const OID = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';
const ENTRY_1 = `1 .M N... 100644 100644 100644 ${OID} ${OID} src/a b.ts`;
const ENTRY_2 = `2 R. N... 100644 100644 100644 ${OID} ${OID} R100 nuevo.ts`;

describe('parseStatusV2', () => {
  it('parseStatusV2_ramaNormalConUpstream_leeTodo', () => {
    const out = [`# branch.oid ${OID}`, '# branch.head main', '# branch.upstream origin/main', '# branch.ab +3 -1', ENTRY_1, '? nuevo.txt', ''].join(Z);

    expect(parseStatusV2(out)).toEqual({ branch: 'main', detached: false, oid: OID, upstream: 'origin/main', ahead: 3, behind: 1, changed: 1, untracked: 1 });
  });

  it('parseStatusV2_detached_sinRama', () => {
    const out = [`# branch.oid ${OID}`, '# branch.head (detached)', ''].join(Z);

    expect(parseStatusV2(out)).toMatchObject({ branch: null, detached: true, upstream: null, ahead: 0, behind: 0 });
  });

  it('parseStatusV2_sinUpstream_ceroAdelanteYAtras', () => {
    const out = [`# branch.oid ${OID}`, '# branch.head feature/x', ''].join(Z);

    expect(parseStatusV2(out)).toMatchObject({ branch: 'feature/x', upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0 });
  });

  it('parseStatusV2_renombrado_saltaLaRutaDeOrigen', () => {
    // El origen `? raro.txt` imita una entrada: si no se saltara, contaria como no seguido.
    const out = ['# branch.head main', ENTRY_2, '? raro.txt', ''].join(Z);

    expect(parseStatusV2(out)).toMatchObject({ changed: 1, untracked: 0 });
  });

  it('parseStatusV2_repoSinCommits_oidNull', () => {
    expect(parseStatusV2(['# branch.oid (initial)', '# branch.head main', ''].join(Z)).oid).toBeNull();
  });

  it('parseStatusV2_vacia_todoACero', () => {
    expect(parseStatusV2('')).toEqual({ branch: null, detached: false, oid: null, upstream: null, ahead: 0, behind: 0, changed: 0, untracked: 0 });
  });

  it('parseStatusV2_abMalFormado_lanzaConElValor', () => {
    expect(() => parseStatusV2(['# branch.ab tres', ''].join(Z))).toThrow('"tres"');
  });
});

describe('parseNumstat', () => {
  it('parseNumstat_sumaLineasYCuentaFicheros', () => {
    const out = ['12\t3\tsrc/a.ts', '0\t7\tsrc/con\ttab.ts', ''].join(Z);

    expect(parseNumstat(out)).toEqual({ added: 12, removed: 10, files: 2, binaryFiles: 0 });
  });

  it('parseNumstat_binario_vaAparte', () => {
    expect(parseNumstat(['-\t-\tlogo.png', '1\t1\ta.ts', ''].join(Z))).toEqual({ added: 1, removed: 1, files: 2, binaryFiles: 1 });
  });

  it('parseNumstat_renombrado_consumeOrigenYDestino', () => {
    // Con -z un renombrado deja la ruta vacia y trae origen y destino en dos campos aparte.
    const out = ['4\t2\t', 'viejo.ts', 'nuevo.ts', '1\t0\totro.ts', ''].join(Z);

    expect(parseNumstat(out)).toEqual({ added: 5, removed: 2, files: 2, binaryFiles: 0 });
  });

  it('parseNumstat_vacia_ceros', () => {
    expect(parseNumstat('')).toEqual({ added: 0, removed: 0, files: 0, binaryFiles: 0 });
  });

  it('parseNumstat_sumsFromFiles_sameTotalsAsBefore', () => {
    const out = ['12\t3\tsrc/a.ts', '-\t-\tlogo.png', '4\t2\t', 'viejo.ts', 'nuevo.ts', ''].join(Z);
    const files = parseNumstatFiles(out);
    const summed = [...files.values()].reduce((sum, delta) => ({ added: sum.added + delta.added, removed: sum.removed + delta.removed }), { added: 0, removed: 0 });

    expect(parseNumstat(out)).toEqual({ ...summed, files: 3, binaryFiles: 1 });
  });
});

describe('parseNumstatFiles', () => {
  it('parseNumstatFiles_twoFiles_mapByPath', () => {
    const out = ['12\t3\tsrc/a.ts', '0\t7\tsrc/con\ttab.ts', ''].join(Z);

    expect(parseNumstatFiles(out)).toEqual(new Map([['src/a.ts', { added: 12, removed: 3 }], ['src/con\ttab.ts', { added: 0, removed: 7 }]]));
  });

  it('parseNumstatFiles_rename_keyedByNewPath', () => {
    const out = ['4\t2\t', 'viejo.ts', 'nuevo.ts', '1\t0\totro.ts', ''].join(Z);

    expect([...parseNumstatFiles(out).keys()]).toEqual(['nuevo.ts', 'otro.ts']);
    expect(parseNumstatFiles(out).get('nuevo.ts')).toEqual({ added: 4, removed: 2 });
  });

  it('parseNumstatFiles_binary_skipped', () => {
    expect([...parseNumstatFiles(['-\t-\tlogo.png', '1\t1\ta.ts', ''].join(Z)).keys()]).toEqual(['a.ts']);
  });

  it('parseNumstatFiles_empty_emptyMap', () => {
    expect(parseNumstatFiles('').size).toBe(0);
  });
});

describe('parseBranches', () => {
  it('parseBranches_unaPorLinea_sinVacias', () => {
    expect(parseBranches('main\r\nfeature/x\n\n')).toEqual(['main', 'feature/x']);
  });
});

describe('switchTargetError', () => {
  it('switchTargetError_ramaDeLaLista_null', () => {
    expect(switchTargetError('feature/x', ['main', 'feature/x'])).toBeNull();
  });

  it('switchTargetError_empiezaPorGuion_rechaza', () => {
    expect(renderForLog(switchTargetError('-f', ['-f'])!)).toContain('"-f"');
  });

  it('switchTargetError_fueraDeLaLista_rechaza', () => {
    expect(switchTargetError('otra', ['main'])).toEqual(localized('errors.git.branchMissing', { name: 'otra' }));
    expect(renderForLog(switchTargetError('otra', ['main'])!)).toContain('"otra"');
  });

  it('switchTargetError_vacia_rechaza', () => {
    expect(switchTargetError('', [''])).toEqual(foreignText('rama vacía'));
  });
});

describe('parseRemoteUrl', () => {
  it('https_conYSinPuntoGit_daHostDueñoYRepo', () => {
    expect(parseRemoteUrl('https://github.com/acme/demo.git')).toEqual({ host: 'github.com', owner: 'acme', repo: 'demo' });
    expect(parseRemoteUrl('https://GitHub.com/acme/demo/')).toEqual({ host: 'github.com', owner: 'acme', repo: 'demo' });
  });

  it('httpsConCredenciales_lasDescarta', () => {
    const ref = parseRemoteUrl('https://usuario:ghp_secreto@github.com/acme/demo.git');

    expect(ref).toEqual({ host: 'github.com', owner: 'acme', repo: 'demo' });
    expect(JSON.stringify(ref)).not.toContain('secreto');
  });

  it('scpYSsh_conPuerto_daElHostSinPuerto', () => {
    expect(parseRemoteUrl('git@github.com:acme/demo.git')).toEqual({ host: 'github.com', owner: 'acme', repo: 'demo' });
    expect(parseRemoteUrl('ssh://git@ghe.example.com:2222/acme/demo')).toEqual({ host: 'ghe.example.com', owner: 'acme', repo: 'demo' });
  });

  it('rutasLocalesYFormasRaras_null', () => {
    expect(parseRemoteUrl('C:/repos/demo')).toBeNull();
    expect(parseRemoteUrl('/srv/git/demo.git')).toBeNull();
    expect(parseRemoteUrl('file:///srv/git/demo.git')).toBeNull();
    expect(parseRemoteUrl('https://github.com/acme/demo/tree/main')).toBeNull();
    expect(parseRemoteUrl('')).toBeNull();
  });
});

describe('pickRemoteUrl', () => {
  const V = 'origin\thttps://github.com/a/b.git (fetch)\norigin\thttps://github.com/a/b.git (push)\nup\tgit@github.com:c/d.git (fetch)\n';

  it('pickRemoteUrl_upstreamConocido_gana', () => {
    expect(pickRemoteUrl(V, 'up')).toBe('git@github.com:c/d.git');
  });

  it('pickRemoteUrl_sinUpstream_origin', () => {
    expect(pickRemoteUrl(V, '')).toBe('https://github.com/a/b.git');
  });

  it('pickRemoteUrl_sinOriginNiUpstream_null', () => {
    expect(pickRemoteUrl('up\tgit@github.com:c/d.git (fetch)\n', '')).toBeNull();
    expect(pickRemoteUrl('', 'x')).toBeNull();
  });
});

describe('parseWorktreeList', () => {
  it('parseWorktreeList_formaMedida_rutaYRama', () => {
    const out = 'worktree C:/r\nHEAD 486a\nbranch refs/heads/main\n\nworktree C:/r/.claude/worktrees/x\nHEAD 486a\nbranch refs/heads/claude/x\n\nworktree C:/otro\nHEAD 1\ndetached\n';

    expect(parseWorktreeList(out)).toEqual([
      { path: 'C:/r', branch: 'main' },
      { path: 'C:/r/.claude/worktrees/x', branch: 'claude/x' },
      { path: 'C:/otro', branch: null },
    ]);
  });

  it('parseWorktreeList_vacio_listaVacia', () => {
    expect(parseWorktreeList('')).toEqual([]);
  });
});

describe('worktreeSlug', () => {
  it('worktreeSlug_mensaje_cuatroPalabrasAsciiConGuiones', () => {
    expect(worktreeSlug('Arreglar el login de Google, por favor')).toBe('arreglar-el-login-de');
    expect(worktreeSlug('¿Añadir caché a la API?')).toBe('anadir-cache-a-la');
  });

  it('worktreeSlug_sinLetras_nombrePorDefecto', () => {
    expect(worktreeSlug('¿¡!? ')).toBe('sesion');
    expect(worktreeSlug('')).toBe('sesion');
  });

  it('worktreeSlug_palabraLarguisima_seRecorta', () => {
    expect(worktreeSlug('a'.repeat(100)).length).toBe(40);
  });
});

// Salida real de `git diff --no-color -U1000000 HEAD -- <ruta>` (git 2.55).
const FULL_DIFF = [
  'diff --git a/a.txt b/a.txt',
  'index 8c85792..a976e5c 100644',
  '--- a/a.txt',
  '+++ b/a.txt',
  '@@ -1,4 +1,5 @@',
  ' uno',
  '-dos',
  '+DOS',
  ' tres',
  ' cuatro',
  '+cinco',
  '\\ No newline at end of file',
  '',
].join('\n');

describe('parseUnifiedDiff', () => {
  it('parseUnifiedDiff_fullContextSingleHunk_linesWithSigns', () => {
    expect(parseUnifiedDiff(FULL_DIFF)).toEqual([
      { oldStart: 1, oldLines: 4, newStart: 1, newLines: 5, lines: [' uno', '-dos', '+DOS', ' tres', ' cuatro', '+cinco'] },
    ]);
  });

  it('parseUnifiedDiff_twoHunks_both', () => {
    const out = ['diff --git a/x b/x', '--- a/x', '+++ b/x', '@@ -1,2 +1,2 @@ function f()', ' a', '-b', '+B', '@@ -10,2 +10,3 @@', ' j', '+k', ' l', ''].join('\n');

    const hunks = parseUnifiedDiff(out);

    expect(hunks).toHaveLength(2);
    expect(hunks[0]).toMatchObject({ oldStart: 1, newStart: 1, lines: [' a', '-b', '+B'] });
    expect(hunks[1]).toMatchObject({ oldStart: 10, oldLines: 2, newStart: 10, newLines: 3, lines: [' j', '+k', ' l'] });
  });

  it('parseUnifiedDiff_headerWithoutCounts_countsOne', () => {
    const out = ['--- a/x', '+++ b/x', '@@ -5 +5 @@', '-viejo', '+nuevo', ''].join('\n');

    expect(parseUnifiedDiff(out)).toEqual([{ oldStart: 5, oldLines: 1, newStart: 5, newLines: 1, lines: ['-viejo', '+nuevo'] }]);
  });

  it('parseUnifiedDiff_noNewlineMarker_notALine', () => {
    const hunks = parseUnifiedDiff(FULL_DIFF);

    expect(hunks[0]?.lines.some((line) => line.startsWith('\\'))).toBe(false);
  });

  it('parseUnifiedDiff_empty_noHunks', () => {
    expect(parseUnifiedDiff('')).toEqual([]);
    expect(parseUnifiedDiff('diff --git a/x b/x\nold mode 100644\nnew mode 100755\n')).toEqual([]);
  });

  it('parseUnifiedDiff_removedLineStartingWithDashes_keptAsLine', () => {
    const out = ['--- a/x', '+++ b/x', '@@ -1,2 +1,1 @@', '--- viejo', ' queda', ''].join('\n');

    expect(parseUnifiedDiff(out)[0]?.lines).toEqual(['--- viejo', ' queda']);
  });

  it('parseUnifiedDiff_crlfLines_carriageReturnStripped', () => {
    const out = ['@@ -1,2 +1,2 @@', ' a\r', '-b\r', '+c\r', ''].join('\n');

    expect(parseUnifiedDiff(out)[0]?.lines).toEqual([' a', '-b', '+c']);
  });

  it('parseUnifiedDiff_deletionAtStartOfFile_zeroStart', () => {
    const out = ['@@ -1,2 +0,0 @@', '-a', '-b', ''].join('\n');

    expect(parseUnifiedDiff(out)).toEqual([{ oldStart: 1, oldLines: 2, newStart: 0, newLines: 0, lines: ['-a', '-b'] }]);
  });
});
