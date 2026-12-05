import { useLocalPopover } from '../localPopovers';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { isArrowNavKey, nextIndexForArrow } from '../a11y/keyboardNav';
import { menuVariantsFor } from '../motionPresets';
import { MENU_ITEM_CLASS, MENU_PANEL_CLASS } from './menuSkin';

export interface DropdownOption {
  readonly value: string;
  readonly label: string;
  // Color de acento (punto delante de la etiqueta), p. ej. el de una cuenta.
  readonly accent?: string;
  // Una línea de explicación bajo la etiqueta (lo que hace un modo de permiso en su proveedor).
  readonly description?: string;
}

const MENU_WIDTH_PX = 170;
// Con explicaciones el menú se ensancha para que quepan en dos o tres líneas.
const DESCRIBED_MENU_WIDTH_PX = 280;
const MENU_ITEM_HEIGHT_PX = 28;
const DESCRIBED_ITEM_HEIGHT_PX = 64;
const MENU_PADDING_PX = 10;
const MENU_GAP_PX = 4;
const VIEWPORT_MARGIN_PX = 8;

export interface Viewport {
  readonly width: number;
  readonly height: number;
}

// Posición fija del popover respecto al trigger. Pura para poder probar el caso del trigger pegado al fondo
// (PromptBar): el menú no cabe debajo y se vuelca hacia arriba anclado al botón, no suelto contra el borde de la ventana.
export function dropdownMenuPosition(
  rect: DOMRect | undefined,
  optionCount: number,
  viewport: Viewport,
  described = false,
): { readonly left: number; readonly top: number } {
  if (rect === undefined) return { left: 0, top: 0 };
  const menuHeight = optionCount * (described ? DESCRIBED_ITEM_HEIGHT_PX : MENU_ITEM_HEIGHT_PX) + MENU_PADDING_PX;
  const fitsBelow = rect.bottom + menuHeight + MENU_GAP_PX <= viewport.height;
  return {
    left: Math.min(rect.left, viewport.width - (described ? DESCRIBED_MENU_WIDTH_PX : MENU_WIDTH_PX)),
    top: fitsBelow
      ? rect.bottom + MENU_GAP_PX
      : Math.max(VIEWPORT_MARGIN_PX, rect.top - menuHeight - MENU_GAP_PX),
  };
}

// Lo que pinta una opción: la etiqueta sola, con su punto de acento, o con su explicación debajo.
function OptionContent({ option }: { readonly option: DropdownOption }): React.JSX.Element {
  if (option.description !== undefined) {
    return (
      <span className="flex min-w-0 flex-col gap-[2px]">
        <span>{option.label}</span>
        <span data-option-description="true" className="whitespace-normal text-ui-xs font-normal leading-[1.35] text-mg-muted">
          {option.description}
        </span>
      </span>
    );
  }
  if (option.accent === undefined) return <>{option.label}</>;
  return (
    <span className="inline-flex items-center gap-[6px]">
      <span aria-hidden="true" className="h-[7px] w-[7px] flex-none rounded-full" style={{ background: option.accent }} />
      <span className="truncate">{option.label}</span>
    </span>
  );
}

