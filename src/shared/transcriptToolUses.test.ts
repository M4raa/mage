import { describe, expect, it } from 'vitest';
import type { TranscriptEntry } from './transcripts';
import { toolUseInputsOf } from './transcriptToolUses';

function entry(kind: string, raw: unknown): TranscriptEntry {
  return {
    index: 0,
    uuid: null,
    parentUuid: null,
    isSidechain: false,
    isMeta: false,
    timestampMs: null,
    category: 'turn',
    kind,
    summary: '',
    tokenUsage: null,
    raw,
  };
}

describe('toolUseInputsOf', () => {
  it('toolUseInputsOf_assistantWithTwoToolUses_returnsBoth', () => {
    const raw = {
      message: {
        content: [
          { type: 'text', text: 'hola' },
          { type: 'tool_use', id: 'a', name: 'Write', input: { file_path: '/p/a.md' } },
          { type: 'tool_use', id: 'b', name: 'Read', input: { file_path: '/p/b.md' } },
        ],
      },
    };

    const uses = toolUseInputsOf(entry('assistant', raw));

    expect(uses).toEqual([
      { toolUseId: 'a', toolName: 'Write', input: { file_path: '/p/a.md' } },
      { toolUseId: 'b', toolName: 'Read', input: { file_path: '/p/b.md' } },
    ]);
  });

  it('toolUseInputsOf_contentNotArray_empty', () => {
    expect(toolUseInputsOf(entry('assistant', { message: { content: 'texto' } }))).toEqual([]);
  });

  it('toolUseInputsOf_userEntry_empty', () => {
    const raw = { message: { content: [{ type: 'tool_use', id: 'a', name: 'Write', input: {} }] } };

    expect(toolUseInputsOf(entry('user', raw))).toEqual([]);
  });

  it('toolUseInputsOf_inputNotAnObject_emptyInput', () => {
    const raw = { message: { content: [{ type: 'tool_use', id: 'a', name: 'Write', input: 'x' }] } };

    expect(toolUseInputsOf(entry('assistant', raw))).toEqual([{ toolUseId: 'a', toolName: 'Write', input: {} }]);
  });
});
