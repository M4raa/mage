import { describe, expect, it } from 'vitest';
import { MAX_SHEET_CELLS, MAX_SHEET_COLS, MAX_SHEET_ROWS } from '@shared/sheetLimits';
import { detectDelimiter, parseCsv } from './csvTable';

describe('parseCsv', () => {
  it('parseCsv_quotedFieldWithCommaAndNewline_oneCell', () => {
    const parsed = parseCsv('a,"b,1\nsegunda línea",c\nx,y,z', ',');

    expect(parsed.rows).toEqual([['a', 'b,1\nsegunda línea', 'c'], ['x', 'y', 'z']]);
  });

  it('parseCsv_doubledQuote_literalQuote', () => {
    const parsed = parseCsv('"dijo ""hola""",fin', ',');

    expect(parsed.rows).toEqual([['dijo "hola"', 'fin']]);
  });

  it('parseCsv_crlf_sameAsLf', () => {
    const withCrlf = parseCsv('a;b\r\n1;2\r\n', ';');
    const withLf = parseCsv('a;b\n1;2\n', ';');

    expect(withCrlf).toEqual(withLf);
    expect(withCrlf.rows).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('parseCsv_empty_noRows', () => {
    expect(parseCsv('', ',')).toEqual({ rows: [], truncatedRows: false, truncatedCols: false });
  });

  it('parseCsv_overRowCap_truncatedRows', () => {
    const text = Array.from({ length: MAX_SHEET_ROWS + 1 }, (_, i) => `fila${i}`).join('\n');

    const parsed = parseCsv(text, ',');

    expect(parsed.rows).toHaveLength(MAX_SHEET_ROWS);
    expect(parsed.rows[MAX_SHEET_ROWS - 1]).toEqual([`fila${MAX_SHEET_ROWS - 1}`]);
    expect(parsed.truncatedRows).toBe(true);
  });

  it('parseCsv_exactlyRowCapWithTrailingNewline_notTruncated', () => {
    const text = `${Array.from({ length: MAX_SHEET_ROWS }, (_, i) => `fila${i}`).join('\n')}\n`;

    const parsed = parseCsv(text, ',');

    expect(parsed.rows).toHaveLength(MAX_SHEET_ROWS);
    expect(parsed.truncatedRows).toBe(false);
  });

  const grid = (rows: number, cols: number): string =>
    Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => `${r}.${c}`).join(',')).join('\n');

  it('parseCsv_thousandRowsTenCols_allRowsShown', () => {
    const parsed = parseCsv(grid(1000, 10), ',');

    expect(parsed.rows).toHaveLength(1000);
    expect(parsed.truncatedRows).toBe(false);
  });

  it('parseCsv_thousandRowsFullWidth_cutByCellBudget', () => {
    const parsed = parseCsv(grid(1000, MAX_SHEET_COLS), ',');

    expect(parsed.rows).toHaveLength(MAX_SHEET_CELLS / MAX_SHEET_COLS);
    expect(parsed.rows).toHaveLength(100);
    expect(parsed.truncatedRows).toBe(true);
  });

  it('parseCsv_rowRejectedByBudget_laterNarrowRowNotAdmitted', () => {
    const wide = Array.from({ length: MAX_SHEET_COLS }, () => 'x').join(',');
    const text = [...Array.from({ length: 99 }, () => wide), grid(1, 150), grid(1, 100), 'solo'].join('\n');

    const parsed = parseCsv(text, ',');

    expect(parsed.rows).toHaveLength(100);
    expect(parsed.rows.at(-1)).toHaveLength(150);
    expect(parsed.truncatedRows).toBe(true);
  });

  it('parseCsv_fiveRowsThreeHundredCols_fiveRowsTwoHundredColsColsNotice', () => {
    const parsed = parseCsv(grid(5, 300), ',');

    expect(parsed.rows).toHaveLength(5);
    expect(parsed.rows.every((row) => row.length === MAX_SHEET_COLS)).toBe(true);
    expect(parsed.truncatedCols).toBe(true);
    expect(parsed.truncatedRows).toBe(false);
  });

  it('parseCsv_overColCap_truncatedCols', () => {
    const text = Array.from({ length: MAX_SHEET_COLS + 1 }, (_, i) => `c${i}`).join(',');

    const parsed = parseCsv(text, ',');

    expect(parsed.rows[0]).toHaveLength(MAX_SHEET_COLS);
    expect(parsed.rows[0]?.[MAX_SHEET_COLS - 1]).toBe(`c${MAX_SHEET_COLS - 1}`);
    expect(parsed.truncatedCols).toBe(true);
  });

  it('parseCsv_utf8Bom_ignoredSoTheFirstQuoteStillOpens', () => {
    const parsed = parseCsv('﻿"a,b",c', ',');

    expect(parsed.rows).toEqual([['a,b', 'c']]);
  });

  it('parseCsv_trailingNewline_noExtraRow', () => {
    expect(parseCsv('a,b\n', ',').rows).toEqual([['a', 'b']]);
  });

  it('parseCsv_blankLineInTheMiddle_oneEmptyCellRow', () => {
    expect(parseCsv('a\n\nb', ',').rows).toEqual([['a'], [''], ['b']]);
  });

  it('parseCsv_quoteInsideUnquotedField_literal', () => {
    expect(parseCsv('5" pantalla,x', ',').rows).toEqual([['5" pantalla', 'x']]);
  });

  it('parseCsv_emptyFieldsAndTrailingDelimiter_keepEmptyCells', () => {
    expect(parseCsv('a,,c,', ',').rows).toEqual([['a', '', 'c', '']]);
  });

  it('parseCsv_unclosedQuote_takesTheRestAsOneField', () => {
    expect(parseCsv('a,"sin cerrar\nmás', ',').rows).toEqual([['a', 'sin cerrar\nmás']]);
  });

  it('parseCsv_tabDelimiter_splitsOnTab', () => {
    expect(parseCsv('a\tb,c\n1\t2', '\t').rows).toEqual([['a', 'b,c'], ['1', '2']]);
  });

  it('parseCsv_delimiterNotOneChar_throwsWithValue', () => {
    expect(() => parseCsv('a,b', ',,')).toThrow(/",,"/);
    expect(() => parseCsv('a,b', '')).toThrow(/""/);
  });
});

describe('detectDelimiter', () => {
  it('detectDelimiter_semicolonLine_semicolon', () => {
    expect(detectDelimiter('nombre;edad;ciudad', 'datos.csv')).toBe(';');
  });

  it('detectDelimiter_commaInsideQuotes_notCounted', () => {
    expect(detectDelimiter('"a,b,c,d";e', 'datos.csv')).toBe(';');
    expect(detectDelimiter('"a;b;c;d",e', 'datos.csv')).toBe(',');
  });

  it('detectDelimiter_tsvName_tab', () => {
    expect(detectDelimiter('a,b,c', 'datos.tsv')).toBe('\t');
    expect(detectDelimiter('a;b;c', 'DATOS.TSV')).toBe('\t');
  });

  it('detectDelimiter_noDelimiterOrTie_comma', () => {
    expect(detectDelimiter('solo', 'datos.csv')).toBe(',');
    expect(detectDelimiter('a,b;c', 'datos.csv')).toBe(',');
    expect(detectDelimiter('', 'datos.csv')).toBe(',');
  });
});
