import { useRef, useState } from 'react';
import { isArrowNavKey, nextIndexForArrow } from '../../a11y/keyboardNav';
import type { PanelDefinition } from '../../panels/panelRegistry';
import type { PanelId, ZoneKey } from '@shared/panelLayout';
import { usePanelDragStore } from '../../panels/dragState';
import { resolveDropBeforeId } from '../../panels/panelLayoutOps';
import { Icon } from '../Icon';
import { AnimatedIcon } from '../AnimatedIcon';
import { useT } from '../../../i18n/uiLanguage';

// Mime propio del arrastre de iconos entre zonas y bordes. El «⋮» visible al final de la stripe no mueve
// iconos: añade un panel que hoy no está en este borde.
export const DRAG_MIME = 'application/x-mage-panel-id';

// El panel que se arrastra vive en `usePanelDragStore` (panels/dragState.ts) y no en una variable de módulo:
// todas las zonas deben enterarse a la vez para reservar su hueco al empezar el arrastre.

export interface StripeProps {
  readonly ariaLabel: string;
  readonly zoneAPanels: readonly PanelDefinition[];
  readonly zoneAActiveId: PanelId | null;
  readonly zoneBPanels: readonly PanelDefinition[];
  readonly zoneBActiveId: PanelId | null;
  // El caller decide qué significa «pulsar este icono» (abrir, cambiar de activo o cerrar) según cuántos
  // paneles comparten la zona.
  readonly onToggle: (zone: ZoneKey, panelId: PanelId) => void;
  // Mover panel: el dock sabe renderizar el menú con los destinos reales y llamar a movePanel; Stripe solo
  // avisa de la intención con la posición del clic, sin conocer el store de layout.
  readonly onRequestMove: (zone: ZoneKey, panelId: PanelId, x: number, y: number) => void;
  // Soltar un icono arrastrado sobre esta zona. El caller resuelve a qué anchor/zone corresponde.
  // `beforeId`: icono ante el que cae (null = al final), para reordenar dentro de la misma zona.
  readonly onDropPanel: (zone: ZoneKey, panelId: PanelId, beforeId: PanelId | null) => void;
  // Paneles que no viven en ningún icono de este borde y se pueden añadir. Vacío => sin botón «⋮».
  readonly addablePanels: readonly PanelDefinition[];
  readonly onRequestAdd: (x: number, y: number) => void;
  // Ids de panel con un punto de aviso sobre su icono (p. ej. `permissions` con un permiso pendiente).
  readonly badgedPanelIds?: ReadonlySet<PanelId>;
  readonly className?: string;
  // Tercera posición «abajo», distinta de la zona `b` del mismo borde: sus iconos viven en esta stripe pero
  // apuntan al panel compartido de abajo (anchor `bottom`), por eso llega como callbacks sueltos. Omitir
  // `thirdPanels` (o dejarlo vacío) no pinta nada.
  readonly thirdPanels?: readonly PanelDefinition[];
  readonly thirdActiveId?: PanelId | null;
  readonly onToggleThird?: (panelId: PanelId) => void;
  readonly onRequestMoveThird?: (panelId: PanelId, x: number, y: number) => void;
  readonly onDropThird?: (panelId: PanelId, beforeId: PanelId | null) => void;
}

// Caja fija del icono de un panel (16 px, rejilla de la suite): mismo tamaño en todos, sin depender del glifo.
export const PANEL_ICON_PX = 16;

const STRIPE_BUTTON_SELECTOR = 'button[data-stripe-btn="true"]';

// Punto de agarre de la imagen de arrastre dentro del icono (28x28): su centro.
const DRAG_IMAGE_OFFSET_PX = 14;

// Ancho de una columna de iconos: 4 px de aire a cada lado + el icono de 28 + el píxel del borde (que sale del
// hueco de contenido por `box-sizing: border-box`; con 36 quedaban 27 px útiles y salía una barra horizontal).
// En un solo sitio porque lo usan esta barra y la del raíl izquierdo, que vive dentro de AccountRail.
export const STRIPE_WIDTH_CLASS = 'w-[37px]';
export const STRIPE_PAD_CLASS = 'p-[4px]';

