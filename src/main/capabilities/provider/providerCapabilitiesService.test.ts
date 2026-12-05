import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { PluginProvider } from '@shared/providerCapabilities';
import { ProviderCapabilitiesService, type ProviderCapabilitiesDeps } from './providerCapabilitiesService';

const CODEX_HOME = join('C:', 'cuentas', 'codex-a');
const AGY_PROFILE = join('C:', 'datos', 'agy-accounts', 'personal');

function service(over: Partial<ProviderCapabilitiesDeps> = {}) {
  const runCli = vi.fn<ProviderCapabilitiesDeps['runCli']>(async () => '[]');
  const deps: ProviderCapabilitiesDeps = {
    accountHome: (provider, accountDir) => (accountDir === 'a' ? (provider === 'codex' ? CODEX_HOME : AGY_PROFILE) : null),
    runCli,
    readFile: () => null,
    listDirs: () => [],
    ...over,
  };
  return { service: new ProviderCapabilitiesService(deps), runCli };
}

describe('ProviderCapabilitiesService.skills', () => {
  const SKILL_MD = '---\nname: mi-skill\ndescription: Hace algo\n---\n';

  it('skills_codex_leeLasSkillsDeLaCarpetaSkillsDelHomeDeLaCuenta', () => {
    const skillsDir = join(CODEX_HOME, 'skills');
    const listDirs = vi.fn((dir: string): readonly string[] => (dir === skillsDir ? ['mi-skill'] : []));
    const readFile = vi.fn((path: string): string | null => (path === join(skillsDir, 'mi-skill', 'SKILL.md') ? SKILL_MD : null));
    const { service: s, runCli } = service({ listDirs, readFile });

    const skills = s.skills({ provider: 'codex', accountDir: 'a' });

    expect(skills).toEqual([{ name: 'mi-skill', folder: 'mi-skill', description: 'Hace algo', system: false }]);
    expect(runCli).not.toHaveBeenCalled();
  });

  it('skills_cuentaSinCarpetaDeSkills_devuelveVacio', () => {
    const { service: s } = service();

    expect(s.skills({ provider: 'codex', accountDir: 'a' })).toEqual([]);
  });

  it('skills_cuentaDesconocida_lanzaConLaCuenta', () => {
    const { service: s } = service();

    expect(() => s.skills({ provider: 'codex', accountDir: 'otra' })).toThrow('"otra"');
  });

  it('skills_agy_lanzaConElProveedorPorqueMageNoListaSusSkills', () => {
    const { service: s } = service();

    expect(() => s.skills({ provider: 'agy', accountDir: 'a' })).toThrow('agy');
  });
});

describe('ProviderCapabilitiesService.plugins', () => {
  it('plugins_agy_lanzaPluginListJsonConElPerfilDeLaCuenta', async () => {
    const runCli = vi.fn<ProviderCapabilitiesDeps['runCli']>(async () => '[{"name":"p","enabled":true,"version":"1.0.0","source":"claude-code","skills":["a"]}]');
    const { service: s } = service({ runCli });

    const plugins = await s.plugins({ provider: 'agy', accountDir: 'a' });

    expect(plugins.map((plugin) => plugin.name)).toEqual(['p']);
    expect(plugins[0]?.components).toEqual([{ kind: 'skills', names: ['a'] }]);
    expect(runCli).toHaveBeenCalledExactlyOnceWith('agy', AGY_PROFILE, ['plugin', 'list', '--json']);
  });

  it('plugins_codex_lanzaPluginListJsonConElHomeDeLaCuentaYLeeLosInstalados', async () => {
    const runCli = vi.fn<ProviderCapabilitiesDeps['runCli']>(async () => '{"installed":[{"name":"documents","pluginId":"documents@m","enabled":true}],"available":[]}');
    const { service: s } = service({ runCli });

    const plugins = await s.plugins({ provider: 'codex', accountDir: 'a' });

    expect(plugins.map((plugin) => plugin.id)).toEqual(['documents@m']);
    expect(runCli).toHaveBeenCalledExactlyOnceWith('codex', CODEX_HOME, ['plugin', 'list', '--json']);
  });

  it.each(['codex', 'agy'] as const)('plugins_cuentaDesconocida_%s_lanzaConLaCuentaYNoLanzaElCli', async (provider: PluginProvider) => {
    const { service: s, runCli } = service();

    await expect(s.plugins({ provider, accountDir: 'otra' })).rejects.toThrow('"otra"');
    expect(runCli).not.toHaveBeenCalled();
  });

  it('plugins_elCliFalla_propagaElErrorSinConvertirloEnVacio', async () => {
    const { service: s } = service({ runCli: vi.fn(async () => Promise.reject(new Error('agy se cayó'))) });

    await expect(s.plugins({ provider: 'agy', accountDir: 'a' })).rejects.toThrow('agy se cayó');
  });

  it('plugins_salidaQueNoEsLaEsperada_lanza', async () => {
    const { service: s } = service({ runCli: vi.fn(async () => 'Error: nope') });

    await expect(s.plugins({ provider: 'codex', accountDir: 'a' })).rejects.toThrow('Error: nope');
  });
});

describe('ProviderCapabilitiesService.hooks', () => {
  const HOOKS = '{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"npm test"}]}]}}';

  it('hooks_agy_leeElHooksJsonDeLaConfigDelPerfil', () => {
    const readFile = vi.fn((_path: string): string | null => HOOKS);
    const { service: s } = service({ readFile });

    const view = s.hooks({ provider: 'agy', accountDir: 'a' });

    const expectedPath = join(AGY_PROFILE, '.gemini', 'config', 'hooks.json');
    expect(readFile).toHaveBeenCalledExactlyOnceWith(expectedPath);
    expect(view.file?.path).toBe(expectedPath);
    expect(view.file?.hooks.map((hook) => hook.command)).toEqual(['npm test']);
  });

  it('hooks_codex_leeElHooksJsonDelHomeDeLaCuenta', () => {
    const readFile = vi.fn((_path: string): string | null => HOOKS);
    const { service: s } = service({ readFile });

    const view = s.hooks({ provider: 'codex', accountDir: 'a' });

    expect(readFile).toHaveBeenCalledExactlyOnceWith(join(CODEX_HOME, 'hooks.json'));
    expect(view.file?.hooks).toHaveLength(1);
  });

  it('hooks_ficheroInexistente_noHayFichero', () => {
    const { service: s } = service();

    expect(s.hooks({ provider: 'agy', accountDir: 'a' })).toEqual({ file: null });
  });

  it('hooks_ficheroQueNoEsJson_enseñaElMotivoEnVezDeCallar', () => {
    const { service: s } = service({ readFile: () => 'esto no es json' });

    const view = s.hooks({ provider: 'codex', accountDir: 'a' });

    expect(view.file?.hooks).toEqual([]);
    expect(view.file?.error).toContain('esto no es json');
  });

  it('hooks_cuentaDesconocida_lanzaConLaCuenta', () => {
    const { service: s } = service();

    expect(() => s.hooks({ provider: 'agy', accountDir: 'otra' })).toThrow('"otra"');
  });

  it('hooks_fallaLaLecturaQueNoEsInexistente_propagaElError', () => {
    const { service: s } = service({
      readFile: () => {
        throw new Error('EACCES');
      },
    });

    expect(() => s.hooks({ provider: 'agy', accountDir: 'a' })).toThrow('EACCES');
  });
});
