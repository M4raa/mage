import { describe, expect, it } from 'vitest';
import type { CapabilityEngine, NativeInstall } from './capabilityPackage';
import { pluginActionCommand, withPlatformLauncher } from './nativeCommands';

const mcp: NativeInstall = { type: 'mcpStdio', name: 'demo', command: 'node', args: ['server.js', '--flag'] };
const plugin: NativeInstall = { type: 'plugin', name: 'tool', marketplace: { name: 'mk', source: 'owner/repo' } };
const ENGINES: readonly CapabilityEngine[] = ['claude', 'codex'];

describe('withPlatformLauncher', () => {
  const npxServer: NativeInstall = {
    type: 'mcpStdio',
    name: 'web-search',
    command: 'npx',
    args: ['-y', 'web-search-mcp@1.0.0'],
  };

  it('withPlatformLauncher_npxOnWindows_wrapsInCmd', () => {
    // Arrange / Act
    const result = withPlatformLauncher(npxServer, 'win32');
    // Assert
    expect(result).toEqual({ ...npxServer, command: 'cmd', args: ['/c', 'npx', '-y', 'web-search-mcp@1.0.0'] });
  });

  it('withPlatformLauncher_npxOnLinux_unchanged', () => {
    // Arrange / Act / Assert
    expect(withPlatformLauncher(npxServer, 'linux')).toBe(npxServer);
  });

  it('withPlatformLauncher_otherCommandOnWindows_unchanged', () => {
    // Arrange / Act / Assert
    expect(withPlatformLauncher(mcp, 'win32')).toBe(mcp);
  });

  it('withPlatformLauncher_plugin_unchanged', () => {
    // Arrange / Act / Assert
    expect(withPlatformLauncher(plugin, 'win32')).toBe(plugin);
  });
});

describe('pluginActionCommand', () => {
  it.each(['install', 'uninstall', 'enable', 'disable'] as const)('pluginActionCommand_cadaAccion_verboYAmbitoUser (%s)', (action) => {
    // Arrange / Act
    const command = pluginActionCommand(action, 'p@m');

    // Assert
    expect(command).toEqual({ engine: 'claude', args: ['plugin', action, 'p@m', '--scope', 'user'] });
  });
});
