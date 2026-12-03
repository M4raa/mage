// Topes de las hojas de cálculo que enseña Ficheros, compartidos por el CSV (se parte en el renderer) y el XLSX (se lee
// en main): una tabla de más de esto no cabe en pantalla, y pintar millones de celdas congelaría la interfaz. La tabla no
// se virtualiza, así que el tope sale de una medida: 20 000 celdas se pintan en ≈0,5 s en la app construida (200 000
// tardaban 3,9 s; 30 000, 0,7–0,9 s). El tope es de CELDAS y no de filas: una hoja estrecha, que es lo normal, llega a
// MAX_SHEET_ROWS filas, y una ancha se queda en MAX_SHEET_CELLS / columnas. Se mide con la comprobación «una hoja llena se
// pinta en menos de 1 s».
export const MAX_SHEET_ROWS = 1000;
export const MAX_SHEET_COLS = 200;
export const MAX_SHEET_CELLS = 20_000;

export interface SheetCaps {
  readonly maxRows: number;
  readonly maxCells: number;
}

export const SHEET_CAPS: SheetCaps = { maxRows: MAX_SHEET_ROWS, maxCells: MAX_SHEET_CELLS };

// ¿Entra una fila más? `admittedRows` filas (con las vacías intermedias) y `admittedCells` celdas ya admitidas; `rowCells` son
// las de la fila nueva, ya recortada a MAX_SHEET_COLS. La primera siempre entra: MAX_SHEET_COLS cabe en MAX_SHEET_CELLS. Quien
// recibe un «no» deja de admitir filas, aunque alguna posterior fuese más estrecha: la tabla es un prefijo de la hoja.
export function sheetRowFits(admittedRows: number, admittedCells: number, rowCells: number, caps: SheetCaps = SHEET_CAPS): boolean {
  return admittedRows < caps.maxRows && admittedCells + rowCells <= caps.maxCells;
}
