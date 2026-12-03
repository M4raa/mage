// Topes de las hojas de cálculo que enseña Ficheros, compartidos por el CSV (se parte en el renderer) y el XLSX (se lee
// en main): una tabla de más de esto no cabe en pantalla, y pintar millones de celdas congelaría la interfaz. La tabla no
// se virtualiza, así que el tope sale de una medida: 100 × 200 = 20 000 celdas se pintan en ≈0,5 s en la app construida
// (1000 × 200 tardaban 3,9 s; 150 filas, 0,7–0,9 s). Se mide con la comprobación «una hoja llena se pinta en menos de 1 s».
export const MAX_SHEET_ROWS = 100;
export const MAX_SHEET_COLS = 200;
