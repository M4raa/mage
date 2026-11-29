// Edicion "rica" del prompt (M3): continuacion de listas e indentado. Logica PURA sobre un estado de
// texto plano (valor + seleccion), sin tocar el DOM: el PromptBar la cablea en onKeyDown y aplica el
// resultado al textarea controlado. Testeable de forma aislada (patron de toolView/contextView/…).

// Estado de un textarea reducido a lo que necesita la edicion: el texto y el rango de seleccion.
export interface TextState {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

// Unidad de indentado: 2 espacios (sin magic numbers dispersos).
export const INDENT_UNIT = '  ';

// Regex de item de lista (sobre la linea completa). Desordenada: indentacion + bullet (-,*,+) +
// espacios + contenido. Ordenada: indentacion + numero + delimitador (. o )) + espacios + contenido.
const UNORDERED_ITEM = /^(\s*)([-*+])(\s+)(.*)$/;
const ORDERED_ITEM = /^(\s*)(\d+)([.)])(\s+)(.*)$/;

// Continua una lista al pulsar Shift+Enter. Devuelve el nuevo estado, o null si la linea del cursor no
// es un item de lista (el caller deja el salto de linea por defecto). Reglas:
//  - item con contenido -> inserta "\n" + indentacion + marcador siguiente (bullet igual; ordinal +1).
//  - item vacio (solo el marcador) y cursor al final de la linea -> elimina el marcador (sale de la lista).
export function continueListOnNewline(state: TextState): TextState | null {
  const { value, selectionStart, selectionEnd } = state;
  const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
  const lineEndRaw = value.indexOf('\n', selectionStart);
  const lineEnd = lineEndRaw === -1 ? value.length : lineEndRaw;
  const line = value.slice(lineStart, lineEnd);

  const parsed = parseListItem(line);
  if (parsed === null) return null;

  const caretAtLineEnd = selectionStart === selectionEnd && selectionStart === lineEnd;
  if (parsed.content.length === 0) {
    // Item vacio + Enter al final -> salir de la lista (borrar el marcador, dejar la linea vacia).
    if (!caretAtLineEnd) return null;
    return { value: value.slice(0, lineStart) + value.slice(lineEnd), selectionStart: lineStart, selectionEnd: lineStart };
  }

  // Item con contenido -> nueva linea con el marcador siguiente, reemplazando la seleccion.
  const insertion = `\n${parsed.indent}${parsed.nextMarker}`;
  const caret = selectionStart + insertion.length;
  const inserted = value.slice(0, selectionStart) + insertion + value.slice(selectionEnd);
  return { value: renumberAfterInsert(inserted, caret, parsed), selectionStart: caret, selectionEnd: caret };
}

// Si el item nuevo es ordenado, renumera los siguientes de su lista; en una lista con vineta no toca nada.
// El cursor esta en la linea del item nuevo, asi que sus siguientes empiezan en la linea de despues.
function renumberAfterInsert(value: string, caret: number, parsed: ParsedListItem): string {
  if (parsed.nextNumber === null) return value;
  const newLineIndex = value.slice(0, caret).split('\n').length - 1;
  return renumberFollowingItems(value, newLineIndex + 1, parsed.indent, parsed.nextNumber);
}

// Renumera los items ordenados que siguen a uno recien insertado, a partir de la linea `fromLineIndex`
// (base 0). Entran en la secuencia las lineas contiguas con EXACTAMENTE la indentacion `indent` que casan
// ORDERED_ITEM; las mas indentadas (sublistas) se saltan sin tocarlas; cualquier otra linea corta la
// secuencia. `startNumber` es el numero del item anterior: el primero renumerado toma startNumber + 1, y asi
// sucesivamente, conservando delimitador y espaciado de cada linea.
export function renumberFollowingItems(value: string, fromLineIndex: number, indent: string, startNumber: number): string {
  const lines = value.split('\n');
  let current = startNumber;
  for (let index = fromLineIndex; index < lines.length; index += 1) {
    const line = lines[index] ?? '';
    const item = ORDERED_ITEM.exec(line);
    if (item !== null && item[1] === indent) {
      current += 1;
      lines[index] = `${indent}${current}${item[3]}${item[4]}${item[5]}`;
      continue;
    }
    if (!isDeeperIndented(line, indent)) break;
  }
  return lines.join('\n');
}

// Una linea con contenido y mas indentacion que `indent` (parte de una sublista): no corta la secuencia.
function isDeeperIndented(line: string, indent: string): boolean {
  const leading = /^\s*/.exec(line)?.[0] ?? '';
  return line.trim().length > 0 && leading.length > indent.length;
}

// Longitud de la indentacion y del marcador CON su espaciado («  3. » → 2 y 3), o null si la linea no es un
// item o su espaciado no es EXACTAMENTE un espacio («1.  texto» o «-<tab>texto»: ahi el Retroceso normal borra
// un caracter, no el marcador entero).
function listMarkerSpan(line: string): { readonly indent: number; readonly marker: number } | null {
  const unordered = UNORDERED_ITEM.exec(line);
  if (unordered !== null) return singleSpaceSpan(unordered[1], `${unordered[2]}`, unordered[3]);
  const ordered = ORDERED_ITEM.exec(line);
  if (ordered !== null) return singleSpaceSpan(ordered[1], `${ordered[2]}${ordered[3]}`, ordered[4]);
  return null;
}

