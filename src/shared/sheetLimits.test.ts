import { describe, expect, it } from 'vitest';
import { MAX_SHEET_CELLS, MAX_SHEET_COLS, MAX_SHEET_ROWS, sheetRowFits } from './sheetLimits';

describe('sheetRowFits', () => {
  it('sheetRowFits_firstRowFullWidth_true', () => {
    expect(sheetRowFits(0, 0, MAX_SHEET_COLS)).toBe(true);
  });

  it('sheetRowFits_exactlyFillsCellBudget_true', () => {
    expect(sheetRowFits(99, MAX_SHEET_CELLS - MAX_SHEET_COLS, MAX_SHEET_COLS)).toBe(true);
  });

  it('sheetRowFits_oneCellOverBudget_false', () => {
    expect(sheetRowFits(99, MAX_SHEET_CELLS - MAX_SHEET_COLS + 1, MAX_SHEET_COLS)).toBe(false);
  });

  it('sheetRowFits_rowCapReached_false', () => {
    expect(sheetRowFits(MAX_SHEET_ROWS, 0, 1)).toBe(false);
  });

  it('sheetRowFits_lastRowUnderCap_true', () => {
    expect(sheetRowFits(MAX_SHEET_ROWS - 1, 0, 1)).toBe(true);
  });

  it('sheetRowFits_customCaps_usesThem', () => {
    expect(sheetRowFits(2, 4, 2, { maxRows: 3, maxCells: 6 })).toBe(true);
    expect(sheetRowFits(2, 5, 2, { maxRows: 3, maxCells: 6 })).toBe(false);
  });
});
