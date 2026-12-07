import { describe, expect, it } from 'vitest';
import { join, resolve } from 'node:path';
import { InstructionsService, type InstructionsDeps } from './instructionsService';

const CWD = resolve('fixture-project');
const ACCOUNT = resolve('fixture-user', '.claude');
const PROJECT_FILE = join(CWD, 'CLAUDE.md');
const USER_FILE = join(ACCOUNT, 'CLAUDE.md');

function service(files: Readonly<Record<string, string>>, overrides: Partial<InstructionsDeps> = {}): InstructionsService {
  return new InstructionsService({
    exists: (path) => path in files,
    readFile: (path) => files[path] ?? '',
    ...overrides,
  });
}

describe('InstructionsService.read', () => {
  it('read_ambosFicherosPresentes_devuelveLosDos', () => {
    const result = service({ [PROJECT_FILE]: '# Proyecto', [USER_FILE]: '# Usuario' }).read({ cwd: CWD, accountDir: ACCOUNT });

    expect(result).toEqual([
      { scope: 'user', path: USER_FILE, content: '# Usuario' },
      { scope: 'project', path: PROJECT_FILE, content: '# Proyecto' },
    ]);
  });

  it('read_soloProyecto_usuarioEsNull', () => {
    const result = service({ [PROJECT_FILE]: '# Proyecto' }).read({ cwd: CWD, accountDir: ACCOUNT });

    expect(result[0]?.content).toBeNull();
    expect(result[1]?.content).toBe('# Proyecto');
  });

  it('read_ninguno_ambosNull', () => {
    // Que no haya CLAUDE.md NO es un error: la mayoria de los proyectos no lo tienen.
    const result = service({}).read({ cwd: CWD, accountDir: ACCOUNT });

    expect(result.map((f) => f.content)).toEqual([null, null]);
  });

  it('read_ficheroVacio_contentEsCadenaVacia', () => {
    // Vacio ≠ ausente: la misma distincion que ya paga el compare-and-swap de la config compartida.
    const result = service({ [PROJECT_FILE]: '' }).read({ cwd: CWD, accountDir: ACCOUNT });

    expect(result[1]?.content).toBe('');
  });

  it('read_errorDeLecturaNoEsEnoent_lanza', () => {
    // Prohibido `catch { return null }`: un fallo de permisos disfrazado de "no hay fichero" es peor
    // que un error visible.
    const roto = service(
      { [PROJECT_FILE]: 'x' },
      {
        readFile: () => {
          throw new Error('EACCES: permission denied');
        },
      },
    );

    expect(() => roto.read({ cwd: CWD, accountDir: ACCOUNT })).toThrow(/EACCES/);
  });

  // El orden en que el CLI los carga (medido en 2.1.333, spike/claude-instructions-order-spike.mjs): el de la carpeta
  // de cuenta antes que el del proyecto.
  it('read_siempreDevuelveUsuarioAntesQueProyecto', () => {
    const result = service({ [USER_FILE]: '# Usuario' }).read({ cwd: CWD, accountDir: ACCOUNT });

    expect(result.map((f) => f.scope)).toEqual(['user', 'project']);
  });
});

