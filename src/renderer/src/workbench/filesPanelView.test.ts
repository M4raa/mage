import { describe, expect, it } from 'vitest';
import type { GitFileDiff, GitSnapshot } from '@shared/git';
import type { ProjectFileContent } from '@shared/ipc';
import { canAskFileDiff, canEdit, canZoom, columnLabel, displayPath, fileRevisionOf, fileStateOf, isNumericCell, isOutsideLoad, lineDeltaOf, marksViewOf, readableText, stepZoom, viewerKindOf, type FileLoad } from './filesPanelView';
import type { PanelEntry } from './planReferences';
import type { Block } from './types';

const fileEntry = (section: 'created' | 'edited' | 'read' | 'mentioned' | 'attached'): PanelEntry => ({
  kind: 'file',
  docId: 'C:/proj/a.ts',
  file: { path: 'C:/proj/a.ts', name: 'a.ts', dir: 'C:/proj', blockId: 'b1', failed: false },
  section,
  cited: section === 'mentioned',
});
const planEntry: PanelEntry = { kind: 'plan', docId: 'plan:b2', title: 'Plan', text: '# Plan' };

const toolBlock = (id: string, tool: string, filePath: string | null, meta: string): Block =>
  ({ kind: 'tool', id, tool, filePath, meta, isError: false, command: filePath ?? '' }) as unknown as Block;

const repo = (repoRoot: string, fileStats: Record<string, { added: number; removed: number }>): GitSnapshot =>
  ({ kind: 'repo', repoRoot, fileStats, branch: 'main', detached: false, headShort: null, upstream: null, upstreamGone: false, ahead: 0, behind: 0, dirty: true, added: 0, removed: 0, changedFiles: 0, untracked: 0, files: [], filesTruncated: false });

describe('fileStateOf', () => {
  it('fileStateOf_createdEntry_created', () => {
    expect(fileStateOf(fileEntry('created'))).toBe('created');
  });

  it('fileStateOf_mentionedEntry_cited', () => {
    expect(fileStateOf(fileEntry('mentioned'))).toBe('cited');
  });

  it('fileStateOf_planEntry_plan', () => {
    expect(fileStateOf(planEntry)).toBe('plan');
  });

  it('fileStateOf_editedReadAttached_sameName', () => {
    expect(['edited', 'read', 'attached'].map((section) => fileStateOf(fileEntry(section as 'edited')))).toEqual(['edited', 'read', 'attached']);
  });
});

describe('viewerKindOf', () => {
  it('viewerKindOf_PNGUppercase_image', () => {
    expect(viewerKindOf('FOTO.PNG')).toBe('image');
  });

  it('viewerKindOf_svg_image', () => {
    expect(viewerKindOf('logo.svg')).toBe('image');
  });

  it('viewerKindOf_xlsm_xlsx', () => {
    expect(viewerKindOf('libro.xlsm')).toBe('xlsx');
  });

  it('viewerKindOf_noExtension_text', () => {
    expect(viewerKindOf('Makefile')).toBe('text');
  });

  it('viewerKindOf_hiddenFileNamedLikeExtension_text', () => {
    expect(viewerKindOf('.png')).toBe('text');
  });

  it('viewerKindOf_pdfCsvTsvMarkdown_eachItsKind', () => {
    expect(['a.pdf', 'a.csv', 'a.tsv', 'a.md', 'a.mdx', 'a.markdown', 'a.ts'].map(viewerKindOf)).toEqual(['pdf', 'csv', 'csv', 'markdown', 'markdown', 'markdown', 'text']);
  });
});

describe('canEdit', () => {
  it('canEdit_image_false', () => {
    expect(canEdit('image')).toBe(false);
  });

  it('canEdit_csv_true', () => {
    expect(canEdit('csv')).toBe(true);
  });

  it('canEdit_pdfXlsx_false', () => {
    expect([canEdit('pdf'), canEdit('xlsx')]).toEqual([false, false]);
  });

  it('canEdit_markdownText_true', () => {
    expect([canEdit('markdown'), canEdit('text')]).toEqual([true, true]);
  });
});

const textLoad = (over: Partial<ProjectFileContent>): FileLoad => ({ kind: 'text', content: { path: 'a.txt', content: 'hola', mtimeMs: 1, tooLarge: false, ...over } });

describe('readableText', () => {
  it('readableText_plainText_content', () => {
    expect(readableText(textLoad({}))).toBe('hola');
  });

  it('readableText_emptyFile_emptyString', () => {
    expect(readableText(textLoad({ content: '' }))).toBe('');
  });

  it('readableText_missingBinaryOutsideTooLarge_null', () => {
    const cases = [{ content: null }, { binary: true as const, content: null }, { outsideCwd: true, content: null }, { tooLarge: true, content: null }];

    expect(cases.map((over) => readableText(textLoad(over)))).toEqual([null, null, null, null]);
  });

  it('readableText_notLoadedOrNotText_null', () => {
    expect(readableText(null)).toBeNull();
    expect(readableText({ kind: 'media', media: { kind: 'missing' } })).toBeNull();
  });
});

