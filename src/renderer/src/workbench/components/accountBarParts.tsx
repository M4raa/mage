import type { DragAxis } from '../dragGeometry';
import { createDragStore } from '../panels/dragState';

// Piezas de la barra de cuentas que comparten los avatares (AccountSwitcher.tsx) y las carpetas (AccountFolder.tsx).

// Mime propio del arrastre de avatares, como el de los iconos de panel (`DRAG_MIME` de dock/Stripe.tsx). Lleva la
// clave del elemento en la barra (accountLayout.ts).
export const ACCOUNT_DRAG_MIME = 'application/x-mage-account-key';

// El elemento que se arrastra, compartido por los avatares, las carpetas y la zona de suelta (ver panels/dragState.ts).
export const useAccountDragStore = createDragStore<{ readonly key: string }>();

// Alto y ancho de los controles de la cabecera: la franja mide 32 px, así que 26 la llena dejando 3 px de aire
// arriba y abajo. Se comparte con el botón de «añadir» y con las carpetas para que la fila quede alineada.
export const SIZE = 'h-[26px] w-[26px]';

// Punto de agarre de la imagen de arrastre: el centro del avatar (la mitad de `SIZE`); en la píldora, su monograma.
const DRAG_IMAGE_OFFSET_PX = 13;

// Opacidad del elemento que se arrastra, la misma que la de un icono lateral.
export const DRAGGING_OPACITY = 0.4;

export type DropSide = 'before' | 'after';

export interface AccountDrag {
  readonly key: string;
  readonly axis: DragAxis;
  readonly dropLine: DropSide | null;
  // El puntero está en el centro y soltar mete en carpeta: el destino crece en vez de pintar la línea.
  readonly dropMerge: boolean;
  readonly onDragOverItem: (e: React.DragEvent<HTMLButtonElement>, key: string) => void;
  // Agarre de la imagen de arrastre si no es el de un avatar (los mosaicos de la carpeta abierta son más grandes).
  readonly grabPx?: number;
}

// Lo que hace arrastrable a un elemento de la barra. Mismo gesto que los iconos laterales: la imagen se fija en el
// `dragstart` con el elemento aún en su sitio y el estado se publica en el tick SIGUIENTE (publicarlo dentro del
// `dragstart` cambia el DOM y Chromium mata el gesto). El estado se limpia también en el `drop`: el orden de `drop` y
// `dragend` no está garantizado.
export function useAccountDragSource(drag: AccountDrag | null) {
  const startDrag = useAccountDragStore((s) => s.start);
  const endDrag = useAccountDragStore((s) => s.end);
  const dragging = useAccountDragStore((s) => drag !== null && s.dragging?.key === drag.key);
  if (drag === null) return { dragging: false, props: {} };
  const grab = drag.grabPx ?? DRAG_IMAGE_OFFSET_PX;
  const props = {
    draggable: true,
    'data-account-key': drag.key,
    onDragStart: (e: React.DragEvent<HTMLButtonElement>): void => {
      e.dataTransfer.setData(ACCOUNT_DRAG_MIME, drag.key);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setDragImage(e.currentTarget, grab, grab);
      window.setTimeout(() => startDrag({ key: drag.key }), 0);
    },
    onDragEnd: () => endDrag(),
    onDragOver: (e: React.DragEvent<HTMLButtonElement>) => drag.onDragOverItem(e, drag.key),
  };
  return { dragging, props };
}

// Señal de «meter en carpeta» sobre el destino: crece a 1,1 (sin escala con movimiento reducido) con un halo
// translúcido de carpeta detrás. Quien la usa lleva `scale` y `box-shadow` en su transición.
export function dropMergeClass(dropMerge: boolean, reducedMotion: boolean): string {
  if (!dropMerge) return '';
  return reducedMotion ? 'ring-[3px] ring-mg-body/25' : 'scale-110 ring-[3px] ring-mg-body/25';
}

// Línea de inserción de 2 px en el hueco entre avatares, superpuesta: no mueve nada.
export function DropLine({ drag }: { readonly drag: AccountDrag | null }): React.JSX.Element | null {
  if (drag === null || drag.dropLine === null) return null;
  const line = DROP_LINES[drag.axis][drag.dropLine];
  return <span aria-hidden="true" data-drop-line={line.side} className={`pointer-events-none absolute rounded-full bg-mg-focus ${line.place}`} />;
}

const DROP_LINES = {
  horizontal: {
    before: { side: 'left', place: 'inset-y-[2px] -left-[3px] w-[2px]' },
    after: { side: 'right', place: 'inset-y-[2px] -right-[3px] w-[2px]' },
  },
  vertical: {
    before: { side: 'top', place: 'inset-x-[2px] -top-[3px] h-[2px]' },
    after: { side: 'bottom', place: 'inset-x-[2px] -bottom-[3px] h-[2px]' },
  },
} as const;

// Atajo de teclado del menú contextual: Shift+F10 o la tecla de menú (contrato de pestañas e iconos del dock).
export function openContextMenuFromKey(e: React.KeyboardEvent<HTMLButtonElement>, onContextMenu: (x: number, y: number) => void): void {
  if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
  e.preventDefault();
  const rect = e.currentTarget.getBoundingClientRect();
  onContextMenu(rect.left, rect.bottom);
}

// Punto de estado en la esquina de un avatar o de una carpeta; el color lo da `loginDot` (accountBadge.ts).
export function LoginDot({ dot }: { readonly dot: { readonly className: string; readonly style?: React.CSSProperties } }): React.JSX.Element {
  return (
    <span
      aria-hidden="true"
      className={`absolute -bottom-[2px] -right-[2px] h-[8px] w-[8px] rounded-full border-2 border-mg-rail ${dot.className}`}
      style={dot.style}
    />
  );
}
