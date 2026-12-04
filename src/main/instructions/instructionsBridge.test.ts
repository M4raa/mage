import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import {
  agyBridgeSpec,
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
const agy = { cwd: CWD, claudeUserDir: CLAUDE_DIR, spec: agyBridgeSpec(PROFILE) };

describe('resolveBridge', () => {
  it('resolveBridge_soloClaudeMdEnProyectoYGlobal_puenteaLosDos', () => {
    const files = resolveBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [USER_CLAUDE]: '# U' }), codex);

    expect(files).toEqual([
      { scope: 'project', path: PROJECT_CLAUDE, content: '# P' },
      { scope: 'user', path: USER_CLAUDE, content: '# U' },
    ]);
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

  it.each([join('.gemini', 'GEMINI.md'), join('.gemini', 'config', 'AGENTS.md')])('resolveBridge_agyConSuGlobal%s_noRecibeElGlobal', (own) => {
    const files = resolveBridge(fsOf({ [USER_CLAUDE]: '# U', [join(PROFILE, own)]: '# G' }), agy);

    expect(files).toEqual([]);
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

    const [project] = inspectBridge(fsOf({ [PROJECT_CLAUDE]: '# P', [own]: '# A' }), codex);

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