describe('isOutsideLoad', () => {
  it('isOutsideLoad_textOutside_true', () => {
    expect(isOutsideLoad(textLoad({ outsideCwd: true, content: null }))).toBe(true);
  });

  it('isOutsideLoad_mediaOutside_true', () => {
    expect(isOutsideLoad({ kind: 'media', media: { kind: 'outside' } })).toBe(true);
  });

  it('isOutsideLoad_sheetOutside_true', () => {
    expect(isOutsideLoad({ kind: 'sheet', sheet: { kind: 'outside' } })).toBe(true);
  });

  it('isOutsideLoad_sheetOk_false', () => {
    const view = { sheets: ['A'], sheetIndex: 0, rows: [], truncatedRows: false, truncatedCols: false };
    expect(isOutsideLoad({ kind: 'sheet', sheet: { kind: 'ok', view } })).toBe(false);
  });

  it('isOutsideLoad_insideOrNotLoaded_false', () => {
    expect(isOutsideLoad(textLoad({}))).toBe(false);
    expect(isOutsideLoad({ kind: 'media', media: { kind: 'ok', url: 'mage-file://v/x', bytes: 1, mtimeMs: 1 } })).toBe(false);
    expect(isOutsideLoad(null)).toBe(false);
  });
});

describe('columnLabel', () => {
  it('columnLabel_firstColumns_AB', () => {
    expect([columnLabel(0), columnLabel(1), columnLabel(25)]).toEqual(['A', 'B', 'Z']);
  });

  it('columnLabel_pastZ_doubleLetters', () => {
    expect([columnLabel(26), columnLabel(27), columnLabel(51), columnLabel(52), columnLabel(701), columnLabel(702)]).toEqual(['AA', 'AB', 'AZ', 'BA', 'ZZ', 'AAA']);
  });

  it('columnLabel_negativeOrFraction_throwsWithValue', () => {
    expect(() => columnLabel(-1)).toThrow('-1');
    expect(() => columnLabel(1.5)).toThrow('1.5');
  });
});

describe('isNumericCell', () => {
  it('isNumericCell_integersAndDecimals_true', () => {
    expect(['0', '12', '-3', '3,14', '3.14', ' 7 '].map(isNumericCell)).toEqual([true, true, true, true, true, true]);
  });

  it('isNumericCell_textEmptyOrMixed_false', () => {
    expect(['', 'abc', '12abc', '1,2,3', '45992 d'].map(isNumericCell)).toEqual([false, false, false, false, false]);
  });
});

describe('stepZoom', () => {
  it('stepZoom_inFromDefault_125', () => {
    expect(stepZoom(100, 1)).toBe(125);
  });

  it('stepZoom_outFromMin_staysAtMin', () => {
    expect(stepZoom(25, -1)).toBe(25);
  });

  it('stepZoom_inFromMax_staysAtMax', () => {
    expect(stepZoom(400, 1)).toBe(400);
  });

  it('canZoom_atLimits_falseOnlyTowardsTheLimit', () => {
    expect([canZoom(25, -1), canZoom(25, 1), canZoom(400, 1), canZoom(400, -1)]).toEqual([false, true, false, true]);
  });
});

describe('displayPath', () => {
  it('displayPath_insideCwdWindows_relativeWithSlash', () => {
    expect(displayPath('C:\\proj\\src\\a.ts', 'C:\\proj')).toBe('src/a.ts');
  });

  it('displayPath_relativeInside_relative', () => {
    expect(displayPath('src/a.ts', 'C:/proj')).toBe('src/a.ts');
  });

  it('displayPath_insidePosix_relative', () => {
    expect(displayPath('/home/u/p/src/a.ts', '/home/u/p')).toBe('src/a.ts');
  });

  it('displayPath_outside_absolute', () => {
    expect(displayPath('D:/otro/a.ts', 'C:/proj')).toBe('D:/otro/a.ts');
  });
});

