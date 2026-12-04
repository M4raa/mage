import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContentSearchTarget } from '@shared/conversationSearch';
import { createContentSource, fileLines, type ContentSourceDeps } from './conversationContentSource';

const target = (provider: ContentSearchTarget['provider'], sessionId = 's1'): ContentSearchTarget => ({ provider, accountDir: '/acc', cwd: '/proj', sessionId, stamp: '1:1' });

const claudeUser = (content: unknown, extra: Record<string, unknown> = {}): string => JSON.stringify({ type: 'user', uuid: 'u', message: { role: 'user', content }, ...extra });
const claudeAssistant = (content: unknown, extra: Record<string, unknown> = {}): string => JSON.stringify({ type: 'assistant', uuid: 'a', message: { role: 'assistant', content }, ...extra });

async function* linesOf(lines: readonly string[]): AsyncGenerator<string> {
  for (const line of lines) yield line;
}

function deps(overrides: Partial<ContentSourceDeps> = {}): ContentSourceDeps {
  return {
    claudeFile: () => '/c/s1.jsonl',
    codexRollout: () => '/x/rollout.jsonl',
    agyDb: () => '/a/s1.db',
    openLines: () => linesOf([]),
    readRolloutText: () => '',
    readAgyLines: () => [],
    ...overrides,
  };
}

describe('fileLines', () => {
  const withTempFile = async (content: string, body: (path: string) => Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'mage-lines-'));
    try {
      const path = join(dir, 'f.jsonl');
      writeFileSync(path, content, 'utf8');
      await body(path);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const collect = async (path: string): Promise<string[]> => {
    const lines: string[] = [];
    for await (const line of fileLines(path)) lines.push(line);
    return lines;
  };

  it('fileLines_linesWithCrlfAndNoFinalNewline_returnsEveryLine', async () => {
    await withTempFile('uno\r\ndos\ntres', async (path) => {
      expect((await collect(path)).map((line) => line.trim())).toEqual(['uno', 'dos', 'tres']);
    });
  });

  it('fileLines_longFileWithMultibyteText_keepsLinesIntactAcrossChunks', async () => {
    const lines = Array.from({ length: 5000 }, (_, n) => `línea ${n} — ñandú ✓ ${'x'.repeat(40)}`);
    await withTempFile(`${lines.join('\n')}\n`, async (path) => {
      expect(await collect(path)).toEqual(lines);
    });
  });

  it('fileLines_missingFile_rejectsWithThePath', async () => {
    const missing = join(tmpdir(), 'mage-lines-no-existe', 'f.jsonl');

    await expect(collect(missing)).rejects.toThrow('no-existe');
  });
});

describe('createContentSource: Claude', () => {
  it('readMessages_userAndAssistantText_returnsThemInOrder', async () => {
    const lines = [claudeUser('hola, ¿qué tal?'), claudeAssistant([{ type: 'text', text: 'muy bien' }]), claudeUser([{ type: 'text', text: 'segundo mensaje' }])];
    const source = createContentSource(deps({ openLines: () => linesOf(lines) }));

    const messages = await source.readMessages(target('claude'));

    expect(messages).toEqual([
      { role: 'user', text: 'hola, ¿qué tal?' },
      { role: 'assistant', text: 'muy bien' },
      { role: 'user', text: 'segundo mensaje' },
    ]);
  });

  it('readMessages_toolsThinkingAndToolResults_areNotSearchable', async () => {
    const lines = [
      claudeAssistant([{ type: 'thinking', thinking: 'pensando en secreto' }, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls oculto' } }, { type: 'text', text: 'listo' }]),
      claudeUser([{ type: 'tool_result', tool_use_id: 't1', content: 'salida de herramienta' }]),
    ];
    const source = createContentSource(deps({ openLines: () => linesOf(lines) }));

    const messages = await source.readMessages(target('claude'));

    expect(messages).toEqual([{ role: 'assistant', text: 'listo' }]);
  });

  it('readMessages_metaSidechainAndSystemWrappers_areSkipped', async () => {
    const lines = [
      claudeUser('recordatorio interno', { isMeta: true }),
      claudeAssistant([{ type: 'text', text: 'de un subagente' }], { isSidechain: true }),
      claudeUser('<system-reminder>contexto inyectado</system-reminder>'),
      claudeUser('mensaje real'),
    ];
    const source = createContentSource(deps({ openLines: () => linesOf(lines) }));

    expect(await source.readMessages(target('claude'))).toEqual([{ role: 'user', text: 'mensaje real' }]);
  });

  it('readMessages_halfWrittenLine_isSkippedAndTheRestIsRead', async () => {
    const lines = [claudeUser('primero'), '{"type":"user","message":{"rol', '', claudeAssistant([{ type: 'text', text: 'segundo' }])];
    const source = createContentSource(deps({ openLines: () => linesOf(lines) }));

    const messages = await source.readMessages(target('claude'));

    expect(messages?.map((message) => message.text)).toEqual(['primero', 'segundo']);
  });

  it('readMessages_fileGone_returnsNull', async () => {
    const source = createContentSource(deps({ claudeFile: () => null }));

    expect(await source.readMessages(target('claude'))).toBeNull();
  });

  it('readMessages_moreLinesThanOneBatch_readsAllOfThem', async () => {
    const lines = Array.from({ length: 450 }, (_, n) => claudeUser(`mensaje ${n}`));
    const source = createContentSource(deps({ openLines: () => linesOf(lines) }));

    const messages = await source.readMessages(target('claude'));

    expect(messages).toHaveLength(450);
    expect(messages?.at(-1)?.text).toBe('mensaje 449');
  });
});

describe('createContentSource: Codex y agy', () => {
  const codexMessage = (role: 'user' | 'assistant', text: string): string =>
    JSON.stringify({ type: 'response_item', timestamp: '2026-12-01T10:00:00.000Z', payload: { type: 'message', role, content: [{ type: role === 'user' ? 'input_text' : 'output_text', text }] } });

  it('readMessages_codexRollout_returnsUserAndAssistantText', async () => {
    const rollout = [codexMessage('user', 'arregla el login'), codexMessage('assistant', 'hecho, revisa el diff'), '{"mal'].join('\n');
    const source = createContentSource(deps({ readRolloutText: () => rollout }));

    const messages = await source.readMessages(target('codex'));

    expect(messages).toEqual([
      { role: 'user', text: 'arregla el login' },
      { role: 'assistant', text: 'hecho, revisa el diff' },
    ]);
  });

  it('readMessages_codexRolloutGone_returnsNull', async () => {
    const source = createContentSource(deps({ codexRollout: () => null }));

    expect(await source.readMessages(target('codex'))).toBeNull();
  });

  it('readMessages_agyLines_returnsUserAndAssistantText', async () => {
    const lines = [
      { type: 'user', uuid: 'agy-1', message: { role: 'user', content: 'pregunta a agy' } },
      { type: 'assistant', uuid: 'agy-2', message: { role: 'assistant', content: [{ type: 'text', text: 'respuesta de agy' }] } },
    ];
    const source = createContentSource(deps({ readAgyLines: () => lines }));

    const messages = await source.readMessages(target('agy'));

    expect(messages).toEqual([
      { role: 'user', text: 'pregunta a agy' },
      { role: 'assistant', text: 'respuesta de agy' },
    ]);
  });

  it('readMessages_agyDbGone_returnsNull', async () => {
    const source = createContentSource(deps({ agyDb: () => null }));

    expect(await source.readMessages(target('agy'))).toBeNull();
  });
});
