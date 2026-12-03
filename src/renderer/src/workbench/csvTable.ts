import type { SheetRows } from '@shared/ipc';
import { MAX_SHEET_COLS, sheetRowFits } from '@shared/sheetLimits';

// Un CSV/TSV en filas de texto (RFC 4180) para la tabla de solo lectura de Ficheros. No interpreta nada: ni números ni
// fechas ni fórmulas; cada celda es el texto tal cual, y lo que pasa de los topes se corta y se avisa.

const QUOTE = '"';
const BYTE_ORDER_MARK = 0xfeff;
const TAB = '\t';

interface ParseState {
  rows: string[][];
  row: string[];
  field: string;
  cells: number;
  full: boolean;
  truncatedRows: boolean;
  truncatedCols: boolean;
}

// Cierra el campo en curso. Una columna de más solo se avisa si trae algo: un `,` final no es contenido.
function endField(state: ParseState): void {
  if (state.row.length < MAX_SHEET_COLS) state.row.push(state.field);
  else if (state.field !== '') state.truncatedCols = true;
  state.field = '';
}

// Cierra la fila en curso. Sigue leyendo aunque ya no quepan más: una fila en blanco de más no es el final del fichero.
// Tras la primera que no cabe no se admite ninguna otra (aunque sea más estrecha): la tabla es un prefijo del fichero.
function endRow(state: ParseState): void {
  endField(state);
  if (!state.full && sheetRowFits(state.rows.length, state.cells, state.row.length)) {
    state.rows.push(state.row);
    state.cells += state.row.length;
  } else {
    state.full = true;
    if (state.row.some((cell) => cell !== '')) state.truncatedRows = true;
  }
  state.row = [];
}

// Lee un campo entrecomillado desde justo después de la comilla de apertura. `""` es una comilla literal; sin comilla de
// cierre, el resto del texto es el campo. Devuelve el índice que sigue al campo.
function readQuoted(source: string, start: number): { readonly text: string; readonly next: number } {
  let text = '';
  let from = start;
  for (;;) {
    const quote = source.indexOf(QUOTE, from);
    if (quote < 0) return { text: text + source.slice(from), next: source.length };
    text += source.slice(from, quote);
    if (source.charAt(quote + 1) !== QUOTE) return { text, next: quote + 1 };
    text += QUOTE;
    from = quote + 2;
  }
}

export function parseCsv(text: string, delimiter: string): SheetRows {
  if (delimiter.length !== 1) throw new Error(`Delimitador de CSV no válido: ${JSON.stringify(delimiter)}`);
  const source = text.charCodeAt(0) === BYTE_ORDER_MARK ? text.slice(1) : text;
  const state: ParseState = { rows: [], row: [], field: '', cells: 0, full: false, truncatedRows: false, truncatedCols: false };
  let index = 0;
  while (index < source.length) {
    const char = source.charAt(index);
    if (char === QUOTE && state.field === '') {
      const quoted = readQuoted(source, index + 1);
      state.field = quoted.text;
      index = quoted.next;
      continue;
    }
    if (char === delimiter) endField(state);
    else if (char === '\n' || char === '\r') {
      endRow(state);
      if (char === '\r' && source.charAt(index + 1) === '\n') index += 1;
    } else state.field += char;
    index += 1;
  }
  if (state.field !== '' || state.row.length > 0) endRow(state);
  return { rows: state.rows, truncatedRows: state.truncatedRows, truncatedCols: state.truncatedCols };
}

// Delimitador de un CSV a partir de su primera línea: `.tsv` es tabulador; si no, `;` o `,` según cuál aparezca más FUERA
// de comillas (el CSV que guarda Excel en castellano usa `;`). Empate o ninguno: coma.
export function detectDelimiter(firstLine: string, name: string): string {
  if (name.toLowerCase().endsWith('.tsv')) return TAB;
  let inQuotes = false;
  let semicolons = 0;
  let commas = 0;
  for (const char of firstLine) {
    if (char === QUOTE) inQuotes = !inQuotes;
    else if (!inQuotes && char === ';') semicolons += 1;
    else if (!inQuotes && char === ',') commas += 1;
  }
  return semicolons > commas ? ';' : ',';
}