describe('lineDeltaOf', () => {
  it('lineDeltaOf_editedFileInStats_counts', () => {
    const git = repo('C:\\proj', { 'src/a.ts': { added: 3, removed: 1 } });

    expect(lineDeltaOf('C:/proj/src/a.ts', git)).toEqual({ added: 3, removed: 1 });
  });

  it('lineDeltaOf_noRepoSnapshot_null', () => {
    expect(lineDeltaOf('C:/proj/src/a.ts', undefined)).toBeNull();
    expect(lineDeltaOf('C:/proj/src/a.ts', { kind: 'no-repo' })).toBeNull();
  });

  it('lineDeltaOf_win32CaseDiffers_matches', () => {
    const git = repo('C:\\Proj', { 'src/a.ts': { added: 2, removed: 0 } });

    expect(lineDeltaOf('c:/proj/SRC/A.ts', git)).toEqual({ added: 2, removed: 0 });
  });

  it('lineDeltaOf_posixCaseDiffers_null', () => {
    const git = repo('/r', { 'src/a.ts': { added: 2, removed: 0 } });

    expect(lineDeltaOf('/r/SRC/a.ts', git)).toBeNull();
  });

  it('lineDeltaOf_fileOutsideRepoOrNotChanged_null', () => {
    const git = repo('/r', { 'src/a.ts': { added: 2, removed: 0 } });

    expect(lineDeltaOf('/otro/src/a.ts', git)).toBeNull();
    expect(lineDeltaOf('/r/src/b.ts', git)).toBeNull();
  });
});

const CHANGES: GitFileDiff = { kind: 'changes', full: true, hunks: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-a', '+b'] }] };

describe('marksViewOf', () => {
  it('marksViewOf_editedTextWithChanges_marked', () => {
    expect(marksViewOf('text', 'edited', CHANGES)).toBe('marked');
    expect(marksViewOf('markdown', 'edited', CHANGES)).toBe('marked');
  });

  it.each(['unavailable', 'no-repo', 'untrusted'] as const)('marksViewOf_editedWithoutGit_noGit (%s)', (kind) => {
    expect(marksViewOf('text', 'edited', { kind })).toBe('noGit');
  });

  it.each(['untracked', 'clean', 'binary'] as const)('marksViewOf_editedNothingToMark_plain (%s)', (kind) => {
    expect(marksViewOf('text', 'edited', { kind })).toBe('plain');
  });

  it('marksViewOf_notEdited_plain', () => {
    expect(marksViewOf('text', 'created', CHANGES)).toBe('plain');
    expect(marksViewOf('text', 'read', { kind: 'no-repo' })).toBe('plain');
  });

  it('marksViewOf_notMarkableKind_plain', () => {
    expect(marksViewOf('csv', 'edited', CHANGES)).toBe('plain');
    expect(marksViewOf('image', 'edited', CHANGES)).toBe('plain');
  });

  it('marksViewOf_diffNotLoadedYet_plain', () => {
    expect(marksViewOf('text', 'edited', null)).toBe('plain');
  });
});

describe('canAskFileDiff', () => {
  const repo = { kind: 'repo', repoRoot: '/r' } as unknown as GitSnapshot;

  it('canAskFileDiff_gitStateUnknown_false', () => {
    expect(canAskFileDiff('/r/a.ts', undefined)).toBe(false);
  });

  it('canAskFileDiff_repoAndInside_true', () => {
    expect(canAskFileDiff('/r/src/a.ts', repo)).toBe(true);
  });

  it('canAskFileDiff_repoButOutsideTheRoot_false', () => {
    expect(canAskFileDiff('/otro/a.ts', repo)).toBe(false);
  });

  it('canAskFileDiff_noRepoOrUntrusted_true', () => {
    expect(canAskFileDiff('/otro/a.ts', { kind: 'no-repo' })).toBe(true);
    expect(canAskFileDiff('/r/a.ts', { kind: 'untrusted', repoRoot: '/r' })).toBe(true);
  });
});

describe('fileRevisionOf', () => {
  it('fileRevisionOf_toolMetaFills_changes', () => {
    const running = [toolBlock('t1', 'Edit', 'a.ts', '')];
    const done = [toolBlock('t1', 'Edit', 'a.ts', 'ok')];

    expect(fileRevisionOf(running, 'C:/proj/a.ts', 'C:/proj')).not.toBe(fileRevisionOf(done, 'C:/proj/a.ts', 'C:/proj'));
  });

  it('fileRevisionOf_unrelatedToolCompletes_unchanged', () => {
    const before = [toolBlock('t1', 'Edit', 'a.ts', 'ok'), toolBlock('t2', 'Edit', 'otro.ts', '')];
    const after = [toolBlock('t1', 'Edit', 'a.ts', 'ok'), toolBlock('t2', 'Edit', 'otro.ts', 'ok')];

    expect(fileRevisionOf(before, 'C:/proj/a.ts', 'C:/proj')).toBe(fileRevisionOf(after, 'C:/proj/a.ts', 'C:/proj'));
  });

  it('fileRevisionOf_noBlockTouchesIt_empty', () => {
    expect(fileRevisionOf([toolBlock('t1', 'Bash', null, 'ok')], 'C:/proj/a.ts', 'C:/proj')).toBe('');
  });

  it('fileRevisionOf_lastTouchWins', () => {
    const blocks = [toolBlock('t1', 'Edit', 'a.ts', 'ok'), toolBlock('t2', 'Edit', 'a.ts', 'ok')];

    expect(fileRevisionOf(blocks, 'C:/proj/a.ts', 'C:/proj')).toBe('t2:ok');
  });
});
