import { describe, expect, it, vi } from 'vitest';
import { foreignText } from '@shared/i18n/localizedText';
import type { McpCommonMutation, McpInventoryRow, McpWriteResult } from '@shared/mcp';
import {
  applyRevealed,
  runMutation,
  sameScope,
  saveServerForm,
  scopeOfDraft,
  scopeTargets,
  serverFormDraft,
  toggleTarget,
  validateServerForm,
  type ServerFormDraft,
} from './mcpServerFormModel';

const commonRow = (patch: Partial<McpInventoryRow> = {}): McpInventoryRow => ({
  name: 'remoto',
  transport: 'http',
  origins: [{ kind: 'common', label: foreignText('Mage'), path: '/m.json', accountDir: null, projectDir: null, importId: 'common|/m.json||remoto' }],
  accounts: ['/c1'],
  envKeys: [],
  headerKeys: ['Authorization'],
  disabled: false,
  common: { transport: 'http', command: '', args: [], url: 'https://x.dev/mcp' },
  providers: ['claude'],
  ownedBy: null,
  onlyIn: null,
  exportedToAgy: false,
  ...patch,
});

const validDraft = (patch: Partial<ServerFormDraft> = {}): ServerFormDraft => ({
  ...serverFormDraft(null),
  server: { name: 'nuevo', transport: 'stdio', command: 'npx', argsText: '', url: '', env: [], headers: [] },
  ...patch,
});

const saved: McpWriteResult = { status: 'saved', notes: [] };
const render = (): string => 'mensaje';

describe('serverFormDraft', () => {
  it('serverFormDraft_newRecord_defaultsToLocalAndAllScope', () => {
    const draft = serverFormDraft(null);

    expect(draft).toMatchObject({ server: { name: '', transport: 'stdio', command: '', env: [], headers: [] }, revealed: false, scopeAll: true, scopePicked: [] });
  });

  it('serverFormDraft_commonWithHeader_keepsTheValueMasked', () => {
    const draft = serverFormDraft(commonRow());

    expect(draft.server).toMatchObject({ name: 'remoto', transport: 'http', url: 'https://x.dev/mcp', headers: [{ key: 'Authorization', value: null }] });
  });

  it('serverFormDraft_restrictedScope_picksThoseTargets', () => {
    const draft = serverFormDraft(commonRow({ onlyIn: ['claude|/c1', 'codex'] }));

    expect(draft).toMatchObject({ scopeAll: false, scopePicked: ['claude|/c1', 'codex'] });
  });
});

describe('applyRevealed', () => {
  it('applyRevealed_maskedEntries_fillsThemAndMarksRevealed', () => {
    const draft = serverFormDraft(commonRow());

    const revealed = applyRevealed(draft, { env: {}, headers: { Authorization: 'Bearer abc' } });

    expect(revealed.revealed).toBe(true);
    expect(revealed.server.headers).toEqual([{ key: 'Authorization', value: 'Bearer abc' }]);
  });

  it('applyRevealed_keyWithoutValue_staysMasked', () => {
    const revealed = applyRevealed(serverFormDraft(commonRow()), { env: {}, headers: {} });

    expect(revealed.server.headers).toEqual([{ key: 'Authorization', value: null }]);
  });
});

describe('scope', () => {
  it('scopeOfDraft_all_returnsNull', () => {
    expect(scopeOfDraft(validDraft({ scopeAll: true, scopePicked: ['codex'] }))).toBeNull();
  });

  it('scopeOfDraft_picked_returnsThem', () => {
    expect(scopeOfDraft(validDraft({ scopeAll: false, scopePicked: ['codex'] }))).toEqual(['codex']);
  });

  it('sameScope_sameTargetsInOtherOrder_true', () => {
    expect(sameScope(['a', 'b'], ['b', 'a'])).toBe(true);
  });

  it('sameScope_nullAgainstList_false', () => {
    expect([sameScope(null, ['a']), sameScope(['a'], null), sameScope(null, null)]).toEqual([false, false, true]);
  });

  it('toggleTarget_present_removesItAndAbsentAddsIt', () => {
    expect(toggleTarget(['a', 'b'], 'a')).toEqual(['b']);
    expect(toggleTarget(['a'], 'c')).toEqual(['a', 'c']);
  });

  it('scopeTargets_claudeAndCodexAccounts_listsEachUnderItsFamily', () => {
    const targets = scopeTargets([
      { id: '/c1', alias: 'Personal', providerId: 'claude' },
      { id: '/x1', alias: 'Trabajo', providerId: 'codex' },
      { id: '/g1', alias: 'Gemini', providerId: 'agy' },
    ]);

    expect(targets.map((target) => target.key)).toEqual(['claude', 'claude|/c1', 'codex', 'codex|/x1', 'agy', 'local']);
    expect(targets[3]).toMatchObject({ family: 'codex', accountAlias: 'Trabajo', indent: true });
  });

  it('scopeTargets_oneClaudeAccount_listsFamiliesWithTheAccountUnderClaude', () => {
    const targets = scopeTargets([{ id: '/c1', alias: 'Personal', providerId: 'claude' }]);

    expect(targets.map((target) => [target.key, target.indent])).toEqual([['claude', false], ['claude|/c1', true], ['codex', false], ['agy', false], ['local', false]]);
    expect(targets[1]).toMatchObject({ family: 'claude', accountAlias: 'Personal' });
  });

  it('scopeTargets_noAccounts_onlyFamilies', () => {
    expect(scopeTargets([]).map((target) => target.key)).toEqual(['claude', 'codex', 'agy', 'local']);
  });
});

