import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  agyBridgeSpec,
  agyBridgeText,
  agyHomeDocument,
  agyHomeInstructions,
  bridgeDocument,
  claudeGlobalInstructions,
  claudeGlobalSource,
  codexBridgeSpec,
  inspectBridge,
  MAX_CLAUDE_GLOBAL_CHARS,
  resolveBridge,
  type BridgeFs,
} from './instructionsBridge';
import type { ImportFs } from './claudeImports';

const CWD = join('C:', 'proyecto');
const CLAUDE_DIR = join('C:', 'Users', 'u', '.claude');
const CODEX_HOME = join('C:', 'Users', 'u', '.codex');
const PROFILE = join('C:', 'mage', 'agy-profile');
const PROJECT_CLAUDE = join(CWD, 'CLAUDE.md');
const USER_CLAUDE = join(CLAUDE_DIR, 'CLAUDE.md');

const fsOf = (files: Readonly<Record<string, string>>): BridgeFs => ({
  exists: (path) => path in files,
  readFile: (path) => {
    const content = files[path];
    if (content === undefined) throw new Error(`no existe: ${path}`);
    return content;
  },
});

const codex = { cwd: CWD, claudeUserDir: CLAUDE_DIR, spec: codexBridgeSpec(CODEX_HOME) };
const REAL_HOME = join('C:', 'Users', 'u');
const REAL_GEMINI = join(REAL_HOME, '.gemini');
const agy = { cwd: CWD, claudeUserDir: CLAUDE_DIR, spec: agyBridgeSpec() };

describe('resolveBridge', () => {
  // Lo global va primero y lo del proyecto después: ante un conflicto gana lo más específico, como en Claude.
  it.each([
    ['codex', codex],
    ['agy', agy],
  ])('resolveBridge_soloClaudeMdEnProyectoYGlobal_%s_puenteaLosDosConElGlobalPrimero', (_cli, input) => {
    const files = resolveBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [USER_CLAUDE]: '# U' }), input);

    expect(files).toEqual([
      { scope: 'user', path: USER_CLAUDE, content: '# U' },
      { scope: 'project', path: PROJECT_CLAUDE, content: '# P' },
    ]);
  });

  it.each([
    ['codex', codex],
    ['agy', agy],
  ])('inspectBridge_%s_enseñaElGlobalAntesQueElProyecto', (_cli, input) => {
    const candidates = inspectBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [USER_CLAUDE]: '# U' }), input);

    expect(candidates.map((candidate) => candidate.scope)).toEqual(['user', 'project']);
  });

  it.each([
    ['codex', codex],
    ['agy', agy],
  ])('bridgeDocument_%sConProyectoYGlobal_laSeccionDelGlobalVaAntes', (_cli, input) => {
    const text = bridgeDocument(resolveBridge(fsOf({ [PROJECT_CLAUDE]: 'DEL-PROYECTO', [USER_CLAUDE]: 'DEL-USUARIO' }), input));

    expect(text.indexOf('DEL-USUARIO')).toBeGreaterThan(-1);
    expect(text.indexOf('DEL-USUARIO')).toBeLessThan(text.indexOf('DEL-PROYECTO'));
  });

  it('resolveBridge_proyectoConAgentsMd_codexNoRecibeElDelProyecto', () => {
    const files = resolveBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [join(CWD, 'AGENTS.md')]: '# A' }), codex);

    expect(files).toEqual([]);
  });

  it('resolveBridge_proyectoConAgentsOverride_codexNoRecibeElDelProyecto', () => {
    const files = resolveBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [join(CWD, 'AGENTS.override.md')]: '# O' }), codex);

    expect(files).toEqual([]);
  });

  // Medido: agy lee GEMINI.md Y AGENTS.md del proyecto; cualquiera de los dos es "el suyo".
  it.each(['GEMINI.md', 'AGENTS.md'])('resolveBridge_proyectoConSu%s_agyNoRecibeElDelProyecto', (own) => {
    const files = resolveBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [join(CWD, own)]: '# propio' }), agy);

    expect(files).toEqual([]);
  });

  it('resolveBridge_codexConAgentsMdEnSuCodexHome_noRecibeElGlobal', () => {
    const files = resolveBridge(fsOf({ [USER_CLAUDE]: '# U', [join(CODEX_HOME, 'AGENTS.md')]: '# H' }), codex);

    expect(files).toEqual([]);
  });

  // Las instrucciones globales del usuario se aplican en todas partes: el CLAUDE.md global llega a agy ADEMÁS de su GEMINI.md.
  it.each([join('.gemini', 'GEMINI.md'), join('.gemini', 'config', 'AGENTS.md')])('resolveBridge_agyConSuGlobal%s_recibeElGlobalDeClaudeAdemas', (own) => {
    const files = resolveBridge(fsOf({ [USER_CLAUDE]: '# U', [join(PROFILE, own)]: '# G' }), agy);

    expect(files).toEqual([{ scope: 'user', path: USER_CLAUDE, content: '# U' }]);
  });

  it.each([join('.gemini', 'GEMINI.md'), join('.gemini', 'config', 'AGENTS.md')])('resolveBridge_agyConSuGlobalEnLaCasaReal%s_recibeElGlobalDeClaudeAdemas', (own) => {
    const files = resolveBridge(fsOf({ [USER_CLAUDE]: '# U', [join(REAL_HOME, own)]: '# G' }), agy);

    expect(files).toEqual([{ scope: 'user', path: USER_CLAUDE, content: '# U' }]);
  });

  it('inspectBridge_agyConGeminiMdGlobal_elGlobalDeClaudeNoTieneFicheroPropio', () => {
    const [user] = inspectBridge(fsOf({ [USER_CLAUDE]: '# U', [join(REAL_GEMINI, 'GEMINI.md')]: '# G' }), agy);

    expect(user?.ownFile).toBeNull();
  });

  it('resolveBridge_globalPropioPeroProyectoSinElSuyo_soloElDelProyecto', () => {
    const files = resolveBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [USER_CLAUDE]: '# U', [join(CODEX_HOME, 'AGENTS.md')]: '# H' }), codex);

    expect(files.map((file) => file.scope)).toEqual(['project']);
  });

  it('resolveBridge_claudeMdVacioOSoloEspacios_noSePuentea', () => {
    const files = resolveBridge(fsOf({ [PROJECT_CLAUDE]: '  \n', [USER_CLAUDE]: '' }), codex);

    expect(files).toEqual([]);
  });

  it('resolveBridge_sinNingunFichero_vacio', () => {
    expect(resolveBridge(fsOf({}), agy)).toEqual([]);
  });

  it('inspectBridge_cwdVacio_lanzaConElValor', () => {
    expect(() => inspectBridge(fsOf({}), { ...codex, cwd: ' ' })).toThrow('" "');
  });

  it('inspectBridge_conFicheroPropio_loDevuelveEnOwnFile', () => {
    const own = join(CWD, 'AGENTS.md');

    const [, project] = inspectBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [own]: '# A' }), codex);

    expect(project).toEqual({ scope: 'project', path: PROJECT_CLAUDE, content: '# P', ownFile: own });
  });
});

