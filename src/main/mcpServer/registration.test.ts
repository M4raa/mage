import { describe, expect, it } from 'vitest';
import { join } from 'node:path';
import { claudeAddArgs, codexAddArgs, MAGE_READ_ONLY_TOOLS, mageMcpLaunch, mageMcpServer, speaksMageMcp, withMageReadOnlyAllow, type MageMcpLaunch, type MageMcpLaunchInput } from './registration';
import { toAcpMcpServers, toClaudeMcpConfig, toCodexOverrides } from '../config/mcpProviderTranslate';

const BASE: MageMcpLaunchInput = {
  isPackaged: true,
  execPath: 'C:/Mage/Mage.exe',
  resourcesPath: 'C:/Mage/resources',
  appPath: 'C:/src/mage',
  appImage: undefined,
  userDataDir: 'C:/Users/u/AppData/Roaming/Mage',
};

describe('mageMcpLaunch', () => {
  it('mageMcpLaunch_appImage_usesAppImageCli', () => {
    const launch = mageMcpLaunch({ ...BASE, appImage: '/home/u/Mage.AppImage' });
    expect(launch).toEqual({ command: '/home/u/Mage.AppImage', args: ['--cli', 'mcp', '--user-data-dir', BASE.userDataDir], env: {} });
  });

  it('mageMcpLaunch_packaged_resourcesCliWithNodeMode', () => {
    const launch = mageMcpLaunch(BASE);
    expect(launch.command).toBe(BASE.execPath);
    expect(launch.args[0]).toBe(join(BASE.resourcesPath, 'cli', 'mageMcp.mjs'));
    expect(launch.env).toEqual({ ELECTRON_RUN_AS_NODE: '1' });
  });

  it('mageMcpLaunch_dev_scriptsCli', () => {
    const launch = mageMcpLaunch({ ...BASE, isPackaged: false });
    expect(launch.args[0]).toBe(join(BASE.appPath, 'scripts', 'mage-cli', 'mageMcp.mjs'));
  });

  it('mageMcpLaunch_alwaysUserDataDir', () => {
    for (const input of [BASE, { ...BASE, isPackaged: false }, { ...BASE, appImage: '/x.AppImage' }, { ...BASE, appImage: '' }]) {
      expect(mageMcpLaunch(input).args.slice(-3)).toEqual(['mcp', '--user-data-dir', BASE.userDataDir]);
    }
  });
});

describe('add args', () => {
  const launch: MageMcpLaunch = { command: 'node', args: ['cli.mjs', 'mcp'], env: { Z: '1', A: '2' } };

  it('claudeAddArgs_nameBeforeEnvFlags', () => {
    const args = claudeAddArgs(launch);
    expect(args).toEqual(['mcp', 'add', '--scope', 'user', '--transport', 'stdio', 'mage', '-e', 'A=2', '-e', 'Z=1', '--', 'node', 'cli.mjs', 'mcp']);
    expect(args.indexOf('mage')).toBeLessThan(args.indexOf('-e'));
  });

  it('codexAddArgs_envFlagsBeforeSeparator', () => {
    const args = codexAddArgs(launch);
    expect(args).toEqual(['mcp', 'add', 'mage', '--env', 'A=2', '--env', 'Z=1', '--', 'node', 'cli.mjs', 'mcp']);
  });

  it('addArgs_noEnv_noFlags', () => {
    const bare: MageMcpLaunch = { command: 'x', args: ['y'], env: {} };
    expect(claudeAddArgs(bare)).not.toContain('-e');
    expect(codexAddArgs(bare)).toEqual(['mcp', 'add', 'mage', '--', 'x', 'y']);
  });
});

