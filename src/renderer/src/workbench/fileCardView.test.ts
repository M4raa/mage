import { describe, expect, it } from 'vitest';
import type { DiffLine } from './diffLines';
import { fileCardFrom, MAX_CARD_DIFF_LINES } from './fileCardView';
import type { Block } from './types';

const line = (sign: DiffLine['sign'], text: string, oldLine: number | null, newLine: number | null): DiffLine => ({ sign, text, oldLine, newLine });

const toolBlock = (over: Record<string, unknown>): Block =>
  ({
    kind: 'tool', id: 'b1', toolUseId: 'u1', tool: 'Write', toolClass: 'file', command: '', meta: '', isError: false,
    output: [], filePath: '/p/a.md', diff: null, writtenContent: null, artifact: null, artifactDraft: null, parentToolUseId: null, ...over,
  }) as unknown as Block;

describe('fileCardFrom', () => {
  it('fileCardFrom_writeOk_created', () => {
    const card = fileCardFrom(toolBlock({}));

    expect(card).toEqual({ path: '/p/a.md', name: 'a.md', action: 'created', diff: null, added: 0, removed: 0, truncated: false });
  });

  it('fileCardFrom_editWithDiff_countsAddedRemoved', () => {
    const diff = [line(' ', 'uno', 1, 1), line('-', 'dos', 2, null), line('+', 'DOS', null, 2), line('+', 'tres', null, 3), line(' ', '⋯', null, null)];

    const card = fileCardFrom(toolBlock({ tool: 'Edit', diff }));

    expect(card).toMatchObject({ action: 'edited', added: 2, removed: 1, truncated: false });
    expect(card?.diff).toEqual(diff);
  });

  it('fileCardFrom_writeWithContent_allAddedNumberedFromOne', () => {
    const card = fileCardFrom(toolBlock({ writtenContent: ['# Plan', '', 'texto'] }));

    expect(card?.diff).toEqual([line('+', '# Plan', null, 1), line('+', '', null, 2), line('+', 'texto', null, 3)]);
    expect(card).toMatchObject({ added: 3, removed: 0 });
  });

  it('fileCardFrom_writeContentEndingInNewline_noPhantomLastLine', () => {
    const card = fileCardFrom(toolBlock({ writtenContent: ['a', 'b', ''] }));

    expect(card?.diff).toEqual([line('+', 'a', null, 1), line('+', 'b', null, 2)]);
    expect(card?.added).toBe(2);
  });

  it('fileCardFrom_writeWithoutContent_diffNull', () => {
    const card = fileCardFrom(toolBlock({ writtenContent: null }));

    expect(card).toMatchObject({ diff: null, added: 0, removed: 0, truncated: false });
  });

  it('fileCardFrom_writeWithEmptyContent_diffNull', () => {
    const card = fileCardFrom(toolBlock({ writtenContent: [''] }));

    expect(card?.diff).toBeNull();
  });

  it('fileCardFrom_diffAndContent_diffWins', () => {
    const diff = [line('-', 'a', 1, null), line('+', 'b', null, 1)];

    const card = fileCardFrom(toolBlock({ diff, writtenContent: ['x', 'y', 'z'] }));

    expect(card?.diff).toEqual(diff);
    expect(card).toMatchObject({ added: 1, removed: 1 });
  });

  it('fileCardFrom_overCap_truncatedAndCapped', () => {
    const writtenContent = Array.from({ length: MAX_CARD_DIFF_LINES + 500 }, (_, i) => `l${i}`);

    const card = fileCardFrom(toolBlock({ writtenContent }));

    expect(card?.diff).toHaveLength(MAX_CARD_DIFF_LINES);
    expect(card?.truncated).toBe(true);
    expect(card?.added).toBe(MAX_CARD_DIFF_LINES + 500);
  });

  it('fileCardFrom_exactlyCap_notTruncated', () => {
    const writtenContent = Array.from({ length: MAX_CARD_DIFF_LINES }, (_, i) => `l${i}`);

    const card = fileCardFrom(toolBlock({ writtenContent }));

    expect(card?.diff).toHaveLength(MAX_CARD_DIFF_LINES);
    expect(card?.truncated).toBe(false);
  });

  it('fileCardFrom_editOk_edited', () => {
    const card = fileCardFrom(toolBlock({ tool: 'Edit' }));

    expect(card?.action).toBe('edited');
  });

  it('fileCardFrom_read_null', () => {
    const card = fileCardFrom(toolBlock({ tool: 'Read' }));

    expect(card).toBeNull();
  });

  it('fileCardFrom_errorTool_null', () => {
    const card = fileCardFrom(toolBlock({ isError: true }));

    expect(card).toBeNull();
  });

  it('fileCardFrom_subagentTool_null', () => {
    const card = fileCardFrom(toolBlock({ parentToolUseId: 'task-1' }));

    expect(card).toBeNull();
  });

  it('fileCardFrom_noEsTool_null', () => {
    const card = fileCardFrom({ kind: 'user', id: 'u1', text: 'hola', time: '', attachments: [], nativeId: null });

    expect(card).toBeNull();
  });

  it('fileCardFrom_rutaWindows_nombreTrasLaBarra', () => {
    const card = fileCardFrom(toolBlock({ filePath: 'C:\\a\\b\\c.ts' }));

    expect(card?.name).toBe('c.ts');
  });
});
