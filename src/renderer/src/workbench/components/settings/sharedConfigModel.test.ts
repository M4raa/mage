import { describe, expect, it } from 'vitest';
import { groupRuleFamilies, parseCommonSettings, replaceRow, serializeCommonSettings, type HookDraft, type PermissionDraft } from './sharedConfigModel';

// Los servidores MCP ya no se editan aqui como texto (P-028): su modelo vive en `@shared/mcp`.

describe('parseCommonSettings', () => {
  it('parseCommonSettings_vacio_sinHooksNiPermisos', () => {
    expect(parseCommonSettings('{}')).toEqual({ hooks: [], permissions: [], error: null });
  });

  it('parseCommonSettings_jsonInvalido_devuelveError', () => {
    expect(parseCommonSettings('nope').error).toContain('JSON inválido');
  });

  it('parseCommonSettings_hooksAnidados_seAplananAUnaFilaPorComando', () => {
    const raw = '{"hooks":{"PreToolUse":[{"matcher":"Bash","hooks":[{"type":"command","command":"a"},{"command":"b"}]}]}}';

    expect(parseCommonSettings(raw).hooks).toEqual([
      { event: 'PreToolUse', matcher: 'Bash', command: 'a' },
      { event: 'PreToolUse', matcher: 'Bash', command: 'b' },
    ]);
  });

  it('parseCommonSettings_hookSinMatcher_dejaMatcherNulo', () => {
    const raw = '{"hooks":{"Stop":[{"hooks":[{"command":"a"}]}]}}';

    expect(parseCommonSettings(raw).hooks).toEqual([{ event: 'Stop', matcher: null, command: 'a' }]);
  });

  it('parseCommonSettings_permisos_denyAntesQueAllow', () => {
    const raw = '{"permissions":{"allow":["Read(*)"],"deny":["Bash(rm*)"]}}';

    expect(parseCommonSettings(raw).permissions).toEqual([
      { effect: 'deny', pattern: 'Bash(rm*)' },
      { effect: 'allow', pattern: 'Read(*)' },
    ]);
  });

  it('parseCommonSettings_formasInesperadas_seIgnoranSinRomper', () => {
    const raw = '{"hooks":{"Stop":"no-array"},"permissions":{"allow":[1,"ok"]}}';

    const result = parseCommonSettings(raw);

    expect(result.hooks).toEqual([]);
    expect(result.permissions).toEqual([{ effect: 'allow', pattern: 'ok' }]);
  });
});

describe('serializeCommonSettings', () => {
  const hook: HookDraft = { event: 'PreToolUse', matcher: 'Bash', command: 'echo 1' };
  const rule: PermissionDraft = { effect: 'deny', pattern: 'Bash(rm*)' };

  it('serializeCommonSettings_hookYRegla_escribeLaFormaDelCli', () => {
    const text = serializeCommonSettings('{}', [hook], [rule]);

    expect(JSON.parse(text)).toEqual({
      hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo 1' }] }] },
      permissions: { deny: ['Bash(rm*)'] },
    });
  });

  it('serializeCommonSettings_dosHooksMismoEventoYMatcher_compartenGrupo', () => {
    const text = serializeCommonSettings('{}', [hook, { ...hook, command: 'echo 2' }], []);

    expect(JSON.parse(text).hooks.PreToolUse).toHaveLength(1);
    expect(JSON.parse(text).hooks.PreToolUse[0].hooks).toHaveLength(2);
  });

  it('serializeCommonSettings_mismoEventoDistintoMatcher_creaDosGrupos', () => {
    const text = serializeCommonSettings('{}', [hook, { ...hook, matcher: null }], []);

    expect(JSON.parse(text).hooks.PreToolUse).toEqual([
      { matcher: 'Bash', hooks: [{ type: 'command', command: 'echo 1' }] },
      { hooks: [{ type: 'command', command: 'echo 1' }] },
    ]);
  });

  it('serializeCommonSettings_sinNada_borraLasDosClaves', () => {
    expect(JSON.parse(serializeCommonSettings('{"hooks":{},"permissions":{"allow":["x"]}}', [], []))).toEqual({});
  });

  it('serializeCommonSettings_comandoVacio_seDescarta', () => {
    expect(JSON.parse(serializeCommonSettings('{}', [{ ...hook, command: '  ' }], []))).toEqual({});
  });

  it('serializeCommonSettings_otrasClaves_sePreservan', () => {
    expect(JSON.parse(serializeCommonSettings('{"model":"x"}', [], [rule])).model).toBe('x');
  });

  it('serializeCommonSettings_baseNoEsJson_lanzaConElMotivo', () => {
    expect(() => serializeCommonSettings('[]', [], [])).toThrow(/settings-common\.json/);
  });

  it('serializeCommonSettings_editOneRule_keepsOthersAndHooks', () => {
    const base = '{"model":"x","hooks":{"Stop":[{"hooks":[{"type":"command","command":"echo fin"}]}]},"permissions":{"allow":["Read(*)","Bash(ls)"],"deny":["Bash(rm*)"]}}';
    const parsed = parseCommonSettings(base);
    const edited = parsed.permissions.map((rule) => (rule.pattern === 'Bash(ls)' ? { ...rule, pattern: 'Bash(ls -la)' } : rule));

    const result = JSON.parse(serializeCommonSettings(base, parsed.hooks, edited));

    expect(result.permissions).toEqual({ allow: ['Read(*)', 'Bash(ls -la)'], deny: ['Bash(rm*)'] });
    expect(result.hooks).toEqual({ Stop: [{ hooks: [{ type: 'command', command: 'echo fin' }] }] });
    expect(result.model).toBe('x');
  });
});