// Contenedor que scrollea los iconos cuando no caben. `overflow-x-hidden` es explícito y la barra se oculta con
// `mg-noscrollbar` (index.css), no con utilidades de Tailwind (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
export const STRIPE_SCROLL_CLASS = 'min-h-0 flex-1 overflow-y-auto overflow-x-hidden mg-noscrollbar';

// Roving tabindex compartido por cualquier `role="toolbar"` de iconos-panel: la stripe completa o un grupo
// suelto (ver DockZoneToolbar).
function useStripeToolbarKeyDown(): { readonly containerRef: React.RefObject<HTMLDivElement | null>; readonly onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void } {
  const containerRef = useRef<HTMLDivElement>(null);
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!isArrowNavKey(e.key)) return;
    const buttons = containerRef.current?.querySelectorAll<HTMLElement>(STRIPE_BUTTON_SELECTOR);
    if (buttons === undefined || buttons.length === 0) return;
    e.preventDefault();
    const current = Array.from(buttons).indexOf(document.activeElement as HTMLElement);
    const nextIndex = nextIndexForArrow(buttons.length, Math.max(0, current), e.key);
    buttons[nextIndex]?.focus();
  };
  return { containerRef, onKeyDown };
}

// Toolbar mínima para un solo grupo de iconos, sin el envoltorio de <Stripe>: la usa AccountRail, que funde la
// stripe izquierda en su propia columna. Da a esos iconos flechas y `role="toolbar"` como en RightDock/BottomDock.
export function DockZoneToolbar({
  ariaLabel,
  children,
}: {
  readonly ariaLabel: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const { containerRef, onKeyDown } = useStripeToolbarKeyDown();
  return (
    <div ref={containerRef} role="toolbar" aria-label={ariaLabel} aria-orientation="vertical" onKeyDown={onKeyDown}>
      {children}
    </div>
  );
}

// Línea entre grupos de iconos (arriba / medio / abajo). El color no sale de `--color-mg-border`, que muchos
// temas importados no rellenan: se deriva del color de texto (`bg-mg-body` al 30 %), que contrasta con el fondo
// de su tema porque todo tema trae `foreground`.
export function StripeSeparator(): React.JSX.Element {
  return <div aria-hidden="true" className="my-[3px] h-px w-full shrink-0 bg-mg-body opacity-30" />;
}

// `role="toolbar"` y no `tablist`: puede haber una zona abierta por cada zona, así que no es selección única.
// La zona `a` va al principio y la `b` al final, con un separador flexible entre medias. Sin paneles en ninguna
// zona, la stripe no se pinta.
export function Stripe({
  ariaLabel,
  zoneAPanels,
  zoneAActiveId,
  zoneBPanels,
  zoneBActiveId,
  onToggle,
  onRequestMove,
  onDropPanel,
  addablePanels,
  onRequestAdd,
  badgedPanelIds,
  className = '',
  thirdPanels = [],
  thirdActiveId = null,
  onToggleThird,
  onRequestMoveThird,
  onDropThird,
}: StripeProps): React.JSX.Element | null {
  const t = useT();
  // El hook va antes de la guarda: la stripe pasa de pintar a no pintar en una actualización (al mover su
  // último icono a otro borde) y llamarlo tras el `return null` rompe el orden de hooks.
  // Roving tabindex sobre todos los botones-icono (ambas zonas y «añadir») con a11y/keyboardNav.ts.
  const { containerRef, onKeyDown } = useStripeToolbarKeyDown();
  if (zoneAPanels.length === 0 && zoneBPanels.length === 0 && addablePanels.length === 0 && thirdPanels.length === 0) return null;

  return (
    <div
      ref={containerRef}
      role="toolbar"
      aria-label={ariaLabel}
      aria-orientation="vertical"
      onKeyDown={onKeyDown}
      className={`flex flex-col ${STRIPE_WIDTH_CLASS} min-h-0 items-center gap-[2px] bg-mg-rail ${STRIPE_PAD_CLASS} ${className}`}
    >
      {/* Los iconos van en un contenedor que scrollea y los controles de abajo («añadir») fuera, siempre a la
          vista: si no, con muchos paneles la columna crecía por encima del alto de la ventana y el scroll
          pasaba a la página. */}
      <div data-stripe-scroll="true" className={`flex w-full flex-col items-center gap-[2px] ${STRIPE_SCROLL_CLASS}`}>
      <StripeZoneButtons
        panels={zoneAPanels}
        activeId={zoneAActiveId}
        badgedPanelIds={badgedPanelIds}
        onClick={(id) => onToggle('a', id)}
        onRequestMove={(id, x, y) => onRequestMove('a', id, x, y)}
        onDrop={(id, beforeId) => onDropPanel('a', id, beforeId)}
      />
      <StripeSeparator />
      <StripeZoneButtons
        panels={zoneBPanels}
        activeId={zoneBActiveId}
        badgedPanelIds={badgedPanelIds}
        onClick={(id) => onToggle('b', id)}
        onRequestMove={(id, x, y) => onRequestMove('b', id, x, y)}
        onDrop={(id, beforeId) => onDropPanel('b', id, beforeId)}
      />
      <div className="flex-1" />
      {/* Se monta siempre que el caller soporte la tercera posición, aunque esté vacía: sin el grupo en el DOM
          nada escucha `dragover`/`drop` y no se podría arrastrar un icono a ella. */}
      {onDropThird !== undefined && <StripeSeparator />}
      {onDropThird !== undefined && (
        <StripeZoneButtons
          panels={thirdPanels}
          activeId={thirdActiveId}
          onClick={(id) => onToggleThird?.(id)}
          onRequestMove={(id, x, y) => onRequestMoveThird?.(id, x, y)}
          onDrop={onDropThird}
        />
      )}
      </div>
      {addablePanels.length > 0 && (
        <button
          data-stripe-btn="true"
          onClick={(e) => onRequestAdd(e.clientX, e.clientY)}
          aria-label={t('menu.dock.addPanelLabel')}
          data-tip={t('menu.dock.addPanelLabel')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-mg-ctl text-ui-xl text-mg-muted hover:bg-mg-hover hover:text-mg-body"
        >
          <Icon name="ellipsis" size={PANEL_ICON_PX} />
        </button>
      )}
    </div>
  );
}

export function StripeZoneButtons({
  panels,
  activeId,
  onClick,
  onRequestMove,
  onDrop,
  badgedPanelIds,
}: {
  readonly panels: readonly PanelDefinition[];
  readonly activeId: PanelId | null;
  readonly onClick: (panelId: PanelId) => void;
  readonly onRequestMove: (panelId: PanelId, x: number, y: number) => void;
  readonly onDrop: (panelId: PanelId, beforeId: PanelId | null) => void;
  readonly badgedPanelIds?: ReadonlySet<PanelId>;
}): React.JSX.Element {
  // Roving tabindex: el boton activo es el foco por defecto de esta zona; si ninguno lo esta (zona
  // cerrada), cae al primero — nunca deja la zona sin ningun boton alcanzable con Tab.
  const hasActive = panels.some((p) => p.id === activeId);
  const [dragOver, setDragOver] = useState(false);
  // Donde caeria el icono dentro de ESTA zona: sobre que icono esta el puntero y si en su mitad de arriba.
  // Solo alimenta la linea de insercion (superpuesta, no cambia tamaños) y el `beforeId` de la suelta.
  const [target, setTarget] = useState<{ readonly id: PanelId; readonly before: boolean } | null>(null);

  // Zona de suelta: soltar aquí un icono de otra zona lo mueve. El borde de feedback dura solo el `dragover`.
  const onDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    e.preventDefault();
    setDragOver(true);
    if (e.target === e.currentTarget) setTarget(null); // hueco entre iconos o zona vacia: al final
  };
  const onDragOverIcon = (e: React.DragEvent<HTMLButtonElement>, id: PanelId): void => {
    if (!e.dataTransfer.types.includes(DRAG_MIME)) return;
    const before = isUpperHalf(e.currentTarget, e.clientY);
    setTarget((t) => (t !== null && t.id === id && t.before === before ? t : { id, before }));
  };
  const endDrag = usePanelDragStore((s) => s.end);
  const onDropZone = (e: React.DragEvent<HTMLDivElement>): void => {
    const panelId = e.dataTransfer.getData(DRAG_MIME);
    // El destino sale del propio `drop`, no del `target` del último render (medido con verify:gui: un
    // arrastre rápido o sintético mandaba el icono al final).
    const dropped = dropTargetOf(e);
    const beforeId = dropped === null ? null : resolveDropBeforeId(panels.map((p) => p.id), dropped.id, dropped.before);
    setDragOver(false);
    setTarget(null);
    endDrag();
    if (panelId.length === 0) return;
    e.preventDefault();
    onDrop(panelId, beforeId);
  };

  // Hueco fantasma en la posición exacta que ocuparía el icono al soltarlo: al final del grupo, donde lo mete
  // `movePanelToZone`. Se reserva mientras dura el arrastre entero y no solo al pasar por encima: si aparece
  // con el `dragover`, mueve el layout bajo el cursor y entra en bucle (ver panels/dragState y
  // docs/arquitectura/interfaz.md#invariantes-y-trampas). Solo si el icono viene de otra zona.
  const dragging = usePanelDragStore((s) => s.dragging);
  const incoming = dragging !== null && !panels.some((p) => p.id === dragging.id) ? dragging : null;

  // El hueco mínimo de una zona vacía solo se reserva mientras se arrastra, que es cuando hace falta como
  // destino de suelta; en reposo mide 0.
  const minSizeClass = dragging === null ? '' : 'min-h-7';

  return (
    <div
      onDragOver={onDragOver}
      onDragLeave={() => {
        setDragOver(false);
        setTarget(null);
      }}
      onDrop={onDropZone}
      // `min-h` de un icono: sin hijos el div mediría 0x0 y no sería un área de suelta válida.
      // `outline-offset: -2px` no es cosmético: la columna mide justo un icono y un contorno hacia fuera se
      // recortaría (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
      className={`flex flex-col ${minSizeClass} gap-[2px] rounded-mg-ctl outline outline-2 [outline-offset:-2px] transition-[outline-color,background-color] duration-150 ease-out ${dragOver ? 'bg-mg-sel text-mg-sel-ink relative before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark outline-mg-focus' : 'outline-transparent'}`}
    >
      {panels.map((p, i) => (
        <StripeIconButton
          key={p.id}
          panel={p}
          active={p.id === activeId}
          badged={badgedPanelIds?.has(p.id) ?? false}
          tabIndex={p.id === activeId || (!hasActive && i === 0) ? 0 : -1}
          onClick={() => onClick(p.id)}
          onRequestMove={(x, y) => onRequestMove(p.id, x, y)}
          onDragOverIcon={(e) => onDragOverIcon(e, p.id)}
          dropLine={target !== null && target.id === p.id && dragging?.id !== p.id ? (target.before ? 'top' : 'bottom') : null}
        />
      ))}
      {incoming !== null && (
        <span
          aria-hidden="true"
          data-drop-ghost="true"
          // Con el sitio reservado en todas las zonas a la vez, la opacidad es lo único que dice cuál recibiría la suelta.
          className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-mg-ctl border border-dashed border-mg-focus text-ui-xl text-mg-focus transition-opacity duration-150 ease-out ${
            dragOver ? 'opacity-100' : 'opacity-45'
          }`}
        >
          <Icon name={incoming.icon} size={PANEL_ICON_PX} />
        </span>
      )}
    </div>
  );
}

// Icono de un panel: arrastrar y soltar para moverlo; clic derecho o tecla de menú (Shift+F10) abre el menú de mover panel.
function StripeIconButton({
  panel,
  active,
  badged,
  tabIndex,
  onClick,
  onRequestMove,
  onDragOverIcon,
  dropLine,
}: {
  readonly panel: PanelDefinition;
  readonly active: boolean;
  readonly badged: boolean;
  readonly tabIndex: 0 | -1;
  readonly onClick: () => void;
  readonly onRequestMove: (x: number, y: number) => void;
  readonly onDragOverIcon: (e: React.DragEvent<HTMLButtonElement>) => void;
  // Linea de insercion pintada en el borde de arriba/abajo de ESTE icono (superpuesta: no mueve nada).
  readonly dropLine: 'top' | 'bottom' | null;
}): React.JSX.Element {
  const onContextMenu = (e: React.MouseEvent<HTMLButtonElement>): void => {
    e.preventDefault();
    onRequestMove(e.clientX, e.clientY);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    const isMenuKey = e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey);
    if (!isMenuKey) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    onRequestMove(rect.right, rect.top);
  };
  const startDrag = usePanelDragStore((s) => s.start);
  const endDrag = usePanelDragStore((s) => s.end);
  const dragging = usePanelDragStore((s) => s.dragging?.id === panel.id);
  const onDragStart = (e: React.DragEvent<HTMLButtonElement>): void => {
    e.dataTransfer.setData(DRAG_MIME, panel.id);
    e.dataTransfer.effectAllowed = 'move';
    // La imagen del arrastre se fija aquí, con el icono todavía en su sitio: un tick después las zonas
    // reservan su hueco fantasma y el botón se mueve.
    e.dataTransfer.setDragImage(e.currentTarget, DRAG_IMAGE_OFFSET_PX, DRAG_IMAGE_OFFSET_PX);
    // El estado de arrastre se publica en el tick siguiente, no dentro del `dragstart`: reservar los huecos
    // cambia el DOM y puede desplazar el icono mientras Chromium aún arranca el gesto, y el arrastre muere
    // (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
    window.setTimeout(() => startDrag(panel), 0);
  };
  // También en `drop` y no solo en `dragend`: sobre una zona el orden de los dos eventos no está garantizado.
  const onDragEnd = (): void => endDrag();
  return (
    <button
      data-stripe-btn="true"
      data-panel-id={panel.id}
      draggable
      tabIndex={tabIndex}
      onClick={onClick}
      onContextMenu={onContextMenu}
      onKeyDown={onKeyDown}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOverIcon}
      aria-pressed={active}
      aria-label={panel.title}
      data-tip={panel.title}
      data-stripe-attention={badged ? 'true' : undefined}
      className={`relative flex h-7 w-7 shrink-0 items-center justify-center rounded-mg-ctl text-ui-xl transition-opacity duration-150 ease-out hover:text-mg-body ${
        active ? 'bg-mg-sel text-mg-sel-ink before:pointer-events-none before:absolute before:inset-y-0 before:left-0 before:w-[2px] before:bg-mg-sel-mark' : 'text-mg-icon'
      } ${dragging ? 'opacity-40' : ''}`}
    >
      <AnimatedIcon name={panel.icon} size={PANEL_ICON_PX} animation={badged ? 'pulse' : null} />
      {dropLine !== null && (
        <span
          aria-hidden="true"
          data-drop-line={dropLine}
          className={`pointer-events-none absolute left-[2px] right-[2px] h-[2px] rounded-full bg-mg-focus ${dropLine === 'top' ? 'top-0' : 'bottom-0'}`}
        />
      )}
      {badged && <span aria-hidden="true" className="absolute right-[3px] top-[3px] h-[6px] w-[6px] rounded-full bg-mg-warn" />}
    </button>
  );
}

// ¿Cae el puntero en la mitad de arriba del icono? Decide si la suelta va antes o despues de el.
function isUpperHalf(icon: Element, clientY: number): boolean {
  const rect = icon.getBoundingClientRect();
  return clientY < rect.top + rect.height / 2;
}

// Icono sobre el que se suelta (dentro de la zona que atiende la suelta) y en que mitad; null si se
// suelta en un hueco, que significa «al final».
function dropTargetOf(e: React.DragEvent<HTMLElement>): { readonly id: PanelId; readonly before: boolean } | null {
  const icon = (e.target as Element).closest<HTMLElement>('[data-panel-id]');
  if (icon === null || !e.currentTarget.contains(icon)) return null;
  const id = icon.dataset.panelId as PanelId | undefined;
  if (id === undefined) return null;
  return { id, before: isUpperHalf(icon, e.clientY) };
}
