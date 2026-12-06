import { useLocalPopover } from '../../localPopovers';
import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import type { MoveDestination } from '../../panels/panelLayoutOps';
import { menuVariantsFor } from '../../motionPresets';
import { usePointMenuPlacement } from '../../menuPlacement';
import { Icon } from '../Icon';
import { MENU_ITEM_CLASS, MENU_ITEM_DISABLED_CLASS, MENU_PANEL_CLASS } from '../menuSkin';
import { useT } from '../../../i18n/uiLanguage';

const STEP_ITEMS = [
  { direction: -1, key: 'up', label: 'menu.dock.moveUp', icon: 'arrowUp' },
  { direction: 1, key: 'down', label: 'menu.dock.moveDown', icon: 'arrowDown' },
] as const;

// Menú de mover panel (cabecera «Mover «título»») de un icono de stripe. Mismo patrón que ConversationContextMenu; al montar enfoca el primer
// elemento porque se abre también por teclado: ver docs/arquitectura/interfaz.md#invariantes-y-trampas
export function PanelMoveMenu({
  panelTitle,
  destinations,
  x,
  y,
  onClose,
  onSelect,
  onHide,
  stepOptions,
  onStep,
}: {
  readonly panelTitle: string;
  readonly destinations: readonly MoveDestination[];
  readonly x: number;
  readonly y: number;
  readonly onClose: () => void;
  readonly onSelect: (destination: MoveDestination) => void;
  // «Esconder icono»: saca el panel de la barra sin llevarlo a ningún destino.
  readonly onHide: () => void;
  // «Subir/Bajar»: reordenar el icono dentro de su zona con teclado (alternativa al arrastre). Un
  // extremo de la lista deshabilita su direccion.
  readonly stepOptions: { readonly up: boolean; readonly down: boolean };
  readonly onStep: (direction: -1 | 1) => void;
}): React.JSX.Element {
  const t = useT();
  const menuRef = useRef<HTMLDivElement>(null);
  useLocalPopover(true); // el menu existe solo abierto

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const { left, top, maxHeight, direction } = usePointMenuPlacement(menuRef, x, y);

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
        aria-label={t('menu.dock.movePanelLabel', { title: panelTitle })}
        style={{ position: 'fixed', left, top, maxHeight, zIndex: 9999 }}
        className={`w-[190px] overflow-y-auto ${MENU_PANEL_CLASS}`}
      >
        <div className="truncate px-[9px] py-[5px] text-ui-xs text-mg-muted">{t('menu.dock.movePanelHeading', { title: panelTitle })}</div>
        <div className="my-[3px] h-px bg-mg-border-subtle" />
        {STEP_ITEMS.map((item) => (
          <button
            key={item.direction}
            role="menuitem"
            disabled={!stepOptions[item.key]}
            onClick={() => {
              onStep(item.direction);
              onClose();
            }}
            className={`${MENU_ITEM_CLASS} ${MENU_ITEM_DISABLED_CLASS}`}
          >
            <Icon name={item.icon} size={12} />
            {t(item.label)}
          </button>
        ))}
        <div className="my-[3px] h-px bg-mg-border-subtle" />
        {destinations.map((d) => (
          <button
            key={`${d.anchor}-${d.zone}`}
            role="menuitem"
            onClick={() => {
              onSelect(d);
              onClose();
            }}
            className={MENU_ITEM_CLASS}
          >
            {d.label}
          </button>
        ))}
        {/* Separado de los destinos: no es «mover a», es «no estar en ningún sitio». Sin confirmación: no
            destruye nada (el panel vuelve al menú «Añadir panel»). */}
        <div className="my-[3px] h-px bg-mg-border-subtle" />
        <button
          role="menuitem"
          onClick={() => {
            onHide();
            onClose();
          }}
          className={MENU_ITEM_CLASS}
        >
          <span>
            {t('menu.dock.hideIcon')}
            <span className="block text-ui-xs text-mg-muted">{t('menu.dock.hideIconHint')}</span>
          </span>
        </button>
      </motion.div>
    </>,
    document.body,
  );
}
