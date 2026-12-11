// Comandos de los gestores NATIVOS de los CLI: los de plugins de Claude (Ajustes › Plugins). Mage no edita nunca
// `.claude.json` ni `config.toml`: llama a estos comandos. Además, cómo se lanza un servidor MCP de `npx` en Windows.
//
// `plugin install|uninstall|enable|disable <p>@<m> --scope user` MEDIDOS de punta a punta con Claude Code 2.1.319 en un config dir desechable (`spike/plugin-cli-spike.mjs`): instalar y desinstalar escriben en `plugins/` (`installed_plugins.json`), que comparten todas las cuentas (`SHARED_FOLDERS` de `accountService.ts`); activar y desactivar escriben `enabledPlugins` en el `settings.json` de LA cuenta (desactivar deja `false`). Un error sale con código distinto de 0.
import type { CapabilityEngine, NativeInstall } from './capabilityPackage';
import type { PluginAction } from '@shared/capabilities';

// Un comando de un CLI concreto. Los argumentos son EXACTAMENTE los medidos (ver la cabecera).
export interface NativeCommand {
  readonly engine: CapabilityEngine;
  readonly args: readonly string[];
}

export function configDirEnvVar(engine: CapabilityEngine): 'CLAUDE_CONFIG_DIR' | 'CODEX_HOME' {
  return engine === 'claude' ? 'CLAUDE_CONFIG_DIR' : 'CODEX_HOME';
}

const USER_SCOPE = ['--scope', 'user'] as const;

// `claude plugin install|uninstall|enable|disable <nombre>@<marketplace> --scope user` (medido de punta a punta con
// 2.1.319: `spike/plugin-cli-spike.mjs`). Sin `-y`: un plugin que se instala ejecutando un comando declarado por su
// marketplace FALLA y el error se enseña (Mage no acepta comandos ajenos en nombre del usuario).
const PLUGIN_VERBS = { install: 'install', uninstall: 'uninstall', enable: 'enable', disable: 'disable' } as const satisfies Record<PluginAction, string>;

export function pluginActionCommand(action: PluginAction, selector: string): NativeCommand {
  return { engine: 'claude', args: ['plugin', PLUGIN_VERBS[action], selector, ...USER_SCOPE] };
}

// En Windows `npx` es un `npx.cmd`, y ni Claude ni Codex lanzan un .cmd por su nombre a secas: el servidor se
// envuelve en `cmd /c`. Solo para los comandos de esta lista; el resto se lanza tal cual en cualquier sistema.
const WINDOWS_CMD_SHIMS: ReadonlySet<string> = new Set(['npx']);

export function withPlatformLauncher(native: NativeInstall, platform: NodeJS.Platform): NativeInstall {
  if (native.type !== 'mcpStdio' || platform !== 'win32' || !WINDOWS_CMD_SHIMS.has(native.command)) return native;
  return { ...native, command: 'cmd', args: ['/c', native.command, ...native.args] };
}
