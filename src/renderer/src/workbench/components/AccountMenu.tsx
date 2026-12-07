import { useLocalPopover } from '../localPopovers';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { menuDirectionFor, menuVariantsFor } from '../motionPresets';
import { MENU_PANEL_CLASS } from './menuSkin';
import type { Account } from '../types';
import { MenuItem } from './TabContextMenu';
import { useT } from '../../i18n/uiLanguage';

// Menu contextual del avatar de una cuenta en la cabecera: «Gestionar cuentas» abre Ajustes › Cuentas con esa cuenta
// elegida (el color, el nombre y eliminarla se hacen allí). Mismo patron que TabContextMenu (portal, clamp,
// Escape/clic fuera).
export function AccountMenu({
  account,
  x,
  y,
  onClose,
}: {
  readonly account: Account;
  readonly x: number;
  readonly y: number;
  readonly onClose: () => void;
}): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: MENU_WIDTH_PX, height: 0 });
  useLocalPopover(true); // el menu existe solo abierto
  const openSettings = useWorkbenchStore((s) => s.openSettings);
  const t = useT();

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu !== null) setSize({ width: menu.offsetWidth, height: menu.offsetHeight });
  }, []);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"], button')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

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
        aria-label={t('accounts.menu.aria', { alias: account.alias })}
        data-account-menu="true"
        style={{ position: 'fixed', left, top, zIndex: 9999, width: MENU_WIDTH_PX }}
        className={`overflow-hidden ${MENU_PANEL_CLASS}`}
      >
        <MenuItem onClick={() => { openSettings('accounts', { kind: 'account', accountId: account.id }); onClose(); }}>
          {t('accounts.menu.manage')}
        </MenuItem>
      </motion.div>
    </>,
    document.body,
  );
}

const MENU_WIDTH_PX = 220;
const MENU_MARGIN_PX = 10;
