import { existsSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';
import { firstExistingPath } from './agentBinaryResolver';
import { testOnlyEnv } from './testOnlyEnv';

export interface ResolverDeps {
  readonly platform: NodeJS.Platform;
  readonly homedir: string;
  readonly fileExists: (path: string) => boolean;
  readonly binOverride?: string | undefined; // p.ej. MAGE_CLAUDE_BIN
}

// Candidatos por SO (relativos a HOME). Solo binarios spawneables directamente: los shims .cmd exigirian
// shell:true y quedan fuera (el PATH los cubre).
const WINDOWS_CANDIDATES = [
  ['.local', 'bin', 'claude.exe'], // instalador nativo de Claude Code
  ['.claude', 'local', 'claude.exe'], // instalacion local (npm) dentro de ~/.claude
];
const POSIX_ABSOLUTE_CANDIDATES = ['/opt/homebrew/bin/claude', '/usr/local/bin/claude'];
const POSIX_HOME_CANDIDATES = [
  ['.local', 'bin', 'claude'], // instalador nativo de Claude Code
  ['.claude', 'local', 'claude'], // instalacion local (npm) dentro de ~/.claude
];

// Localiza el binario `claude`: override -> candidatos por SO -> 'claude' en el PATH (ultimo recurso). Nunca vacia.
export function resolveClaudeBinary(deps: ResolverDeps): string {
  if (deps.binOverride && deps.binOverride.length > 0) return deps.binOverride;

  const homeCandidates = deps.platform === 'win32' ? WINDOWS_CANDIDATES : POSIX_HOME_CANDIDATES;
  const posixAbsolute = deps.platform === 'win32' ? [] : POSIX_ABSOLUTE_CANDIDATES;
  const candidates = [...homeCandidates.map((parts) => join(deps.homedir, ...parts)), ...posixAbsolute];
  const found = firstExistingPath(candidates, deps.fileExists);
  if (found !== null) return found;

  // Fallback: confiar en el PATH. En Windows un shim .cmd exigiria shell:true; el .exe directo no.
  return deps.platform === 'win32' ? 'claude.exe' : 'claude';
}

// El entorno real; MAGE_CLAUDE_BIN solo sin empaquetar (`testOnlyEnv`).
export function claudeResolverDeps(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): ResolverDeps {
  return {
    platform: platform(),
    homedir: homedir(),
    fileExists: existsSync,
    binOverride: testOnlyEnv(isPackaged, env.MAGE_CLAUDE_BIN),
  };
}
