import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// Protege una regla que hasta ahora solo estaba escrita: NADA de lo que importa `panelRegistry.ts`
// (ni, transitivamente, lo que importan esos ficheros) puede importar `keybindings/resolver.ts` ni
// `keybindings/actionCatalog.ts`.
//
// Por qué: `actionCatalog.ts` importa `PANEL_REGISTRY` de `panelRegistry.ts` para generar los atajos de
// «abrir panel X». Si algún panel (o algo que importe) llegase a `resolver.ts` —que importa el catálogo— o
// al propio catálogo, el ciclo dejaría `PANEL_REGISTRY` sin definir a mitad de evaluar su módulo.
//
// El recorrido lee los ficheros y resuelve los especificadores igual que el `tsconfig.web.json` del
// renderer (rutas relativas + alias `paths`); lo que no es un `.ts`/`.tsx` del repo (paquetes, css,
// imágenes) no se recorre. Solo cuentan los imports que existen en ejecución: los `import type` se borran.

const REPO_ROOT = process.cwd();
const REGISTRY_FILE = join(REPO_ROOT, 'src/renderer/src/workbench/panels/panelRegistry.ts');
const FORBIDDEN_FILES = ['src/renderer/src/workbench/keybindings/resolver.ts', 'src/renderer/src/workbench/keybindings/actionCatalog.ts'];
const SOURCE_EXTENSIONS = ['.ts', '.tsx'];
// Un fichero conocido que `panelRegistry.ts` importa de forma directa: sirve de testigo de que el recorrido funciona.
const KNOWN_DIRECT_IMPORT = 'src/renderer/src/workbench/components/ChatSidebar.tsx';
// Un fichero que solo se alcanza de forma transitiva (lo importa un panel, no el registro).
const KNOWN_TRANSITIVE_IMPORT = 'src/renderer/src/workbench/workbenchStore.ts';

// Los `paths` de tsconfig.web.json (única fuente de los alias del renderer), como [prefijo, carpeta].
function loadPathAliases(): readonly (readonly [string, string])[] {
  const configPath = join(REPO_ROOT, 'tsconfig.web.json');
  const { config, error } = ts.readConfigFile(configPath, ts.sys.readFile);
  if (error !== undefined) throw new Error(`No se pudo leer ${configPath}: ${ts.flattenDiagnosticMessageText(error.messageText, '\n')}`);
  const paths = (config as { compilerOptions: { paths: Record<string, string[]> } }).compilerOptions.paths;
  return Object.entries(paths).map(([pattern, targets]) => {
    const [target] = targets;
    if (target === undefined) throw new Error(`El alias ${pattern} de ${configPath} no tiene destino`);
    return [pattern.replace(/\*$/, ''), join(REPO_ROOT, target.replace(/\*$/, ''))] as const;
  });
}

const PATH_ALIASES = loadPathAliases();

// Ruta base (sin extensión resuelta) de un especificador del repo, o null si es un paquete externo.
function toBasePath(specifier: string, importer: string): string | null {
  if (specifier.startsWith('.')) return resolve(dirname(importer), specifier);
  const alias = PATH_ALIASES.find(([prefix]) => specifier.startsWith(prefix));
  return alias === undefined ? null : join(alias[1], specifier.slice(alias[0].length));
}

// Primer `.ts`/`.tsx` que existe para esa ruta base (fichero o `index` de carpeta), o null.
function findSourceFile(basePath: string): string | null {
  const candidates = SOURCE_EXTENSIONS.flatMap((ext) => [basePath + ext, join(basePath, 'index' + ext)]);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

// Especificadores que SOBREVIVEN a la compilación: `import … from`, `export … from` e `import()` dinámicos.
// `import type` / `export type` se borran (`verbatimModuleSyntax`), no entran en el orden de evaluación de
// los módulos y por tanto no pueden cerrar el ciclo que la regla evita.
function readRuntimeSpecifiers(file: string): readonly string[] {
  const sourceFile = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest);
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    const isTypeOnly = (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly === true) || (ts.isExportDeclaration(node) && node.isTypeOnly);
    if (isTypeOnly) return;
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined && ts.isStringLiteral(node.moduleSpecifier)) {
      specifiers.push(node.moduleSpecifier.text);
    }
    const [dynamicArgument] = ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword ? node.arguments : [];
    if (dynamicArgument !== undefined && ts.isStringLiteralLike(dynamicArgument)) specifiers.push(dynamicArgument.text);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return specifiers;
}

// Ficheros del repo que importa `file` en ejecución.
function readRepoImports(file: string): readonly string[] {
  const specifiers = readRuntimeSpecifiers(file);
  const found: string[] = [];
  for (const specifier of specifiers) {
    const basePath = toBasePath(specifier, file);
    if (basePath === null) continue;
    const target = findSourceFile(basePath);
    if (target !== null) found.push(target);
    else if (!/\.[a-z0-9]+(\?.*)?$/i.test(specifier) || /\.(ts|tsx|js|jsx|mjs)$/.test(specifier)) {
      throw new Error(`No se resolvió «${specifier}», importado desde ${relative(REPO_ROOT, file)}`);
    }
  }
  return found;
}

const toRepoPath = (file: string): string => relative(REPO_ROOT, file).split(sep).join('/');

// Clausura transitiva de imports desde `entry`: fichero (ruta relativa a la raíz, con «/») → quién lo importó
// la primera vez (null en la raíz). Con visitados el coste es lineal en ficheros; los padres dan el camino.
function importClosure(entry: string): ReadonlyMap<string, string | null> {
  const importedBy = new Map<string, string | null>([[toRepoPath(entry), null]]);
  const pending = [entry];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    for (const target of readRepoImports(file)) {
      const targetPath = toRepoPath(target);
      if (importedBy.has(targetPath)) continue;
      importedBy.set(targetPath, toRepoPath(file));
      pending.push(target);
    }
  }
  return importedBy;
}

// «registro → … → fichero»: el camino por el que la clausura llegó a `file`.
function importChain(importedBy: ReadonlyMap<string, string | null>, file: string): string {
  const chain: string[] = [];
  for (let current: string | null | undefined = file; current != null; current = importedBy.get(current)) chain.unshift(current);
  return chain.join(' → ');
}

describe('panelRegistry: clausura de imports', () => {
  const closure = importClosure(REGISTRY_FILE);

  it('panelRegistry_clausuraDeImports_noIncluyeResolverNiActionCatalog', () => {
    const chains = FORBIDDEN_FILES.filter((file) => closure.has(file)).map((file) => importChain(closure, file));

    expect(chains).toEqual([]);
  });

  it('panelRegistry_clausuraDeImports_incluyeLosFicherosQueSeSabeImportados', () => {
    expect(closure.has(KNOWN_DIRECT_IMPORT)).toBe(true);
    expect(closure.has(KNOWN_TRANSITIVE_IMPORT)).toBe(true);
    expect(closure.has('src/renderer/src/workbench/panels/panelRegistry.ts')).toBe(true);
  });
});
