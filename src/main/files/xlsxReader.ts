import { posix } from 'node:path';
import { unzipSync } from 'fflate';
import { localized, UserFacingError, wrapError } from '@shared/i18n/localizedText';
import type { SheetRows, SheetView } from '@shared/ipc';
import { MAX_SHEET_CELLS, MAX_SHEET_COLS, MAX_SHEET_ROWS, sheetRowFits } from '@shared/sheetLimits';
import { attrReader, decodeXml, firstXmlElement, xmlElements, type XmlElement } from './xmlScan';

// Lectura de una hoja de un libro `.xlsx`/`.xlsm` (un zip de XML) para el visor de solo lectura de Ficheros. Todo en
// main: el libro es un fichero ajeno (lo escribió el agente o venía de fuera) y no se ejecuta NADA de él: ni fórmulas ni
// macros (`vbaProject.bin` ni se extrae); solo se lee el valor `<v>` que guardó Excel.
//
// Guardas, las mismas que `mcpbArchive.ts`: nº de entradas y tamaño descomprimido DECLARADO (fflate reserva lo declarado,
// así que una entrada que mienta no crece más), y solo se extraen las partes que hacen falta. Los nombres de las
// entradas no se usan como ruta de disco: solo se comparan con las partes pedidas, así que no hay zip-slip.
//
// ponytail: las fechas salen como número de serie (45992) y los números tal como se guardaron, sin el formato de celda:
// darles formato exige leer `styles.xml` y sus `numFmt`. Se añade si el usuario lo pide. Las celdas combinadas salen en
// su primera celda. Es síncrono en main (hasta MAX_XLSX_BYTES): si se nota en libros enormes, pasa a un worker.

const MIB = 1024 * 1024;

// Tope del fichero comprimido que se lee; por encima, el visor dice que es demasiado grande y se abre fuera.
export const MAX_XLSX_BYTES = 20 * MIB;

export interface XlsxLimits {
  readonly maxEntries: number;
  readonly maxUnpackedBytes: number;
  readonly maxRows: number;
  readonly maxCols: number;
  readonly maxCells: number;
}

export const XLSX_LIMITS: XlsxLimits = {
  maxEntries: 10_000,
  maxUnpackedBytes: 64 * MIB,
  maxRows: MAX_SHEET_ROWS,
  maxCols: MAX_SHEET_COLS,
  maxCells: MAX_SHEET_CELLS,
};

const WORKBOOK = 'xl/workbook.xml';
const WORKBOOK_RELS = 'xl/_rels/workbook.xml.rels';
const SHARED_STRINGS = 'xl/sharedStrings.xml';
const WORKBOOK_EXTENSION = /\.(xlsx|xlsm)$/i;
const DECODER = new TextDecoder('utf-8');
const LETTER_BASE = 26;
const LETTER_A_OFFSET = 64; // 'A'.charCodeAt(0) - 1

const nameOf = attrReader('name');
const relationIdOf = attrReader('(?:[\\w-]+:)?id');
const idOf = attrReader('Id');
const targetOf = attrReader('Target');
const referenceOf = attrReader('r');
const typeOf = attrReader('t');

export function isWorkbookName(path: string): boolean {
  return WORKBOOK_EXTENSION.test(path);
}

// El índice de hoja viene del renderer: se valida con el valor recibido en el mensaje.
export function assertSheetIndex(sheetIndex: number): void {
  if (!Number.isInteger(sheetIndex) || sheetIndex < 0) throw new Error(`Índice de hoja no válido: ${sheetIndex}`);
}

function missingPart(part: string): UserFacingError {
  return new UserFacingError(localized('errors.files.xlsxMissingPart', { part }));
}

function requirePart(parts: ReadonlyMap<string, string>, part: string): string {
  const text = parts.get(part);
  if (text === undefined) throw missingPart(part);
  return text;
}

// Descomprime SOLO las partes de `wanted`, con las guardas de arriba. Lo que no es un zip válido se dice en castellano.
function unzipParts(bytes: Uint8Array, wanted: ReadonlySet<string>, limits: XlsxLimits): Map<string, string> {
  let entries = 0;
  let declared = 0;
  try {
    const files = unzipSync(bytes, {
      filter: (file) => {
        entries += 1;
        declared += file.originalSize;
        if (entries > limits.maxEntries) throw new UserFacingError(localized('errors.files.xlsxTooManyEntries', { max: String(limits.maxEntries) }));
        if (declared > limits.maxUnpackedBytes) throw new UserFacingError(localized('errors.files.xlsxUnpackedTooLarge', { max: String(limits.maxUnpackedBytes) }));
        return wanted.has(file.name);
      },
    });
    return new Map(Object.entries(files).map(([name, data]) => [name, DECODER.decode(data)]));
  } catch (error) {
    throw new UserFacingError(wrapError('errors.files.xlsxReadFailed', {}, error));
  }
}

interface SheetRef {
  readonly name: string;
  readonly relationId: string | undefined;
}

function listSheets(workbookXml: string): SheetRef[] {
  return [...xmlElements(workbookXml, 'sheet')].map((sheet) => ({ name: nameOf(sheet.attrs) ?? '', relationId: relationIdOf(sheet.attrs) }));
}

