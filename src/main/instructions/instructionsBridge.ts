import { join } from 'node:path';
import { sameAccountDir } from '../capabilities/library/libraryState';
import { resolveImports, type ImportedFile, type ImportFs } from './claudeImports';

// Puente de instrucciones entre proveedores: si el proyecto solo tiene
// `CLAUDE.md` (y el usuario su `~/.claude/CLAUDE.md`), Mage se lo da a Codex como su AGENTS.md y a agy
// como su GEMINI.md en cada sesion, SIN escribir en el repo ni en la config real. Si el CLI ya tiene
// su propio fichero en ese ambito, manda el suyo y no se añade nada.
//
// Que lee cada CLI, MEDIDO (spike/codex-spike.mjs --instructions, codex-cli 0.144.4, y
// spike/agy-spike.mjs --instructions, agy 1.2.16, 2026-10-05):
//   - codex: `AGENTS.override.md`/`AGENTS.md` del proyecto (de la raiz del repo al cwd, uno por carpeta)
//     y del CODEX_HOME. NO lee CLAUDE.md, salvo con `-c project_doc_fallback_filenames=["CLAUDE.md"]`,
//     y entonces solo en la carpeta que no tenga AGENTS.md;
//   - agy: `GEMINI.md` Y `AGENTS.md` (los dos) del proyecto, y los globales `~/.gemini/{GEMINI,AGENTS}.md`
//     y `~/.gemini/config/{GEMINI,AGENTS}.md`; `~/.gemini` es la carpeta de cuenta de Mage (`--gemini-dir`). No lee CLAUDE.md. En 1.5.24
//     se re-midio que llegan el `~/.gemini/GEMINI.md` del perfil y el GEMINI.md de la carpeta de `--add-dir`.
// El mecanismo de cada adapter (fallback y `developerInstructions` en codex, carpeta con `--add-dir` en
// agy) esta en codexAdapter.ts y agyAdapter.ts; aqui solo se decide QUE se puentea.
//
// DELIBERADAMENTE CORTO, como instructionsService.ts: solo `<cwd>/CLAUDE.md`, sin subir por carpetas
// padre y sin resolver `@imports` (un `@AGENTS.md` llega como texto; con la convencion recomendada el
// AGENTS.md ya existe y no hay puente). Solo el global que se añade a Claude con una cuenta alternativa los
// resuelve (claudeImports.ts): ahi el CLI de la principal SI los resuelve y la conversacion debe recibir lo mismo.

export const CLAUDE_INSTRUCTIONS_FILE = 'CLAUDE.md';

export type BridgeTarget = 'AGENTS.md' | 'GEMINI.md';
export type BridgeScope = 'project' | 'user';

// Que cuenta como "el fichero propio" del CLI en cada ambito.
export interface BridgeSpec {
  readonly target: BridgeTarget;
  readonly projectOwnFiles: readonly string[]; // nombres dentro del cwd
  readonly userOwnPaths: readonly string[]; // rutas absolutas del global propio
}

export interface BridgeFs {
  readonly exists: (path: string) => boolean;
  readonly readFile: (path: string) => string;
}

export interface BridgeInput {
  readonly cwd: string;
  readonly claudeUserDir: string; // carpeta del CLAUDE.md global (la de la cuenta de Claude por defecto)
  readonly spec: BridgeSpec;
}

// Un CLAUDE.md candidato. Se puentea si existe, no esta vacio y el CLI no tiene el suyo (`ownFile`).
export interface BridgeCandidate {
  readonly scope: BridgeScope;
  readonly path: string;
  readonly content: string | null; // null = no existe
  readonly ownFile: string | null; // el fichero propio del CLI que lo hace innecesario
}

export interface BridgedFile {
  readonly scope: BridgeScope;
  readonly path: string;
  readonly content: string;
}

export function codexBridgeSpec(codexHome: string): BridgeSpec {
  const own = ['AGENTS.override.md', 'AGENTS.md'];
  return { target: 'AGENTS.md', projectOwnFiles: own, userOwnPaths: own.map((name) => join(codexHome, name)) };
}

export function agyBridgeSpec(profileDir: string): BridgeSpec {
  const own = ['GEMINI.md', 'AGENTS.md'];
  const roots = [join(profileDir, '.gemini'), join(profileDir, '.gemini', 'config')];
  return { target: 'GEMINI.md', projectOwnFiles: own, userOwnPaths: roots.flatMap((root) => own.map((name) => join(root, name))) };
}

// Los dos candidatos, siempre en el mismo orden (proyecto primero), como InstructionsService.
export function inspectBridge(fs: BridgeFs, input: BridgeInput): readonly BridgeCandidate[] {
  if (input.cwd.trim().length === 0) throw new Error(`Carpeta de trabajo vacia para el puente de instrucciones: ${JSON.stringify(input.cwd)}`);
  const projectOwn = input.spec.projectOwnFiles.map((name) => join(input.cwd, name));
  return [
    candidate(fs, 'project', join(input.cwd, CLAUDE_INSTRUCTIONS_FILE), projectOwn),
    candidate(fs, 'user', join(input.claudeUserDir, CLAUDE_INSTRUCTIONS_FILE), input.spec.userOwnPaths),
  ];
}

