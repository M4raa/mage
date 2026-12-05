import { join } from 'node:path';
import { sameAccountDir } from '../capabilities/library/libraryState';
import { resolveImports, type ImportedFile, type ImportFs } from './claudeImports';

// Puente de instrucciones entre proveedores: si el proyecto solo tiene
// `CLAUDE.md` (y el usuario su `~/.claude/CLAUDE.md`), Mage se lo da a Codex como su AGENTS.md y a agy
// como su GEMINI.md en cada sesion, SIN escribir en el repo ni en la config real. Si el CLI ya tiene
// su propio fichero en ese ambito, manda el suyo y no se añade nada. Salvo el global de agy: el CLAUDE.md global llega
// ADEMAS de su GEMINI.md global (una sola vez si dicen lo mismo), porque las instrucciones globales del usuario se aplican todas.
//
// Que lee cada CLI, MEDIDO (spike/codex-spike.mjs --instructions, codex-cli 0.144.4, y
// spike/agy-spike.mjs --instructions, agy 1.2.16, 2026-10-05):
//   - codex: `AGENTS.override.md`/`AGENTS.md` del proyecto (de la raiz del repo al cwd, uno por carpeta)
//     y del CODEX_HOME. NO lee CLAUDE.md, salvo con `-c project_doc_fallback_filenames=["CLAUDE.md"]`,
//     y entonces solo en la carpeta que no tenga AGENTS.md;
//   - agy: `GEMINI.md` Y `AGENTS.md` (los dos) del proyecto, y los globales `~/.gemini/{GEMINI,AGENTS}.md`
//     y `~/.gemini/config/{GEMINI,AGENTS}.md`; con `--gemini-dir` ese `~/.gemini` es la carpeta de cuenta de Mage, y los de
//     la casa real del usuario los lleva el puente (`agyHomeInstructions`) junto con el CLAUDE.md. No lee CLAUDE.md. En 1.5.24
//     se re-midio que llegan el `~/.gemini/GEMINI.md` del perfil y el GEMINI.md de la carpeta de `--add-dir`, y en 1.5.25 que
//     `session/new.additionalDirectories` lo carga igual.
// El mecanismo de cada adapter (fallback y `developerInstructions` en codex, `session/new.additionalDirectories` en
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

const AGY_OWN_FILES = ['GEMINI.md', 'AGENTS.md'] as const;

// Los ficheros de instrucciones globales de agy bajo una casa (`<casa>/.gemini` y `<casa>/.gemini/config`), en el orden en que agy los lee.
function agyGlobalPaths(home: string): readonly string[] {
  const roots = [join(home, '.gemini'), join(home, '.gemini', 'config')];
  return roots.flatMap((root) => AGY_OWN_FILES.map((name) => join(root, name)));
}

// Los globales del usuario se aplican todos: un `GEMINI.md`/`AGENTS.md` global de agy (el de su carpeta de cuenta, que agy lee
// solo, o el de la casa real, que lleva `agyHomeInstructions`) NO desplaza al `CLAUDE.md` global, que llega además. Solo los del
// proyecto son «el fichero propio»: si el proyecto ya tiene el suyo, su `CLAUDE.md` no se puentea.
export function agyBridgeSpec(): BridgeSpec {
  return { target: 'GEMINI.md', projectOwnFiles: AGY_OWN_FILES, userOwnPaths: [] };
}

// Los GEMINI.md y AGENTS.md globales que agy leería en la casa REAL del usuario. Con `--gemini-dir` agy lee los de la
// carpeta de cuenta y estos ya no le llegan solos: el puente se los pasa. Sin ninguno, nada.
export function agyHomeInstructions(fs: BridgeFs, realHome: string): readonly BridgedFile[] {
  if (realHome.trim().length === 0) throw new Error(`Casa del usuario vacia para las instrucciones globales de agy: ${JSON.stringify(realHome)}`);
  // Sin `catch`: un fallo de lectura que no es "no existe" tiene que llegar al usuario.
  const read = agyGlobalPaths(realHome).filter((path) => fs.exists(path)).map((path) => ({ scope: 'user' as const, path, content: fs.readFile(path) }));
  return read.filter((file) => file.content.trim().length > 0);
}

export function agyHomeDocument(files: readonly BridgedFile[]): string {
  if (files.length === 0) throw new Error('agyHomeDocument sin ficheros que pasar');
  const sections = files.map((file) => `## ${file.path}\n\n${file.content.trim()}`);
  const header = '# Instrucciones globales de agy del usuario\n\nMage te pasa los ficheros de instrucciones globales del usuario (los de su carpeta `.gemini`), que esta conversación no lee porque usa una carpeta de cuenta propia. Aplícalos igual.';
  return `${header}\n\n${sections.join('\n\n')}\n`;
}

export interface AgyBridgeInput {
  readonly cwd: string;
  readonly claudeUserDir: string;
  readonly realHome: string;
}

// El GEMINI.md de una sesion de agy, o null si no hay nada que darle. Solo lo del USUARIO (agy lo aplica como reglas suyas,
// con la misma prioridad que las suyas propias): las instrucciones de Mage para el proyecto van aparte, en el `append` del
// prompt de sistema (agyAdapter), para no competir con ellas ni llegar dos veces.
// En el orden en que agy los aplica, el último gana: el global de agy del usuario y luego los CLAUDE.md puenteados (el global
// del usuario además del de agy, no en su lugar, y antes que el del proyecto).
export function agyBridgeText(fs: BridgeFs, input: AgyBridgeInput): string | null {
  const homeFiles = agyHomeInstructions(fs, input.realHome);
  const claudeFiles = withoutRepeatedGlobals(resolveBridge(fs, { cwd: input.cwd, claudeUserDir: input.claudeUserDir, spec: agyBridgeSpec() }), homeFiles);
  const parts = [
    homeFiles.length === 0 ? '' : agyHomeDocument(homeFiles),
    claudeFiles.length === 0 ? '' : bridgeDocument(claudeFiles),
  ].filter((part) => part.length > 0);
  return parts.length === 0 ? null : parts.join('\n\n');
}

// Un CLAUDE.md global con el mismo texto que un global de agy (sin contar espacios ni saltos de los extremos) no se repite:
// el agente lo recibe una sola vez, con el fichero propio de agy. Solo se comparan los globales; el del proyecto va siempre.
function withoutRepeatedGlobals(files: readonly BridgedFile[], agyGlobals: readonly BridgedFile[]): readonly BridgedFile[] {
  const agyTexts = new Set(agyGlobals.map((file) => file.content.trim()));
  return files.filter((file) => file.scope !== 'user' || !agyTexts.has(file.content.trim()));
}

// Los dos candidatos, siempre en el mismo orden: el global primero y el del proyecto después. El CLI aplica lo último ante
// un conflicto, y en uno entre una instrucción global y otra del proyecto debe ganar la del proyecto (más específica),
// como en Claude. Es el orden del documento que recibe el agente y el que enseña el Inspector.
export function inspectBridge(fs: BridgeFs, input: BridgeInput): readonly BridgeCandidate[] {
  if (input.cwd.trim().length === 0) throw new Error(`Carpeta de trabajo vacia para el puente de instrucciones: ${JSON.stringify(input.cwd)}`);
  const projectOwn = input.spec.projectOwnFiles.map((name) => join(input.cwd, name));
  return [
    candidate(fs, 'user', join(input.claudeUserDir, CLAUDE_INSTRUCTIONS_FILE), input.spec.userOwnPaths),
    candidate(fs, 'project', join(input.cwd, CLAUDE_INSTRUCTIONS_FILE), projectOwn),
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