describe('bridgeDocument', () => {
  it('bridgeDocument_dosFicheros_unaSeccionPorFicheroConSuRuta', () => {
    const text = bridgeDocument([
      { scope: 'project', path: PROJECT_CLAUDE, content: '# P\n' },
      { scope: 'user', path: USER_CLAUDE, content: '# U' },
    ]);

    expect(text).toContain(`## Instrucciones del proyecto (${PROJECT_CLAUDE})\n\n# P`);
    expect(text).toContain(`## Instrucciones globales del usuario (${USER_CLAUDE})\n\n# U`);
    expect(text.indexOf('# P')).toBeLessThan(text.indexOf('# U'));
  });

  it('bridgeDocument_sinFicheros_lanza', () => {
    expect(() => bridgeDocument([])).toThrow('sin ficheros');
  });
});

describe('agyHomeInstructions', () => {
  it('agyHomeInstructions_conLosCuatroFicheros_losDevuelveEnElOrdenDeAgy', () => {
    const paths = ['AGENTS.md', 'GEMINI.md'].flatMap((name) => [join(REAL_GEMINI, 'config', name), join(REAL_GEMINI, name)]);
    const files = Object.fromEntries(paths.map((path) => [path, `# ${path}`]));

    const found = agyHomeInstructions(fsOf(files), REAL_HOME);

    expect(found.map((file) => file.path)).toEqual([
      join(REAL_GEMINI, 'GEMINI.md'),
      join(REAL_GEMINI, 'AGENTS.md'),
      join(REAL_GEMINI, 'config', 'GEMINI.md'),
      join(REAL_GEMINI, 'config', 'AGENTS.md'),
    ]);
    expect(found.every((file) => file.scope === 'user')).toBe(true);
  });

  it('agyHomeInstructions_soloGeminiMd_devuelveEse', () => {
    const found = agyHomeInstructions(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: '# G' }), REAL_HOME);

    expect(found).toEqual([{ scope: 'user', path: join(REAL_GEMINI, 'GEMINI.md'), content: '# G' }]);
  });

  it.each([['vacio', ''], ['solo espacios', '  \n']])('agyHomeInstructions_fichero%s_noSeDevuelve', (_name, content) => {
    expect(agyHomeInstructions(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: content }), REAL_HOME)).toEqual([]);
  });

  it('agyHomeInstructions_sinNingunFichero_vacio', () => {
    expect(agyHomeInstructions(fsOf({}), REAL_HOME)).toEqual([]);
  });

  it('agyHomeInstructions_casaVacia_lanzaConElValor', () => {
    expect(() => agyHomeInstructions(fsOf({}), ' ')).toThrow('" "');
  });
});

