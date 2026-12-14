import { existsSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { posix, win32 } from 'node:path';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { ClaudeCliSource } from '@shared/ipc';
import { isExecutableFile, pathMatches } from './commandOnPath';
import { testOnlyEnv } from './testOnlyEnv';

export interface ResolverDeps {
  readonly platform: NodeJS.Platform;
  readonly homedir: string;
  readonly fileExists: (path: string) => boolean;
  readonly binOverride?: string | undefined; // p.ej. MAGE_CLAUDE_BIN
  readonly arch: string; // process.arch: elige el paquete nativo de npm
  readonly appData?: string | undefined; // %APPDATA% (Windows): prefijo global de npm por defecto
  // Rutas del PATH donde está `<bin>`, en orden; una carpeta del PATH que ya no existe no cuenta.
  readonly pathMatches: (bin: string) => readonly string[];
}

export interface ClaudeBinary {
  readonly path: string;
  readonly source: ClaudeCliSource;
}

interface Candidate {
  readonly parts: readonly string[];
  readonly source: ClaudeCliSource;
}

// Candidatos bajo HOME. Solo binarios que se lanzan sin shell: un shim `.cmd` exigiría `shell:true`.
const WINDOWS_HOME_CANDIDATES: readonly Candidate[] = [
  { parts: ['.local', 'bin', 'claude.exe'], source: 'native' }, // instalador oficial
  { parts: ['.claude', 'local', 'claude.exe'], source: 'npm' }, // instalación local con npm dentro de ~/.claude
];
const POSIX_HOME_CANDIDATES: readonly Candidate[] = [
  { parts: ['.local', 'bin', 'claude'], source: 'native' },
  { parts: ['.claude', 'local', 'claude'], source: 'npm' },
];
const POSIX_ABSOLUTE_CANDIDATES = ['/opt/homebrew/bin/claude', '/usr/local/bin/claude'];

// npm global en Windows (medido con @anthropic-ai/claude-code 2.1.128): el prefijo solo tiene los shims `claude`,
// `claude.cmd` y `claude.ps1`; el binario nativo vive en el paquete de plataforma, anidado en el paquete o a su lado,
// y el postinstall lo copia sobre `bin/claude.exe` del paquete (un relleno si falta el de plataforma).
const NPM_PACKAGE_PARTS = ['node_modules', '@anthropic-ai', 'claude-code'];
const NPM_SCOPE_PARTS = ['node_modules', '@anthropic-ai'];
const NPM_GLOBAL_DIR = 'npm';
const NPM_SHIM = 'claude.cmd';

// Copia interna de Claude Desktop: `Claude-Data\claude_<id>\claude-code\<versión>\<hash>\claude.exe`. Cambia de carpeta
// con cada actualización de Desktop, así que nunca se usa.
const CLAUDE_DESKTOP_BUNDLE = /(^|\/)claude-data\/claude_[^/]+\/claude-code\//i;

export function isClaudeDesktopBundled(path: string): boolean {
  return CLAUDE_DESKTOP_BUNDLE.test(path.replace(/\\/g, '/'));
}

export function claudeCommandName(osPlatform: NodeJS.Platform): string {
  return osPlatform === 'win32' ? 'claude.exe' : 'claude';
}

// El binario con el que lanzar Claude Code y de dónde sale, o null si no está. Orden: override → instalador oficial y
// candidatos bajo HOME → npm global (Windows) → PATH sin la copia de Claude Desktop. Siempre un ejecutable, nunca un shim.
export function findClaudeBinary(deps: ResolverDeps): ClaudeBinary | null {
  // Un override que no existe es «no está»: no se cae a otro binario a espaldas de quien lo puso.
  if (deps.binOverride !== undefined && deps.binOverride.length > 0) {
    return deps.fileExists(deps.binOverride) ? { path: deps.binOverride, source: 'override' } : null;
  }
  return firstExisting(installCandidates(deps), deps.fileExists) ?? fromPath(deps);
}

// La ruta, o un Error que dice que falta Claude Code.
export function resolveClaudeBinary(deps: ResolverDeps): string {
  const found = findClaudeBinary(deps);
  if (found !== null) return found.path;
  throw new UserFacingError(localized('errors.os.claudeNotFound'));
}

function installCandidates(deps: ResolverDeps): readonly ClaudeBinary[] {
  if (deps.platform === 'win32') {
    return [...WINDOWS_HOME_CANDIDATES.map((c) => ({ path: win32.join(deps.homedir, ...c.parts), source: c.source })), ...npmCandidates(deps)];
  }
  const home = POSIX_HOME_CANDIDATES.map((c) => ({ path: posix.join(deps.homedir, ...c.parts), source: c.source }));
  return [...home, ...POSIX_ABSOLUTE_CANDIDATES.map((path) => ({ path, source: 'path' as const }))];
}

// Prefijos de npm: el global por defecto y la carpeta de cada `claude.cmd` del PATH (prefijo propio, nvm).
function npmCandidates(deps: ResolverDeps): readonly ClaudeBinary[] {
  const prefixes = new Set<string>();
  if (deps.appData !== undefined && deps.appData.length > 0) prefixes.add(win32.join(deps.appData, NPM_GLOBAL_DIR));
  for (const shim of deps.pathMatches(NPM_SHIM)) prefixes.add(win32.dirname(shim));
  const platformPackage = `claude-code-win32-${deps.arch}`;
  return [...prefixes].flatMap((prefix) => {
    const pkg = win32.join(prefix, ...NPM_PACKAGE_PARTS);
    return [
      win32.join(pkg, ...NPM_SCOPE_PARTS, platformPackage, 'claude.exe'),
      win32.join(prefix, ...NPM_SCOPE_PARTS, platformPackage, 'claude.exe'),
      win32.join(pkg, 'bin', 'claude.exe'),
    ].map((path) => ({ path, source: 'npm' as const }));
  });
}

function fromPath(deps: ResolverDeps): ClaudeBinary | null {
  const found = deps.pathMatches(claudeCommandName(deps.platform)).find((path) => !isClaudeDesktopBundled(path));
  return found === undefined ? null : { path: found, source: 'path' };
}

function firstExisting(candidates: readonly ClaudeBinary[], fileExists: (path: string) => boolean): ClaudeBinary | null {
  return candidates.find((candidate) => fileExists(candidate.path)) ?? null;
}

// El entorno real; MAGE_CLAUDE_BIN solo sin empaquetar (`testOnlyEnv`). `env` es `process.env` tal cual: en Windows
// sus claves no distinguen mayúsculas (`Path`).
export function claudeResolverDeps(isPackaged: boolean, env: NodeJS.ProcessEnv = process.env): ResolverDeps {
  return {
    platform: platform(),
    homedir: homedir(),
    fileExists: existsSync,
    binOverride: testOnlyEnv(isPackaged, env.MAGE_CLAUDE_BIN),
    arch: process.arch,
    appData: env.APPDATA,
    pathMatches: (bin) => pathMatches(bin, { env, isExecutableFile }),
  };
}
