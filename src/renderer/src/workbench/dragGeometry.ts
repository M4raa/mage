// Geometría del arrastre de iconos (laterales y avatares de cuenta). Recibe un rectángulo plano y no un elemento
// para poder probarla sin DOM.

export type DragAxis = 'vertical' | 'horizontal';

export interface DragRect {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

// ¿Cae el puntero en la mitad «de antes» del icono (arriba en vertical, izquierda en horizontal)? Decide si la suelta
// va antes o después de él; el centro exacto cuenta como «después».
export function isBeforeHalf(rect: DragRect, clientX: number, clientY: number, orientation: DragAxis): boolean {
  if (orientation === 'vertical') return clientY < rect.top + rect.height / 2;
  return clientX < rect.left + rect.width / 2;
}

export type DropZone = 'before' | 'merge' | 'after';

// Fracción central del icono que mete en carpeta: con la mitad, el 25 % de cada borde sigue siendo reordenar.
export const MERGE_ZONE_FRACTION = 0.5;

// Zona del icono bajo el puntero, a lo largo del eje de la barra: el borde de antes, el centro (meter en carpeta) o el
// borde de después. El límite exacto entre dos zonas cuenta como la de después, igual que en `isBeforeHalf`.
export function dropZoneOf(rect: DragRect, clientX: number, clientY: number, orientation: DragAxis): DropZone {
  const size = orientation === 'vertical' ? rect.height : rect.width;
  if (!(size > 0)) throw new Error(`dropZoneOf: el icono no tiene tamaño en el eje ${orientation}: ${JSON.stringify(rect)}`);
  const offset = orientation === 'vertical' ? (clientY - rect.top) / size : (clientX - rect.left) / size;
  const edge = (1 - MERGE_ZONE_FRACTION) / 2;
  if (offset < edge) return 'before';
  return offset < 1 - edge ? 'merge' : 'after';
}