function singleSpaceSpan(indent: string | undefined, marker: string, spacing: string | undefined): { readonly indent: number; readonly marker: number } | null {
  if (spacing !== ' ') return null;
  return { indent: (indent ?? '').length, marker: marker.length + spacing.length };
}

// Retroceso justo detras del marcador de una lista («2. », «- »): borra el marcador entero (y su espaciado) de
// una vez, conservando la indentacion. Null si no aplica: seleccion no colapsada, linea que no es un item o
// cursor que no esta EXACTAMENTE al final del marcador (el caller deja el Retroceso normal).
export function removeListMarker(state: TextState): TextState | null {
  const { value, selectionStart, selectionEnd } = state;
  if (selectionStart !== selectionEnd) return null;
  const lineStart = value.lastIndexOf('\n', selectionStart - 1) + 1;
  const lineEndRaw = value.indexOf('\n', selectionStart);
  const span = listMarkerSpan(value.slice(lineStart, lineEndRaw === -1 ? value.length : lineEndRaw));
  if (span === null) return null;
  const markerStart = lineStart + span.indent;
  if (selectionStart !== markerStart + span.marker) return null;
  return { value: value.slice(0, markerStart) + value.slice(selectionStart), selectionStart: markerStart, selectionEnd: markerStart };
}

// Datos de un item de lista ya parseado: indentacion, contenido tras el marcador y el marcador que
// tocaria en la linea siguiente (bullet igual; ordinal +1, conservando el delimitador y el espaciado).
interface ParsedListItem {
  readonly indent: string;
  readonly content: string;
  readonly nextMarker: string;
  // Numero del item nuevo en una lista ordenada; null en una con vineta.
  readonly nextNumber: number | null;
}

function parseListItem(line: string): ParsedListItem | null {
  const unordered = UNORDERED_ITEM.exec(line);
  if (unordered !== null) {
    const [, indent, bullet, spacing, content] = unordered;
    return { indent: indent ?? '', content: (content ?? '').trim(), nextMarker: `${bullet}${spacing}`, nextNumber: null };
  }
  const ordered = ORDERED_ITEM.exec(line);
  if (ordered !== null) {
    const [, indent, num, delimiter, spacing, content] = ordered;
    const next = Number(num) + 1;
    return { indent: indent ?? '', content: (content ?? '').trim(), nextMarker: `${next}${delimiter}${spacing}`, nextNumber: next };
  }
  return null;
}

// Indenta las lineas que toca la seleccion: antepone INDENT_UNIT a cada una y reajusta el rango.
export function indentLines(state: TextState): TextState {
  const range = affectedLineRange(state);
  const before = state.value.slice(0, range.start);
  const block = state.value.slice(range.start, range.end);
  const after = state.value.slice(range.end);
  const lines = block.split('\n');
  const indented = lines.map((line) => INDENT_UNIT + line).join('\n');
  const added = INDENT_UNIT.length;
  return {
    value: before + indented + after,
    selectionStart: state.selectionStart + added,
    selectionEnd: state.selectionEnd + added * lines.length,
  };
}

// Desindenta las lineas que toca la seleccion: quita hasta INDENT_UNIT.length espacios iniciales (o un
// tab) de cada una y reajusta el rango con clamps (nunca antes del inicio de su linea).
export function outdentLines(state: TextState): TextState {
  const range = affectedLineRange(state);
  const before = state.value.slice(0, range.start);
  const block = state.value.slice(range.start, range.end);
  const after = state.value.slice(range.end);
  const lines = block.split('\n');

  let firstLineRemoved = 0;
  let totalRemoved = 0;
  const outdented = lines.map((line, index) => {
    const removed = leadingIndentToRemove(line);
    if (index === 0) firstLineRemoved = removed;
    totalRemoved += removed;
    return line.slice(removed);
  });

  // El start baja como mucho lo quitado a SU linea (sin cruzar el inicio de linea); el end baja el total.
  const startOffset = Math.min(firstLineRemoved, state.selectionStart - range.start);
  return {
    value: before + outdented.join('\n') + after,
    selectionStart: Math.max(range.start, state.selectionStart - startOffset),
    selectionEnd: Math.max(state.selectionStart - startOffset, state.selectionEnd - totalRemoved),
  };
}

// Cuantos caracteres iniciales quitar de una linea al desindentar: un tab, o hasta INDENT_UNIT.length
// espacios (menos si hay menos). 0 si no empieza por espacio en blanco.
function leadingIndentToRemove(line: string): number {
  if (line.startsWith('\t')) return 1;
  let spaces = 0;
  while (spaces < INDENT_UNIT.length && line[spaces] === ' ') spaces += 1;
  return spaces;
}

// Rango [start,end) expandido a lineas COMPLETAS que toca la seleccion (para indentar/desindentar
// linea a linea). start = inicio de la linea de selectionStart; end = fin de la linea de selectionEnd.
function affectedLineRange(state: TextState): { readonly start: number; readonly end: number } {
  const start = state.value.lastIndexOf('\n', state.selectionStart - 1) + 1;
  const endRaw = state.value.indexOf('\n', state.selectionEnd);
  const end = endRaw === -1 ? state.value.length : endRaw;
  return { start, end };
}
