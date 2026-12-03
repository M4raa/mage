import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { type LocalizedText, UserFacingError } from '@shared/i18n/localizedText';
import { readXlsx, XLSX_LIMITS, type XlsxLimits } from './xlsxReader';

const SHEET_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="A1"/><sheetData>';
const SHEET_TAIL = '</sheetData><pageMargins left="0.7"/></worksheet>';

function sheetXml(rows: string): string {
  return `${SHEET_HEAD}${rows}${SHEET_TAIL}`;
}

interface Book {
  readonly sheets: readonly { readonly name: string; readonly xml: string }[];
  readonly shared?: string;
  readonly target?: (index: number) => string;
}

// Arma un .xlsx mínimo con las partes que lee Mage: libro, relaciones, cadenas compartidas y una parte por hoja.
function buildXlsx(book: Book): Uint8Array {
  const target = book.target ?? ((index: number) => `worksheets/sheet${index + 1}.xml`);
  const sheetTags = book.sheets.map((sheet, i) => `<sheet name="${sheet.name}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('');
  const relTags = book.sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="${target(i)}"/>`).join('');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8('<Types/>'),
    'xl/workbook.xml': strToU8(`<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetTags}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<Relationships>${relTags}</Relationships>`),
  };
  book.sheets.forEach((sheet, i) => {
    files[`xl/worksheets/sheet${i + 1}.xml`] = strToU8(sheet.xml);
  });
  if (book.shared !== undefined) files['xl/sharedStrings.xml'] = strToU8(book.shared);
  return zipSync(files);
}

function sst(...items: string[]): string {
  return `<sst count="${items.length}">${items.join('')}</sst>`;
}

function localizedOf(action: () => unknown): LocalizedText {
  try {
    action();
  } catch (error) {
    if (error instanceof UserFacingError) return error.localized;
    throw error;
  }
  throw new Error('Se esperaba un UserFacingError y no se lanzó nada');
}

const single = (rows: string, shared?: string): Uint8Array => buildXlsx({ sheets: [{ name: 'Hoja1', xml: sheetXml(rows) }], shared });
const SMALL: XlsxLimits = { ...XLSX_LIMITS, maxRows: 3, maxCols: 2 };

