import { strFromU8, unzipSync } from 'fflate';
import { MAX_OFFICE_FILE_BYTES } from '@shared/attachments';
import { localized, UserFacingError, wrapError } from '@shared/i18n/localizedText';
import type { OfficeKind } from '@shared/mentions';

// Extracción de TEXTO de un documento de Office (DOCX, PPTX, XLSX), todo en main: el fichero es un zip ajeno y el
// texto se saca del XML con expresiones regulares (no hay un parser de XML instalado). Es puro: recibe los bytes y
// devuelve el texto, sin tocar el disco.
//
// Guardas, con el patrón de `readMcpb`:
//  - tamaño del archivo, número de entradas (se cuentan TODAS) y tamaño descomprimido (se suma solo el de las entradas
//    aceptadas: fflate descomprime cada una en un buffer del tamaño DECLARADO, así que una que mienta no crece más);
//  - solo se descomprimen las entradas de texto de cada formato, por lista cerrada de nombres: las imágenes incrustadas
//    no se tocan y un nombre con `..`, NUL o `:` nunca coincide (además no se escribe nada en disco);
//  - el texto que sale no pasa de `maxTextChars`: si lo pasa se lanza, no se trunca en silencio.
//
// Fuera de alcance: encabezados y pies de DOCX, notas de PPTX y fórmulas de XLSX (solo su valor guardado).

export type { OfficeKind };

export interface OfficeSource {
  readonly name: string;
  readonly kind: OfficeKind;
}

export interface OfficeLimits {
  readonly maxArchiveBytes: number;
  readonly maxEntries: number;
  readonly maxUnpackedBytes: number;
  readonly maxTextChars: number;
}

const MIB = 1024 * 1024;
export const OFFICE_LIMITS: OfficeLimits = { maxArchiveBytes: MAX_OFFICE_FILE_BYTES, maxEntries: 5_000, maxUnpackedBytes: 64 * MIB, maxTextChars: 500_000 };

type OfficeFiles = Readonly<Record<string, Uint8Array>>;

const DOCX_MAIN = 'word/document.xml';
const PPTX_SLIDE = /^ppt\/slides\/slide(\d+)\.xml$/;
const XLSX_SHARED = 'xl/sharedStrings.xml';
const XLSX_WORKBOOK = 'xl/workbook.xml';
const XLSX_SHEET = /^xl\/worksheets\/sheet(\d+)\.xml$/;

// Entradas que se descomprimen de cada formato.
const WANTED_ENTRY: Readonly<Record<OfficeKind, (name: string) => boolean>> = {
  docx: (name) => name === DOCX_MAIN,
  pptx: (name) => PPTX_SLIDE.test(name),
  xlsx: (name) => name === XLSX_SHARED || name === XLSX_WORKBOOK || XLSX_SHEET.test(name),
};

// Texto de los tres formatos. Los tokens son el texto de un run, una tabulación, un salto de línea y el fin de párrafo.
const DOCX_TOKENS = /<w:t(?:\s[^>]*?)?(?<!\/)>([\s\S]*?)<\/w:t>|<w:tab\s*\/>|<w:(?:br|cr)\b[^>]*>|<\/w:p>/g;
const PPTX_TOKENS = /<a:t(?:\s[^>]*?)?(?<!\/)>([\s\S]*?)<\/a:t>|<a:br\b[^>]*>|<\/a:p>/g;
const SHARED_ITEM = /<si(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/si>)/g;
const SHEET_NAME = /<sheet\b[^>]*?\bname="([^"]*)"/g;
const ROW = /<row(?:\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/row>)/g;
const CELL = /<c(?:\s([^>]*?))?(?:\/>|>([\s\S]*?)<\/c>)/g;
const TEXT_RUN = /<t(?:\s[^>]*?)?(?<!\/)>([\s\S]*?)<\/t>/g;
const CELL_VALUE = /<v(?:\s[^>]*?)?(?<!\/)>([\s\S]*?)<\/v>/;
const CELL_TYPE = /\bt="([^"]*)"/;
const PHONETIC_RUN = /<rPh\b[\s\S]*?<\/rPh>/g;
const BLOCK_SEPARATOR = '\n\n';

export function extractOfficeText(bytes: Uint8Array, source: OfficeSource, limits: OfficeLimits = OFFICE_LIMITS): string {
  const files = unzipTextEntries(bytes, source, limits);
  const text = EXTRACTORS[source.kind](files);
  if (text.length > limits.maxTextChars) {
    throw new UserFacingError(localized('errors.documents.officeTooLong', { name: source.name, chars: String(text.length), max: String(limits.maxTextChars) }));
  }
  return text;
}

function unzipTextEntries(bytes: Uint8Array, source: OfficeSource, limits: OfficeLimits): OfficeFiles {
  const { name } = source;
  if (bytes.byteLength > limits.maxArchiveBytes) {
    throw new UserFacingError(localized('errors.documents.officeTooLarge', { name, bytes: String(bytes.byteLength), max: String(limits.maxArchiveBytes) }));
  }
  const isWanted = WANTED_ENTRY[source.kind];
  let entries = 0;
  let declared = 0;
  try {
    return unzipSync(bytes, {
      filter: (file) => {
        entries += 1;
        if (entries > limits.maxEntries) throw new UserFacingError(localized('errors.documents.officeTooManyEntries', { name, max: String(limits.maxEntries) }));
        if (!isWanted(file.name)) return false;
        declared += file.originalSize;
        if (declared > limits.maxUnpackedBytes) throw new UserFacingError(localized('errors.documents.officeUnpackedTooLarge', { name, max: String(limits.maxUnpackedBytes) }));
        return true;
      },
    });
  } catch (error) {
    if (error instanceof UserFacingError) throw error;
    throw new UserFacingError(wrapError('errors.documents.officeReadFailed', { name }, error));
  }
}

