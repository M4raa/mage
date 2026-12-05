import { describe, expect, it, vi } from 'vitest';
import { agyRuleDraftIssue, agyRuleItems, saveAgyRule } from './agyRulesModel';

describe('agyRuleItems', () => {
  it('agyRuleItems_permitidasYDenegadas_unaFilaPorReglaConSuVeredicto', () => {
    const items = agyRuleItems({ allow: ['git status', 'mcp(srv/*)'], deny: ['rm -rf build'] });

    expect(items).toEqual([
      { id: 'allow:git status', rule: 'git status', verdict: 'allow', mcp: null },
      { id: 'allow:mcp(srv/*)', rule: 'mcp(srv/*)', verdict: 'allow', mcp: { server: 'srv', tool: '*' } },
      { id: 'deny:rm -rf build', rule: 'rm -rf build', verdict: 'deny', mcp: null },
    ]);
  });

  it('agyRuleItems_sinReglas_vacio', () => {
    expect(agyRuleItems({ allow: [], deny: [] })).toEqual([]);
  });
});

describe('agyRuleDraftIssue', () => {
  it.each(['git status', '  npm test  ', 'mcp(srv/tool)'])('agyRuleDraftIssue_reglaValida_null_%s', (rule) => {
    expect(agyRuleDraftIssue(rule)).toBeNull();
  });

  it.each([
    ['', 'settings.agy.commandEmpty'],
    ['echo a\necho b', 'settings.agy.commandMultiline'],
    ['regex:.*', 'settings.agy.commandRegexPrefix'],
    ['mcp(sin barra)', 'settings.agy.commandIsMcpRule'],
  ])('agyRuleDraftIssue_reglaInvalida_motivo_%#', (rule, key) => {
    expect(agyRuleDraftIssue(rule)).toMatchObject({ key });
  });
});

describe('saveAgyRule', () => {
  const item = { id: 'allow:git status', rule: 'git status', verdict: 'allow', mcp: null } as const;

  it('saveAgyRule_mismaRegla_soloCambiaElVeredicto', () => {
    const setVerdict = vi.fn();

    saveAgyRule(setVerdict, item, { rule: 'git status', verdict: 'deny' });

    expect(setVerdict.mock.calls).toEqual([['git status', 'deny']]);
  });

  it('saveAgyRule_reglaCambiada_quitaLaViejaYGuardaLaNueva', () => {
    const setVerdict = vi.fn();

    saveAgyRule(setVerdict, item, { rule: 'git status --short', verdict: 'allow' });

    expect(setVerdict.mock.calls).toEqual([['git status', null], ['git status --short', 'allow']]);
  });

  it('saveAgyRule_soloEspaciosDeMas_esLaMismaRegla', () => {
    const setVerdict = vi.fn();

    saveAgyRule(setVerdict, item, { rule: '  git status ', verdict: 'allow' });

    expect(setVerdict.mock.calls).toEqual([['git status', 'allow']]);
  });

  it('saveAgyRule_alta_guardaSinQuitarNada', () => {
    const setVerdict = vi.fn();

    saveAgyRule(setVerdict, null, { rule: 'pnpm test', verdict: 'allow' });

    expect(setVerdict.mock.calls).toEqual([['pnpm test', 'allow']]);
  });
});
