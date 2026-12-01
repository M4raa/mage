// Memoria del desplazamiento del hilo por pestaña: dónde estaba el usuario al irse, para volver al mismo sitio.

// «Abajo del todo» (sigue el final) o «leyendo»: la primera fila visible y cuánto de ella quedaba cortado por arriba.
export type ChatScrollSpot =
  | { readonly kind: 'bottom' }
  | { readonly kind: 'row'; readonly rowKey: string; readonly offsetPx: number };

export interface MeasuredRow {
  readonly key: string;
  readonly top: number;
  readonly bottom: number;
}

export interface RestoreLocation {
  readonly index: number;
  readonly align: 'start';
  readonly offset: number;
}

// Primera fila (en el orden dado) que aún asoma por el borde superior de la vista. Una fila que termina justo en el
// borde ya no se ve: cuenta la siguiente.
export function firstVisibleRow(rows: readonly MeasuredRow[], viewportTop: number): { readonly rowKey: string; readonly offsetPx: number } | null {
  const row = rows.find((candidate) => candidate.bottom > viewportTop);
  return row === undefined ? null : { rowKey: row.key, offsetPx: Math.round(viewportTop - row.top) };
}

// Dónde montar la lista al volver: `null` si no hay nada que restaurar (sin memoria, abajo, o la fila ya no existe) y
// entonces manda el comportamiento de siempre, el final.
export function restoreLocation(spot: ChatScrollSpot | undefined, rowKeys: readonly string[]): RestoreLocation | null {
  if (spot === undefined || spot.kind === 'bottom') return null;
  const index = rowKeys.indexOf(spot.rowKey);
  return index < 0 ? null : { index, align: 'start', offset: spot.offsetPx };
}
