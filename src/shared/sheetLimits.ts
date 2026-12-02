// Topes de las hojas de cálculo que enseña Ficheros, compartidos por el CSV (se parte en el renderer) y el XLSX (se lee
// en main): una tabla de más de esto no cabe en pantalla, y pintar millones de celdas congelaría la interfaz.
export const MAX_SHEET_ROWS = 1000;
export const MAX_SHEET_COLS = 200;
