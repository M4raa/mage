import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import { ACCOUNT_FOLDER_NAME_MAX } from '@shared/settings';
import { accountKey } from '../accountLayout';
import type { DragAxis } from '../dragGeometry';
import { useDialogA11y } from '../a11y/useDialogA11y';
import { useLocalPopover } from '../localPopovers';
import { usePointMenuPlacement } from '../menuPlacement';
import type { Account } from '../types';
import { useT } from '../../i18n/uiLanguage';
import { loginDot, loginLabel } from './accountBadge';
import { DRAGGING_OPACITY, DropLine, LoginDot, SIZE, dropMergeClass, openContextMenuFromKey, useAccountDragSource, useAccountDragStore, type AccountDrag } from './accountBarParts';

// Carpetas de la barra de cuentas, con el aspecto de las de iOS: un cuadrado translúcido con las primeras cuentas en
// miniatura y, al pulsarlo, una capa flotante con sus cuentas grandes y su nombre. Ver
// docs/arquitectura/cuentas.md#carpetas-del-inicio.

export interface AccountFolderView {
  readonly folderId: string;
  readonly name: string;
  readonly accounts: readonly Account[];
}

export const FOLDER_PREVIEW_MAX = 4;

// Miniatura de 9 px con esquinas de 3 px y 2 px de hueco: la cuadrícula de 2 × 2 mide 20 px dentro de los 24 que
// deja el borde del botón.
const PREVIEW_TILE_CLASS = 'h-[9px] w-[9px] rounded-[3px]';
const PREVIEW_GRID_CLASS = 'grid-cols-[9px_9px] gap-[2px]';

// Alguna de sus cuentas sin login válido: el color de aviso, sin distinguir cuál (eso lo dice la carpeta abierta).
const FOLDER_WARN_DOT = { className: '', style: { background: 'var(--mg-warn)' } } as const;