describe('validateServerForm', () => {
  it('validateServerForm_validDraft_null', () => {
    expect(validateServerForm(validDraft())).toBeNull();
  });

  it('validateServerForm_emptyName_returnsTheServerProblem', () => {
    const draft = validDraft();

    expect(validateServerForm({ ...draft, server: { ...draft.server, name: '  ' } })).not.toBeNull();
  });

  it('validateServerForm_noTargetPicked_returnsScopeError', () => {
    expect(validateServerForm(validDraft({ scopeAll: false, scopePicked: [] }))).not.toBeNull();
  });

  it('validateServerForm_targetPicked_null', () => {
    expect(validateServerForm(validDraft({ scopeAll: false, scopePicked: ['codex'] }))).toBeNull();
  });
});

describe('runMutation', () => {
  it('runMutation_saved_resolves', async () => {
    const mutate = vi.fn<(mutation: McpCommonMutation) => Promise<McpWriteResult>>().mockResolvedValue(saved);

    await expect(runMutation({ mutate, render }, { op: 'remove', name: 'a' })).resolves.toBeUndefined();
  });

  it('runMutation_stale_throwsWithTheRenderedMessage', async () => {
    const message = foreignText('El fichero cambió');
    const mutate = vi.fn<(mutation: McpCommonMutation) => Promise<McpWriteResult>>().mockResolvedValue({ status: 'stale', message });

    await expect(runMutation({ mutate, render: () => 'El fichero cambió' }, { op: 'remove', name: 'a' })).rejects.toThrow('El fichero cambió');
  });
});

describe('saveServerForm', () => {
  const run = async (original: McpInventoryRow | null, draft: ServerFormDraft): Promise<{ name: string; ops: string[] }> => {
    const ops: string[] = [];
    const mutate = async (mutation: McpCommonMutation): Promise<McpWriteResult> => {
      ops.push(mutation.op === 'setOnlyIn' ? `setOnlyIn:${mutation.name}:${JSON.stringify(mutation.onlyIn)}` : mutation.op);
      return saved;
    };
    const name = await saveServerForm({ mutate, render }, original, draft);
    return { name, ops };
  };

  it('saveServerForm_newWithAllScope_onlyUpserts', async () => {
    const result = await run(null, validDraft());

    expect(result).toEqual({ name: 'nuevo', ops: ['upsert'] });
  });

  it('saveServerForm_newWithPickedScope_upsertsThenSetsTheScopeWithTheTrimmedName', async () => {
    const draft = validDraft({ scopeAll: false, scopePicked: ['codex'] });

    const result = await run(null, { ...draft, server: { ...draft.server, name: '  nuevo  ' } });

    expect(result).toEqual({ name: 'nuevo', ops: ['upsert', 'setOnlyIn:nuevo:["codex"]'] });
  });

  it('saveServerForm_scopeUnchanged_doesNotTouchTheScope', async () => {
    const original = commonRow({ onlyIn: ['codex'] });

    const result = await run(original, { ...serverFormDraft(original) });

    expect(result.ops).toEqual(['upsert']);
  });

  it('saveServerForm_backToAll_clearsTheScope', async () => {
    const original = commonRow({ onlyIn: ['codex'] });

    const result = await run(original, { ...serverFormDraft(original), scopeAll: true });

    expect(result.ops).toEqual(['upsert', 'setOnlyIn:remoto:null']);
  });

  it('saveServerForm_upsertStale_throwsAndDoesNotSetTheScope', async () => {
    const mutate = vi.fn<(mutation: McpCommonMutation) => Promise<McpWriteResult>>().mockResolvedValue({ status: 'stale', message: foreignText('cambió') });

    await expect(saveServerForm({ mutate, render: () => 'cambió' }, null, validDraft({ scopeAll: false, scopePicked: ['codex'] }))).rejects.toThrow('cambió');
    expect(mutate).toHaveBeenCalledTimes(1);
  });
});