function candidate(fs: BridgeFs, scope: BridgeScope, path: string, ownPaths: readonly string[]): BridgeCandidate {
  // Sin `catch`: un fallo de lectura que no es "no existe" tiene que llegar al usuario.
  const content = fs.exists(path) ? fs.readFile(path) : null;
  return { scope, path, content, ownFile: ownPaths.find((own) => fs.exists(own)) ?? null };
}

export function bridgedFiles(candidates: readonly BridgeCandidate[]): readonly BridgedFile[] {
  const bridged: BridgedFile[] = [];
  for (const { scope, path, content, ownFile } of candidates) {
    if (content === null || content.trim().length === 0 || ownFile !== null) continue;
    bridged.push({ scope, path, content });
  }
  return bridged;
}

export function resolveBridge(fs: BridgeFs, input: BridgeInput): readonly BridgedFile[] {
  return bridgedFiles(inspectBridge(fs, input));
}

const SCOPE_TITLE: Readonly<Record<BridgeScope, string>> = {
  project: 'Instrucciones del proyecto',
  user: 'Instrucciones globales del usuario',
};

// Claude con una cuenta alternativa. El CLI lee el CLAUDE.md de SU carpeta de cuenta (CLAUDE_CONFIG_DIR), así que
// el global de la principal no le llega (medido en 2.1.333): Mage lo añade al `--append-system-prompt`, con sus
// `@imports` resueltos y sin escribir en ninguna carpeta de cuenta. En la principal no se añade: el CLI ya lo lee.
export interface ClaudeGlobalAccount {
  readonly accountDir: string; // la cuenta de la conversación
  readonly claudeUserDir: string; // la cuenta principal
  readonly caseInsensitive: boolean; // el sistema no distingue mayúsculas en las rutas
}

export interface ClaudeGlobalInput extends ClaudeGlobalAccount {
  readonly homeDir: string; // contra qué se resuelve `~/` en un import
}

export interface ClaudeGlobalSource {
  readonly path: string;
  readonly content: string;
}

// Tope del texto añadido. La línea de comandos de Windows admite ~32 000 caracteres y el resto de instrucciones
// de la conversación viajan en el mismo argumento; pasarse haría fallar el arranque de la sesión.
export const MAX_CLAUDE_GLOBAL_CHARS = 16_000;

// El CLAUDE.md global de la principal si esta conversación tiene que recibirlo; null = nada que añadir (es la
// principal, no existe o está vacío). Con o sin CLAUDE.md propio en la cuenta alternativa: se suma al suyo.
export function claudeGlobalSource(fs: BridgeFs, input: ClaudeGlobalAccount): ClaudeGlobalSource | null {
  if (input.accountDir.trim().length === 0) throw new Error(`Carpeta de cuenta vacia para las instrucciones globales de Claude: ${JSON.stringify(input.accountDir)}`);
  if (sameAccountDir(input.accountDir, input.claudeUserDir, input.caseInsensitive)) return null;
  const path = join(input.claudeUserDir, CLAUDE_INSTRUCTIONS_FILE);
  if (!fs.exists(path)) return null;
  const content = fs.readFile(path);
  return content.trim().length === 0 ? null : { path, content };
}

// Lo que se añade al prompt de sistema de Claude; null = nada.
export function claudeGlobalInstructions(fs: ImportFs, input: ClaudeGlobalInput): string | null {
  const source = claudeGlobalSource(fs, input);
  if (source === null) return null;
  const document = claudeGlobalDocument(source, resolveImports(fs, source, input.homeDir));
  if (document.length <= MAX_CLAUDE_GLOBAL_CHARS) return document;
  return `${document.slice(0, MAX_CLAUDE_GLOBAL_CHARS)}\n\n[Texto recortado por Mage: las instrucciones globales superan los ${MAX_CLAUDE_GLOBAL_CHARS} caracteres.]`;
}

function claudeGlobalDocument(source: ClaudeGlobalSource, imports: readonly ImportedFile[]): string {
  const header = '# Instrucciones globales del usuario\n\nMage te pasa las instrucciones globales (CLAUDE.md) de la cuenta principal del usuario, que esta conversación no lee porque usa otra cuenta. Aplícalas igual, además de las de la cuenta y las del proyecto.';
  const sections = [
    `## ${source.path}\n\n${source.content.trim()}`,
    ...imports.map((file) => `## ${file.path} (importado desde ${file.importedFrom})\n\n${file.content.trim()}`),
  ];
  return `${header}\n\n${sections.join('\n\n')}\n`;
}

// Texto que recibe el CLI (GEMINI.md de agy, `developerInstructions` de codex). Lo lee el modelo.
export function bridgeDocument(files: readonly BridgedFile[]): string {
  if (files.length === 0) throw new Error('bridgeDocument sin ficheros que puentear');
  const sections = files.map((file) => `## ${SCOPE_TITLE[file.scope]} (${file.path})\n\n${file.content.trim()}`);
  const header = '# Instrucciones de CLAUDE.md\n\nMage te pasa estas instrucciones, escritas para Claude Code, porque no hay un fichero de instrucciones propio. Aplícalas igual.';
  return `${header}\n\n${sections.join('\n\n')}\n`;
}
