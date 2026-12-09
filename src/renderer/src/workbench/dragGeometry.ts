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