// Selector propio en lugar del `<select>` nativo: su popup nativo se pinta siempre por encima de cualquier capa
// propia (un tooltip quedaría detrás) y no se arregla con z-index porque el navegador lo renderiza fuera del DOM.
// Mismo patrón de popover que PanelMoveMenu y ConversationContextMenu (portal a body, z-index propio, cierra con
// Escape o clic fuera): al vivir en nuestro stacking context, un tooltip nunca queda detrás.
export function Dropdown({
  value,
  options,
  onChange,
  ariaLabel,
  tip,
  triggerClassName = '',
  bare = false,
  leading,
  triggerData,
}: {
  readonly value: string;
  readonly options: readonly DropdownOption[];
  readonly onChange: (value: string) => void;
  readonly ariaLabel: string;
  readonly tip?: string;
  readonly triggerClassName?: string;
  // Sin píldora: sin borde ni relleno de etiqueta, para ir como texto en una línea (la sublínea de la pestaña).
  readonly bare?: boolean;
  // Algo que va delante de la etiqueta en el disparador (el icono de la rama de git).
  readonly leading?: React.ReactNode;
  // Atributos `data-*` del disparador (los usa la verificación de la interfaz para localizarlo).
  readonly triggerData?: Readonly<Record<`data-${string}`, string>>;
}): React.JSX.Element {
  const [open, setOpen] = useState(false);
  useLocalPopover(open);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const selectedLabel = options.find((o) => o.value === value)?.label ?? value;

  const close = (): void => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-value="${CSS.escape(value)}"]`)?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const onListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!isArrowNavKey(e.key)) return;
    e.preventDefault();
    const items = listRef.current?.querySelectorAll<HTMLElement>('[role="option"]');
    if (items === undefined || items.length === 0) return;
    const current = Array.from(items).indexOf(document.activeElement as HTMLElement);
    const nextIndex = nextIndexForArrow(items.length, Math.max(0, current), e.key);
    items[nextIndex]?.focus();
  };

  const triggerRect = triggerRef.current?.getBoundingClientRect();
  const described = options.some((o) => o.description !== undefined);
  const { left, top } = dropdownMenuPosition(triggerRect, options.length, {
    width: window.innerWidth,
    height: window.innerHeight,
  }, described);
  // Volcado sobre el disparador (pegado al fondo): crece hacia arriba desde su borde inferior.
  const direction = triggerRect !== undefined && top < triggerRect.top ? 'up' : 'down';

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        data-tip={tip}
        {...triggerData}
        className={`shrink-0 cursor-pointer self-center ${bare ? 'rounded-[4px] px-[3px]' : 'rounded-full border border-mg-border-ctrl px-[8px] py-[2px]'} bg-transparent text-ui-sm text-mg-text outline-none transition-colors duration-90 ease-out ${triggerClassName}`}
      >
        {leading === undefined ? (
          selectedLabel
        ) : (
          <span className="inline-flex items-center gap-[5px]">
            {leading}
            <span className="truncate">{selectedLabel}</span>
          </span>
        )}
      </button>
      {createPortal(
        // AnimatePresence VA DENTRO del portal, no envolviendolo: un createPortal(...) no es un
        // elemento React valido (React.isValidElement devuelve false), asi que si AnimatePresence lo
        // recibe como hijo directo lo descarta en silencio y el popover nunca llega al DOM (medido por
        // CDP: aria-expanded pasaba a true pero no aparecia ningun nodo con role="listbox"). Aqui
        // dentro el hijo condicional es un Fragment, que si es un elemento valido.
        <AnimatePresence>
          {open && (
            <>
              <div className="fixed inset-0 z-[9998]" onClick={close} />
              <motion.div
                variants={menuVariantsFor(direction)}
                initial="initial"
                animate="animate"
                exit="exit"
                ref={listRef}
                role="listbox"
                aria-label={ariaLabel}
                onKeyDown={onListKeyDown}
                style={{ position: 'fixed', left, top, zIndex: 9999 }}
                className={`max-h-[70vh] ${described ? 'w-[280px]' : 'w-[170px]'} overflow-y-auto ${MENU_PANEL_CLASS}`}
              >
                {options.map((o) => (
                  <button
                    key={o.value}
                    role="option"
                    data-value={o.value}
                    aria-selected={o.value === value}
                    tabIndex={o.value === value ? 0 : -1}
                    onClick={() => {
                      // Como el <select> nativo: reelegir la opción puesta no es un cambio (el selector
                      // de modelo avisaba «Modelo cambiado» al reelegir Opus sobre `opus[1m]`).
                      if (o.value !== value) onChange(o.value);
                      close();
                    }}
                    // La elegida, con el par selección/tinta que el tema garantiza a 4,5:1; `text-mg-focus` era el color del anillo de foco y en algunos temas no se leía sin pasar el ratón.
                    className={`${MENU_ITEM_CLASS} ${o.value === value ? 'bg-mg-sel font-bold text-mg-sel-ink' : ''}`}
                  >
                    <OptionContent option={o} />
                  </button>
                ))}
              </motion.div>
            </>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
