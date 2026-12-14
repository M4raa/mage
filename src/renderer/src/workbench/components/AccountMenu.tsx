import { useLocalPopover } from '../localPopovers';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { menuDirectionFor, menuVariantsFor } from '../motionPresets';
import { MENU_PANEL_CLASS } from './menuSkin';
import type { Account } from '../types';
import type { DragAxis } from '../dragGeometry';
import { MenuItem } from './TabContextMenu';
import { useT } from '../../i18n/uiLanguage';

// Mover el avatar un paso con el teclado, alternativa al arrastre: a la izquierda/derecha en la cabecera y
// arriba/abajo en el raíl. El extremo deshabilita su dirección.
export interface AccountMenuMove {
  readonly axis: DragAxis;
  readonly canBefore: boolean;
  readonly canAfter: boolean;
  readonly onStep: (direction: -1 | 1) => void;
}

// Entrada de carpeta del menú de una cuenta: «Crear carpeta» si está suelta, «Sacar de la carpeta» si está dentro.
export interface AccountMenuEntry {
  readonly label: string;
  readonly onSelect: () => void;
}

const STEP_LABELS = {
  horizontal: { before: 'accounts.menu.moveLeft', after: 'accounts.menu.moveRight' },
  vertical: { before: 'accounts.menu.moveUp', after: 'accounts.menu.moveDown' },
} as const;

// Menu contextual del avatar de una cuenta en la barra de cuentas: moverla, su entrada de carpeta, ocultarla del inicio
// (no la activa, que siempre se ve) y «Gestionar cuentas», que abre Ajustes › Cuentas con esa cuenta elegida (el color,
// el nombre y eliminarla se hacen allí).
export function AccountMenu({
  account,
  x,
  y,
  move,
  folderEntry,
  onClose,
}: {
  readonly account: Account;
  readonly x: number;
  readonly y: number;
  readonly move: AccountMenuMove | null;
  readonly folderEntry: AccountMenuEntry | null;
  readonly onClose: () => void;
}): React.JSX.Element {
  const openSettings = useWorkbenchStore((s) => s.openSettings);
  const canHide = useWorkbenchStore((s) => s.activeAccountId !== account.id);
  const setAccountHidden = useWorkbenchStore((s) => s.setAccountHidden);
  const t = useT();
  const run = closingWith(onClose);
  return (
    <ContextMenuShell x={x} y={y} ariaLabel={t('accounts.menu.aria', { alias: account.alias })} marker={{ 'data-account-menu': 'true' }} onClose={onClose}>
      <MoveEntries move={move} run={run} />
      {folderEntry !== null && <MenuItem onClick={run(folderEntry.onSelect)}>{folderEntry.label}</MenuItem>}
      {canHide && <MenuItem onClick={run(() => setAccountHidden(account.id, true))}>{t('accounts.menu.hideFromHome')}</MenuItem>}
      <MenuItem onClick={run(() => openSettings('accounts', { kind: 'account', accountId: account.id }))}>
        {t('accounts.menu.manage')}
      </MenuItem>
    </ContextMenuShell>
  );
}

// Menú contextual de una carpeta de la barra: renombrarla, deshacerla y moverla como un avatar.
export function AccountFolderMenu({
  name,
  x,
  y,
  move,
  onRename,
  onDissolve,
  onClose,
}: {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly move: AccountMenuMove;
  readonly onRename: () => void;
  readonly onDissolve: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const t = useT();
  const run = closingWith(onClose);
  return (
    <ContextMenuShell x={x} y={y} ariaLabel={t('accounts.folder.menuAria', { name })} marker={{ 'data-account-folder-menu': 'true' }} onClose={onClose}>
      <MenuItem onClick={run(onRename)}>{t('accounts.folder.rename')}</MenuItem>
      <MenuItem onClick={run(onDissolve)}>{t('accounts.folder.dissolve')}</MenuItem>
      <MoveEntries move={move} run={run} />
    </ContextMenuShell>
  );
}

function closingWith(onClose: () => void) {
  return (action: () => void) => (): void => {
    action();
    onClose();
  };
}

function MoveEntries({ move, run }: { readonly move: AccountMenuMove | null; readonly run: (action: () => void) => () => void }): React.JSX.Element | null {
  const t = useT();
  if (move === null) return null;
  return (
    <>
      <MenuItem disabled={!move.canBefore} onClick={run(() => move.onStep(-1))}>
        {t(STEP_LABELS[move.axis].before)}
      </MenuItem>
      <MenuItem disabled={!move.canAfter} onClick={run(() => move.onStep(1))}>
        {t(STEP_LABELS[move.axis].after)}
      </MenuItem>
    </>
  );
}

// Caja de los dos menús: mismo patrón que TabContextMenu (portal, clamp, Escape/clic fuera). Al montar enfoca la primera
// opción, porque se abre también con el teclado.
function ContextMenuShell({
  x,
  y,
  ariaLabel,
  marker,
  onClose,
  children,
}: {
  readonly x: number;
  readonly y: number;
  readonly ariaLabel: string;
  readonly marker: Readonly<Record<string, string>>;
  readonly onClose: () => void;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const menuRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: MENU_WIDTH_PX, height: 0 });
  useLocalPopover(true); // el menu existe solo abierto

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu !== null) setSize({ width: menu.offsetWidth, height: menu.offsetHeight });
  }, []);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled]), button:not([disabled])')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const left = Math.max(0, Math.min(x, window.innerWidth - size.width - MENU_MARGIN_PX));
  const top = Math.max(0, Math.min(y, window.innerHeight - size.height - MENU_MARGIN_PX));

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998]" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <motion.div
        variants={menuVariantsFor(menuDirectionFor(y, top))}
        initial="initial"
        animate="animate"
        exit="exit"
        ref={menuRef}
        role="menu"
        aria-label={ariaLabel}
        {...marker}
        style={{ position: 'fixed', left, top, zIndex: 9999, width: MENU_WIDTH_PX }}
        className={`overflow-hidden ${MENU_PANEL_CLASS}`}
      >
        {children}
      </motion.div>
    </>,
    document.body,
  );
}

const MENU_WIDTH_PX = 220;
const MENU_MARGIN_PX = 10;