describe('agyHomeDocument', () => {
  it('agyHomeDocument_dosFicheros_unaSeccionPorFicheroConSuRuta', () => {
    const text = agyHomeDocument([
      { scope: 'user', path: join(REAL_GEMINI, 'GEMINI.md'), content: '# G\n' },
      { scope: 'user', path: join(REAL_GEMINI, 'AGENTS.md'), content: '# A' },
    ]);

    expect(text).toContain(`## ${join(REAL_GEMINI, 'GEMINI.md')}\n\n# G`);
    expect(text).toContain(`## ${join(REAL_GEMINI, 'AGENTS.md')}\n\n# A`);
    expect(text.indexOf('# G')).toBeLessThan(text.indexOf('# A'));
  });

  it('agyHomeDocument_sinFicheros_lanza', () => {
    expect(() => agyHomeDocument([])).toThrow('sin ficheros');
  });
});

describe('agyBridgeText', () => {
  const input = { cwd: CWD, claudeUserDir: CLAUDE_DIR, realHome: REAL_HOME };

  it('agyBridgeText_conGeminiMdGlobalDelUsuario_loLleva', () => {
    const text = agyBridgeText(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: 'Responde siempre en castellano.' }), input);

    expect(text).toContain('Responde siempre en castellano.');
    expect(text).toContain(join(REAL_GEMINI, 'GEMINI.md'));
  });

  // El usuario sin GEMINI.md propio no recibe una sección vacía ni el aviso de que lo hay.
  it('agyBridgeText_sinGeminiMdNiClaudeMd_null', () => {
    expect(agyBridgeText(fsOf({}), input)).toBeNull();
  });

  it('agyBridgeText_soloClaudeMd_noLlevaLaSeccionDeAgy', () => {
    const text = agyBridgeText(fsOf({ [PROJECT_CLAUDE]: '# P' }), input);

    expect(text).toContain('# Instrucciones de CLAUDE.md');
    expect(text).not.toContain('agy');
  });

  it('agyBridgeText_todoJunto_globalDeAgyLuegoClaudeLuegoLasDelProyectoDeMage', () => {
    const text = agyBridgeText(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: 'GLOBAL-AGY', [PROJECT_CLAUDE]: 'PUENTE-CLAUDE' }), { ...input, projectInstructions: 'PROYECTO-MAGE' }) ?? '';

    expect(text.indexOf('GLOBAL-AGY')).toBeLessThan(text.indexOf('PUENTE-CLAUDE'));
    expect(text.indexOf('PUENTE-CLAUDE')).toBeLessThan(text.indexOf('PROYECTO-MAGE'));
  });

  // El último gana ante un conflicto: el global de agy, el global de Claude, el del proyecto y por último lo de Mage.
  it('agyBridgeText_todosLosOrigenes_globalesPrimeroYElProyectoDespues', () => {
    const files = {
      [join(REAL_GEMINI, 'GEMINI.md')]: 'GLOBAL-AGY',
      [USER_CLAUDE]: 'GLOBAL-CLAUDE',
      [PROJECT_CLAUDE]: 'PROYECTO-CLAUDE',
    };

    const text = agyBridgeText(fsOf(files), { ...input, projectInstructions: 'PROYECTO-MAGE' }) ?? '';

    const order = ['GLOBAL-AGY', 'GLOBAL-CLAUDE', 'PROYECTO-CLAUDE', 'PROYECTO-MAGE'].map((marker) => text.indexOf(marker));
    expect(order.every((position) => position >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('agyBridgeText_claudeMdGlobalYDelProyecto_elGlobalVaAntes', () => {
    const text = agyBridgeText(fsOf({ [USER_CLAUDE]: 'GLOBAL-CLAUDE', [PROJECT_CLAUDE]: 'PROYECTO-CLAUDE' }), input) ?? '';

    expect(text.indexOf('GLOBAL-CLAUDE')).toBeGreaterThan(-1);
    expect(text.indexOf('GLOBAL-CLAUDE')).toBeLessThan(text.indexOf('PROYECTO-CLAUDE'));
  });

  it('agyBridgeText_soloInstruccionesDeMage_lasLleva', () => {
    expect(agyBridgeText(fsOf({}), { ...input, projectInstructions: 'PROYECTO-MAGE' })).toBe('PROYECTO-MAGE');
  });

  it('agyBridgeText_geminiMdGlobalYClaudeMdGlobal_llevaLosDosConElDeAgyPrimero', () => {
    const text = agyBridgeText(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: 'GLOBAL-AGY', [USER_CLAUDE]: 'GLOBAL-CLAUDE' }), input) ?? '';

    expect(text).toContain('GLOBAL-AGY');
    expect(text).toContain('GLOBAL-CLAUDE');
    expect(text.indexOf('GLOBAL-AGY')).toBeLessThan(text.indexOf('GLOBAL-CLAUDE'));
  });

  it('agyBridgeText_soloClaudeMdGlobal_loLleva', () => {
    const text = agyBridgeText(fsOf({ [USER_CLAUDE]: 'GLOBAL-CLAUDE' }), input) ?? '';

    expect(text).toContain('# Instrucciones de CLAUDE.md');
    expect(text).toContain('GLOBAL-CLAUDE');
    expect(text).not.toContain('Instrucciones globales de agy');
  });

  it('agyBridgeText_globalDeAgyEnLaCarpetaDeCuentaYGlobalDeClaude_llevaElDeClaude', () => {
    const text = agyBridgeText(fsOf({ [join(PROFILE, '.gemini', 'GEMINI.md')]: 'GLOBAL-CUENTA', [USER_CLAUDE]: 'GLOBAL-CLAUDE' }), input) ?? '';

    expect(text).toContain('GLOBAL-CLAUDE');
    expect(text).not.toContain('GLOBAL-CUENTA'); // ese lo lee agy solo, de su carpeta de cuenta
  });

  // Mismo contenido (salvo espacios y saltos de línea de los extremos) en los dos: una sola vez, con el fichero propio de agy.
  it.each([['igual', 'MISMO-TEXTO', 'MISMO-TEXTO'], ['con otro salto final', 'MISMO-TEXTO\n', 'MISMO-TEXTO'], ['con espacios', '  MISMO-TEXTO  \n', 'MISMO-TEXTO\n\n']])(
    'agyBridgeText_geminiMdYClaudeMdGlobalesIdenticos_%s_unaSolaVez',
    (_name, gemini, claude) => {
      const text = agyBridgeText(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: gemini, [USER_CLAUDE]: claude }), input) ?? '';

      expect(text.split('MISMO-TEXTO')).toHaveLength(2);
      expect(text).toContain(join(REAL_GEMINI, 'GEMINI.md'));
      expect(text).not.toContain(USER_CLAUDE);
    },
  );

  it('agyBridgeText_agentsMdGlobalIdenticoAlClaudeMdGlobal_unaSolaVez', () => {
    const text = agyBridgeText(fsOf({ [join(REAL_GEMINI, 'AGENTS.md')]: 'MISMO-TEXTO', [USER_CLAUDE]: 'MISMO-TEXTO' }), input) ?? '';

    expect(text.split('MISMO-TEXTO')).toHaveLength(2);
  });

  it('agyBridgeText_globalesDistintosPorUnaLetra_llevaLosDos', () => {
    const text = agyBridgeText(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: 'Responde en castellano.', [USER_CLAUDE]: 'Responde en castellano' }), input) ?? '';

    expect(text).toContain(`${USER_CLAUDE}`);
    expect(text).toContain(join(REAL_GEMINI, 'GEMINI.md'));
  });

  // El global solo se compara con el global: el CLAUDE.md del proyecto con el mismo texto sigue yendo.
  it('agyBridgeText_claudeMdDelProyectoIgualAlGlobalDeAgy_lasLleva', () => {
    const text = agyBridgeText(fsOf({ [join(REAL_GEMINI, 'GEMINI.md')]: 'MISMO-TEXTO', [PROJECT_CLAUDE]: 'MISMO-TEXTO' }), input) ?? '';

    expect(text).toContain(PROJECT_CLAUDE);
    expect(text).toContain(join(REAL_GEMINI, 'GEMINI.md'));
  });

  it('agyBridgeText_globalDeClaudeVacio_noLlevaNada', () => {
    expect(agyBridgeText(fsOf({ [USER_CLAUDE]: '  \n' }), input)).toBeNull();
  });
});

