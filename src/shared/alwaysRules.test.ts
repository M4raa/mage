import { describe, expect, it } from 'vitest';
import {
  alwaysRuleMatches,
  alwaysRuleVerdict,
  commandRuleOf,
  editFolderRuleOf,
  isWithinFolder,
  normalizeRulePath,
  parseEditFolderRule,
  rulesOfAccount,
  setAccountRuleVerdict,
  setRuleVerdict,
  validateAlwaysCommand,
  validateAlwaysRule,
  withoutAccountRules,
} from './alwaysRules';

const command = (line: string) => ({ kind: 'command', command: line }) as const;
const edit = (...paths: string[]) => ({ kind: 'edit', paths }) as const;

describe('commandRuleOf', () => {
  it('commandRuleOf_lineaSimple_esLaLineaExacta', () => {
    expect(commandRuleOf('git status')).toBe('git status');
  });

  it.each(['', '   ', ' git status', 'git status ', 'git status\nrm -rf /', 'regex:^rm', 'mcp(a/b)', 'edit(C:\\proyecto)'])(
    'commandRuleOf_lineaQueNoValeComoRegla_%#_null',
    (line) => {
      expect(commandRuleOf(line)).toBeNull();
    },
  );

  it('commandRuleOf_null_null', () => {
    expect(commandRuleOf(null as unknown as string)).toBeNull();
  });
});

describe('alwaysRuleMatches con comandos', () => {
  it('alwaysRuleMatches_lineaExacta_casa', () => {
    expect(alwaysRuleMatches('npm test', command('npm test'), 'posix')).toBe(true);
  });

  it.each([
    ['npm test', 'npm test -- --watch'],
    ['npm test', 'npm test && rm -rf /'],
    ['npm test', 'npm test; rm -rf /'],
    ['npm test', 'npm test | tee salida.txt'],
    ['npm test', 'npm  test'],
    ['npm test', 'NPM TEST'],
    ['git commit -m "a"', 'git commit -m "a" && git push'],
    ['echo a', 'echo a\nrm -rf /'],
  ])('alwaysRuleMatches_compuestoOPrefijo_%#_noCasa', (rule, line) => {
    expect(alwaysRuleMatches(rule, command(line), 'win32')).toBe(false);
  });

  it.each(['npm test && rm -rf /', 'a; b', 'a | b', 'echo "x y"'])('alwaysRuleMatches_compuestoConSuPropiaRegla_%#_casaConsigoMismo', (line) => {
    expect(alwaysRuleMatches(line, command(line), 'posix')).toBe(true);
  });

  it('alwaysRuleMatches_reglaDeCarpetaContraComando_noCasa', () => {
    expect(alwaysRuleMatches('edit(/repo)', command('edit(/repo)'), 'posix')).toBe(false);
  });
});

describe('normalizeRulePath', () => {
  it('normalizeRulePath_windowsMezclaSeparadoresYPuntos_formaCanonica', () => {
    expect(normalizeRulePath('C:/repo\\.\\src//a.ts', 'win32')).toBe('C:\\repo\\src\\a.ts');
  });

  it('normalizeRulePath_posixConBarraFinal_sinBarraFinal', () => {
    expect(normalizeRulePath('/home/u/repo/', 'posix')).toBe('/home/u/repo');
  });

  it('normalizeRulePath_unc_conservaServidorYRecurso', () => {
    expect(normalizeRulePath('\\\\srv\\share\\dir\\f.txt', 'win32')).toBe('\\\\srv\\share\\dir\\f.txt');
  });

  it('normalizeRulePath_raiz_esLaRaiz', () => {
    expect(normalizeRulePath('C:\\', 'win32')).toBe('C:\\');
    expect(normalizeRulePath('/', 'posix')).toBe('/');
  });

  it('normalizeRulePath_relativaConBase_cuelgaDeLaBase', () => {
    expect(normalizeRulePath('src/a.ts', 'posix', '/repo')).toBe('/repo/src/a.ts');
  });

  it.each([
    ['C:\\repo\\..\\otro', 'win32'],
    ['/repo/../etc/passwd', 'posix'],
    ['/repo/sub/..', 'posix'],
    ['src/a.ts', 'posix'],
    ['C:repo\\a', 'win32'],
    ['\\repo\\a', 'win32'],
    ['', 'posix'],
  ] as const)('normalizeRulePath_conPuntoPuntoRelativaOVacia_%#_null', (path, platform) => {
    expect(normalizeRulePath(path, platform)).toBeNull();
  });

  it('normalizeRulePath_relativaQueSubeConPuntoPunto_null', () => {
    expect(normalizeRulePath('../fuera.txt', 'posix', '/repo')).toBeNull();
  });

  it('normalizeRulePath_null_null', () => {
    expect(normalizeRulePath(null as unknown as string, 'posix')).toBeNull();
  });

  it('normalizeRulePath_posixLaBarraInvertidaEsParteDelNombre_noSepara', () => {
    expect(normalizeRulePath('/home/u/otro\\..\\repo/x', 'posix')).toBe('/home/u/otro\\..\\repo/x');
  });
});

