import { describe, expect, it } from 'vitest';
import type { HookEntry, PermissionRule } from '@shared/ipc';
import {
  buildHookRecords,
  buildRuleRecords,
  composePattern,
  conversationChoices,
  effectiveRulesByEffect,
  familySummary,
  hookDraftIssue,
  ruleDraftIssue,
  ruleItems,
  ruleSourceFilter,
  type RuleSource,
} from './permissionsView';

const rule = (pattern: string, effect: 'allow' | 'ask' | 'deny', source: RuleSource) => ({ pattern, effect, source });

describe('effectiveRulesByEffect', () => {
  it('effectiveRulesByEffect_ordersAllowAskDeny', () => {
    const rules = [rule('d', 'deny', 'account'), rule('a1', 'ask', 'account'), rule('p1', 'allow', 'project'), rule('p2', 'allow', 'account')];

    const groups = effectiveRulesByEffect(rules);

    expect(groups.map((group) => group.effect)).toEqual(['allow', 'ask', 'deny']);
    expect(groups[0]?.rules.map((r) => r.pattern)).toEqual(['p1', 'p2']);
  });

  it('effectiveRulesByEffect_emptyEffect_omitted', () => {
    expect(effectiveRulesByEffect([rule('d', 'deny', 'account')]).map((group) => group.effect)).toEqual(['deny']);
  });

  it('effectiveRulesByEffect_empty_empty', () => {
    expect(effectiveRulesByEffect([])).toEqual([]);
  });
});

describe('ruleSourceFilter', () => {
  const rules = [rule('a', 'allow', 'account'), rule('b', 'allow', 'project'), rule('c', 'allow', 'projectLocal'), rule('d', 'deny', 'mageCommon'), rule('e', 'ask', 'mageFixed')];

  it('ruleSourceFilter_mageOnly_returnsEditable', () => {
    const result = ruleSourceFilter(rules, 'mage');

    expect(result.map((r) => r.pattern)).toEqual(['d', 'e']);
    expect(result.filter((r) => r.source === 'mageCommon')).toHaveLength(1);
  });

  it('ruleSourceFilter_project_includesLocalProject', () => {
    expect(ruleSourceFilter(rules, 'project').map((r) => r.pattern)).toEqual(['b', 'c']);
  });

  it('ruleSourceFilter_account_returnsAccountOnly', () => {
    expect(ruleSourceFilter(rules, 'account').map((r) => r.pattern)).toEqual(['a']);
  });
});

describe('buildRuleRecords', () => {
  const effective: PermissionRule[] = [
    { pattern: 'Read(*)', effect: 'allow', origin: 'account' },
    { pattern: 'Bash(ls)', effect: 'allow', origin: 'mageCommon' },
  ];

  it('buildRuleRecords_mageRuleInEffective_comesOnlyFromTheFile', () => {
    const records = buildRuleRecords({ effective, common: [{ effect: 'deny', pattern: 'Bash(rm*)' }], fixed: [] });

    expect(records.map((r) => r.pattern)).toEqual(['Bash(rm*)', 'Read(*)']);
    expect(records[0]).toMatchObject({ source: 'mageCommon', index: 0 });
    expect(records[1]).toMatchObject({ source: 'account', index: null });
  });

  it('buildRuleRecords_fixedAsk_hasFixedSourceAndAskEffect', () => {
    const records = buildRuleRecords({ effective: [], common: [], fixed: ['Artifact'] });

    expect(records).toEqual([expect.objectContaining({ pattern: 'Artifact', effect: 'ask', source: 'mageFixed', index: null })]);
  });

  it('buildRuleRecords_samePatternTwice_uniqueIds', () => {
    const records = buildRuleRecords({ effective: [], common: [{ effect: 'allow', pattern: 'X' }, { effect: 'allow', pattern: 'X' }], fixed: [] });

    expect(new Set(records.map((r) => r.id)).size).toBe(2);
  });

  it('buildRuleRecords_nothing_empty', () => {
    expect(buildRuleRecords({ effective: [], common: [], fixed: [] })).toEqual([]);
  });
});

