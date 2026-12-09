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
const ENDS_WITH_EXTENSION = /\.(?=[A-Za-z0-9]{0,7}[A-Za-z])[A-Za-z0-9]{1,8}$/;
// `ruta:12` o `ruta:12:5`. La unidad de Windows (`C:`) no casa: le sigue una barra, no un número.
const LINE_SUFFIX = /:(\d+)(?::\d+)?$/;

function splitLine(text: string): CodeSpanPath {
  const match = LINE_SUFFIX.exec(text);
  if (match === null) return { path: text, line: null };
  return { path: text.slice(0, match.index), line: Number(match[1]) };
}

// null si no tiene forma de ruta: con espacios (un comando como `pnpm test`), con `://` (una URL), una opción (`-v`) o
// sin separador ni extensión (una palabra suelta).
export function codeSpanPath(text: string): CodeSpanPath | null {
  if (text.length === 0 || WHITESPACE.test(text) || text.includes('://') || text.startsWith('-')) return null;
  const { path, line } = splitLine(text);
  if (path.length === 0) return null;
  if (!HAS_SEPARATOR.test(path) && !ENDS_WITH_EXTENSION.test(path)) return null;
  return { path, line };
}