const NAMED_ENTITIES: Readonly<Record<string, string>> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
const XML_ENTITY = /&(#[xX][0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g;
const MAX_CODE_POINT = 0x10ffff;
const REPLACEMENT_CHARACTER = '�';

// En una sola pasada: así `&amp;lt;` queda como `&lt;` y no como `<`.
export function decodeXmlEntities(text: string): string {
  return text.replace(XML_ENTITY, (_entity, body: string) => {
    const named = NAMED_ENTITIES[body];
    if (named !== undefined) return named;
    const codePoint = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return codePoint > 0 && codePoint <= MAX_CODE_POINT ? String.fromCodePoint(codePoint) : REPLACEMENT_CHARACTER;
  });
}

function entryText(files: OfficeFiles, name: string): string {
  const data = files[name];
  return data === undefined ? '' : strFromU8(data);
}

// Entradas que casan con `pattern` (con el número como primer grupo), por número y no por orden alfabético.
function numberedEntries(files: OfficeFiles, pattern: RegExp): { name: string; number: number }[] {
  const found = Object.keys(files).flatMap((name) => {
    const match = pattern.exec(name);
    return match === null ? [] : [{ name, number: Number(match[1]) }];
  });
  return found.sort((a, b) => a.number - b.number);
}

function tokensToText(xml: string, pattern: RegExp): string {
  let text = '';
  for (const match of xml.matchAll(pattern)) {
    if (match[1] !== undefined) text += decodeXmlEntities(match[1]);
    else text += match[0].startsWith('<w:tab') ? '\t' : '\n';
  }
  return text;
}

function extractDocx(files: OfficeFiles): string {
  return tokensToText(entryText(files, DOCX_MAIN), DOCX_TOKENS).trim();
}

// Una diapositiva sin texto (solo imágenes) no aporta ni su cabecera.
function extractPptx(files: OfficeFiles): string {
  return numberedEntries(files, PPTX_SLIDE)
    .map(({ name, number }) => ({ number, text: tokensToText(entryText(files, name), PPTX_TOKENS).trim() }))
    .filter((slide) => slide.text !== '')
    .map((slide) => `## Diapositiva ${slide.number}\n${slide.text}`)
    .join(BLOCK_SEPARATOR);
}

// El nombre de cada hoja se asigna por orden (la N-ésima hoja del libro es la N-ésima de `worksheets`), sin leer
// `workbook.xml.rels`. Falla en un libro con hojas reordenadas o borradas; la mejora es resolver el `r:id` de cada
// `<sheet>` contra esas relaciones.
function extractXlsx(files: OfficeFiles): string {
  const shared = parseSharedStrings(entryText(files, XLSX_SHARED));
  const names = [...entryText(files, XLSX_WORKBOOK).matchAll(SHEET_NAME)].map((match) => decodeXmlEntities(match[1] ?? ''));
  return numberedEntries(files, XLSX_SHEET)
    .map(({ name }, position) => ({ title: names[position] ?? `Hoja${position + 1}`, rows: sheetRows(entryText(files, name), shared) }))
    .filter((sheet) => sheet.rows !== '')
    .map((sheet) => `## Hoja: ${sheet.title}\n${sheet.rows}`)
    .join(BLOCK_SEPARATOR);
}

const EXTRACTORS: Readonly<Record<OfficeKind, (files: OfficeFiles) => string>> = { docx: extractDocx, pptx: extractPptx, xlsx: extractXlsx };

// Texto de todos los `<t>` de un fragmento, sin las lecturas fonéticas (`<rPh>`), que no son parte del texto.
function joinTextRuns(xml: string): string {
  return [...xml.replace(PHONETIC_RUN, '').matchAll(TEXT_RUN)].map((match) => decodeXmlEntities(match[1] ?? '')).join('');
}

// Una entrada por cada `<si>`, también las vacías (`<si/>`): si no, los índices de las celdas se desplazarían.
function parseSharedStrings(xml: string): string[] {
  return [...xml.matchAll(SHARED_ITEM)].map((match) => joinTextRuns(match[1] ?? ''));
}

function cellText(attributes: string, inner: string, shared: readonly string[]): string {
  const type = CELL_TYPE.exec(attributes)?.[1];
  if (type === 'inlineStr') return joinTextRuns(inner);
  const value = CELL_VALUE.exec(inner)?.[1] ?? '';
  if (type === 's') return value === '' ? '' : (shared[Number(value)] ?? '');
  return decodeXmlEntities(value);
}

function sheetRows(xml: string, shared: readonly string[]): string {
  const lines: string[] = [];
  for (const row of xml.matchAll(ROW)) {
    const cells = [...(row[1] ?? '').matchAll(CELL)].map((cell) => cellText(cell[1] ?? '', cell[2] ?? '', shared).replace(/[\t\r\n]+/g, ' '));
    const line = cells.join('\t');
    if (line.trim() !== '') lines.push(line);
  }
  return lines.join('\n');
}