function folderButtonOf(folderId: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-account-folder="${CSS.escape(folderId)}"]`);
}

// La carpeta en la barra, del tamaño de un avatar. No lleva `aria-pressed`: no es una cuenta que se elija (la
// comprobación de GUI cuenta las cuentas por ese atributo). Se arrastra solo para reordenar.
export function AccountFolderButton({
  folder,
  activeAccountId,
  drag,
  expanded,
  onOpen,
  onContextMenu,
}: {
  readonly folder: AccountFolderView;
  readonly activeAccountId: string;
  readonly drag: AccountDrag;
  readonly expanded: boolean;
  readonly onOpen: () => void;
  readonly onContextMenu: (x: number, y: number) => void;
}): React.JSX.Element {
  const t = useT();
  const reducedMotion = useReducedMotion() === true;
  const source = useAccountDragSource(drag);
  const active = folder.accounts.find((account) => account.id === activeAccountId);
  const label = t('accounts.folder.aria', { name: folder.name, count: folder.accounts.length });
  const style: React.CSSProperties = active === undefined ? {} : { outline: `2px solid ${active.accent.base}`, outlineOffset: 1 };
  if (source.dragging) style.opacity = DRAGGING_OPACITY;
  return (
    <button
      {...source.props}
      type="button"
      onClick={onOpen}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => openContextMenuFromKey(e, onContextMenu)}
      style={style}
      aria-haspopup="dialog"
      aria-expanded={expanded}
      aria-label={label}
      data-tip={label}
      data-account-folder={folder.folderId}
      data-drop-merge={drag.dropMerge ? 'true' : undefined}
      className={`relative grid shrink-0 place-content-center rounded-mg-ctl border border-mg-body/20 bg-mg-body/15 backdrop-blur-sm transition-[filter,opacity,scale,box-shadow] duration-150 ease-out hover:brightness-110 ${PREVIEW_GRID_CLASS} ${dropMergeClass(drag.dropMerge, reducedMotion)} ${SIZE}`}
    >
      {folder.accounts.slice(0, FOLDER_PREVIEW_MAX).map((account) => (
        <span key={account.id} aria-hidden="true" data-folder-preview={account.id} className={PREVIEW_TILE_CLASS} style={{ background: account.accent.solid }} />
      ))}
      {folder.accounts.some((account) => account.loginStatus !== 'logged_in') && <LoginDot dot={FOLDER_WARN_DOT} />}
      <DropLine drag={drag} />
    </button>
  );
}

// Esquinas de la carpeta abierta (más redondas que un diálogo, como en iOS), separación con la carpeta y ancho: cuatro
// columnas de 64 px con 8 px de hueco y 16 px de relleno.
const PANEL_RADIUS_PX = 18;
const PANEL_GAP_PX = 6;
const PANEL_WIDTH_PX = 312;
// Entrada con escala desde la carpeta.
const PANEL_ENTER_SCALE = 0.9;
const PANEL_ENTER_S = 0.15;
// Opacidad de la carpeta abierta mientras se arrastra uno de sus mosaicos: deja ver la barra donde se suelta.
const PANEL_DRAGGING_OPACITY = 0.35;
// Agarre de la imagen de arrastre de un mosaico: más o menos el centro de su monograma de 44 px.
const TILE_GRAB_PX = 28;

export interface AccountFolderPanelProps {
  readonly folder: AccountFolderView;
  readonly axis: DragAxis;
  readonly startEditing: boolean;
  readonly activeAccountId: string;
  readonly onSwitch: (accountId: string) => void;
  readonly onRename: (name: string) => void;
  readonly onTileContextMenu: (account: Account, x: number, y: number) => void;
  readonly onClose: () => void;
}

// La carpeta abierta: capa flotante anclada a la carpeta (debajo en la cabecera, a la derecha en el raíl), con el foco
// atrapado y devuelto, Escape y clic fuera para cerrar. Mientras se arrastra uno de sus mosaicos NO se desmonta (quitar
// o mover el origen del arrastre mata el gesto en Chromium): se vuelve transparente a los clics y se cierra al acabar.
export function AccountFolderPanel(props: AccountFolderPanelProps): React.JSX.Element {
  const { folder, axis, onClose } = props;
  const titleId = useId();
  const reducedMotion = useReducedMotion() === true;
  const panelRef = useDialogA11y({ onClose });
  useLocalPopover(true); // la capa existe solo abierta
  const draggingTile = useTileDragClosesPanel(folder, onClose);
  const point = useFolderAnchorPoint(folder.folderId, axis);
  const placement = usePointMenuPlacement(panelRef, point.x, point.y);
  const hidden = reducedMotion ? { opacity: 0 } : { opacity: 0, scale: PANEL_ENTER_SCALE };
  return createPortal(
    <div className={draggingTile ? 'pointer-events-none' : ''}>
      <div className="fixed inset-0 z-[9996]" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <motion.div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-account-folder-panel={folder.folderId}
        initial={hidden}
        animate={{ opacity: draggingTile ? PANEL_DRAGGING_OPACITY : 1, scale: 1 }}
        exit={hidden}
        transition={{ duration: PANEL_ENTER_S, ease: 'easeOut' }}
        style={{ position: 'fixed', left: placement.left, top: placement.top, zIndex: 9997, width: PANEL_WIDTH_PX, borderRadius: PANEL_RADIUS_PX, transformOrigin: 'top left' }}
        className="flex flex-col gap-[14px] border border-mg-border-pop bg-mg-popover/80 p-[16px] text-mg-body mg-shadow-pop backdrop-blur-md"
      >
        <FolderName id={titleId} name={folder.name} startEditing={props.startEditing} onRename={props.onRename} />
        <div className="grid grid-cols-4 gap-[8px]">
          {folder.accounts.map((account) => (
            <FolderTile key={account.id} account={account} axis={axis} active={account.id === props.activeAccountId} onSwitch={props.onSwitch} onContextMenu={props.onTileContextMenu} />
          ))}
        </div>
      </motion.div>
    </div>,
    document.body,
  );
}

// Punto de anclaje junto a la carpeta, medido en su botón antes del primer pintado: sirve igual al abrirla con un clic
// que al crearla desde el menú, cuando el botón nace en el mismo render que la capa. Al desmontar, si el foco se ha
// quedado en <body> (lo tenía un menú que ya no está), vuelve a la carpeta.
function useFolderAnchorPoint(folderId: string, axis: DragAxis): { readonly x: number; readonly y: number } {
  const [point, setPoint] = useState({ x: 0, y: 0 });
  useLayoutEffect(() => {
    const rect = folderButtonOf(folderId)?.getBoundingClientRect();
    if (rect === undefined) return;
    setPoint(axis === 'horizontal' ? { x: rect.left, y: rect.bottom + PANEL_GAP_PX } : { x: rect.right + PANEL_GAP_PX, y: rect.top });
  }, [folderId, axis]);
  useEffect(
    () => () => {
      window.setTimeout(() => {
        if (document.activeElement === null || document.activeElement === document.body) folderButtonOf(folderId)?.focus();
      }, 0);
    },
    [folderId],
  );
  return point;
}

// ¿Se está arrastrando un mosaico de esta carpeta? Cuando el arrastre acaba (suelto o cancelado), la carpeta se cierra.
function useTileDragClosesPanel(folder: AccountFolderView, onClose: () => void): boolean {
  const memberKeys = useMemo(() => new Set(folder.accounts.map((account) => accountKey(account.id))), [folder.accounts]);
  const draggingTile = useAccountDragStore((s) => s.dragging !== null && memberKeys.has(s.dragging.key));
  const wasDragging = useRef(false);
  useEffect(() => {
    if (draggingTile) {
      wasDragging.current = true;
      return;
    }
    if (!wasDragging.current) return;
    wasDragging.current = false;
    onClose();
  }, [draggingTile, onClose]);
  return draggingTile;
}

// El nombre en grande; pulsarlo lo convierte en un campo. Enter o perder el foco guardan; Escape, o el texto vacío o
// igual, dejan el de antes.
function FolderName({ id, name, startEditing, onRename }: { readonly id: string; readonly name: string; readonly startEditing: boolean; readonly onRename: (name: string) => void }): React.JSX.Element {
  const t = useT();
  const [editing, setEditing] = useState(startEditing);
  // Al abrir, el foco lo pone `useDialogA11y`, que antes anota a quién devolverlo; un `autoFocus` en ese primer montaje
  // se le adelantaría. Después de un cambio de modo sí lo lleva el elemento nuevo, para que el foco no caiga a <body>.
  const [focusOnMount, setFocusOnMount] = useState(false);
  // Enter desmonta el campo y el desmontaje puede traer un `blur`: solo cuenta el primero.
  const settled = useRef(false);
  const finish = (value: string | null): void => {
    if (settled.current) return;
    settled.current = true;
    const next = value?.trim() ?? '';
    if (next.length > 0 && next !== name) onRename(next);
    setFocusOnMount(true);
    setEditing(false);
  };
  if (!editing) {
    return (
      <h2 id={id} className="min-w-0">
        <button
          type="button"
          autoFocus={focusOnMount}
          onClick={() => {
            settled.current = false;
            setFocusOnMount(true);
            setEditing(true);
          }}
          data-tip={t('accounts.folder.renameTip')}
          className="max-w-full truncate rounded-mg-ctl px-[4px] text-left text-ui-display font-semibold text-mg-text hover:bg-mg-hover"
        >
          {name}
        </button>
      </h2>
    );
  }
  return (
    <h2 id={id} className="min-w-0">
      <input
        autoFocus={focusOnMount}
        data-account-folder-name="true"
        defaultValue={name}
        maxLength={ACCOUNT_FOLDER_NAME_MAX}
        aria-label={t('accounts.folder.nameField')}
        onFocus={(e) => e.currentTarget.select()}
        onBlur={(e) => {
          // Solo cuenta si el foco sigue fuera en el tick siguiente: el doble montaje de los efectos en desarrollo
          // devuelve el foco a quien abrió la carpeta y lo recupera en el mismo tick, y eso no es perderlo.
          const input = e.currentTarget;
          window.setTimeout(() => {
            if (document.activeElement !== input) finish(input.value);
          }, 0);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            finish(e.currentTarget.value);
          }
          if (e.key !== 'Escape') return;
          // Escape solo cancela el nombre: no cierra la carpeta ni llega al atajo global.
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }}
        className="w-full rounded-mg-ctl border border-mg-focus bg-mg-window px-[4px] text-ui-display font-semibold text-mg-text outline-none"
      />
    </h2>
  );
}

// Una cuenta de la carpeta abierta: monograma grande del color de la cuenta, su punto de login y su nombre debajo.
function FolderTile({
  account,
  axis,
  active,
  onSwitch,
  onContextMenu,
}: {
  readonly account: Account;
  readonly axis: DragAxis;
  readonly active: boolean;
  readonly onSwitch: (accountId: string) => void;
  readonly onContextMenu: (account: Account, x: number, y: number) => void;
}): React.JSX.Element {
  const t = useT();
  const source = useAccountDragSource({ key: accountKey(account.id), axis, dropLine: null, dropMerge: false, onDragOverItem: ignoreDragOver, grabPx: TILE_GRAB_PX });
  const openMenu = (x: number, y: number): void => onContextMenu(account, x, y);
  const label = t('accounts.switcher.accountAria', { alias: account.alias, provider: account.provider, login: loginLabel(account) });
  return (
    <button
      {...source.props}
      type="button"
      onClick={() => onSwitch(account.id)}
      onContextMenu={(e) => {
        e.preventDefault();
        openMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => openContextMenuFromKey(e, openMenu)}
      aria-label={label}
      data-tip={`${account.alias} · ${account.provider} · ${loginLabel(account)}`}
      data-folder-tile={account.id}
      style={source.dragging ? { opacity: DRAGGING_OPACITY } : undefined}
      className="flex min-w-0 flex-col items-center gap-[6px] rounded-mg-ctl p-[4px] transition-colors duration-90 ease-out hover:bg-mg-hover"
    >
      <span
        className="relative flex h-[44px] w-[44px] items-center justify-center rounded-mg-card text-ui-hero font-bold text-mg-monogram-ink"
        style={{ background: account.accent.solid, ...(active ? { outline: `2px solid ${account.accent.base}`, outlineOffset: 2 } : {}) }}
      >
        {account.monogram}
        <LoginDot dot={loginDot(account)} />
      </span>
      <span className="w-full truncate text-center text-ui-sm text-mg-body">{account.alias}</span>
    </button>
  );
}

// Un mosaico no recibe sueltas: mientras se arrastra, la carpeta abierta es transparente a los clics.
function ignoreDragOver(): void {
  // sin destino
}