describe('readXlsx', () => {
  it('readXlsx_sharedAndInlineStrings_rowsAsText', () => {
    const shared = sst('<si><t>Nombre</t></si>', '<si><t>Edad</t></si>');
    const rows =
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>Ana</t></is></c><c r="B2"><v>30</v></c></row>' +
      '<row r="3"><c r="A3" t="str"><f>A2</f><v>Ana</v></c><c r="B3" s="2"><f>B2+1</f><v>31.5</v></c></row>';

    const view = readXlsx(single(rows, shared), 0);

    expect(view.rows).toEqual([['Nombre', 'Edad'], ['Ana', '30'], ['Ana', '31.5']]);
    expect(view).toMatchObject({ sheets: ['Hoja1'], sheetIndex: 0, truncatedRows: false, truncatedCols: false });
  });

  it('readXlsx_richTextSharedString_runsJoinedAndPhoneticSkipped', () => {
    const shared = sst('<si><r><rPr><b/></rPr><t xml:space="preserve">Hola </t></r><r><t>mundo</t></r><rPh sb="0" eb="1"><t>ふりがな</t></rPh></si>', '<si/>');
    const rows = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>';

    expect(readXlsx(single(rows, shared), 0).rows).toEqual([['Hola mundo', '']]);
  });

  it('readXlsx_secondSheet_sheetNamesAndRows', () => {
    const book = buildXlsx({
      sheets: [
        { name: 'Ventas', xml: sheetXml('<row r="1"><c r="A1"><v>1</v></c></row>') },
        { name: 'Costes', xml: sheetXml('<row r="1"><c r="A1"><v>2</v></c><c r="B1"><v>3</v></c></row>') },
      ],
    });

    const view = readXlsx(book, 1);

    expect(view.sheets).toEqual(['Ventas', 'Costes']);
    expect(view.sheetIndex).toBe(1);
    expect(view.rows).toEqual([['2', '3']]);
  });

  it('readXlsx_sparseCells_gapsAsEmpty', () => {
    const rows =
      '<row r="1"><c r="A1"><v>a</v></c><c r="C1"><v>c</v></c></row>' +
      '<row r="3"><c r="B3"><v>b</v></c></row>';

    expect(readXlsx(single(rows), 0).rows).toEqual([['a', '', 'c'], [], ['', 'b']]);
  });

  it('readXlsx_cellsAndRowsWithoutReference_followTheSequence', () => {
    const rows = '<row><c><v>1</v></c><c><v>2</v></c></row><row><c><v>3</v></c></row>';

    expect(readXlsx(single(rows), 0).rows).toEqual([['1', '2'], ['3']]);
  });

  it('readXlsx_emptyStyledCellsAndRows_dropped', () => {
    const rows = '<row r="1"><c r="A1"><v>x</v></c><c r="B1" s="4"/></row><row r="2"><c r="A2" s="4"/></row><row r="3"/>';

    expect(readXlsx(single(rows), 0).rows).toEqual([['x', '']]);
  });

  it('readXlsx_entities_decoded', () => {
    const rows = '<row r="1"><c r="A1" t="inlineStr"><is><t>R&amp;D &lt;x&gt; &quot;q&quot; &apos;a&apos;</t></is></c><c r="B1" t="inlineStr"><is><t>&#65;&#x42; &#1114112; &amp;amp;</t></is></c></row>';

    expect(readXlsx(single(rows), 0).rows).toEqual([['R&D <x> "q" \'a\'', 'AB &#1114112; &amp;']]);
  });

  it('readXlsx_booleanAndError_TRUEandCode', () => {
    const rows = '<row r="1"><c r="A1" t="b"><v>1</v></c><c r="B1" t="b"><v>0</v></c><c r="C1" t="e"><v>#DIV/0!</v></c><c r="D1" t="b"/></row>';

    expect(readXlsx(single(rows), 0).rows).toEqual([['TRUE', 'FALSE', '#DIV/0!', '']]);
  });

  it('readXlsx_sharedIndexOutOfRange_emptyCell', () => {
    const rows = '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>7</v></c><c r="C1" t="s"><v>x</v></c></row>';

    expect(readXlsx(single(rows, sst('<si><t>uno</t></si>')), 0).rows).toEqual([['uno', '', '']]);
  });

  it('readXlsx_overRowCap_truncated', () => {
    const rows = [1, 2, 3, 4, 5].map((n) => `<row r="${n}"><c r="A${n}"><v>${n}</v></c></row>`).join('');

    const view = readXlsx(single(rows), 0, SMALL);

    expect(view.rows).toEqual([['1'], ['2'], ['3']]);
    expect(view.truncatedRows).toBe(true);
  });

  const gridRows = (rows: number, cols: number): string =>
    Array.from({ length: rows }, (_, r) => `<row r="${r + 1}">${Array.from({ length: cols }, (_, c) => `<c r="${columnName(c)}${r + 1}" t="inlineStr"><is><t>${r}.${c}</t></is></c>`).join('')}</row>`).join('');
  const columnName = (index: number): string => (index >= 26 ? columnName(Math.floor(index / 26) - 1) : '') + String.fromCharCode(65 + (index % 26));

  it('readXlsx_thousandRowsTenCols_allRowsShown', () => {
    const view = readXlsx(single(gridRows(1000, 10)), 0);

    expect(view.rows).toHaveLength(1000);
    expect(view.truncatedRows).toBe(false);
  });

  it('readXlsx_thousandRowsFullWidth_cutByCellBudget', () => {
    const view = readXlsx(single(gridRows(1000, 200)), 0);

    expect(view.rows).toHaveLength(100);
    expect(view.truncatedRows).toBe(true);
  });

  it('readXlsx_fiveRowsThreeHundredCols_fiveRowsTwoHundredColsColsNotice', () => {
    const view = readXlsx(single(gridRows(5, 300)), 0);

    expect(view.rows).toHaveLength(5);
    expect(view.rows.every((row) => row.length === 200)).toBe(true);
    expect(view.truncatedCols).toBe(true);
    expect(view.truncatedRows).toBe(false);
  });

  it('readXlsx_emptyRowsBeyondRowCap_notTruncated', () => {
    const rows = '<row r="1"><c r="A1"><v>1</v></c></row><row r="4"><c r="A4" s="1"/></row><row r="1048576"/>';

    expect(readXlsx(single(rows), 0, SMALL).truncatedRows).toBe(false);
  });

  it('readXlsx_overColCap_truncatedCols', () => {
    const rows = '<row r="1"><c r="A1"><v>1</v></c><c r="B1"><v>2</v></c><c r="C1"><v>3</v></c></row>';

    const view = readXlsx(single(rows), 0, SMALL);

    expect(view.rows).toEqual([['1', '2']]);
    expect(view.truncatedCols).toBe(true);
  });

  it('readXlsx_emptyCellsBeyondColCap_notTruncated', () => {
    const rows = '<row r="1"><c r="A1"><v>1</v></c><c r="XFD1" s="3"/></row>';

    expect(readXlsx(single(rows), 0, SMALL).truncatedCols).toBe(false);
  });

  it('readXlsx_sheetIndexOutOfRange_throwsWithIndex', () => {
    const book = single('<row r="1"><c r="A1"><v>1</v></c></row>');

    const text = localizedOf(() => readXlsx(book, 5));

    expect(text).toEqual({ key: 'errors.files.xlsxSheetOutOfRange', values: { index: '5', count: '1' } });
  });

  it.each([-1, 1.5, Number.NaN])('readXlsx_invalidSheetIndex_throwsWithValue (%s)', (index) => {
    expect(() => readXlsx(single(''), index)).toThrow(new RegExp(String(index)));
  });

  it('readXlsx_notAZip_throwsUserFacing', () => {
    const text = localizedOf(() => readXlsx(strToU8('esto no es un zip'), 0));

    expect(text.key).toBe('errors.files.xlsxReadFailed');
  });

  it('readXlsx_zipWithoutWorkbook_throwsMissingPart', () => {
    const text = localizedOf(() => readXlsx(zipSync({ 'a.txt': strToU8('hola') }), 0));

    expect(text).toEqual({ key: 'errors.files.xlsxMissingPart', values: { part: 'xl/workbook.xml' } });
  });

  it('readXlsx_sheetPartMissingInZip_throwsMissingPart', () => {
    const book = buildXlsx({ sheets: [{ name: 'Hoja1', xml: '' }], target: () => 'worksheets/otra.xml' });

    const text = localizedOf(() => readXlsx(book, 0));

    expect(text).toEqual({ key: 'errors.files.xlsxMissingPart', values: { part: 'xl/worksheets/otra.xml' } });
  });

  it('readXlsx_absoluteRelationshipTarget_resolved', () => {
    const book = buildXlsx({ sheets: [{ name: 'Hoja1', xml: sheetXml('<row r="1"><c r="A1"><v>9</v></c></row>') }], target: (i) => `/xl/worksheets/sheet${i + 1}.xml` });

    expect(readXlsx(book, 0).rows).toEqual([['9']]);
  });

  it('readXlsx_targetEscapingTheArchive_throwsMissingPart', () => {
    const book = buildXlsx({ sheets: [{ name: 'Hoja1', xml: '' }], target: () => '../../../etc/passwd' });

    expect(localizedOf(() => readXlsx(book, 0)).key).toBe('errors.files.xlsxMissingPart');
  });

  it('readXlsx_declaredSizeOverCap_throws', () => {
    const book = single('<row r="1"><c r="A1"><v>1</v></c></row>');

    const text = localizedOf(() => readXlsx(book, 0, { ...XLSX_LIMITS, maxUnpackedBytes: 50 }));

    expect(text.key).toBe('errors.files.xlsxReadFailed');
    expect(text.parts?.detail).toEqual({ key: 'errors.files.xlsxUnpackedTooLarge', values: { max: '50' } });
  });

  it('readXlsx_tooManyEntries_throws', () => {
    const book = single('<row r="1"><c r="A1"><v>1</v></c></row>');

    const text = localizedOf(() => readXlsx(book, 0, { ...XLSX_LIMITS, maxEntries: 2 }));

    expect(text.parts?.detail).toEqual({ key: 'errors.files.xlsxTooManyEntries', values: { max: '2' } });
  });

  it('readXlsx_unclosedCellTags_finishesWithoutHanging', () => {
    // Una etiqueta sin cierre repetida decenas de miles de veces: con una expresión regular perezosa sería cuadrático.
    const unclosedCells = `<row r="1">${'<c r="A1" t="s">'.repeat(50_000)}</row>`;
    const unclosedRow = `<row r="1">${'<c r="A1" t="s">'.repeat(50_000)}`;

    expect(readXlsx(single(unclosedCells), 0).rows).toEqual([]);
    expect(readXlsx(single(unclosedRow), 0).rows).toEqual([]);
  });
});
