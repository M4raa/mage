import { useState, useMemo } from 'react';
import { AnimatePresence } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { homeItemKey, materializeLayout, moveLayoutItem, resolveAccountLayout, stepBeforeKey } from '../accountLayout';
import { isBeforeHalf, type DragAxis } from '../dragGeometry';
import { createDragStore } from '../panels/dragState';
import { resolveDropBeforeId } from '../panels/panelLayoutOps';
import type { Account } from '../types';
import { loginDot, loginLabel } from './accountBadge';
import { AccountMenu, type AccountMenuMove } from './AccountMenu';
import { AccountMonogram } from './AccountMonogram';
import { AccountQuickMenu, type QuickMenuAnchor } from './AccountQuickMenu';
import { useT } from '../../i18n/uiLanguage';

// Mime propio del arrastre de avatares, como el de los iconos de panel (`DRAG_MIME` de dock/Stripe.tsx). Lleva la
// clave del elemento en la barra (accountLayout.ts).
const ACCOUNT_DRAG_MIME = 'application/x-mage-account-key';

// El avatar que se arrastra, compartido por los avatares y la zona de suelta (ver panels/dragState.ts).
const useAccountDragStore = createDragStore<{ readonly key: string }>();

// Selector de cuenta de la cabecera o del raíl. Sin scroll: con `overflow-x-auto` aparecían barras de scroll dentro de
// una franja de 32 px, peor que el problema que evitaban; los botones ocupan todo el alto disponible y, si algún día no
// caben a lo ancho, la solución será un desplegable. `no-drag` en el contenedor: la cabecera es región de arrastre
// de ventana y sin él el arrastre se come el clic y el arrastre de los avatares; vale para todos los hijos.
export function AccountSwitcher({ orientation }: { readonly orientation: DragAxis }): React.JSX.Element | null {
  const allAccounts = useWorkbenchStore((s) => s.accounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const hidden = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  const layout = useWorkbenchStore((s) => s.settings.accountLayout);
  const setAccountLayout = useWorkbenchStore((s) => s.setAccountLayout);
  // Las ocultas no salen aquí; se reactivan desde Ajustes › Cuentas.
  const items = useMemo(() => resolveAccountLayout(layout, allAccounts, hidden, activeAccountId), [layout, allAccounts, hidden, activeAccountId]);
  const keys = useMemo(() => items.map(homeItemKey), [items]);
  const move = (key: string, beforeKey: string | null): void => setAccountLayout(moveLayoutItem(materializeLayout(layout, allAccounts), key, beforeKey));
  const drop = useAccountDrop(orientation, keys, move);
  // Con una conversación abierta de otra cuenta no basta con cambiar la activa.
  const requestAccountSwitch = useWorkbenchStore((s) => s.requestAccountSwitch);
  const openAddAccount = useWorkbenchStore((s) => s.openAddAccount);
  // Menú contextual del avatar: mover, ocultar del inicio y gestionar.
  const [menu, setMenu] = useState<{ readonly account: Account; readonly key: string | null; readonly x: number; readonly y: number } | null>(null);
  // Menú del avatar (cuenta en uso, «Cambiar a», consumo y gestión), anclado a la píldora de la cabecera.
  const [quick, setQuick] = useState<QuickMenuAnchor | null>(null);
  const t = useT();

  // Sin cuentas descubiertas todavia no se pinta nada: un grupo con solo "＋" en la cabecera es ruido
  // durante el arranque, que dura milisegundos.
  if (items.length === 0) return null;

  const renderAccount = (account: Account, key: string | null): React.JSX.Element => {
    const drag = key === null ? null : { key, axis: orientation, dropLine: drop.lineFor(key), onDragOverItem: drop.onDragOverItem };
    const props = { account, drag, onContextMenu: (x: number, y: number) => setMenu({ account, key, x, y }) };
    // En la cabecera la cuenta en uso es una píldora con su nombre que abre el menú del avatar; en la tira, un monograma más.
    if (orientation === 'horizontal' && account.id === activeAccountId) return <ActivePill key={account.id} {...props} menuOpen={quick !== null} onOpen={setQuick} />;
    return <CompactAccount key={account.id} {...props} active={account.id === activeAccountId} onClick={() => requestAccountSwitch(account.id)} />;
  };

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
      {/* Las cuentas de una carpeta salen sueltas y fijas hasta que la barra pinte carpetas. */}
      {items.flatMap((item) => (item.kind === 'account' ? [renderAccount(item.account, homeItemKey(item))] : item.accounts.map((account) => renderAccount(account, null))))}
      <AnimatePresence>
        {menu !== null && (
          <AccountMenu
            key="account-menu"
            account={menu.account}
            x={menu.x}
            y={menu.y}
            move={menu.key === null ? null : keyboardMove(orientation, keys, menu.key, move)}
            onClose={() => setMenu(null)}
          />
        )}
        {quick !== null && <AccountQuickMenu key="account-quick-menu" anchor={quick} onClose={() => setQuick(null)} />}
      </AnimatePresence>
    </div>
  );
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

interface DropTarget {
  readonly key: string;
  readonly before: boolean;
}

type DropSide = 'before' | 'after';

// La barra es una sola zona de suelta, como reordenar dentro de una zona lateral: sin hueco fantasma, con la línea de
// inserción superpuesta en el avatar bajo el puntero y el contorno del grupo mientras dura el `dragover`. El destino
// sale del propio `drop`, no del último render (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
function useAccountDrop(axis: DragAxis, keys: readonly string[], move: (key: string, beforeKey: string | null) => void) {
  const [dragOver, setDragOver] = useState(false);
  const [target, setTarget] = useState<DropTarget | null>(null);
  const draggingKey = useAccountDragStore((s) => s.dragging?.key ?? null);
  const endDrag = useAccountDragStore((s) => s.end);
  const reset = (): void => {
    setDragOver(false);
    setTarget(null);
  };
  const zoneHandlers = {
    onDragOver: (e: React.DragEvent<HTMLDivElement>): void => {
      if (!e.dataTransfer.types.includes(ACCOUNT_DRAG_MIME)) return;
      e.preventDefault();
      setDragOver(true);
      if (e.target === e.currentTarget) setTarget(null); // hueco entre avatares: al final
    },
    onDragLeave: reset,
    onDrop: (e: React.DragEvent<HTMLDivElement>): void => {
      const key = e.dataTransfer.getData(ACCOUNT_DRAG_MIME);
      const dropped = dropTargetOf(e, axis);
      const beforeKey = dropped === null ? null : resolveDropBeforeId(keys, dropped.key, dropped.before);
      reset();
      endDrag();
      // Una clave que esta barra no pinta (otra ventana, una cuenta que ya no está) no mueve nada.
      if (!keys.includes(key)) return;
      e.preventDefault();
      move(key, beforeKey);
    },
  };
  const onDragOverItem = (e: React.DragEvent<HTMLButtonElement>, key: string): void => {
    if (!e.dataTransfer.types.includes(ACCOUNT_DRAG_MIME)) return;
    const before = isBeforeHalf(e.currentTarget.getBoundingClientRect(), e.clientX, e.clientY, axis);
    setTarget((current) => (current !== null && current.key === key && current.before === before ? current : { key, before }));
  };
  const lineFor = (key: string): DropSide | null => {
    if (target === null || target.key !== key || draggingKey === key) return null;
    return target.before ? 'before' : 'after';
  };
  return { dragOver, zoneHandlers, onDragOverItem, lineFor };
}

// Avatar sobre el que se suelta (dentro de esta barra) y en qué mitad; null si se suelta en un hueco, que es «al final».
function dropTargetOf(e: React.DragEvent<HTMLElement>, axis: DragAxis): DropTarget | null {
  const item = (e.target as Element).closest<HTMLElement>('[data-account-key]');
  if (item === null || !e.currentTarget.contains(item)) return null;
  const key = item.dataset.accountKey;
  if (key === undefined) return null;
  return { key, before: isBeforeHalf(item.getBoundingClientRect(), e.clientX, e.clientY, axis) };
}

// Alto y ancho de los controles de la cabecera: la franja mide 32 px, así que 26 la llena dejando 3 px de aire
// arriba y abajo. Se comparte con el botón de «añadir» para que la fila quede alineada.
const SIZE = 'h-[26px] w-[26px]';

// Punto de agarre de la imagen de arrastre: el centro del avatar (la mitad de `SIZE`); en la píldora, su monograma.
const DRAG_IMAGE_OFFSET_PX = 13;

interface AccountDrag {
  readonly key: string;
  readonly axis: DragAxis;
  readonly dropLine: DropSide | null;
  readonly onDragOverItem: (e: React.DragEvent<HTMLButtonElement>, key: string) => void;
}

// Lo que hace arrastrable a un avatar. Mismo gesto que los iconos laterales: la imagen se fija en el `dragstart` con el
// avatar aún en su sitio y el estado se publica en el tick SIGUIENTE (publicarlo dentro del `dragstart` cambia el DOM y
// Chromium mata el gesto). El estado se limpia también en el `drop`: el orden de `drop` y `dragend` no está garantizado.
function useAccountDragSource(drag: AccountDrag | null) {
  const startDrag = useAccountDragStore((s) => s.start);
  const endDrag = useAccountDragStore((s) => s.end);
  const dragging = useAccountDragStore((s) => drag !== null && s.dragging?.key === drag.key);
  if (drag === null) return { dragging: false, props: {} };
  const props = {
    draggable: true,
    'data-account-key': drag.key,
    onDragStart: (e: React.DragEvent<HTMLButtonElement>): void => {
      e.dataTransfer.setData(ACCOUNT_DRAG_MIME, drag.key);
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setDragImage(e.currentTarget, DRAG_IMAGE_OFFSET_PX, DRAG_IMAGE_OFFSET_PX);
      window.setTimeout(() => startDrag({ key: drag.key }), 0);
    },
    onDragEnd: () => endDrag(),
    onDragOver: (e: React.DragEvent<HTMLButtonElement>) => drag.onDragOverItem(e, drag.key),
  };
  return { dragging, props };
}

// Línea de inserción de 2 px en el hueco entre avatares, superpuesta: no mueve nada.
function DropLine({ drag }: { readonly drag: AccountDrag | null }): React.JSX.Element | null {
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

// Atajo de teclado del menú contextual del avatar: Shift+F10 o la tecla de menú (contrato de pestañas e iconos del dock).
function openContextMenuFromKey(e: React.KeyboardEvent<HTMLButtonElement>, onContextMenu: (x: number, y: number) => void): void {
  if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
  e.preventDefault();
  const rect = e.currentTarget.getBoundingClientRect();
  onContextMenu(rect.left, rect.bottom);
}

function LoginDot({ account }: { readonly account: Account }): React.JSX.Element {
  const dot = loginDot(account);
  return (
    <span
      aria-hidden="true"
      className={`absolute -bottom-[2px] -right-[2px] h-[8px] w-[8px] rounded-full border-2 border-mg-rail ${dot.className}`}
      style={dot.style}
    />
  );
}

// Opacidad del avatar que se arrastra, la misma que la de un icono lateral, y la de las cuentas que no están en uso.
const DRAGGING_OPACITY = 0.4;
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
  const source = useAccountDragSource(drag);
  const style: React.CSSProperties = { background: account.accent.solid, ...(active ? { outline: `2px solid ${account.accent.base}`, outlineOffset: 1 } : { opacity: INACTIVE_OPACITY }) };
  if (source.dragging) style.opacity = DRAGGING_OPACITY;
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
      className={`relative flex shrink-0 items-center justify-center rounded-mg-ctl text-ui-md font-bold text-mg-monogram-ink transition-[filter,opacity] duration-150 ease-out hover:brightness-110 ${source.dragging ? '' : 'hover:!opacity-100'} ${SIZE}`}
      data-tip={`${account.alias} · ${account.provider} · ${loginLabel(account)}`}
      aria-label={t('accounts.switcher.accountAria', { alias: account.alias, provider: account.provider, login: loginLabel(account) })}
    >
      {account.monogram}
      <LoginDot account={account} />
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
  const source = useAccountDragSource(drag);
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
      className="relative flex h-[26px] shrink-0 items-center gap-[6px] rounded-mg-ctl bg-mg-sel pl-[4px] pr-[7px] text-ui-md font-medium text-mg-text transition-[filter,opacity] duration-150 ease-out hover:brightness-110"
      data-tip={`${account.alias} · ${account.provider} · ${loginLabel(account)}`}
      aria-label={t('accounts.switcher.accountAria', { alias: account.alias, provider: account.provider, login: loginLabel(account) })}
    >
      <AccountMonogram account={account} size="xs" />
      <span className="max-w-[140px] truncate">{account.alias}</span>
      <span aria-hidden="true" className="text-mg-muted">▾</span>
      <LoginDot account={account} />
      <DropLine drag={drag} />
    </button>
  );
}