describe('isWithinFolder', () => {
  it('isWithinFolder_ficheroDentro_true', () => {
    expect(isWithinFolder('C:\\repo', 'C:\\repo\\src\\a.ts', 'win32')).toBe(true);
  });

  it('isWithinFolder_laMismaCarpeta_true', () => {
    expect(isWithinFolder('/repo', '/repo', 'posix')).toBe(true);
  });

  it('isWithinFolder_hermanaConElMismoPrefijo_false', () => {
    expect(isWithinFolder('C:\\repo', 'C:\\repo2\\a.ts', 'win32')).toBe(false);
  });

  it('isWithinFolder_mayusculasEnWindows_true', () => {
    expect(isWithinFolder('c:\\Repo', 'C:\\REPO\\a.ts', 'win32')).toBe(true);
  });

  it('isWithinFolder_mayusculasEnPosix_false', () => {
    expect(isWithinFolder('/Repo', '/repo/a.ts', 'posix')).toBe(false);
  });

  it('isWithinFolder_puntoPuntoQueSale_false', () => {
    expect(isWithinFolder('/repo', '/repo/../etc/passwd', 'posix')).toBe(false);
  });

  it('isWithinFolder_posixBarraInvertidaQueSimulaSubir_false', () => {
    expect(isWithinFolder('/home/u/repo', '/home/u/otro\\..\\repo/x', 'posix')).toBe(false);
  });

  it('isWithinFolder_carpetaRaiz_todoLoDeLaUnidad', () => {
    expect(isWithinFolder('C:\\', 'C:\\cualquier\\a.ts', 'win32')).toBe(true);
    expect(isWithinFolder('C:\\', 'D:\\a.ts', 'win32')).toBe(false);
  });
});

describe('reglas de edición de carpeta', () => {
  it('editFolderRuleOf_carpetaAbsoluta_reglaConLaCarpetaNormalizada', () => {
    expect(editFolderRuleOf('C:/repo/')).toBe('edit(C:\\repo)');
    expect(editFolderRuleOf('/home/u/repo/')).toBe('edit(/home/u/repo)');
  });

  it.each(['', 'repo', '/repo/../etc', null as unknown as string])('editFolderRuleOf_carpetaNoValida_%#_null', (folder) => {
    expect(editFolderRuleOf(folder)).toBeNull();
  });

  it('parseEditFolderRule_reglaPropia_laCarpeta', () => {
    expect(parseEditFolderRule('edit(C:\\repo)')).toBe('C:\\repo');
  });

  it.each(['git status', 'mcp(a/b)', 'edit()', 'edit(repo)', 'edit(/a/../b)', 'edit(/repo) && x'])('parseEditFolderRule_noEsRegla_%#_null', (rule) => {
    expect(parseEditFolderRule(rule)).toBeNull();
  });

  it('alwaysRuleMatches_todasLasRutasDentro_casa', () => {
    expect(alwaysRuleMatches('edit(C:\\repo)', edit('C:\\repo\\a.ts', 'c:/REPO/src/b.ts'), 'win32')).toBe(true);
  });

  it('alwaysRuleMatches_unaRutaFuera_noCasa', () => {
    expect(alwaysRuleMatches('edit(/repo)', edit('/repo/a.ts', '/etc/hosts'), 'posix')).toBe(false);
  });

  it('alwaysRuleMatches_rutaConPuntoPunto_noCasa', () => {
    expect(alwaysRuleMatches('edit(/repo)', edit('/repo/sub/../../etc/hosts'), 'posix')).toBe(false);
  });

  it('alwaysRuleMatches_sinRutas_noCasa', () => {
    expect(alwaysRuleMatches('edit(/repo)', edit(), 'posix')).toBe(false);
  });

  it('alwaysRuleMatches_reglaDeComandoContraEdicion_noCasa', () => {
    expect(alwaysRuleMatches('/repo/a.ts', edit('/repo/a.ts'), 'posix')).toBe(false);
  });
});

describe('alwaysRuleVerdict', () => {
  it('alwaysRuleVerdict_permitida_allow', () => {
    expect(alwaysRuleVerdict({ allow: ['edit(/repo)'], deny: [] }, edit('/repo/a.ts'), 'posix')).toBe('allow');
  });

  it('alwaysRuleVerdict_denegadaYPermitida_ganaLaDenegada', () => {
    const rules = { allow: ['edit(/repo)'], deny: ['edit(/repo/secretos)'] };
    expect(alwaysRuleVerdict(rules, edit('/repo/secretos/clave.txt'), 'posix')).toBe('deny');
  });

  it('alwaysRuleVerdict_comandoDenegado_deny', () => {
    expect(alwaysRuleVerdict({ allow: [], deny: ['rm -rf build'] }, command('rm -rf build'), 'posix')).toBe('deny');
  });

  it('alwaysRuleVerdict_sinReglas_null', () => {
    expect(alwaysRuleVerdict({ allow: [], deny: [] }, command('ls'), 'posix')).toBeNull();
  });
});

