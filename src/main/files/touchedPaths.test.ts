import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import type { TranscriptBatch, TranscriptEntry } from '@shared/transcripts';
import { TouchedPathRegistry } from './touchedPaths';

const CWD = resolve('/p');
const INSIDE = resolve('/p/a/b.md');
const OUTSIDE = resolve('/otro/nota.md');

function registry(canonicalKey: (path: string) => string = (path) => path): TouchedPathRegistry {
  return new TouchedPathRegistry({ canonicalKey });
}

function toolUseEvent(toolName: string, input: Record<string, unknown>): MageEvent {
  return { kind: 'tool_use', tool: { toolUseId: 't1', toolName, input } };
}

function entryOf(kind: string, content: unknown): TranscriptEntry {
  return {
    index: 0, uuid: null, parentUuid: null, isSidechain: false, isMeta: false, timestampMs: null,
    category: 'turn', kind, summary: '', tokenUsage: null, raw: { message: { content } },
  };
}

function batchOf(...entries: readonly TranscriptEntry[]): TranscriptBatch {
  return { entries, errors: [], isFinal: true, totalLinesSoFar: entries.length, bytesReadSoFar: 0, rawLineNumber: entries.length };
}

describe('TouchedPathRegistry', () => {
  it('recordTouches_relativePathInsideCwd_hasResolvedAbsolute', () => {
    const touched = registry();

    touched.recordTouches(CWD, [{ path: 'a/b.md', action: 'created' }]);

    expect(touched.has(INSIDE)).toBe(true);
  });

  it('recordTouches_absoluteOutside_hasIt', () => {
    const touched = registry();

    touched.recordTouches(CWD, [{ path: OUTSIDE, action: 'edited' }]);

    expect(touched.has(OUTSIDE)).toBe(true);
  });

  it('recordTouches_credentialsName_neverRecorded', () => {
    const touched = registry();
    const credentials = resolve('/x/.credentials.json');

    touched.recordTouches(CWD, [
      { path: credentials, action: 'read' },
      { path: resolve('/x/.CLAUDE.JSON'), action: 'read' },
    ]);

    expect(touched.has(credentials)).toBe(false);
    expect(touched.has(resolve('/x/.CLAUDE.JSON'))).toBe(false);
  });

  it('has_canonicalKeyLowercase_matchesOtherCase', () => {
    const touched = registry((path) => path.toLowerCase());

    touched.recordTouches(CWD, [{ path: 'A/B.md', action: 'created' }]);

    expect(touched.has(INSIDE.toUpperCase())).toBe(true);
  });

  it('has_neverRecorded_false', () => {
    expect(registry().has(INSIDE)).toBe(false);
  });

  it('recordEvent_textDelta_ignored', () => {
    const touched = registry();

    touched.recordEvent(CWD, { kind: 'text_delta', text: 'a/b.md' } as unknown as MageEvent);

    expect(touched.has(INSIDE)).toBe(false);
  });

  it('recordEvent_toolUseApplyPatchAdd_recorded', () => {
    const touched = registry();
    const changes = [{ path: INSIDE, kind: { type: 'add' } }];

    touched.recordEvent(CWD, toolUseEvent('apply_patch', { changes }));

    expect(touched.has(INSIDE)).toBe(true);
  });

  it('recordEvent_toolUseBash_ignored', () => {
    const touched = registry();

    touched.recordEvent(CWD, toolUseEvent('Bash', { command: `cat ${INSIDE}` }));

    expect(touched.has(INSIDE)).toBe(false);
  });

  it('recordBatch_assistantWriteEntry_recorded', () => {
    const touched = registry();
    const content = [{ type: 'tool_use', id: 'w', name: 'Write', input: { file_path: 'a/b.md' } }];

    touched.recordBatch(CWD, batchOf(entryOf('assistant', content)));

    expect(touched.has(INSIDE)).toBe(true);
  });

  it('recordBatch_userEntry_ignored', () => {
    const touched = registry();
    const content = [{ type: 'tool_use', id: 'w', name: 'Write', input: { file_path: 'a/b.md' } }];

    touched.recordBatch(CWD, batchOf(entryOf('user', content)));

    expect(touched.has(INSIDE)).toBe(false);
  });
});
