// ¿Es una ruta de fichero lo que el modelo escribió como código en línea? Puro y sin tocar el disco: se decide por la
// forma, para no pedir a main una comprobación por cada fragmento de código de un hilo largo. Lo que no existe lo trata
// el visor de Ficheros como cualquier otro fichero que falta.

export interface CodeSpanPath {
  readonly path: string;
  readonly line: number | null;
}

const WHITESPACE = /\s/;
const HAS_SEPARATOR = /[/\\]/;
// Con al menos una letra: un número (`1.5`, `0.1.3`) no es un fichero.
const ENDS_WITH_EXTENSION = /\.(?=[A-Za-z0-9]{0,7}[A-Za-z])([A-Za-z0-9]{1,8})$/;
// Sin carpeta, una palabra con punto solo es un fichero si su extensión es de las que se reconocen a la primera. Fuera a
// propósito las que también son nombres de miembro (`log`, `env`, `map`, `set`, `get`, `then`, `call`, `apply`, `bind`,
// `data`, `config`): `console.log` o `window.mage` no son ficheros. Con carpeta vale cualquier extensión.
const BARE_FILE_EXTENSIONS: ReadonlySet<string> = new Set(
  (
    'md mdx markdown txt rst json jsonc json5 yaml yml toml ini cfg conf xml csv tsv html htm css scss sass less ' +
    'js mjs cjs jsx ts mts cts tsx vue svelte py pyi rb go rs java kt kts swift c h cc cpp cxx hpp hh cs fs fsx vb php ' +
    'sh bash zsh ps1 psm1 bat cmd sql al gradle properties lock dockerfile makefile tf hcl proto graphql gql ' +
    'pdf png jpg jpeg gif svg webp ico xlsx xlsm docx pptx zip gz tar'
  ).split(' '),
);
// `ruta:12` o `ruta:12:5`. La unidad de Windows (`C:`) no casa: le sigue una barra, no un número.
const LINE_SUFFIX = /:(\d+)(?::\d+)?$/;

function splitLine(text: string): CodeSpanPath {
  const match = LINE_SUFFIX.exec(text);
  if (match === null) return { path: text, line: null };
  return { path: text.slice(0, match.index), line: Number(match[1]) };
}

function hasKnownBareExtension(name: string): boolean {
  const extension = ENDS_WITH_EXTENSION.exec(name)?.[1];
  return extension !== undefined && BARE_FILE_EXTENSIONS.has(extension.toLowerCase());
}

// null si no tiene forma de ruta: con espacios (un comando como `pnpm test`), con `://` (una URL), una opción (`-v`) o
// una palabra suelta. Con carpeta (`/` o `\`) cuenta como ruta; sin carpeta, solo con una extensión de BARE_FILE_EXTENSIONS.
// Se aceptan falsos positivos como `Node.js` o `Vue.js` (extensión `js` sin carpeta); un fichero oculto sin carpeta
// (`.gitignore`, `.env`) no es pulsable y con carpeta (`./.env`) sí.
export function codeSpanPath(text: string): CodeSpanPath | null {
  if (text.length === 0 || WHITESPACE.test(text) || text.includes('://') || text.startsWith('-')) return null;
  const { path, line } = splitLine(text);
  if (path.length === 0) return null;
  if (!HAS_SEPARATOR.test(path) && !hasKnownBareExtension(path)) return null;
  return { path, line };
}
