import { useLayoutEffect, useState, type RefObject } from 'react';
import type { MenuDirection } from './motionPresets';

// Colocación de los menús que se abren en un punto (el clic en un botón del borde): se miden ya pintados, no con un alto
// estimado, que se quedaba corto en cuanto cambiaba la piel o el número de filas.

export interface MenuPlacement {
  readonly left: number;
  readonly top: number;
  // Lo más alto que puede medir sin salirse; con más contenido, el menú hace scroll.
  readonly maxHeight: number;
  readonly direction: MenuDirection;
}

interface Size {
  readonly width: number;
  readonly height: number;
}

// Aire mínimo entre el menú y los bordes de la ventana.
export const MENU_VIEWPORT_MARGIN_PX = 8;

function assertFinite(label: string, values: readonly number[]): void {
  if (values.some((value) => !Number.isFinite(value))) throw new Error(`${label} no válido: ${JSON.stringify(values.map(String))}`);
}

// Hacia `prefer` desde el punto si cabe; si no, hacia el otro lado; si tampoco, pegado al margen de abajo.
function placeVertically(y: number, height: number, viewportHeight: number, prefer: MenuDirection): { readonly top: number; readonly direction: MenuDirection } {
  const m = MENU_VIEWPORT_MARGIN_PX;
  const fitsBelow = y + height + m <= viewportHeight;
  const fitsAbove = y - height >= m;
  if (prefer === 'up' && fitsAbove) return { top: y - height, direction: 'up' };
  if (fitsBelow) return { top: y, direction: 'down' };
  if (fitsAbove) return { top: y - height, direction: 'up' };
  return { top: Math.max(m, viewportHeight - m - height), direction: 'up' };
}

// Dónde se pinta un menú abierto en `point` que mide `size` (0 × 0 mientras no se ha medido) dentro de `viewport`. Un
// menú que se abre encima de lo que lo abre (las pestañas de encima del input) prefiere `up`.
export function pointMenuPlacement(point: { readonly x: number; readonly y: number }, size: Size, viewport: Size, prefer: MenuDirection = 'down'): MenuPlacement {
  assertFinite('Punto del menú', [point.x, point.y]);
  assertFinite('Tamaño del menú', [size.width, size.height]);
  assertFinite('Ventana', [viewport.width, viewport.height]);
  if (viewport.width < 0 || viewport.height < 0) throw new Error(`Ventana no válida: ${viewport.width}×${viewport.height}`);
  const m = MENU_VIEWPORT_MARGIN_PX;
  const maxHeight = Math.max(0, viewport.height - 2 * m);
  const vertical = placeVertically(point.y, Math.min(size.height, maxHeight), viewport.height, prefer);
  const left = point.x + size.width + m <= viewport.width ? point.x : Math.max(m, viewport.width - m - size.width);
  return { left, top: vertical.top, maxHeight, direction: vertical.direction };
}

// Mide el menú antes del pintado y lo coloca; lo vuelve a medir si cambia de tamaño abierto (una confirmación dentro del
// menú, una entrada que llega tarde). `offsetWidth/Height` y no `getBoundingClientRect`: el menú entra con una escala y el
// rect mentiría a mitad de la transición (la escala tampoco dispara el ResizeObserver).
export function usePointMenuPlacement(menuRef: RefObject<HTMLElement | null>, x: number, y: number, prefer: MenuDirection = 'down'): MenuPlacement {
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu === null) return undefined;
    const measure = (): void => {
      const width = menu.offsetWidth;
      const height = menu.offsetHeight;
      setSize((previous) => (previous.width === width && previous.height === height ? previous : { width, height }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(menu);
    return () => observer.disconnect();
  }, [menuRef]);
  return pointMenuPlacement({ x, y }, size, { width: window.innerWidth, height: window.innerHeight }, prefer);
}