// La parte del zip de una hoja, a partir del `Target` de su relación (relativo a `xl/` o absoluto). Lo que sale del zip
// no es una parte válida.
function sheetPartOf(sheet: SheetRef, relsXml: string): string {
  const relation = [...xmlElements(relsXml, 'Relationship')].find((rel) => idOf(rel.attrs) === sheet.relationId);
  const target = relation === undefined ? undefined : targetOf(relation.attrs);
  if (target === undefined) throw missingPart(`${WORKBOOK_RELS} (${sheet.relationId ?? sheet.name})`);
  const part = posix.normalize(target.startsWith('/') ? target.slice(1) : posix.join('xl', target));
  if (part.startsWith('..')) throw missingPart(part);
  return part;
}

// Texto de un `<si>` o `<is>`: une sus `<t>` (el texto con formato va en varios) y se salta la pronunciación (`<rPh>`).
function textOf(xml: string): string {
  let plain = '';
  let from = 0;
  for (const phonetic of xmlElements(xml, 'rPh')) {
    plain += xml.slice(from, phonetic.start);
    from = phonetic.end;
  }
  plain += xml.slice(from);
  return [...xmlElements(plain, 't')].map((piece) => decodeXml(piece.body)).join('');
}

function parseSharedStrings(xml: string): string[] {
  return [...xmlElements(xml, 'si')].map((item) => textOf(item.body));
}

// Texto de una celda según su tipo `t`: `s` cadena compartida, `inlineStr`, `b` booleano; `str`, `e`, `n` y los demás, el `<v>` tal cual.
function cellText(cell: XmlElement, shared: readonly string[]): string {
  const type = typeOf(cell.attrs);
  if (type === 'inlineStr') return textOf(firstXmlElement(cell.body, 'is')?.body ?? '');
  const raw = decodeXml(firstXmlElement(cell.body, 'v')?.body ?? '');
  if (raw === '') return '';
  if (type === 's') return shared[Number(raw)] ?? '';
  if (type === 'b') return raw === '1' ? 'TRUE' : 'FALSE';
  return raw;
}

// Columna (desde 0) de una referencia «B3» o «AA10»; `fallback` si la celda no la trae (el orden manda).
function columnOf(reference: string | undefined, fallback: number): number {
  const letters = /^([A-Za-z]{1,3})\d*$/.exec(reference ?? '')?.[1];
  if (letters === undefined) return fallback;
  return [...letters.toUpperCase()].reduce((total, letter) => total * LETTER_BASE + letter.charCodeAt(0) - LETTER_A_OFFSET, 0) - 1;
}

// Fila (desde 0) del atributo `r` de un `<row>`; `fallback` si no lo trae o no es un entero >= 1.
function rowOf(reference: string | undefined, fallback: number): number {
  const number = Number(reference);
  return Number.isInteger(number) && number >= 1 ? number - 1 : fallback;
}

interface ParsedRow {
  readonly cells: string[];
  readonly truncatedCols: boolean;
}

// Una columna de más solo se avisa si su celda trae algo: el formato de columnas enteras deja celdas vacías hasta la XFD.
function parseRow(body: string, shared: readonly string[], maxCols: number): ParsedRow {
  const cells: string[] = [];
  let truncatedCols = false;
  let column = -1;
  for (const cell of xmlElements(body, 'c')) {
    column = columnOf(referenceOf(cell.attrs), column + 1);
    const text = cellText(cell, shared);
    if (column >= maxCols) {
      truncatedCols ||= text !== '';
      continue;
    }
    while (cells.length < column) cells.push('');
    cells[column] = text;
  }
  return { cells, truncatedCols };
}

// Las filas de una hoja. Una fila sin ninguna celda con contenido (formato suelto) no cuenta; las que faltan entre dos
// con contenido salen vacías. Se para en cuanto aparece contenido pasado el tope de filas, sin leer el resto de la hoja.
function parseSheet(xml: string, shared: readonly string[], limits: XlsxLimits): SheetRows {
  const rows: string[][] = [];
  let cells = 0;
  let truncatedRows = false;
  let truncatedCols = false;
  let rowIndex = -1;
  for (const row of xmlElements(firstXmlElement(xml, 'sheetData')?.body ?? '', 'row')) {
    rowIndex = rowOf(referenceOf(row.attrs), rowIndex + 1);
    const parsed = parseRow(row.body, shared, limits.maxCols);
    truncatedCols ||= parsed.truncatedCols;
    if (!parsed.cells.some((cell) => cell !== '')) continue;
    if (!sheetRowFits(rowIndex, cells, parsed.cells.length, limits)) {
      truncatedRows = true;
      break;
    }
    while (rows.length < rowIndex) rows.push([]);
    rows[rowIndex] = parsed.cells;
    cells += parsed.cells.length;
  }
  return { rows, truncatedRows, truncatedCols };
}

export function readXlsx(bytes: Uint8Array, sheetIndex: number, limits: XlsxLimits = XLSX_LIMITS): SheetView {
  assertSheetIndex(sheetIndex);
  const book = unzipParts(bytes, new Set([WORKBOOK, WORKBOOK_RELS]), limits);
  const sheets = listSheets(requirePart(book, WORKBOOK));
  const sheet = sheets[sheetIndex];
  if (sheet === undefined) {
    throw new UserFacingError(localized('errors.files.xlsxSheetOutOfRange', { index: String(sheetIndex), count: String(sheets.length) }));
  }
  const part = sheetPartOf(sheet, requirePart(book, WORKBOOK_RELS));
  const parts = unzipParts(bytes, new Set([part, SHARED_STRINGS]), limits);
  const shared = parseSharedStrings(parts.get(SHARED_STRINGS) ?? '');
  const rows = parseSheet(requirePart(parts, part), shared, limits);
  return { sheets: sheets.map((item) => item.name), sheetIndex, ...rows };
}
