// Ventana del hilo: de una conversación grande se pintan las últimas filas y, al llegar arriba, un tramo más. La ventana
// se ancla por CLAVE de fila (no por índice): lo que llegue detrás (turno en vivo) o delante (el resto de la transcripción)
// no la mueve, y la lista virtual no salta. Ver docs/arquitectura/interfaz-chat.md#desplazamiento-y-memoria-del-scroll.

// Filas por tramo: con las de la cola de la transcripción (`TRANSCRIPT_TAIL_ENTRIES` en main) sobra para llenar la vista.
export const CHAT_WINDOW_ROWS = 100;

// Primera fila pintada y cuántas filas quedaban desde ella hasta el final cuando se fijó.
export interface ChatWindowAnchor {
  readonly key: string;
  readonly fromEnd: number;
}

// Índice de la primera fila que se pinta: la del ancla si sigue existiendo; si su fila ya no está (la frontera de la cola
// al llegar la transcripción entera), la misma distancia al final; sin ancla, el último tramo.
export function chatWindowStart(keys: readonly string[], anchor: ChatWindowAnchor | null): number {
  if (anchor === null) return Math.max(0, keys.length - CHAT_WINDOW_ROWS);
  const at = keys.indexOf(anchor.key);
  return at >= 0 ? at : Math.max(0, keys.length - anchor.fromEnd);
}

export function anchorAt(keys: readonly string[], start: number): ChatWindowAnchor | null {
  const key = keys[start];
  return key === undefined ? null : { key, fromEnd: keys.length - start };
}

// Ancla tras pedir un tramo más arriba; null si ya se pinta desde la primera fila.
export function anchorOneTramoUp(keys: readonly string[], start: number): ChatWindowAnchor | null {
  if (start <= 0) return null;
  return anchorAt(keys, Math.max(0, start - CHAT_WINDOW_ROWS));
}

// Ancla para que la fila `index` quede dentro de la ventana (saltar a una coincidencia de la búsqueda).
export function anchorIncludingRow(keys: readonly string[], start: number, index: number): ChatWindowAnchor | null {
  return anchorAt(keys, index >= 0 && index < start ? index : start);
}
