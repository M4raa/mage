import { describe, expect, it, vi } from 'vitest';
import { codexRuleDraftIssue, codexRuleGroups, codexRuleItems, saveCodexRule } from './codexRulesModel';

const WORK = 'C:\\Users\\u\\.codex-trabajo';
const HOME = 'C:\\Users\\u\\.codex';
const accounts = [
  { id: 'C:\\Users\\u\\.claude', alias: 'claude', providerId: 'claude' },
  { id: HOME, alias: 'codex', providerId: 'codex' },
  { id: WORK, alias: 'trabajo', providerId: 'codex' },
];

describe('codexRuleGroups', () => {
  it('codexRuleGroups_cadaCuentaDeCodexConSusReglas_enElOrdenDeLasCuentas', () => {
    const groups = codexRuleGroups({ [WORK]: { allow: ['npm test', 'edit(C:\\repo)'], deny: ['rm -rf build'] } }, accounts);

    expect(groups.map((group) => [group.accountDir, group.label, group.items.map((item) => item.id)])).toEqual([
      [HOME, 'codex', []],
      [WORK, 'trabajo', ['allow:npm test', 'allow:edit(C:\\repo)', 'deny:rm -rf build']],
    ]);
    expect(groups[1]?.items[1]).toMatchObject({ folder: 'C:\\repo', mcp: null });
  });

  it('codexRuleGroups_reglasDeUnaCuentaQueYaNoEsta_salenConSuCarpetaDeEtiqueta', () => {
    const groups = codexRuleGroups({ 'C:\\vieja': { allow: ['ls'], deny: [] } }, accounts);

    expect(groups.at(-1)).toMatchObject({ accountDir: 'C:\\vieja', label: 'C:\\vieja', items: [{ rule: 'ls' }] });
  });

  it('codexRuleGroups_sinCuentasNiReglas_vacio', () => {
    expect(codexRuleGroups({}, [])).toEqual([]);
  });
});

describe('codexRuleItems', () => {
  it('codexRuleItems_unaFilaPorReglaConSuCuenta_idUnicoEntreCuentas', () => {
    const groups = codexRuleGroups({ [HOME]: { allow: ['ls'], deny: [] }, [WORK]: { allow: ['ls'], deny: [] } }, accounts);

    const items = codexRuleItems(groups);

    expect(items.map((item) => [item.accountDir, item.accountLabel, item.rule])).toEqual([[HOME, 'codex', 'ls'], [WORK, 'trabajo', 'ls']]);
    expect(new Set(items.map((item) => item.id)).size).toBe(2);
  });
});

describe('saveCodexRule', () => {
  const item = { id: `${HOME}|allow:ls`, rule: 'ls', verdict: 'allow', mcp: null, folder: null, accountDir: HOME, accountLabel: 'codex' } as const;

  it('saveCodexRule_alta_guardaEnLaCuentaElegidaNormalizada', () => {
    const setVerdict = vi.fn();

    const id = saveCodexRule(setVerdict, null, { accountDir: WORK, rule: ' edit(C:/repo/) ', verdict: 'allow' });

    expect(setVerdict.mock.calls).toEqual([[WORK, 'edit(C:\\repo)', 'allow']]);
    expect(id).toBe(`${WORK}|allow:edit(C:\\repo)`);
  });

  it('saveCodexRule_mismaReglaYCuenta_soloCambiaElVeredicto', () => {
    const setVerdict = vi.fn();

    saveCodexRule(setVerdict, item, { accountDir: HOME, rule: 'ls', verdict: 'deny' });

    expect(setVerdict.mock.calls).toEqual([[HOME, 'ls', 'deny']]);
  });

  it('saveCodexRule_otraCuenta_laQuitaDeLaViejaYLaPoneEnLaNueva', () => {
    const setVerdict = vi.fn();

    saveCodexRule(setVerdict, item, { accountDir: WORK, rule: 'ls', verdict: 'allow' });

    expect(setVerdict.mock.calls).toEqual([[HOME, 'ls', null], [WORK, 'ls', 'allow']]);
  });
});

describe('codexRuleDraftIssue', () => {
  it.each(['npm test', 'edit(/home/u/repo)'])('codexRuleDraftIssue_valida_%s_null', (rule) => {
    expect(codexRuleDraftIssue(rule)).toBeNull();
  });

  it.each([
    ['', 'settings.agy.commandEmpty'],
    ['mcp(srv/tool)', 'settings.agy.commandIsMcpRule'],
    ['edit(repo)', 'settings.alwaysRules.editFolderInvalid'],
  ])('codexRuleDraftIssue_noValida_%#_motivo', (rule, key) => {
    expect(codexRuleDraftIssue(rule)).toMatchObject({ key });
  });
});
