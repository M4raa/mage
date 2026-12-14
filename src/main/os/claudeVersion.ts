import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { scrubAgentEnv } from './agentEnv';

// Version del CLI para el User-Agent del endpoint de uso si no se puede resolver la real
// (el endpoint exige un User-Agent "claude-code/<version>" o responde 429).
export const DEFAULT_CLI_VERSION = '2.1.205';

// Dir de config de la cuenta principal (mismo valor que AccountService.MAIN_DIR_NAME, duplicado para no acoplar este modulo).
const MAIN_CONFIG_DIR_NAME = '.claude';

// Version semver del stdout de `claude --version` (p.ej. "2.1.205 (Claude Code)"), o null.
export function parseClaudeVersion(stdout: string): string | null {
  if (typeof stdout !== 'string') return null;
  // major.minor.patch con posible sufijo (p.ej. "-beta.1" o "[1m]").
  const match = stdout.match(/\d+\.\d+\.\d+(?:[-.\w[\]]*)?/);
  return match ? match[0] : null;
}

let resolved: { readonly version: string | null } | null = null;

// Version real del CLI, resuelta una vez y cacheada (`claude --version` sincrono); null si no responde.
// `binary` da la ruta del CLI (main: con la guarda de `app.isPackaged`).
export function findClaudeVersion(binary: () => string): string | null {
  if (resolved === null) resolved = { version: tryResolve(binary) };
  return resolved.version;
}

// Olvida la versión cacheada: tras instalar o reinstalar Claude Code con Mage abierto («Volver a comprobar»).
export function resetClaudeVersionCache(): void {
  resolved = null;
}

// La misma, o DEFAULT_CLI_VERSION si no se pudo resolver. No lanza: el User-Agent debe existir siempre.
export function resolveClaudeVersion(binary: () => string): string {
  return findClaudeVersion(binary) ?? DEFAULT_CLI_VERSION;
}

// User-Agent completo para el endpoint de uso.
export function claudeUserAgent(binary: () => string): string {
  return `claude-code/${resolveClaudeVersion(binary)}`;
}

// Env con el que se lanza `claude --version`: pasa por `scrubAgentEnv` y fija el config dir de la cuenta
// principal (el CLAUDE_CONFIG_DIR heredado puede apuntar a cualquier cuenta).
export function buildVersionEnv(baseEnv: NodeJS.ProcessEnv, homeDir: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...scrubAgentEnv(baseEnv), CLAUDE_CONFIG_DIR: join(homeDir, MAIN_CONFIG_DIR_NAME) };
  return env;
}

function tryResolve(binary: () => string): string | null {
  try {
    const stdout = execFileSync(binary(), ['--version'], {
      encoding: 'utf8',
      timeout: 5000,
      env: buildVersionEnv(process.env, homedir()),
    });
    return parseClaudeVersion(stdout);
  } catch {
    // Best-effort: si el binario no responde, usamos la version por defecto (no bloquea el arranque).
    return null;
  }
}
