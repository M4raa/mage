import { describe, expect, it } from 'vitest';
import { foreignText, localized, renderForLog } from '@shared/i18n/localizedText';
import {
  branchNameError,
  changeKindOf,
  gitFailureText,
  MAX_FAILURE_CHARS,
  parseBranches,
  parseLocalBranches,
  parseLog,
  parseNumstat,
  parseFileDiffMode,
  parseNumstatFiles,
  parseOrigPath,
  parseRemoteBranches,
  parseRemoteUrl,
  parseStatusEntries,
  parseStatusV2,
  parseUnifiedDiff,
  parseWorktreeList,
  pickRemoteUrl,
  publishRemote,
  switchTargetError,
  worktreeSlug,
} from './gitParse';

const Z = '\u0000';
const US = '\u001f';
const OID = '1a2b3c4d5e6f708192a3b4c5d6e7f8091a2b3c4d';
const ENTRY_1 = `1 .M N... 100644 100644 100644 ${OID} ${OID} src/a b.ts`;
const ENTRY_2 = `2 R. N... 100644 100644 100644 ${OID} ${OID} R100 nuevo.ts`;

describe('parseStatusV2', () => {
  it('parseStatusV2_ramaNormalConUpstream_leeTodo', () => {
    const out = [`# branch.oid ${OID}`, '# branch.head main', '# branch.upstream origin/main', '# branch.ab +3 -1', ENTRY_1, '? nuevo.txt', ''].join(Z);

    expect(parseStatusV2(out)).toEqual({ branch: 'main', detached: false, oid: OID, upstream: 'origin/main', upstreamGone: false, ahead: 3, behind: 1, changed: 1, untracked: 1 });
  });

  it('parseStatusV2_upstreamWithoutAb_upstreamGoneTrue', () => {
    // Medido: tras `fetch --prune`, el upstream borrado en el remoto sale SIN `branch.ab`.
    const out = [`# branch.oid ${OID}`, '# branch.head sin-upstream', '# branch.upstream origin/sin-upstream', ''].join(Z);

    expect(parseStatusV2(out)).toMatchObject({ upstream: 'origin/sin-upstream', upstreamGone: true, ahead: 0, behind: 0 });
  });

  it('parseStatusV2_noUpstream_upstreamGoneFalse', () => {
    const out = [`# branch.oid ${OID}`, '# branch.head sin-upstream', ''].join(Z);

    expect(parseStatusV2(out)).toMatchObject({ upstream: null, upstreamGone: false });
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
    expect(parseStatusV2('')).toEqual({ branch: null, detached: false, oid: null, upstream: null, upstreamGone: false, ahead: 0, behind: 0, changed: 0, untracked: 0 });
  });

  it('parseStatusV2_abMalFormado_lanzaConElValor', () => {
    expect(() => parseStatusV2(['# branch.ab tres', ''].join(Z))).toThrow('"tres"');
  });
});

// Salida medida de `status --porcelain=v2 --branch -z` con espacios, no ASCII, un binario añadido, un
// renombrado y dos sin seguir (una carpeta entera y un fichero).
const MEASURED_DIRTY = [
  `# branch.oid ${OID}`,
  '# branch.head main',
  '# branch.upstream origin/main',
  '# branch.ab +1 -0',
  `1 .M N... 100644 100644 100644 ${OID} ${OID} a.txt`,
  `1 A. N... 000000 100644 100644 ${'0'.repeat(40)} ${OID} bin.dat`,
  `2 R. N... 100644 100644 100644 ${OID} ${OID} R100 renombrado con espacio.txt`,
  'con espacio.txt',
  `1 .M N... 100644 100644 100644 ${OID} ${OID} ñandú 日本.md`,
  '? dir nueva/',
  '? suelto ñ.txt',
  '',
].join(Z);