describe('validateAlwaysCommand y validateAlwaysRule', () => {
  it('validateAlwaysCommand_conEspacios_recortaYConservaLaLineaExacta', () => {
    expect(validateAlwaysCommand('  git status > s.txt ')).toEqual({ ok: true, command: 'git status > s.txt' });
  });

  it('validateAlwaysCommand_empiezaComoReglaDeCarpeta_loRechaza', () => {
    expect(validateAlwaysCommand('edit(/repo)')).toMatchObject({ ok: false, message: { key: 'settings.alwaysRules.commandIsEditRule' } });
  });

  it('validateAlwaysRule_reglaDeCarpeta_laNormaliza', () => {
    expect(validateAlwaysRule(' edit(C:/repo/) ')).toEqual({ ok: true, rule: 'edit(C:\\repo)' });
  });

  it('validateAlwaysRule_reglaDeCarpetaRelativa_laRechazaConMotivo', () => {
    expect(validateAlwaysRule('edit(repo)')).toMatchObject({ ok: false, message: { key: 'settings.alwaysRules.editFolderInvalid' } });
  });

  it('validateAlwaysRule_comando_esElComando', () => {
    expect(validateAlwaysRule(' npm test ')).toEqual({ ok: true, rule: 'npm test' });
  });

  it.each(['', '   ', 'a\nb'])('validateAlwaysRule_vacioOMultilinea_%#_loRechaza', (input) => {
    expect(validateAlwaysRule(input).ok).toBe(false);
  });
});

describe('reglas por cuenta', () => {
  const ACCOUNT = 'C:\\Users\\u\\.codex-trabajo';

  it('rulesOfAccount_cuentaSinReglas_vacias', () => {
    expect(rulesOfAccount({}, ACCOUNT)).toEqual({ allow: [], deny: [] });
  });

  it('setAccountRuleVerdict_primeraRegla_creaLaCuentaConLaReglaNormalizada', () => {
    expect(setAccountRuleVerdict({}, ACCOUNT, ' edit(C:/repo/) ', 'allow')).toEqual({ [ACCOUNT]: { allow: ['edit(C:\\repo)'], deny: [] } });
  });

  it('setAccountRuleVerdict_quitarLaUltima_quitaLaCuenta', () => {
    const byAccount = { [ACCOUNT]: { allow: ['npm test'], deny: [] }, otra: { allow: ['ls'], deny: [] } };

    expect(setAccountRuleVerdict(byAccount, ACCOUNT, 'npm test', null)).toEqual({ otra: { allow: ['ls'], deny: [] } });
  });

  it('setAccountRuleVerdict_noTocaOtrasCuentas', () => {
    const byAccount = { otra: { allow: ['npm test'], deny: [] } };

    expect(setAccountRuleVerdict(byAccount, ACCOUNT, 'npm test', 'deny')).toEqual({ otra: { allow: ['npm test'], deny: [] }, [ACCOUNT]: { allow: [], deny: ['npm test'] } });
  });

  it.each(['', 'a\nb', 'mcp(srv/tool)', 'edit(repo)'])('setAccountRuleVerdict_reglaNoValida_%#_lanzaConElValor', (rule) => {
    expect(() => setAccountRuleVerdict({}, ACCOUNT, rule, 'allow')).toThrow(JSON.stringify(rule));
  });

  it('setAccountRuleVerdict_cuentaVacia_lanza', () => {
    expect(() => setAccountRuleVerdict({}, '', 'ls', 'allow')).toThrow(/cuenta/);
  });

  it('withoutAccountRules_cuentaBorrada_quitaSusReglasYConservaLasDemas', () => {
    const byAccount = { [ACCOUNT]: { allow: ['npm test'], deny: ['rm'] }, otra: { allow: ['ls'], deny: [] } };

    expect(withoutAccountRules(byAccount, (account) => account.toLowerCase() === ACCOUNT.toLowerCase())).toEqual({ otra: { allow: ['ls'], deny: [] } });
  });

  it('withoutAccountRules_cuentaSinReglas_devuelveElMismoObjeto', () => {
    const byAccount = { otra: { allow: ['ls'], deny: [] } };

    expect(withoutAccountRules(byAccount, (account) => account === ACCOUNT)).toBe(byAccount);
  });

  it('withoutAccountRules_mapaVacio_vacio', () => {
    expect(withoutAccountRules({}, () => true)).toEqual({});
  });
});

describe('setRuleVerdict', () => {
  const rules = { allow: ['git status'], deny: ['edit(/repo)'] };

  it('setRuleVerdict_permitirUnDenegado_loPasaDeDenyAAllow', () => {
    expect(setRuleVerdict(rules, 'edit(/repo)', 'allow')).toEqual({ allow: ['git status', 'edit(/repo)'], deny: [] });
  });

  it('setRuleVerdict_null_loQuitaDeLasDos', () => {
    expect(setRuleVerdict(rules, 'git status', null)).toEqual({ allow: [], deny: ['edit(/repo)'] });
  });

  it('setRuleVerdict_elQueYaEsta_noLoRepite', () => {
    expect(setRuleVerdict(rules, 'git status', 'allow')).toEqual(rules);
  });
});