describe('replaceRow', () => {
  const rows = [{ p: 'a' }, { p: 'b' }, { p: 'c' }];

  it('replaceRow_matchingRow_replacesOnlyThatOne', () => {
    expect(replaceRow(rows, 1, (row) => row.p === 'b', { p: 'B' })).toEqual([{ p: 'a' }, { p: 'B' }, { p: 'c' }]);
  });

  it('replaceRow_nullReplacement_removesIt', () => {
    expect(replaceRow(rows, 0, (row) => row.p === 'a', null)).toEqual([{ p: 'b' }, { p: 'c' }]);
  });

  it('replaceRow_rowChangedOutside_throws', () => {
    expect(() => replaceRow(rows, 1, (row) => row.p === 'x', null)).toThrow();
  });

  it('replaceRow_indexOutOfRange_throws', () => {
    expect(() => replaceRow(rows, 7, () => true, null)).toThrow();
  });
});

describe('groupRuleFamilies', () => {
  const rule = (pattern: string, source = 'account', effect = 'allow') => ({ pattern, effect, source });
  const SCRIPT = 'pwsh -NoProfile -File ~/scripts/servidores.ps1';

  it('groupRuleFamilies_sixteenSiblings_oneFamilyOfSixteen', () => {
    const rules = ['Bash', 'PowerShell'].flatMap((tool) =>
      ['list', 'info', 'read', 'check'].flatMap((command) => ['', ':*'].map((suffix) => rule(`${tool}(${SCRIPT} ${command}${suffix})`))),
    );

    const entries = groupRuleFamilies(rules);

    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: 'family', prefix: SCRIPT });
    expect(entries[0]?.kind === 'family' ? entries[0].rules : []).toHaveLength(16);
  });

  it('groupRuleFamilies_twoSiblings_notGrouped', () => {
    const entries = groupRuleFamilies([rule(`Bash(${SCRIPT} list)`), rule(`Bash(${SCRIPT} info)`)]);

    expect(entries.map((entry) => entry.kind)).toEqual(['single', 'single']);
  });

  it('groupRuleFamilies_differentSource_notGrouped', () => {
    const entries = groupRuleFamilies([rule(`Bash(${SCRIPT} list)`), rule(`Bash(${SCRIPT} info)`), rule(`Bash(${SCRIPT} read)`, 'project')]);

    expect(entries.map((entry) => entry.kind)).toEqual(['single', 'single', 'single']);
  });

  it('groupRuleFamilies_differentEffect_notGrouped', () => {
    const entries = groupRuleFamilies([rule(`Bash(${SCRIPT} list)`), rule(`Bash(${SCRIPT} info)`), rule(`Bash(${SCRIPT} read)`, 'account', 'deny')]);

    expect(entries.map((entry) => entry.kind)).toEqual(['single', 'single', 'single']);
  });

  it('groupRuleFamilies_noArguments_neverGrouped', () => {
    const entries = groupRuleFamilies([rule('Artifact'), rule('Artifact'), rule('Artifact'), rule('Bash(ls:*)'), rule('Bash(cat:*)'), rule('Bash(pwd:*)')]);

    expect(entries.every((entry) => entry.kind === 'single')).toBe(true);
  });

  it('groupRuleFamilies_familyBetweenSingles_keepsPositionOfFirstMember', () => {
    const entries = groupRuleFamilies([rule('Read(*)'), rule('Bash(git status)'), rule('WebFetch'), rule('Bash(git log)'), rule('Bash(git diff)')]);

    expect(entries.map((entry) => entry.kind)).toEqual(['single', 'family', 'single']);
  });

  it('groupRuleFamilies_empty_empty', () => {
    expect(groupRuleFamilies([])).toEqual([]);
  });
});
