import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { toAgyPermissionRules } from '@shared/agyRules';
import { agyProfileLaunch, agyProfileSettings, writeAgyProfileSettings } from './agyProfile';

describe('agyProfileLaunch', () => {
  const input = { profileDir: join('/datos', 'agy-accounts', 'personal'), home: join('/casa', 'real'), fileToken: true };

  it('agyProfileLaunch_acp_carpetaDeCuentaPorBanderaYCasaReal', () => {
    const launch = agyProfileLaunch('acp', input);

    expect(launch.args).toEqual(['--gemini-dir', join('/datos', 'agy-accounts', 'personal', '.gemini')]);
    expect(launch.env.USERPROFILE).toBeUndefined();
    expect(launch.env.HOME).toBeUndefined();
  });

  it('agyProfileLaunch_otroSubcomando_sinBanderaYElPerfilComoCasa', () => {
    const launch = agyProfileLaunch('other', input);

    expect(launch.args).toEqual([]);
    expect(launch.env).toMatchObject({ USERPROFILE: input.profileDir, HOME: input.home });
  });

  it.each(['acp', 'other'] as const)('agyProfileLaunch_conTokenEnFichero_loForzaSinFingirSsh_%s', (subcommand) => {
    const launch = agyProfileLaunch(subcommand, input);

    expect(launch.env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBe('1');
    expect(launch.env.SSH_CONNECTION).toBeUndefined();
  });

  it.each(['acp', 'other'] as const)('agyProfileLaunch_sinTokenEnFichero_noLoForza_%s', (subcommand) => {
    expect(agyProfileLaunch(subcommand, { ...input, fileToken: false }).env.AGY_CLI_FORCE_FILE_TOKEN_STORAGE).toBeUndefined();
  });

  // Una ruta relativa en `--gemini-dir` cae, sin avisar, a la carpeta real del usuario (medido).
  it.each(['', '   ', join('agy-accounts', 'personal')])('agyProfileLaunch_perfilVacioORelativo_lanza_%j', (profileDir) => {
    expect(() => agyProfileLaunch('acp', { ...input, profileDir })).toThrow(JSON.stringify(profileDir));
  });
});

describe('agyProfileSettings', () => {
  const base = { profileDir: '/perfil' };
  const essentials = [`read_file(${join('/perfil', '.gemini', 'antigravity-cli', 'mcp')})`];

  it('agyProfileSettings_cuentaPorClave_modoClaveYLasReglasImprescindibles', () => {
    expect(agyProfileSettings({ ...base, mode: 'api-key' })).toEqual({ modelProvider: 'gemini', permissions: { allow: essentials, deny: [] } });
  });

  // Sin `modelProvider` agy usa su login de suscripcion (medido en un perfil aislado).
  it('agyProfileSettings_suscripcion_sinModelProvider', () => {
    expect(agyProfileSettings({ ...base, mode: 'subscription' })).toEqual({ permissions: { allow: essentials, deny: [] } });
  });

  // Por ACP decide el modo de la pestaña: una regla `write_file(<cwd>)` haria que agy escribiera sin preguntar.
  it.each(['api-key', 'subscription'] as const)('agyProfileSettings_anyMode_hasNoWriteFileRuleForCwd_%s', (mode) => {
    const settings = agyProfileSettings({ ...base, mode, extra: { allow: ['command(git status)'], deny: [] } });

    expect(JSON.stringify(settings)).not.toContain('write_file');
  });

  it('agyProfileSettings_conReglasDelUsuario_seSumanDetrasDeLasImprescindibles', () => {
    const settings = agyProfileSettings({ ...base, mode: 'subscription', extra: { allow: ['command(git status)'], deny: ['command(rm -rf build)'] } });

    expect(settings.permissions).toEqual({ allow: [...essentials, 'command(git status)'], deny: ['command(rm -rf build)'] });
  });

  // Las reglas MCP del dialogo llegan tal cual (`mcp(<srv>/<tool>)`), los comandos envueltos.
  it('agyProfileSettings_conReglasMcp_lasEscribeTalCual', () => {
    const extra = toAgyPermissionRules({ allow: ['git status', 'mcp(magespike/*)'], deny: ['mcp(magespike/mage_echo)'] });

    const settings = agyProfileSettings({ ...base, mode: 'subscription', extra });

    expect(settings.permissions).toEqual({ allow: [...essentials, 'command(git status)', 'mcp(magespike/*)'], deny: ['mcp(magespike/mage_echo)'] });
  });

  it.each(['', '  '])('agyProfileSettings_perfilVacio_lanza_%#', (profileDir) => {
    expect(() => agyProfileSettings({ mode: 'subscription', profileDir })).toThrow(/Perfil de agy vacio/);
  });
});

describe('writeAgyProfileSettings', () => {
  it('writeAgyProfileSettings_siempre_escribeElSettingsDelCliDentroDelPerfil', () => {
    const written = new Map<string, string>();

    const path = writeAgyProfileSettings({ mkdir: () => undefined, writeFile: (p, text) => written.set(p, text) }, join('/perfil'), { modelProvider: 'gemini' });

    expect(path).toBe(join('/perfil', '.gemini', 'antigravity-cli', 'settings.json'));
    expect(JSON.parse(written.get(path) ?? '')).toEqual({ modelProvider: 'gemini' });
  });
});
