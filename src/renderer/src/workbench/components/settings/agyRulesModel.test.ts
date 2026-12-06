import { describe, expect, it, vi } from 'vitest';
import { agyRuleDraftIssue, agyRuleItems, saveAgyRule, savedAgyRule } from './agyRulesModel';

describe('savedAgyRule', () => {
  it('savedAgyRule_reglaDeCarpeta_normalizada', () => {
    expect(savedAgyRule(' edit(C:/repo/) ')).toBe('edit(C:\\repo)');
  });

  it.each([[' git status ', 'git status'], ['mcp(srv/*)', 'mcp(srv/*)']])('savedAgyRule_comandoOMcp_%#_sinEspacios', (draft, saved) => {
    expect(savedAgyRule(draft)).toBe(saved);
  });
});

describe('agyRuleItems', () => {
  it('agyRuleItems_permitidasYDenegadas_unaFilaPorReglaConSuVeredicto', () => {
    const items = agyRuleItems({ allow: ['git status', 'mcp(srv/*)'], deny: ['rm -rf build'] });

    expect(items).toEqual([
      { id: 'allow:git status', rule: 'git status', verdict: 'allow', mcp: null, folder: null },
      { id: 'allow:mcp(srv/*)', rule: 'mcp(srv/*)', verdict: 'allow', mcp: { server: 'srv', tool: '*' }, folder: null },
      { id: 'deny:rm -rf build', rule: 'rm -rf build', verdict: 'deny', mcp: null, folder: null },
    ]);
  });

  it('agyRuleItems_reglaDeCarpeta_llevaSuCarpeta', () => {
    expect(agyRuleItems({ allow: ['edit(C:\\repo)'], deny: [] })).toEqual([
      { id: 'allow:edit(C:\\repo)', rule: 'edit(C:\\repo)', verdict: 'allow', mcp: null, folder: 'C:\\repo' },
    ]);
  });

  it('agyRuleItems_sinReglas_vacio', () => {
    expect(agyRuleItems({ allow: [], deny: [] })).toEqual([]);
  });
});

describe('agyRuleDraftIssue', () => {
  it.each(['git status', '  npm test  ', 'mcp(srv/tool)', 'edit(/home/u/repo)'])('agyRuleDraftIssue_reglaValida_null_%s', (rule) => {
    expect(agyRuleDraftIssue(rule)).toBeNull();
  });

  it.each([
    ['', 'settings.agy.commandEmpty'],
    ['echo a\necho b', 'settings.agy.commandMultiline'],
    ['regex:.*', 'settings.agy.commandRegexPrefix'],
    ['mcp(sin barra)', 'settings.agy.commandIsMcpRule'],
    ['edit(repo)', 'settings.alwaysRules.editFolderInvalid'],
  ])('agyRuleDraftIssue_reglaInvalida_motivo_%#', (rule, key) => {
    expect(agyRuleDraftIssue(rule)).toMatchObject({ key });
  });
});

describe('saveAgyRule', () => {
  const item = { id: 'allow:git status', rule: 'git status', verdict: 'allow', mcp: null, folder: null } as const;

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
