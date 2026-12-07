import { useRef } from 'react';
import { MIN_ZONE_SIZE_PX, RESIZE_STEP_PX, resolveResize, snapToMagnets, type Anchor } from '@shared/panelLayout';

// Durante el arrastre se muta una variable CSS directamente sobre el nodo de la zona, sin despachar al store
// en cada `pointermove`; se confirma (onCommit → store → IPC) solo al soltar o, con teclado, en cada pulsación.
// Hay una variable por eje: ver docs/arquitectura/interfaz.md#invariantes-y-trampas.
export const DOCK_ZONE_SIZE_VAR = '--dock-zone-size';
export const DOCK_SPLIT_SIZE_VAR = '--dock-split-size';

// Grosor del divisor en px. En right/bottom el divisor exterior se pinta antes del pane (`handleFirst` en
// DockZone), así que el borde del pane queda desplazado este mismo grosor; lo que deba alinearse con ese borde
// (p. ej. ContextFooterConnected en RightDock) necesita el mismo desplazamiento. Debe coincidir con `w-[Npx]` /
// `h-[Npx]` de abajo.
export const RESIZE_HANDLE_THICKNESS_PX = 3;

// Dos ejes sobre el mismo mecanismo de arrastre y teclado:
// - 'outer' (por defecto): redimensiona la zona contra el centro. left/right en vertical; bottom en horizontal.
// - 'split': redimensiona el reparto entre `a` y `b` de la misma stripe; eje contrario al 'outer', y el arrastre
//   siempre crece `a` hacia derecha/abajo (sin el signo por lado del eje 'outer').
export type ResizeAxis = 'outer' | 'split';

function orientationFor(anchor: Anchor, axis: ResizeAxis): 'vertical' | 'horizontal' {
  const outerOrientation = anchor === 'bottom' ? 'horizontal' : 'vertical';
  if (axis === 'outer') return outerOrientation;
  return outerOrientation === 'horizontal' ? 'vertical' : 'horizontal';
}

function dragSignFor(anchor: Anchor, axis: ResizeAxis): 1 | -1 {
  if (axis === 'split') return 1;
  return anchor === 'left' ? 1 : -1;
}

// Tope superior del resize: una fracción del viewport disponible, para que ninguna zona colapse el centro ni las
// demás. Clave por orientación y no por anchor: el eje 'split' de left/right reparte alto (innerHeight), igual
// que el 'outer' de bottom.
const MAX_ZONE_FRACTION = 0.6;
// El eje 'split' reparte entre `a` y `b` del mismo borde: con el 0,6 del 'outer', `b` quedaba con un suelo de
// ≈ 40 % imposible de bajar. Con 0,85, `a` crece casi hasta el final y `b` encoge sin colapsar a 0.
const MAX_SPLIT_FRACTION = 0.85;

function viewportPxFor(orientation: 'vertical' | 'horizontal'): number {
  return orientation === 'horizontal' ? window.innerHeight : window.innerWidth;
}

function maxSizePx(orientation: 'vertical' | 'horizontal', axis: ResizeAxis): number {
  const fraction = axis === 'split' ? MAX_SPLIT_FRACTION : MAX_ZONE_FRACTION;
  return Math.max(MIN_ZONE_SIZE_PX, Math.floor(viewportPxFor(orientation) * fraction));
}

// Alt o Mayús durante el arrastre desactivan los imanes.
const magnetsOff = (e: { readonly altKey: boolean; readonly shiftKey: boolean }): boolean => e.altKey || e.shiftKey;

function clientPosOf(orientation: 'vertical' | 'horizontal', e: { readonly clientX: number; readonly clientY: number }): number {
  return orientation === 'vertical' ? e.clientX : e.clientY;
}