describe('parseStatusEntries', () => {
  it('parseStatusEntries_measuredDirty_sixEntriesWithKinds', () => {
    const { files, truncated } = parseStatusEntries(MEASURED_DIRTY, 500);

    expect(truncated).toBe(false);
    expect(files).toEqual([
      { path: 'a.txt', origPath: null, kind: 'modified' },
      { path: 'bin.dat', origPath: null, kind: 'added' },
      { path: 'renombrado con espacio.txt', origPath: 'con espacio.txt', kind: 'renamed' },
      { path: 'ñandú 日本.md', origPath: null, kind: 'modified' },
      { path: 'dir nueva/', origPath: null, kind: 'untracked' },
      { path: 'suelto ñ.txt', origPath: null, kind: 'untracked' },
    ]);
  });

  it('parseStatusEntries_renameEntry_origPathAndSkipsField', () => {
    // El origen `? raro.txt` imita una entrada: si no se saltara, saldría como un fichero más.
    const out = ['# branch.head main', ENTRY_2, '? raro.txt', '? otro.txt', ''].join(Z);

    const { files } = parseStatusEntries(out, 500);

    expect(files.map((f) => f.path)).toEqual(['nuevo.ts', 'otro.txt']);
    expect(files[0]).toMatchObject({ origPath: '? raro.txt', kind: 'renamed' });
  });

  it('parseStatusEntries_unmergedEntry_conflict', () => {
    const out = [`u UU N... 100644 100644 100644 100644 ${OID} ${OID} ${OID} choque.ts`, ''].join(Z);

    expect(parseStatusEntries(out, 500).files).toEqual([{ path: 'choque.ts', origPath: null, kind: 'conflict' }]);
  });

  it('parseStatusEntries_overCap_truncatedTrue', () => {
    const out = ['? a', '? b', '? c', ''].join(Z);

    expect(parseStatusEntries(out, 2)).toEqual({ files: [{ path: 'a', origPath: null, kind: 'untracked' }, { path: 'b', origPath: null, kind: 'untracked' }], truncated: true });
    expect(parseStatusEntries(out, 3).truncated).toBe(false);
  });

  it('parseStatusEntries_empty_noFiles', () => {
    expect(parseStatusEntries('', 500)).toEqual({ files: [], truncated: false });
    expect(parseStatusEntries(['# branch.head main', ''].join(Z), 500)).toEqual({ files: [], truncated: false });
  });
});

describe('changeKindOf', () => {
  it('changeKindOf_worktreeLetterWinsOverIndex_modified', () => {
    expect(changeKindOf({ tag: '1', xy: 'AM' })).toBe('modified');
    expect(changeKindOf({ tag: '1', xy: 'MD' })).toBe('deleted');
    expect(changeKindOf({ tag: '1', xy: 'A.' })).toBe('added');
    expect(changeKindOf({ tag: '2', xy: 'C.' })).toBe('renamed');
    expect(changeKindOf({ tag: '1', xy: 'T.' })).toBe('modified');
  });
});

// `for-each-ref --format=%(refname)%00%(upstream:short)%00%(upstream:track,nobracket)%00%(symref)` sobre
// `refs/heads` y `refs/remotes` (una línea por ref).
const REFS_OUT = [
  ['refs/heads/ahead-and-behind', 'origin/ahead-and-behind', 'ahead 1, behind 1', ''],
  ['refs/heads/ahead-only', 'origin/ahead-only', 'ahead 3', ''],
  ['refs/heads/behind-only', 'origin/behind-only', 'behind 2', ''],
  ['refs/heads/gone', 'origin/gone', 'gone', ''],
  ['refs/heads/ñandú/日本', '', '', ''],
  ['refs/heads/synced', 'origin/synced', '', ''],
  ['refs/remotes/origin/HEAD', '', '', 'refs/remotes/origin/synced'],
  ['refs/remotes/origin/synced', '', '', ''],
  ['refs/remotes/origin/release/2.4', '', '', ''],
]
  .map((fields) => fields.join(Z))
  .join('\n');

describe('parseLocalBranches', () => {
  it('parseLocalBranches_trackVariants_aheadBehindGone', () => {
    expect(parseLocalBranches(REFS_OUT)).toEqual([
      { name: 'ahead-and-behind', upstream: 'origin/ahead-and-behind', ahead: 1, behind: 1, gone: false },
      { name: 'ahead-only', upstream: 'origin/ahead-only', ahead: 3, behind: 0, gone: false },
      { name: 'behind-only', upstream: 'origin/behind-only', ahead: 0, behind: 2, gone: false },
      { name: 'gone', upstream: 'origin/gone', ahead: 0, behind: 0, gone: true },
      { name: 'ñandú/日本', upstream: null, ahead: 0, behind: 0, gone: false },
      { name: 'synced', upstream: 'origin/synced', ahead: 0, behind: 0, gone: false },
    ]);
  });

  it('parseLocalBranches_unknownTrack_throwsWithValue', () => {
    expect(() => parseLocalBranches(['refs/heads/x', 'origin/x', 'ahead uno', ''].join(Z))).toThrow('"ahead uno"');
  });
});

