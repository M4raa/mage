import { useState, useMemo } from 'react';
import { AnimatePresence, useReducedMotion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import {
  accountKey,
  createFolder,
  defaultFolderName,
  dissolveFolder,
  dropActionFor,
  folderKey,
  homeItemKey,
  layoutAfterDrop,
  materializeLayout,
  moveLayoutItem,
  removeFromFolder,
  renameFolder,
  resolveAccountLayout,
  stepBeforeKey,
  type AccountLayout,
  type DropAction,
  type HomeItem,
  type NewFolder,
} from '../accountLayout';
import { dropZoneOf, isBeforeHalf, type DragAxis, type DropZone } from '../dragGeometry';
import { resolveDropBeforeId } from '../panels/panelLayoutOps';
import type { Account } from '../types';
import { loginDot, loginLabel } from './accountBadge';
import { ACCOUNT_DRAG_MIME, DRAGGING_OPACITY, DropLine, LoginDot, SIZE, dropMergeClass, openContextMenuFromKey, useAccountDragSource, useAccountDragStore, type AccountDrag, type DropSide } from './accountBarParts';
import { AccountFolderButton, AccountFolderPanel } from './AccountFolder';
import { AccountFolderMenu, AccountMenu, type AccountMenuEntry, type AccountMenuMove } from './AccountMenu';
import { AccountMonogram } from './AccountMonogram';
import { AccountQuickMenu, type QuickMenuAnchor } from './AccountQuickMenu';
import { useT } from '../../i18n/uiLanguage';

type FolderItem = Extract<HomeItem<Account>, { kind: 'folder' }>;

// Menú contextual de una cuenta: la de la barra lleva su clave (se mueve); la que está en una carpeta, su carpeta.
interface AccountMenuState {
  readonly account: Account;
  readonly key: string | null;
  readonly folderId: string | null;
  readonly x: number;
  readonly y: number;
}

interface FolderMenuState {
  readonly folderId: string;
  readonly x: number;
  readonly y: number;
}

interface OpenFolderState {
  readonly folderId: string;
  readonly editing: boolean;
}

// Selector de cuenta de la cabecera o del raíl. Sin scroll: con `overflow-x-auto` aparecían barras de scroll dentro de
// una franja de 32 px, peor que el problema que evitaban; los botones ocupan todo el alto disponible y, si algún día no
// caben a lo ancho, la solución será un desplegable. `no-drag` en el contenedor: la cabecera es región de arrastre
// de ventana y sin él el arrastre se come el clic y el arrastre de los avatares; vale para todos los hijos.
export function AccountSwitcher({ orientation }: { readonly orientation: DragAxis }): React.JSX.Element | null {
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const bar = useHomeLayout();
  const drop = useAccountDrop(orientation, bar);
  // Con una conversación abierta de otra cuenta no basta con cambiar la activa.
  const requestAccountSwitch = useWorkbenchStore((s) => s.requestAccountSwitch);
  const openAddAccount = useWorkbenchStore((s) => s.openAddAccount);
  // Menú contextual del avatar: mover, carpeta, ocultar del inicio y gestionar.
  const [menu, setMenu] = useState<AccountMenuState | null>(null);
  const [folderMenu, setFolderMenu] = useState<FolderMenuState | null>(null);
  const [openFolder, setOpenFolder] = useState<OpenFolderState | null>(null);
  // Menú del avatar (cuenta en uso, «Cambiar a», consumo y gestión), anclado a la píldora de la cabecera.
  const [quick, setQuick] = useState<QuickMenuAnchor | null>(null);
  const actions = useFolderActions(bar, orientation, setOpenFolder);
  const t = useT();

  // Sin cuentas descubiertas todavia no se pinta nada: un grupo con solo "＋" en la cabecera es ruido
  // durante el arranque, que dura milisegundos.
  if (bar.items.length === 0) return null;

  const dragFor = (key: string): AccountDrag => ({ key, axis: orientation, dropLine: drop.lineFor(key), dropMerge: drop.mergeFor(key), onDragOverItem: drop.onDragOverItem });
  const renderAccount = (account: Account, key: string | null, folderId: string | null): React.JSX.Element => {
    const props = { account, drag: key === null ? null : dragFor(key), onContextMenu: (x: number, y: number) => setMenu({ account, key, folderId, x, y }) };
    // En la cabecera la cuenta en uso es una píldora con su nombre que abre el menú del avatar; en la tira, un monograma más.
    if (orientation === 'horizontal' && account.id === activeAccountId) return <ActivePill key={account.id} {...props} menuOpen={quick !== null} onOpen={setQuick} />;
    return <CompactAccount key={account.id} {...props} active={account.id === activeAccountId} onClick={() => requestAccountSwitch(account.id)} />;
  };
  // En la cabecera la píldora de la activa sigue fuera, justo delante de su carpeta: es la que abre el menú del avatar.
  // No se arrastra desde ahí; sale de la carpeta con el menú o arrastrando su mosaico.
  const renderFolder = (item: FolderItem): React.JSX.Element[] => {
    const key = homeItemKey(item);
    const button = (
      <AccountFolderButton
        key={key}
        folder={item}
        activeAccountId={activeAccountId}
        drag={dragFor(key)}
        expanded={openFolder?.folderId === item.folderId}
        onOpen={() => setOpenFolder({ folderId: item.folderId, editing: false })}
        onContextMenu={(x, y) => setFolderMenu({ folderId: item.folderId, x, y })}
      />
    );
    const active = orientation === 'horizontal' ? item.accounts.find((account) => account.id === activeAccountId) : undefined;
    return active === undefined ? [button] : [renderAccount(active, null, item.folderId), button];
  };
  const folderById = (folderId: string | undefined): FolderItem | undefined =>
    bar.items.find((item): item is FolderItem => item.kind === 'folder' && item.folderId === folderId);
  const shownFolder = folderById(openFolder?.folderId);
  const menuFolder = folderById(folderMenu?.folderId);

  return (
    <div
      className={`${orientation === 'vertical' ? 'flex flex-col items-center' : 'flex items-center'} gap-[4px] rounded-mg-ctl outline outline-2 [outline-offset:-2px] transition-[outline-color] duration-150 ease-out ${drop.dragOver ? 'outline-mg-focus' : 'outline-transparent'}`}
      data-account-switcher={orientation}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      role="group"
      aria-label={t('accounts.switcher.groupAria')}
      {...drop.zoneHandlers}
    >
      {/* «Añadir cuenta» va a la izquierda de las cuentas y no se arrastra ni recibe. No lleva `aria-pressed` a
          propósito: no es una cuenta seleccionable, y la comprobación de GUI cuenta las cuentas por ese atributo. */}
      <button
        onClick={openAddAccount}
        onDragOver={(e) => e.stopPropagation()}
        data-tip={t('accounts.switcher.add')}
        aria-label={t('accounts.switcher.add')}
        className={`flex shrink-0 items-center justify-center rounded-mg-ctl text-ui-xl text-mg-muted transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body ${SIZE}`}
      >
        ＋
      </button>
      {bar.items.flatMap((item) => (item.kind === 'account' ? [renderAccount(item.account, homeItemKey(item), null)] : renderFolder(item)))}
      <AnimatePresence>
        {menu !== null && (
          <AccountMenu
            key="account-menu"
            account={menu.account}
            x={menu.x}
            y={menu.y}
            move={menu.key === null ? null : actions.keyboardMove(menu.key)}
            folderEntry={actions.folderEntryFor(menu)}
            onClose={() => setMenu(null)}
          />
        )}
        {folderMenu !== null && menuFolder !== undefined && (
          <AccountFolderMenu
            key="account-folder-menu"
            name={menuFolder.name}
            x={folderMenu.x}
            y={folderMenu.y}
            move={actions.keyboardMove(homeItemKey(menuFolder))}
            onRename={() => setOpenFolder({ folderId: menuFolder.folderId, editing: true })}
            onDissolve={() => actions.dissolve(menuFolder.folderId)}
            onClose={() => setFolderMenu(null)}
          />
        )}
        {shownFolder !== undefined && openFolder !== null && (
          <AccountFolderPanel
            key={`account-folder-panel-${shownFolder.folderId}`}
            folder={shownFolder}
            axis={orientation}
            startEditing={openFolder.editing}
            activeAccountId={activeAccountId}
            onSwitch={(accountId) => {
              setOpenFolder(null);
              requestAccountSwitch(accountId);
            }}
            onRename={(name) => actions.rename(shownFolder.folderId, name)}
            onTileContextMenu={(account, x, y) => setMenu({ account, key: null, folderId: shownFolder.folderId, x, y })}
            onClose={() => setOpenFolder(null)}
          />
        )}
        {quick !== null && <AccountQuickMenu key="account-quick-menu" anchor={quick} onClose={() => setQuick(null)} />}
      </AnimatePresence>
    </div>
  );
}

interface HomeLayout {
  readonly items: readonly HomeItem<Account>[];
  readonly keys: readonly string[];
  // Clave de cada cuenta que está dentro de una carpeta → clave de su carpeta.
  readonly folderOfAccount: ReadonlyMap<string, string>;
  readonly apply: (operation: (layout: AccountLayout) => AccountLayout) => void;
  readonly newFolder: () => NewFolder;
}

// Lo que pinta la barra y cómo cambiarlo. Toda operación parte de `materializeLayout`: si no, una cuenta nueva que aún
// no está en el ajuste se perdería al reordenar.
function useHomeLayout(): HomeLayout {
  const allAccounts = useWorkbenchStore((s) => s.accounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const hidden = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  const layout = useWorkbenchStore((s) => s.settings.accountLayout);
  const setAccountLayout = useWorkbenchStore((s) => s.setAccountLayout);
  const t = useT();
  // Las ocultas no salen aquí; se reactivan desde Ajustes › Cuentas.
  const items = useMemo(() => resolveAccountLayout(layout, allAccounts, hidden, activeAccountId), [layout, allAccounts, hidden, activeAccountId]);
  const keys = useMemo(() => items.map(homeItemKey), [items]);
  const folderOfAccount = useMemo(
    () => new Map(items.flatMap((item) => (item.kind === 'folder' ? item.accounts.map((account) => [accountKey(account.id), homeItemKey(item)] as const) : []))),
    [items],
  );
  const providerLabel = (providerId: string): string => allAccounts.find((account) => account.providerId === providerId)?.provider ?? providerId;
  const newFolder = (): NewFolder => ({
    folderId: crypto.randomUUID(),
    nameFor: (accountIds) =>
      defaultFolderName(
        allAccounts.filter((account) => accountIds.includes(account.id)),
        layout.flatMap((item) => (item.kind === 'folder' ? [item.name] : [])),
        providerLabel,
        t('accounts.folder.defaultName'),
      ),
  });
  return { items, keys, folderOfAccount, apply: (operation) => setAccountLayout(operation(materializeLayout(layout, allAccounts))), newFolder };
}

// Lo que hacen los menús sobre el layout. Una cuenta que sale de su carpeta queda justo detrás de ella.
function useFolderActions(bar: HomeLayout, axis: DragAxis, openFolder: (state: OpenFolderState) => void) {
  const t = useT();
  const createFor = (accountId: string): void => {
    const folder = bar.newFolder();
    bar.apply((layout) => createFolder(layout, accountId, folder.folderId, folder.nameFor([accountId])));
    openFolder({ folderId: folder.folderId, editing: true });
  };
  const folderEntryFor = (menu: AccountMenuState): AccountMenuEntry | null => {
    const { folderId, account } = menu;
    if (folderId !== null) {
      const afterFolder = resolveDropBeforeId(bar.keys, folderKey(folderId), false);
      return { label: t('accounts.folder.removeAccount'), onSelect: () => bar.apply((layout) => removeFromFolder(layout, folderId, account.id, afterFolder)) };
    }
    if (menu.key === null) return null;
    return { label: t('accounts.folder.create'), onSelect: () => createFor(account.id) };
  };
  return {
    folderEntryFor,
    keyboardMove: (key: string) => keyboardMove(axis, bar.keys, key, (moved, beforeKey) => bar.apply((layout) => moveLayoutItem(layout, moved, beforeKey))),
    rename: (folderId: string, name: string) => bar.apply((layout) => renameFolder(layout, folderId, name)),
    dissolve: (folderId: string) => bar.apply((layout) => dissolveFolder(layout, folderId)),
  };
}

// Mover con el teclado desde el menú contextual: un paso entre las que se ven, con la misma operación que el arrastre.
function keyboardMove(axis: DragAxis, keys: readonly string[], key: string, move: (key: string, beforeKey: string | null) => void): AccountMenuMove {
  const before = stepBeforeKey(keys, key, -1);
  const after = stepBeforeKey(keys, key, 1);
  return {
    axis,
    canBefore: before !== undefined,
    canAfter: after !== undefined,
    onStep: (direction) => {
      const beforeKey = direction === -1 ? before : after;
      if (beforeKey !== undefined) move(key, beforeKey);
    },
  };
}

// Elemento bajo el puntero, zona en la que cae y lo que haría soltar ahí.
interface DropHint {
  readonly key: string;
  readonly action: DropAction | null;
}

interface DropHit {
  readonly key: string;
  readonly zone: DropZone;
  readonly beforeHalf: boolean;
}

// La barra es una sola zona de suelta, como reordenar dentro de una zona lateral: sin hueco fantasma, con la línea de
// inserción superpuesta en el avatar bajo el puntero (o, en su centro, la señal de «meter en carpeta») y el contorno
// del grupo mientras dura el `dragover`. El destino sale del propio `drop`, no del último render (ver
// docs/arquitectura/interfaz.md#invariantes-y-trampas). Recibe también los mosaicos de la carpeta abierta.
function useAccountDrop(axis: DragAxis, bar: HomeLayout) {
  const [dragOver, setDragOver] = useState(false);
  const [hint, setHint] = useState<DropHint | null>(null);
  const draggingKey = useAccountDragStore((s) => s.dragging?.key ?? null);
  const endDrag = useAccountDragStore((s) => s.end);
  const reset = (): void => {
    setDragOver(false);
    setHint(null);
  };
  const zoneHandlers = {
    onDragOver: (e: React.DragEvent<HTMLDivElement>): void => {
      if (!e.dataTransfer.types.includes(ACCOUNT_DRAG_MIME)) return;
      e.preventDefault();
      setDragOver(true);
      if (e.target === e.currentTarget) setHint(null); // hueco entre avatares: al final
    },
    onDragLeave: reset,
    onDrop: (e: React.DragEvent<HTMLDivElement>): void => {
      const draggedKey = e.dataTransfer.getData(ACCOUNT_DRAG_MIME);
      const hit = dropHitOf(e, axis);
      reset();
      endDrag();
      // Una clave que esta barra no pinta (otra ventana, una cuenta que ya no está) no mueve nada; sobre sí misma, tampoco.
      if (!bar.keys.includes(draggedKey) && !bar.folderOfAccount.has(draggedKey)) return;
      e.preventDefault();
      if (hit !== null && hit.key === draggedKey) return;
      const action = hit === null ? null : dropActionFor(draggedKey, hit.key, hit.zone, hit.beforeHalf);
      bar.apply((layout) => layoutAfterDrop(layout, { keys: bar.keys, draggedKey, action }, bar.newFolder()));
    },
  };
  const onDragOverItem = (e: React.DragEvent<HTMLButtonElement>, key: string): void => {
    if (!e.dataTransfer.types.includes(ACCOUNT_DRAG_MIME)) return;
    const hit = hitOf(e.currentTarget, e, axis, key);
    const action = draggingKey === null ? null : dropActionFor(draggingKey, key, hit.zone, hit.beforeHalf);
    setHint((current) => (current !== null && current.key === key && sameAction(current.action, action) ? current : { key, action }));
  };
  const actionOn = (key: string): DropAction | null => (hint !== null && hint.key === key ? hint.action : null);
  const lineFor = (key: string): DropSide | null => {
    const action = actionOn(key);
    if (action?.kind !== 'move') return null;
    return action.before ? 'before' : 'after';
  };
  // Un mosaico sobre su propia carpeta no cambia nada: sin señal.
  const mergeFor = (key: string): boolean => actionOn(key)?.kind === 'merge' && (draggingKey === null || bar.folderOfAccount.get(draggingKey) !== key);
  return { dragOver, zoneHandlers, onDragOverItem, lineFor, mergeFor };
}

function sameAction(a: DropAction | null, b: DropAction | null): boolean {
  if (a === null || b === null) return a === b;
  return a.kind === b.kind && a.targetKey === b.targetKey && (a.kind === 'merge' || (b.kind === 'move' && a.before === b.before));
}

function hitOf(element: HTMLElement, point: { readonly clientX: number; readonly clientY: number }, axis: DragAxis, key: string): DropHit {
  const rect = element.getBoundingClientRect();
  return { key, zone: dropZoneOf(rect, point.clientX, point.clientY, axis), beforeHalf: isBeforeHalf(rect, point.clientX, point.clientY, axis) };
}

// Elemento de esta barra sobre el que se suelta; null si se suelta en un hueco, que es «al final».
function dropHitOf(e: React.DragEvent<HTMLElement>, axis: DragAxis): DropHit | null {
  const item = (e.target as Element).closest<HTMLElement>('[data-account-key]');
  if (item === null || !e.currentTarget.contains(item)) return null;
  const key = item.dataset.accountKey;
  if (key === undefined) return null;
  return hitOf(item, e, axis, key);
}

// Opacidad de las cuentas que no están en uso.
const INACTIVE_OPACITY = 0.7;

// Misma semantica visual que el avatar del rail (monograma macizo del color de la cuenta, punto de login) a escala de
// cabecera. La activa lleva un aro de 2 px: es lo unico que dice de un vistazo cual esta seleccionada, y a 1 px es
// indistinguible del resto. El hover no puede ser `hover:bg-*` (el fondo lo fija el acento por `style`): va con el brillo
// y la opacidad, que funcionan igual en la activa (a opacidad plena) y en las inactivas (al 70 %).
function CompactAccount({
  account,
  active,
  drag,
  onClick,
  onContextMenu,
}: {
  readonly account: Account;
  readonly active: boolean;
  readonly drag: AccountDrag | null;
  readonly onClick: () => void;
  readonly onContextMenu: (x: number, y: number) => void;
}): React.JSX.Element {
  const t = useT();
  const reducedMotion = useReducedMotion() === true;
  const source = useAccountDragSource(drag);
  const dropMerge = drag?.dropMerge === true;
  const style: React.CSSProperties = { background: account.accent.solid, ...(active ? { outline: `2px solid ${account.accent.base}`, outlineOffset: 1 } : { opacity: INACTIVE_OPACITY }) };
  if (source.dragging) style.opacity = DRAGGING_OPACITY;
  if (dropMerge) style.opacity = 1;
  return (
    <button
      {...source.props}
      onClick={onClick}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => openContextMenuFromKey(e, onContextMenu)}
      style={style}
      aria-pressed={active}
      data-drop-merge={dropMerge ? 'true' : undefined}
      className={`relative flex shrink-0 items-center justify-center rounded-mg-ctl text-ui-md font-bold text-mg-monogram-ink transition-[filter,opacity,scale,box-shadow] duration-150 ease-out hover:brightness-110 ${source.dragging ? '' : 'hover:!opacity-100'} ${dropMergeClass(dropMerge, reducedMotion)} ${SIZE}`}
      data-tip={`${account.alias} · ${account.provider} · ${loginLabel(account)}`}
      aria-label={t('accounts.switcher.accountAria', { alias: account.alias, provider: account.provider, login: loginLabel(account) })}
    >
      {account.monogram}
      <LoginDot dot={loginDot(account)} />
      <DropLine drag={drag} />
    </button>
  );
}

// La cuenta en uso en la cabecera: su monograma, su nombre y ▾. Abre el menú del avatar; el clic derecho sigue dando el menú
// contextual de gestión como en las demás.
function ActivePill({
  account,
  drag,
  menuOpen,
  onOpen,
  onContextMenu,
}: {
  readonly account: Account;
  readonly drag: AccountDrag | null;
  readonly menuOpen: boolean;
  readonly onOpen: (anchor: QuickMenuAnchor) => void;
  readonly onContextMenu: (x: number, y: number) => void;
}): React.JSX.Element {
  const t = useT();
  const reducedMotion = useReducedMotion() === true;
  const source = useAccountDragSource(drag);
  const dropMerge = drag?.dropMerge === true;
  return (
    <button
      {...source.props}
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        onOpen({ left: rect.left, bottom: rect.bottom });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => openContextMenuFromKey(e, onContextMenu)}
      style={{ border: `2px solid ${account.accent.base}`, ...(source.dragging ? { opacity: DRAGGING_OPACITY } : {}) }}
      aria-pressed
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      data-drop-merge={dropMerge ? 'true' : undefined}
      className={`relative flex h-[26px] shrink-0 items-center gap-[6px] rounded-mg-ctl bg-mg-sel pl-[4px] pr-[7px] text-ui-md font-medium text-mg-text transition-[filter,opacity,scale,box-shadow] duration-150 ease-out hover:brightness-110 ${dropMergeClass(dropMerge, reducedMotion)}`}
      data-tip={`${account.alias} · ${account.provider} · ${loginLabel(account)}`}
      aria-label={t('accounts.switcher.accountAria', { alias: account.alias, provider: account.provider, login: loginLabel(account) })}
    >
      <AccountMonogram account={account} size="xs" />
      <span className="max-w-[140px] truncate">{account.alias}</span>
      <span aria-hidden="true" className="text-mg-muted">▾</span>
      <LoginDot dot={loginDot(account)} />
      <DropLine drag={drag} />
    </button>
  );
}
