import { useLocalPopover } from '../localPopovers';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useT } from '../../i18n/uiLanguage';
import { motion } from 'motion/react';
import { TAB_COLOR_SWATCH_TRANSITION, menuDirectionFor, menuVariantsFor } from '../motionPresets';
import { MENU_ITEM_CLASS, MENU_ITEM_DANGER_CLASS, MENU_ITEM_DISABLED_CLASS, MENU_PANEL_CLASS } from './menuSkin';
import { TAB_COLOR_COUNT } from '../tabActions';
import type { DropZone } from '../splitLayout';

// Mismo patrón que ConversationContextMenu y PanelMoveMenu (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
// El estado de apertura vive en TabBar, que también envuelve esto en AnimatePresence. «Cerrar todas» no pide
// confirmación: cerrar no es destructivo (una conversación con trabajo en vuelo pasa a segundo plano y todas siguen
// en el historial). «Dividir a…» es la alternativa sin ratón al arrastre: mueve esta pestaña a un panel nuevo junto
// al enfocado.
type SplitLabelKey = 'tabs.menu.splitRight' | 'tabs.menu.splitBottom' | 'tabs.menu.splitLeft' | 'tabs.menu.splitTop';
const SPLIT_OPTIONS: readonly { readonly zone: DropZone; readonly label: SplitLabelKey }[] = [
  { zone: 'right', label: 'tabs.menu.splitRight' },
  { zone: 'bottom', label: 'tabs.menu.splitBottom' },
  { zone: 'left', label: 'tabs.menu.splitLeft' },
  { zone: 'top', label: 'tabs.menu.splitTop' },
];

export function TabContextMenu({
  title,
  pinned,
  colorIndex,
  closableCount,
  inactiveCount,
  canSplit,
  x,
  y,
  onClose,
  onCloseTab,
  onCloseAll,
  onCloseInactive,
  onTogglePinned,
  onPickColor,
  onSplit,
  windows,
  moveBlockedReason,
  onMoveToNewWindow,
  onMoveToWindow,
}: {
  readonly title: string;
  readonly pinned: boolean;
  readonly colorIndex: number | undefined;
  // Cuántas cerraría cada acción en masa: se enseña en el propio item (nunca un «cerrar todas» que no dice
  // cuántas cierra) y a 0 lo deshabilita.
  readonly closableCount: number;
  readonly inactiveCount: number;
  // Falso si esta pestaña ya es la enfocada: dividir un panel con su propio contenido no significa nada.
  // Deshabilita los cuatro «Dividir a…» en vez de esconderlos (un menú que cambia de tamaño desorienta).
  readonly canSplit: boolean;
  readonly x: number;
  readonly y: number;
  readonly onClose: () => void;
  readonly onCloseTab: () => void;
  readonly onCloseAll: () => void;
  readonly onCloseInactive: () => void;
  readonly onTogglePinned: () => void;
  readonly onPickColor: (colorIndex: number | undefined) => void;
  readonly onSplit: (zone: DropZone) => void;
  // Sacar la pestaña a una ventana nueva, o mandarla a una ya abierta. `windows` son las otras ventanas (main ya
  // excluye la actual); vacía = solo se ofrece «ventana nueva».
  readonly windows: readonly { readonly windowId: string }[];
  // Con un turno en marcha no se mueve: los items se desactivan con este motivo.
  readonly moveBlockedReason: string | null;
  readonly onMoveToNewWindow: () => void;
  readonly onMoveToWindow: (windowId: string) => void;
}): React.JSX.Element {
  const t = useT();
  const menuRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: MENU_WIDTH_PX, height: 0 });
  useLocalPopover(true); // el menu existe solo abierto

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu === null) return;
    setSize({ width: menu.offsetWidth, height: menu.offsetHeight });
  }, []);

  useEffect(() => {
    // Se abre tambien por teclado (Shift+F10 / tecla de menu), asi que sin foco dentro seria
    // inoperable sin raton — mismo motivo que en PanelMoveMenu.
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Se acota a la ventana midiendo el menú real (antes del pintado) en vez de descontar un alto aproximado, que
  // depende del contenido. `offsetWidth/Height` y no `getBoundingClientRect`: el popover entra con una escala y el
  // rect mentiría a mitad de la transición. Se mide una sola vez: el contenido no cambia de alto mientras está abierto.
  const left = Math.max(0, Math.min(x, window.innerWidth - size.width - MENU_MARGIN_PX));
  const top = Math.max(0, Math.min(y, window.innerHeight - size.height - MENU_MARGIN_PX));
  const direction = menuDirectionFor(y, top);

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998]" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <motion.div
        variants={menuVariantsFor(direction)}
        initial="initial"
        animate="animate"
        exit="exit"
        ref={menuRef}
        role="menu"
        aria-label={t('tabs.menu.actionsLabel', { title })}
        style={{ position: 'fixed', left, top, zIndex: 9999, width: MENU_WIDTH_PX }}
        className={`overflow-hidden ${MENU_PANEL_CLASS}`}
      >
        {/* Sin fila de título (el menú se abre sobre la pestaña): su nombre sigue en el `aria-label` del menú, que
            es donde lo necesita un lector de pantalla. */}
        <MenuItem onClick={() => { onTogglePinned(); onClose(); }}>{pinned ? t('tabs.menu.unpin') : t('tabs.menu.pin')}</MenuItem>

        <div className="my-[3px] h-px bg-mg-border-subtle" />
        {SPLIT_OPTIONS.map(({ zone, label }) => (
          <MenuItem key={zone} disabled={!canSplit} onClick={() => { onSplit(zone); onClose(); }}>
            {t(label)}
          </MenuItem>
        ))}

        <div className="my-[3px] h-px bg-mg-border-subtle" />
        <MenuItem disabled={moveBlockedReason !== null} tip={moveBlockedReason} onClick={() => { onMoveToNewWindow(); onClose(); }}>
          {t('tabs.menu.moveToNewWindow')}
        </MenuItem>
        {windows.map((w, index) => (
          <MenuItem
            key={w.windowId}
            disabled={moveBlockedReason !== null}
            tip={moveBlockedReason}
            onClick={() => { onMoveToWindow(w.windowId); onClose(); }}
          >
            {t('tabs.menu.moveToWindow', { number: index + 2 })}
          </MenuItem>
        ))}

        <div className="my-[3px] h-px bg-mg-border-subtle" />
        <div className="px-[10px] pt-[2px] text-ui-2xs font-medium text-mg-ter">{t('tabs.menu.colorHeading')}</div>
        <ColorSwatches selected={colorIndex} onPick={(index) => { onPickColor(index); onClose(); }} />

        <div className="my-[3px] h-px bg-mg-border-subtle" />

        <MenuItem onClick={() => { onCloseTab(); onClose(); }}>{t('tabs.menu.close')}</MenuItem>
        <MenuItem
          disabled={inactiveCount === 0}
          onClick={() => { onCloseInactive(); onClose(); }}
        >
          {t('tabs.menu.closeInactive', { count: inactiveCount })}
        </MenuItem>

        <MenuItem disabled={closableCount === 0} danger onClick={() => { onCloseAll(); onClose(); }}>
          {t('tabs.menu.closeAll', { count: closableCount })}
        </MenuItem>
      </motion.div>
    </>,
    document.body,
  );
}