describe('parseRemoteBranches', () => {
  it('parseRemoteBranches_symrefOriginHead_skipped', () => {
    expect(parseRemoteBranches(REFS_OUT)).toEqual(['origin/synced', 'origin/release/2.4']);
  });
});

const HASH_A = 'a'.repeat(40);
const HASH_B = `${'0'.repeat(7)}${'b'.repeat(33)}`;

function logRecord(fields: readonly string[]): string {
  return `${fields.join(US)}${Z}`;
}

describe('parseLog', () => {
  it('parseLog_measuredTwoCommits_fieldsAndMs', () => {
    const out = logRecord([HASH_A, 'aaaaaaa', 'Peña Ñandú', '1795944218', 'segundo: nombres raros']) + logRecord([HASH_B, '0000000', 'Peña Ñandú', '1795944217', 'primero: añade a.txt']);

    expect(parseLog(out)).toEqual([
      { hash: HASH_A, short: 'aaaaaaa', author: 'Peña Ñandú', at: 1_795_944_218_000, subject: 'segundo: nombres raros' },
      { hash: HASH_B, short: '0000000', author: 'Peña Ñandú', at: 1_795_944_217_000, subject: 'primero: añade a.txt' },
    ]);
  });

  it('parseLog_sha256Hash_accepted', () => {
    const hash = 'c'.repeat(64);

    expect(parseLog(logRecord([hash, 'ccccccc', 'a', '1', 's']))[0]?.hash).toBe(hash);
  });

  it('parseLog_empty_noCommits', () => {
    expect(parseLog('')).toEqual([]);
  });

  it('parseLog_nonIntegerTimestamp_throwsWithValue', () => {
    expect(() => parseLog(logRecord([HASH_A, 'aaaaaaa', 'a', '17.5', 's']))).toThrow('"17.5"');
  });

  it('parseLog_badHash_throwsWithValue', () => {
    expect(() => parseLog(logRecord(['xyz', 'xyz', 'a', '1', 's']))).toThrow('"xyz"');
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

describe('branchNameError', () => {
  const invalid = (name: string): ReturnType<typeof localized> => localized('errors.git.branchNameInvalid', { name });

  it('branchNameError_atBraceExpanded_rejected', () => {
    // Medido: `check-ref-format --branch @{-1}` sale con 0 y escribe la rama anterior (`main`).
    expect(branchNameError('@{-1}', 'main\n')).toEqual(invalid('@{-1}'));
  });

  it('branchNameError_at_rejected', () => {
    // Medido: `@` es un nombre que git acepta y con el que `switch -c` crearia una rama llamada `@`.
    expect(branchNameError('@', null)).toEqual(invalid('@'));
    expect(branchNameError('@', '@\n')).toEqual(invalid('@'));
  });

  it('branchNameError_leadingDash_rejected', () => {
    expect(branchNameError('-x', null)).toEqual(invalid('-x'));
  });

  it('branchNameError_empty_rejected', () => {
    expect(branchNameError('', null)).toEqual(invalid(''));
  });

  it('branchNameError_nonAscii_null', () => {
    expect(branchNameError('ñandú/日本', null)).toBeNull();
    expect(branchNameError('ñandú/日本', 'ñandú/日本\r\n')).toBeNull();
  });
});

describe('publishRemote', () => {
  it('publishRemote_originAmongMany_origin', () => {
    expect(publishRemote(['fork', 'origin', 'upstream'])).toBe('origin');
  });

  it('publishRemote_singleOther_thatOne', () => {
    expect(publishRemote(['fork'])).toBe('fork');
  });

  it('publishRemote_twoWithoutOrigin_null', () => {
    expect(publishRemote(['fork', 'upstream'])).toBeNull();
  });

  it('publishRemote_none_null', () => {
    expect(publishRemote([])).toBeNull();
  });
});

describe('gitFailureText', () => {
  it('gitFailureText_userinfoInUrl_redacted', () => {
    const stderr = "fatal: unable to access 'https://usuario:secreto@host.invalid/x/y.git/': Could not resolve host\nfatal: ssh://git:p@ss@h.invalid/r";

    const text = gitFailureText(stderr, '');

    expect(text).not.toContain('secreto');
    expect(text).not.toContain('p@ss');
    expect(text).toContain("'https://host.invalid/x/y.git/'");
    expect(text).toContain('ssh://h.invalid/r');
  });

  it('gitFailureText_hintLines_dropped', () => {
    const stderr = ['error: failed to push some refs', "hint: Updates were rejected because the remote contains work", 'hint: Pull first', 'fatal: no se pudo'].join('\n');

    expect(gitFailureText(stderr, '')).toBe('error: failed to push some refs\nfatal: no se pudo');
  });

  it('gitFailureText_stdoutBeforeStderr_bothKept', () => {
    expect(gitFailureText('error: failed to push', '!\trefs/heads/x:refs/heads/x\t[rejected] (fetch first)\n')).toBe('!\trefs/heads/x:refs/heads/x\t[rejected] (fetch first)\nerror: failed to push');
  });

  it('gitFailureText_long_cappedToLinesAndChars', () => {
    const manyLines = Array.from({ length: 10 }, (_, i) => `linea ${i}`).join('\n');
    const longLine = 'x'.repeat(2000);

    expect(gitFailureText(manyLines, '').split('\n')).toEqual(['linea 4', 'linea 5', 'linea 6', 'linea 7', 'linea 8', 'linea 9']);
    expect(gitFailureText(longLine, '')).toHaveLength(MAX_FAILURE_CHARS);
    expect(gitFailureText(longLine, '').endsWith('…')).toBe(true);
  });

  it('gitFailureText_empty_empty', () => {
    expect(gitFailureText('', '')).toBe('');
    expect(gitFailureText('\r\n  \n', '')).toBe('');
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

describe('parseOrigPath', () => {
  it('parseOrigPath_absent_undefined', () => {
    expect(parseOrigPath(undefined)).toBeUndefined();
  });

  it('parseOrigPath_repoRelativePath_sameValue', () => {
    expect(parseOrigPath('src/a b/viejo.ts')).toBe('src/a b/viejo.ts');
    expect(parseOrigPath('..hidden/x')).toBe('..hidden/x');
  });

  it.each(['', '../x', 'a/../../x', 'a\\..\\x', '..', '/etc/x', 'C:\\x\\y', '\\\\srv\\share\\x'])('parseOrigPath_invalid_throwsWithValue %j', (value) => {
    expect(() => parseOrigPath(value)).toThrow(JSON.stringify(value));
  });

  it('parseOrigPath_notAString_throwsWithValue', () => {
    expect(() => parseOrigPath(3)).toThrow('3');
    expect(() => parseOrigPath(null)).toThrow('null');
  });
});

describe('parseUnifiedDiff con un renombrado', () => {
  const RENAMED = [
    'diff --git a/viejo.txt b/renombrado.txt',
    'similarity index 95%',
    'rename from viejo.txt',
    'rename to renombrado.txt',
    'index 2f8e4a1..9b0c7d3 100644',
    '--- a/viejo.txt',
    '+++ b/renombrado.txt',
    '@@ -7,7 +7,7 @@ linea 6',
    ' linea 7',
    ' linea 8',
    ' linea 9',
    '-linea 10',
    '+CAMBIADA',
    ' linea 11',
    ' linea 12',
    ' linea 13',
    '',
  ].join('\n');

  it('parseUnifiedDiff_renamedWithChanges_onlyTheHunkNotTheRenameHeaders', () => {
    expect(parseUnifiedDiff(RENAMED)).toEqual([
      { oldStart: 7, oldLines: 7, newStart: 7, newLines: 7, lines: [' linea 7', ' linea 8', ' linea 9', '-linea 10', '+CAMBIADA', ' linea 11', ' linea 12', ' linea 13'] },
    ]);
  });

  it('parseUnifiedDiff_renamedWithoutChanges_noHunks', () => {
    const pure = ['diff --git a/igual.txt b/igual2.txt', 'similarity index 100%', 'rename from igual.txt', 'rename to igual2.txt', ''].join('\n');

    expect(parseUnifiedDiff(pure)).toEqual([]);
  });
});

describe('parseFileDiffMode', () => {
  it('parseFileDiffMode_absent_full', () => {
    expect(parseFileDiffMode(undefined)).toBe('full');
  });

  it('parseFileDiffMode_knownModes_sameMode', () => {
    expect(parseFileDiffMode('full')).toBe('full');
    expect(parseFileDiffMode('hunks')).toBe('hunks');
  });

  it('parseFileDiffMode_unknownValue_throwsWithValue', () => {
    expect(() => parseFileDiffMode('-U0')).toThrow('-U0');
    expect(() => parseFileDiffMode(3)).toThrow('3');
    expect(() => parseFileDiffMode(null)).toThrow('null');
  });
});