describe('ruleItems', () => {
  const siblings: PermissionRule[] = ['list', 'info', 'read'].map((c) => ({ pattern: `Bash(pwsh -File s.ps1 ${c}:*)`, effect: 'allow', origin: 'account' }));

  it('ruleItems_grouped_foldsSiblingsIntoOneFamily', () => {
    const items = ruleItems(buildRuleRecords({ effective: siblings, common: [], fixed: [] }), true);

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'family', prefix: 'pwsh -File s.ps1', source: 'account' });
  });

  it('ruleItems_notGrouped_keepsEveryRule', () => {
    expect(ruleItems(buildRuleRecords({ effective: siblings, common: [], fixed: [] }), false)).toHaveLength(3);
  });

  it('familySummary_mixedShells_listsToolsAndVariantsOnce', () => {
    const records = buildRuleRecords({ effective: [...siblings, { pattern: 'PowerShell(pwsh -File s.ps1 list)', effect: 'allow', origin: 'account' }], common: [], fixed: [] });
    const family = ruleItems(records, true)[0];

    expect(family?.kind === 'family' ? familySummary(family) : null).toEqual({ tools: ['Bash', 'PowerShell'], variants: ['list', 'info', 'read'] });
  });
});

describe('buildHookRecords', () => {
  it('buildHookRecords_mageHookInEffective_comesOnlyFromTheFile', () => {
    const effective: HookEntry[] = [
      { event: 'Stop', matcher: null, command: 'a', origin: 'project' },
      { event: 'Stop', matcher: 'Bash', command: 'dup', origin: 'mageCommon' },
    ];

    const records = buildHookRecords({ effective, common: [{ event: 'PreToolUse', matcher: 'Bash', command: 'b' }] });

    expect(records.map((h) => [h.command, h.source, h.index])).toEqual([['b', 'mageCommon', 0], ['a', 'project', null]]);
  });
});

describe('conversationChoices', () => {
  const tabs = [
    { id: 't1', title: 'Uno', provider: 'claude' },
    { id: 't2', title: 'Dos', provider: 'openai' },
    { id: 't3', title: 'Tres', provider: 'claude' },
  ];

  it('conversationChoices_activeIsClaude_selectsActiveAndListsOnlyClaude', () => {
    const result = conversationChoices(tabs, 't3', null);

    expect(result.options.map((o) => o.id)).toEqual(['t1', 't3']);
    expect(result.selectedId).toBe('t3');
  });

  it('conversationChoices_activeIsOtherProvider_keepsItSoTheNoteCanShow', () => {
    const result = conversationChoices(tabs, 't2', null);

    expect(result.options.map((o) => o.id)).toEqual(['t1', 't2', 't3']);
    expect(result.selectedId).toBe('t2');
  });

  it('conversationChoices_chosenStillOpen_winsOverActive', () => {
    expect(conversationChoices(tabs, 't3', 't1').selectedId).toBe('t1');
  });

  it('conversationChoices_chosenClosed_fallsBackToActive', () => {
    expect(conversationChoices(tabs, 't3', 'gone').selectedId).toBe('t3');
  });

  it('conversationChoices_noTabs_noSelection', () => {
    expect(conversationChoices([], null, null)).toEqual({ options: [], selectedId: null });
  });
});

describe('drafts', () => {
  it('composePattern_withArgument_wrapsInParentheses', () => {
    expect(composePattern({ effect: 'allow', tool: 'Bash', arg: 'git status:*' })).toBe('Bash(git status:*)');
  });

  it('composePattern_blankArgument_isJustTheTool', () => {
    expect(composePattern({ effect: 'allow', tool: ' Artifact ', arg: '  ' })).toBe('Artifact');
  });

  it('ruleDraftIssue_emptyTool_toolMissing', () => {
    expect(ruleDraftIssue({ effect: 'allow', tool: ' ', arg: '' })).toBe('toolMissing');
  });

  it('ruleDraftIssue_toolWithParenthesis_toolInvalid', () => {
    expect(ruleDraftIssue({ effect: 'allow', tool: 'Bash(x)', arg: '' })).toBe('toolInvalid');
  });

  it('ruleDraftIssue_multilineArgument_argMultiline', () => {
    expect(ruleDraftIssue({ effect: 'deny', tool: 'Bash', arg: 'a\nb' })).toBe('argMultiline');
  });

  it('ruleDraftIssue_argumentWithInnerParentheses_isValid', () => {
    expect(ruleDraftIssue({ effect: 'allow', tool: 'Bash', arg: 'echo (a)' })).toBeNull();
  });

  it('hookDraftIssue_emptyCommand_commandMissing', () => {
    expect(hookDraftIssue({ event: 'Stop', matcher: null, command: '  ' })).toBe('commandMissing');
  });

  it('hookDraftIssue_emptyEvent_eventMissing', () => {
    expect(hookDraftIssue({ event: '', matcher: null, command: 'x' })).toBe('eventMissing');
  });

  it('hookDraftIssue_complete_null', () => {
    expect(hookDraftIssue({ event: 'Stop', matcher: null, command: 'x' })).toBeNull();
  });
});
