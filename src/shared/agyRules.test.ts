import { describe, expect, it } from 'vitest';
import { agyMcpRuleOf, agyMcpRuleVerdict, parseAgyMcpRule, setAgyCommandVerdict, toAgyPermissionRules, validateAgyCommand } from './agyRules';

describe('validateAgyCommand', () => {
  it('validateAgyCommand_prefijoRegex_devuelveClaveYPrefijo', () => {
    expect(validateAgyCommand('regex:^rm .*')).toEqual({ ok: false, message: { key: 'settings.agy.commandRegexPrefix', values: { prefix: 'regex:' } } });
  });

  it('validateAgyCommand_conEspacios_recortaYConservaLaLineaExacta', () => {
    expect(validateAgyCommand('  git status > s.txt ')).toEqual({ ok: true, command: 'git status > s.txt' });
  });

  it.each(['', '   ', 'git status\nrm -rf /', 'regex:^rm .*'])('validateAgyCommand_invalido_%#_loRechazaConMotivo', (input) => {
    expect(validateAgyCommand(input)).toMatchObject({ ok: false, message: { key: expect.stringContaining('settings.agy.') as unknown as string } });
  });
});

describe('setAgyCommandVerdict', () => {
  const rules = { allow: ['git status'], deny: ['rm -rf build'] };

  it('setAgyCommandVerdict_permitirUnDenegado_loPasaDeDenyAAllow', () => {
    expect(setAgyCommandVerdict(rules, 'rm -rf build', 'allow')).toEqual({ allow: ['git status', 'rm -rf build'], deny: [] });
  });

  it('setAgyCommandVerdict_denegarUnPermitido_loPasaDeAllowADeny', () => {
    expect(setAgyCommandVerdict(rules, ' git status ', 'deny')).toEqual({ allow: [], deny: ['rm -rf build', 'git status'] });
  });

  it('setAgyCommandVerdict_permitirElQueYaEsta_noLoRepite', () => {
    expect(setAgyCommandVerdict(rules, 'git status', 'allow')).toEqual(rules);
  });

  it('setAgyCommandVerdict_null_loQuitaDeLasDos', () => {
    expect(setAgyCommandVerdict(rules, 'rm -rf build', null)).toEqual({ allow: ['git status'], deny: [] });
  });

  it('setAgyCommandVerdict_comandoInvalido_lanzaConElValor', () => {
    expect(() => setAgyCommandVerdict(rules, 'regex:.*', 'allow')).toThrow(/regex:\.\*/);
  });
});

describe('toAgyPermissionRules', () => {
  it('toAgyPermissionRules_siempre_envuelveCadaLineaEnCommand', () => {
    expect(toAgyPermissionRules({ allow: ['echo a > b.txt'], deny: ['hostname'] })).toEqual({ allow: ['command(echo a > b.txt)'], deny: ['command(hostname)'] });
  });

  it('toAgyPermissionRules_vacias_vacias', () => {
    expect(toAgyPermissionRules({ allow: [], deny: [] })).toEqual({ allow: [], deny: [] });
  });

  // agy lee sus reglas de ruta como prefijos: la de `C:\repo` le abriria tambien `C:\repo2`. Las aplica solo Mage.
  it('toAgyPermissionRules_reglaDeCarpeta_noVaAlSettingsDeAgy', () => {
    expect(toAgyPermissionRules({ allow: ['edit(C:\\repo)', 'git status'], deny: ['edit(/repo/secretos)'] })).toEqual({ allow: ['command(git status)'], deny: [] });
  });
});

describe('setAgyCommandVerdict con reglas de carpeta', () => {
  it('setAgyCommandVerdict_reglaDeCarpeta_laGuardaNormalizada', () => {
    expect(setAgyCommandVerdict({ allow: [], deny: [] }, ' edit(C:/repo/) ', 'allow')).toEqual({ allow: ['edit(C:\\repo)'], deny: [] });
  });

  it('setAgyCommandVerdict_reglaDeCarpetaRelativa_lanzaConElValor', () => {
    expect(() => setAgyCommandVerdict({ allow: [], deny: [] }, 'edit(repo)', 'allow')).toThrow(/edit\(repo\)/);
  });
});

describe('reglas MCP', () => {
  it('parseAgyMcpRule_reglaMcp_devuelveServidorYHerramienta', () => {
    expect(parseAgyMcpRule('mcp(magespike/mage_echo)')).toEqual({ server: 'magespike', tool: 'mage_echo' });
  });

  it.each(['git status', 'mcp(sin-barra)', 'mcp(a/b) extra', ''])('parseAgyMcpRule_noEsMcp_%#_null', (rule) => {
    expect(parseAgyMcpRule(rule)).toBeNull();
  });

  it('setAgyCommandVerdict_reglaMcp_laGuardaTalCual', () => {
    expect(setAgyCommandVerdict({ allow: [], deny: ['mcp(s/t)'] }, 'mcp(s/t)', 'allow')).toEqual({ allow: ['mcp(s/t)'], deny: [] });
  });

  it.each([
    ['exacta permitida', { allow: ['mcp(s/t)'], deny: [] }, 'allow'],
    ['comodín permitido', { allow: ['mcp(s/*)'], deny: [] }, 'allow'],
    ['exacta denegada gana al comodín', { allow: ['mcp(s/*)'], deny: ['mcp(s/t)'] }, 'deny'],
    ['comodín denegado gana a la exacta', { allow: ['mcp(s/t)'], deny: ['mcp(s/*)'] }, 'deny'],
    ['otra herramienta', { allow: ['mcp(s/otra)'], deny: [] }, null],
    ['otro servidor', { allow: ['mcp(x/t)', 'mcp(x/*)'], deny: [] }, null],
    ['un comando con el mismo texto no cuenta', { allow: ['s/t'], deny: [] }, null],
    ['sin reglas', { allow: [], deny: [] }, null],
  ] as const)('agyMcpRuleVerdict_%s', (_case, rules, verdict) => {
    expect(agyMcpRuleVerdict(rules, { server: 's', tool: 't' })).toBe(verdict);
  });

  it('agyMcpRuleOf_herramientaExacta_devuelveLaReglaQueLaCasa', () => {
    const rule = agyMcpRuleOf({ server: 'mage', tool: 'mage_create_session' });

    expect(rule).toBe('mcp(mage/mage_create_session)');
    expect(parseAgyMcpRule(rule ?? '')).toEqual({ server: 'mage', tool: 'mage_create_session' });
  });

  it.each([
    ['servidor con espacio', { server: 'mi servidor', tool: 't' }],
    ['herramienta con barra', { server: 's', tool: 'a/b' }],
    ['herramienta con paréntesis', { server: 's', tool: 't)' }],
    ['comodín', { server: 's', tool: '*' }],
    ['servidor vacío', { server: '', tool: 't' }],
    ['herramienta vacía', { server: 's', tool: '' }],
  ] as const)('agyMcpRuleOf_%s_null', (_case, call) => {
    expect(agyMcpRuleOf(call)).toBeNull();
  });

  it('toAgyPermissionRules_mezcla_soloEnvuelveLosComandos', () => {
    expect(toAgyPermissionRules({ allow: ['git status', 'mcp(s/*)'], deny: ['mcp(s/t)'] })).toEqual({ allow: ['command(git status)', 'mcp(s/*)'], deny: ['mcp(s/t)'] });
  });
});