describe('claude con cuenta alternativa', () => {
  const ALT_DIR = join('C:', 'Users', 'u', '.claude-premium');
  const HOME = join('C:', 'Users', 'u');
  const claudeFs = (files: Readonly<Record<string, string>>): ImportFs => ({ ...fsOf(files), isFile: (path) => path in files });
  const input = { accountDir: ALT_DIR, claudeUserDir: CLAUDE_DIR, caseInsensitive: false, homeDir: HOME };

  describe('claudeGlobalSource', () => {
    it('claudeGlobalSource_cuentaPrincipal_nada', () => {
      expect(claudeGlobalSource(fsOf({ [USER_CLAUDE]: '# U' }), { ...input, accountDir: CLAUDE_DIR })).toBeNull();
    });

    it('claudeGlobalSource_principalEscritaConOtraBarraOMayusculas_sigueSiendoLaPrincipal', () => {
      const files = fsOf({ [USER_CLAUDE]: '# U' });

      expect(claudeGlobalSource(files, { ...input, accountDir: `${CLAUDE_DIR.replaceAll('\\', '/').toUpperCase()}/`, caseInsensitive: true })).toBeNull();
    });

    it('claudeGlobalSource_alternativaSinSuClaudeMd_devuelveElGlobal', () => {
      expect(claudeGlobalSource(fsOf({ [USER_CLAUDE]: '# U' }), input)).toEqual({ path: USER_CLAUDE, content: '# U' });
    });

    it('claudeGlobalSource_alternativaConSuPropioClaudeMd_devuelveElGlobalAdemas', () => {
      const files = fsOf({ [USER_CLAUDE]: '# U', [join(ALT_DIR, 'CLAUDE.md')]: '# propio' });

      expect(claudeGlobalSource(files, input)).toEqual({ path: USER_CLAUDE, content: '# U' });
    });

    it('claudeGlobalSource_sinGlobalOVacio_nada', () => {
      expect(claudeGlobalSource(fsOf({}), input)).toBeNull();
      expect(claudeGlobalSource(fsOf({ [USER_CLAUDE]: ' \n' }), input)).toBeNull();
    });

    it('claudeGlobalSource_carpetaDeCuentaVacia_lanzaConElValor', () => {
      expect(() => claudeGlobalSource(fsOf({}), { ...input, accountDir: ' ' })).toThrow('" "');
    });
  });

  describe('claudeGlobalInstructions', () => {
    it('claudeGlobalInstructions_principal_null', () => {
      expect(claudeGlobalInstructions(claudeFs({ [USER_CLAUDE]: '# U' }), { ...input, accountDir: CLAUDE_DIR })).toBeNull();
    });

    it('claudeGlobalInstructions_alternativa_llevaElContenidoYSuRuta', () => {
      const text = claudeGlobalInstructions(claudeFs({ [USER_CLAUDE]: '# Reglas globales' }), input);

      expect(text).toContain('# Reglas globales');
      expect(text).toContain(USER_CLAUDE);
      expect(text).toContain('Instrucciones globales del usuario');
    });

    it('claudeGlobalInstructions_conImports_añadeCadaFicheroImportadoConSuRuta', () => {
      const imported = join(HOME, 'shared', 'base.md');
      const files = { [USER_CLAUDE]: `# U\n@${imported.replaceAll('\\', '/')}\n`, [imported]: 'REGLA IMPORTADA' };

      const text = claudeGlobalInstructions(claudeFs(files), input) ?? '';

      expect(text).toContain('REGLA IMPORTADA');
      expect(text).toContain(`(importado desde ${USER_CLAUDE})`);
      expect(text.indexOf('# U')).toBeLessThan(text.indexOf('REGLA IMPORTADA'));
    });

    it('claudeGlobalInstructions_sinGlobal_null', () => {
      expect(claudeGlobalInstructions(claudeFs({}), input)).toBeNull();
    });

    it('claudeGlobalInstructions_textoMasLargoQueElTope_seRecortaYLoDice', () => {
      const text = claudeGlobalInstructions(claudeFs({ [USER_CLAUDE]: 'x'.repeat(MAX_CLAUDE_GLOBAL_CHARS * 2) }), input) ?? '';

      expect(text.length).toBeLessThan(MAX_CLAUDE_GLOBAL_CHARS + 500);
      expect(text).toContain('recortado');
    });
  });
});