describe('mageMcpServer', () => {
  const launch: MageMcpLaunch = { command: 'C:/Mage/Mage.exe', args: ['C:/Mage/resources/cli/mageMcp.mjs', 'mcp', '--user-data-dir', 'C:/perfil'], env: { ELECTRON_RUN_AS_NODE: '1' } };

  it('mageMcpServer_credencial_vaEnElEnvDelServidor', () => {
    const server = mageMcpServer(launch, 'cred-123');

    expect(server).toMatchObject({ name: 'mage', transport: 'stdio', command: launch.command, args: launch.args, env: { ELECTRON_RUN_AS_NODE: '1', MAGE_MCP_CALLER: 'cred-123' } });
  });

  // El fichero es de la cuenta y la credencial de cada sesion: va como referencia, que el adapter llena.
  it('mageMcpServer_claude_elFicheroNoLlevaLaCredencial', () => {
    const translated = toClaudeMcpConfig([mageMcpServer(launch, 'cred-123')]);

    expect(JSON.stringify(translated.config)).not.toContain('cred-123');
    expect(JSON.stringify(translated.config)).toContain('${MAGE_MCP_CALLER}');
  });

  it('mageMcpServer_codex_laCredencialSoloEnElEntorno', () => {
    const overrides = toCodexOverrides([mageMcpServer(launch, 'cred-123')]);

    expect(overrides.args.join(' ')).not.toContain('cred-123');
    expect(overrides.args).toContain('mcp_servers.mage.env_vars=["ELECTRON_RUN_AS_NODE","MAGE_MCP_CALLER"]');
    expect(overrides.env).toMatchObject({ MAGE_MCP_CALLER: 'cred-123' });
  });

  it('mageMcpServer_agy_laCredencialSoloEnElEnvDelMensaje', () => {
    const translated = toAcpMcpServers([mageMcpServer(launch, 'cred-123')]);

    expect(translated.servers).toEqual([{ name: 'mage', command: launch.command, args: launch.args, env: [{ name: 'ELECTRON_RUN_AS_NODE', value: '1' }, { name: 'MAGE_MCP_CALLER', value: 'cred-123' }] }]);
  });

  it('mageMcpServer_credencialVacia_lanza', () => {
    expect(() => mageMcpServer(launch, ' ')).toThrow(/vacia/);
  });
});

describe('speaksMageMcp', () => {
  it.each(['claude', 'codex', 'agy'])('speaksMageMcp_proveedorConCli_true_%s', (provider) => {
    expect(speaksMageMcp(provider)).toBe(true);
  });

  it.each(['custom:ollama', '', 'gemini'])('speaksMageMcp_otro_false_%s', (provider) => {
    expect(speaksMageMcp(provider)).toBe(false);
  });
});

describe('withMageReadOnlyAllow', () => {
  it('withMageReadOnlyAllow_sinFragmento_incluyeAutorreanudarSinPermiso', () => {
    const allow = (withMageReadOnlyAllow(null).permissions as { allow: string[] }).allow;

    expect(allow).toContain('mcp__mage__mage_set_resume_on_reset');
    expect(allow).not.toContain('mcp__mage__mage_create_session');
  });

  it('withMageReadOnlyAllow_sinFragmento_soloLasDeSoloLectura', () => {
    const fragment = withMageReadOnlyAllow(null);

    expect(fragment).toEqual({ permissions: { allow: MAGE_READ_ONLY_TOOLS.map((tool) => `mcp__mage__${tool}`) } });
  });

  it('withMageReadOnlyAllow_conReglasYHooks_lasConservaSinDuplicar', () => {
    const fragment = withMageReadOnlyAllow({ hooks: { Stop: [] }, permissions: { allow: ['Bash(ls)', 'mcp__mage__mage_get_status'], deny: ['Read(.env)'] } });

    expect(fragment.hooks).toEqual({ Stop: [] });
    expect((fragment.permissions as { deny: string[] }).deny).toEqual(['Read(.env)']);
    const allow = (fragment.permissions as { allow: string[] }).allow;
    expect(allow[0]).toBe('Bash(ls)');
    expect(allow.filter((rule) => rule === 'mcp__mage__mage_get_status')).toHaveLength(1);
    expect(allow).not.toContain('mcp__mage__mage_create_session');
  });
});