// Ancho del menú (también lo necesita el cálculo de posición) y margen que se le deja al borde de la ventana.
const MENU_WIDTH_PX = 220;
const MENU_MARGIN_PX = 10;

// Fila de muestras de color: los mismos acentos del tema que usan las cuentas, más «sin color» para volver a
// heredar el de la cuenta. Exportada: el menú del avatar de una cuenta la reutiliza con su propia etiqueta.
export function ColorSwatches({
  selected,
  onPick,
  label,
  autoTip,
}: {
  readonly selected: number | undefined;
  readonly onPick: (colorIndex: number | undefined) => void;
  readonly label?: string;
  readonly autoTip?: string;
}): React.JSX.Element {
  const t = useT();
  const groupLabel = label ?? t('tabs.colorSwatches.groupLabel');
  const autoLabel = autoTip ?? t('tabs.colorSwatches.autoTip');
  return (
    <div role="group" aria-label={groupLabel} className="flex flex-wrap items-center gap-[6px] px-[10px] py-[6px]">
      {Array.from({ length: TAB_COLOR_COUNT }, (_, index) => (
        <motion.button
          key={index}
          type="button"
          whileHover={{ scale: 1.15 }}
          transition={TAB_COLOR_SWATCH_TRANSITION}
          onClick={() => onPick(index)}
          aria-label={t('tabs.colorSwatches.swatchLabel', { number: index + 1 })}
          aria-pressed={selected === index}
          className={`h-[16px] w-[16px] rounded-[5px] border ${selected === index ? 'border-mg-focus' : 'border-transparent'}`}
          style={{ background: `var(--mg-accent-${index}-base)` }}
        />
      ))}
      <button
        type="button"
        onClick={() => onPick(undefined)}
        aria-label={autoLabel}
        aria-pressed={selected === undefined}
        data-tip={autoLabel}
        className={`h-[16px] rounded-[5px] border border-dashed px-[5px] text-ui-3xs leading-[14px] text-mg-muted ${
          selected === undefined ? 'border-mg-focus text-mg-body' : 'border-mg-border-ctrl'
        }`}
      >
        {t('tabs.colorSwatches.auto')}
      </button>
    </div>
  );
}

export function MenuItem({
  children,
  onClick,
  disabled = false,
  danger = false,
  tip = null,
}: {
  readonly children: React.ReactNode;
  readonly onClick: () => void;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  // Motivo en el tooltip de un item desactivado (mover con un turno en marcha).
  readonly tip?: string | null;
}): React.JSX.Element {
  return (
    <button
      role="menuitem"
      disabled={disabled}
      onClick={onClick}
      data-tip={tip ?? undefined}
      className={`${danger ? MENU_ITEM_DANGER_CLASS : MENU_ITEM_CLASS} ${MENU_ITEM_DISABLED_CLASS}`}
    >
      {children}
    </button>
  );
}