export interface ZoneResizeHandleProps {
  readonly anchor: Anchor;
  readonly sizePx: number;
  readonly paneRef: React.RefObject<HTMLElement | null>;
  readonly onCommit: (sizePx: number) => void;
  readonly ariaLabel: string;
  readonly axis?: ResizeAxis; // por defecto 'outer'
  // Variable CSS a mutar en vivo (DOCK_ZONE_SIZE_VAR para 'outer', DOCK_SPLIT_SIZE_VAR para 'split'):
  // explícita para no acoplar este componente a dónde vive cada variable.
  readonly sizeVar?: string;
  // Divisoria visible: 1 px del color del borde (como SplitPaneResizeHandle) con el agarre de
  // RESIZE_HANDLE_THICKNESS_PX en un `::after` transparente. Sin ella el divisor ocupa su grosor entero y deja
  // ver el fondo de la ventana (lo usa el reparto entre dos zonas).
  readonly hairline?: boolean;
}

// Con `hairline`, la caja mide 1 px y el agarre sobresale 1 px por cada lado del eje del divisor.
const HAIRLINE_GRAB_VERTICAL = 'w-px after:inset-y-0 after:-left-px after:-right-px';
const HAIRLINE_GRAB_HORIZONTAL = 'h-px after:inset-x-0 after:-top-px after:-bottom-px';
const HAIRLINE_BASE = "relative z-10 bg-mg-border after:absolute after:content-[''] hover:bg-mg-focus focus-visible:bg-mg-focus";

function skinFor(hairline: boolean, orientation: 'vertical' | 'horizontal'): string {
  const vertical = orientation === 'vertical';
  const cursor = vertical ? 'cursor-col-resize' : 'cursor-row-resize';
  if (!hairline) return `bg-transparent hover:bg-mg-focus focus-visible:bg-mg-focus ${cursor}`;
  return `${HAIRLINE_BASE} ${vertical ? HAIRLINE_GRAB_VERTICAL : HAIRLINE_GRAB_HORIZONTAL} ${cursor}`;
}

export function ZoneResizeHandle({ anchor, sizePx, paneRef, onCommit, ariaLabel, axis = 'outer', sizeVar = DOCK_ZONE_SIZE_VAR, hairline = false }: ZoneResizeHandleProps): React.JSX.Element {
  const orientation = orientationFor(anchor, axis);
  const dragSign = dragSignFor(anchor, axis);
  const max = maxSizePx(orientation, axis);
  const dragStartRef = useRef<{ readonly pos: number; readonly size: number } | null>(null);

  const sizeFromPointer = (clientPos: number, free: boolean): number => {
    const drag = dragStartRef.current;
    if (drag === null) return sizePx;
    const raw = drag.size + (clientPos - drag.pos) * dragSign;
    const snapped = free ? raw : snapToMagnets(raw, viewportPxFor(orientation), { minPx: MIN_ZONE_SIZE_PX, maxPx: max });
    return Math.min(Math.max(snapped, MIN_ZONE_SIZE_PX), max);
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>): void => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStartRef.current = { pos: clientPosOf(orientation, e), size: sizePx };

    const onMove = (ev: PointerEvent): void => {
      paneRef.current?.style.setProperty(sizeVar, `${sizeFromPointer(clientPosOf(orientation, ev), magnetsOff(ev))}px`);
    };
    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      if (dragStartRef.current === null) return;
      onCommit(sizeFromPointer(clientPosOf(orientation, ev), magnetsOff(ev)));
      dragStartRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  // Solo se escucha el par de flechas que tiene sentido para la orientación del borde.
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    const relevantKeys = orientation === 'vertical' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown'];
    if (![...relevantKeys, 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    onCommit(resolveResize(sizePx, e.key, MIN_ZONE_SIZE_PX, max, RESIZE_STEP_PX)); // teclado: inmediato
  };

  return (
    <div
      role="separator"
      aria-orientation={orientation}
      aria-label={ariaLabel}
      aria-valuenow={sizePx}
      aria-valuemin={MIN_ZONE_SIZE_PX}
      aria-valuemax={max}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      style={hairline ? undefined : orientation === 'vertical' ? { width: RESIZE_HANDLE_THICKNESS_PX } : { height: RESIZE_HANDLE_THICKNESS_PX }}
      // Sin `hairline` es invisible en reposo: el grosor (3 px) no baja, pero el relleno solo se pinta con el
      // puntero o el foco encima. Con `hairline` la línea de 1 px se ve siempre y el agarre sigue siendo de 3 px.
      className={`shrink-0 outline-none transition-colors duration-100 ease-out ${skinFor(hairline, orientation)}`}
    />
  );
}
