import { dirname, isAbsolute, resolve } from 'node:path';
import type { BridgeFs } from './instructionsBridge';

// Los `@imports` de un CLAUDE.md, resueltos como los resuelve el CLI. MEDIDO (spike/claude-instructions-spike.mjs,
// claude 2.1.333): se importan `@ruta` relativas a la carpeta del importador, absolutas y `~/…`, también en
// cadena; no se importa lo que está en código en línea ni en un bloque de código, ni una arroba pegada a una
// palabra (`correo@x.md`); un `@fichero` que no existe se queda como texto.

export interface ImportFs extends BridgeFs {
  // Solo ficheros: una carpeta con el nombre de un token (`@src`) no es un import.
  readonly isFile: (path: string) => boolean;
}

export interface ImportedFile {
  readonly path: string;
  readonly content: string;
  readonly importedFrom: string; // el fichero que lo importa
}

// El CLI documenta cinco saltos como máximo (no medido); un ciclo se corta antes, porque cada fichero se lee una vez.
export const MAX_IMPORT_DEPTH = 5;

const FENCED_CODE = /```[\s\S]*?(?:```|$)/g;
const INLINE_CODE = /`[^`\n]*`/g;
const IMPORT_TOKEN = /(?:^|\s)@(\S+)/g;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}'"]+$/;
const HOME_PREFIX = /^~[\\/]/;

// Los ficheros importados, directos y en cadena, en orden de aparición (primero en profundidad). Un fichero que
// existe y no se puede leer lanza: no se disfraza de «no hay import».
export function resolveImports(fs: ImportFs, root: { readonly path: string; readonly content: string }, homeDir: string): readonly ImportedFile[] {
  const visited = new Set<string>([resolve(root.path)]);
  const found: ImportedFile[] = [];
  collectImports({ fs, homeDir, visited, found }, root, 1);
  return found;
}

interface CollectContext {
  readonly fs: ImportFs;
  readonly homeDir: string;
  readonly visited: Set<string>;
  readonly found: ImportedFile[];
}

function collectImports(ctx: CollectContext, file: { readonly path: string; readonly content: string }, depth: number): void {
  if (depth > MAX_IMPORT_DEPTH) return;
  for (const target of importTargets(file, ctx.homeDir)) {
    if (ctx.visited.has(target) || !ctx.fs.isFile(target)) continue;
    ctx.visited.add(target);
    const imported = { path: target, content: ctx.fs.readFile(target) };
    ctx.found.push({ ...imported, importedFrom: file.path });
    collectImports(ctx, imported, depth + 1);
  }
}

function importTargets(file: { readonly path: string; readonly content: string }, homeDir: string): readonly string[] {
  const prose = file.content.replace(FENCED_CODE, ' ').replace(INLINE_CODE, ' ');
  const targets: string[] = [];
  for (const match of prose.matchAll(IMPORT_TOKEN)) {
    const token = (match[1] ?? '').replace(TRAILING_PUNCTUATION, '');
    if (token.length > 0) targets.push(targetPath(token, dirname(file.path), homeDir));
  }
  return targets;
}

function targetPath(token: string, importerDir: string, homeDir: string): string {
  if (HOME_PREFIX.test(token)) return resolve(homeDir, token.slice(2));
  return isAbsolute(token) ? resolve(token) : resolve(importerDir, token);
}