describe('InstructionsService.read con una cuenta alternativa de Claude', () => {
  const ALT = resolve('fixture-user', '.claude-premium');
  const ALT_FILE = join(ALT, 'CLAUDE.md');
  const global = (files: Readonly<Record<string, string>>): InstructionsService => service(files, { claudeUserDir: ACCOUNT, caseInsensitivePaths: false });

  // El global de la principal va en el `--append-system-prompt`, es decir, en el prompt de sistema: el CLI lo pone antes
  // que los CLAUDE.md, que van en los mensajes (medido en 2.1.333).
  it('read_alternativaConSuPropioClaudeMd_enseñaElGlobalDeLaPrincipalPrimero', () => {
    const result = global({ [USER_FILE]: '# Global', [ALT_FILE]: '# Propio' }).read({ cwd: CWD, accountDir: ALT, provider: 'claude' });

    expect(result).toEqual([
      { scope: 'global', path: USER_FILE, content: '# Global' },
      { scope: 'user', path: ALT_FILE, content: '# Propio' },
      { scope: 'project', path: PROJECT_FILE, content: null },
    ]);
  });

  it('read_alternativaSinSuClaudeMd_tambienAñadeElGlobal', () => {
    const result = global({ [USER_FILE]: '# Global' }).read({ cwd: CWD, accountDir: ALT, provider: 'claude' });

    expect(result.map((file) => file.scope)).toEqual(['global', 'user', 'project']);
  });

  it('read_cuentaPrincipal_noRepiteElGlobal', () => {
    const result = global({ [USER_FILE]: '# Global' }).read({ cwd: CWD, accountDir: ACCOUNT, provider: 'claude' });

    expect(result.map((file) => file.scope)).toEqual(['user', 'project']);
  });

  it('read_alternativaSinGlobalEnLaPrincipal_noAñadeNada', () => {
    const result = global({ [ALT_FILE]: '# Propio' }).read({ cwd: CWD, accountDir: ALT, provider: 'claude' });

    expect(result.map((file) => file.scope)).toEqual(['user', 'project']);
  });

  it('read_alternativaSinProveedor_secuentaComoClaude', () => {
    const result = global({ [USER_FILE]: '# Global' }).read({ cwd: CWD, accountDir: ALT });

    expect(result.map((file) => file.scope)).toEqual(['global', 'user', 'project']);
  });

  it('read_alternativaDeOtroProveedor_noAñadeElGlobalDeClaude', () => {
    const result = global({ [USER_FILE]: '# Global' }).read({ cwd: CWD, accountDir: ALT, provider: 'custom:ollama' });

    expect(result.map((file) => file.scope)).toEqual(['user', 'project']);
  });
});

describe('InstructionsService.read con puente (grupo H)', () => {
  const OWN_PROJECT = join(CWD, 'AGENTS.md');
  const spec = { target: 'AGENTS.md', projectOwnFiles: ['AGENTS.md'], userOwnPaths: [resolve('fixture-user', '.codex', 'AGENTS.md')] } as const;
  const bridged = (files: Readonly<Record<string, string>>): InstructionsService =>
    service(files, { bridgeSpecFor: (provider) => (provider === 'codex' ? spec : null), claudeUserDir: ACCOUNT });

  it('read_codexSoloConClaudeMd_marcaElPuenteComoAgentsMd', () => {
    const result = bridged({ [PROJECT_FILE]: '# Proyecto' }).read({ cwd: CWD, accountDir: 'C:\\x', provider: 'codex' });

    expect(result[1]).toEqual({ scope: 'project', path: PROJECT_FILE, content: '# Proyecto', bridge: { target: 'AGENTS.md', ownFile: null } });
    expect(result[0]?.path).toBe(USER_FILE);
  });

  it('read_codexConPuente_enseñaElGlobalAntesQueElProyecto', () => {
    const result = bridged({ [PROJECT_FILE]: '# Proyecto', [USER_FILE]: '# Global' }).read({ cwd: CWD, accountDir: 'C:\\x', provider: 'codex' });

    expect(result.map((file) => file.scope)).toEqual(['user', 'project']);
  });

  it('read_codexConSuAgentsMd_diceCualEsElSuyo', () => {
    const result = bridged({ [PROJECT_FILE]: '# Proyecto', [OWN_PROJECT]: '# A' }).read({ cwd: CWD, accountDir: 'C:\\x', provider: 'codex' });

    expect(result[1]?.bridge).toEqual({ target: 'AGENTS.md', ownFile: OWN_PROJECT });
  });

  it('read_claude_sinCampoBridge', () => {
    const result = bridged({ [PROJECT_FILE]: '# Proyecto' }).read({ cwd: CWD, accountDir: ACCOUNT, provider: 'claude' });

    expect(result[1]).toEqual({ scope: 'project', path: PROJECT_FILE, content: '# Proyecto' });
  });
});
