import { useState, useMemo } from 'react';
import { AnimatePresence } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { visibleAccounts } from '../accountView';
import type { Account } from '../types';
import { loginDot, loginLabel } from './accountBadge';
import { AccountMenu } from './AccountMenu';
import { AccountMonogram } from './AccountMonogram';
import { AccountQuickMenu, type QuickMenuAnchor } from './AccountQuickMenu';
import { useT } from '../../i18n/uiLanguage';

// Selector de cuenta de la CABECERA (peticion del usuario). Antes vivia en la columna izquierda a
// 36 px por cuenta, apilado en vertical, y ahi crecia sin techo con el numero de cuentas.
//
// SIN SCROLL, y es lo que se corrigio tras el primer intento: aquella version llevaba
// `overflow-x-auto`, y en cuanto el grupo se quedaba justo aparecian barras de scroll dentro de una
// franja de 32 px — dos scrolls diminutos en la cabecera, que es peor que el problema que evitaban.
// Los botones ocupan todo el alto disponible de la barra y punto; si algun dia hay tantas cuentas que
// no caben a lo ancho, la solucion sera un desplegable, no un scroll de 26 px.
//
// `no-drag` en el contenedor: la cabecera es region de arrastre de ventana y sin esto el clic se lo
// come el arrastre. Vale para todos los hijos, asi que no se repite por boton.
export function AccountSwitcher({ orientation }: { readonly orientation: 'horizontal' | 'vertical' }): React.JSX.Element | null {
  const allAccounts = useWorkbenchStore((s) => s.accounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const hidden = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  // Las ocultas no salen aquí; se reactivan desde Ajustes › Cuentas.
  const accounts = useMemo(() => visibleAccounts(allAccounts, hidden, activeAccountId), [allAccounts, hidden, activeAccountId]);
  // Con una conversacion abierta de otra cuenta no basta con cambiar la activa (P-026 2.7).
  const requestAccountSwitch = useWorkbenchStore((s) => s.requestAccountSwitch);
  const openAddAccount = useWorkbenchStore((s) => s.openAddAccount);
  // Menu contextual del avatar: lleva a Ajustes › Cuentas.
  const [menu, setMenu] = useState<{ readonly account: Account; readonly x: number; readonly y: number } | null>(null);
  // Menú del avatar (cuenta en uso, «Cambiar a», consumo y gestión), anclado a la píldora de la cabecera.
  const [quick, setQuick] = useState<QuickMenuAnchor | null>(null);
  const t = useT();

  // Sin cuentas descubiertas todavia no se pinta nada: un grupo con solo "＋" en la cabecera es ruido
  // durante el arranque, que dura milisegundos.
  if (accounts.length === 0) return null;

  return (
    <div
      className={orientation === 'vertical' ? 'flex flex-col items-center gap-[4px]' : 'flex items-center gap-[4px]'}
      data-account-switcher={orientation}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
      role="group"
      aria-label={t('accounts.switcher.groupAria')}
    >
      {/* "Nueva cuenta" va a la IZQUIERDA de las cuentas (peticion del usuario). No lleva `aria-pressed`
          a proposito: no es una cuenta seleccionable, y la comprobacion de GUI cuenta las cuentas por
          ese atributo. */}
      <button
        onClick={openAddAccount}
        data-tip={t('accounts.switcher.add')}
        aria-label={t('accounts.switcher.add')}
        className={`flex shrink-0 items-center justify-center rounded-mg-ctl text-ui-xl text-mg-muted transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-body ${SIZE}`}
      >
        ＋
      </button>
      {accounts.map((account) => {
        const props = { account, onContextMenu: (x: number, y: number) => setMenu({ account, x, y }) };
        // En la cabecera la cuenta en uso es una píldora con su nombre que abre el menú del avatar; en la tira, un monograma más.
        if (orientation === 'horizontal' && account.id === activeAccountId) return <ActivePill key={account.id} {...props} menuOpen={quick !== null} onOpen={setQuick} />;
        return <CompactAccount key={account.id} {...props} active={account.id === activeAccountId} onClick={() => requestAccountSwitch(account.id)} />;
      })}
      <AnimatePresence>
        {menu !== null && (
          <AccountMenu
            key="account-menu"
            account={menu.account}
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
          />
        )}
        {quick !== null && <AccountQuickMenu key="account-quick-menu" anchor={quick} onClose={() => setQuick(null)} />}
      </AnimatePresence>
    </div>
  );
}

// Alto/ancho de los controles de la cabecera. La franja mide 32 px, asi que 26 la llena dejando 3 px
// de aire arriba y abajo: era lo que pedia el usuario ("los cuadrados mas grandes a lo vertical, para
// ocupar todo su espacio disponible"). Se comparte con el boton de "añadir" para que la fila quede
// alineada — dos alturas distintas en 32 px se ven como un error de maquetacion.
const SIZE = 'h-[26px] w-[26px]';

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

// Misma semantica visual que el avatar del rail (monograma macizo del color de la cuenta, punto de login) a escala de
// cabecera. La activa lleva un aro de 2 px: es lo unico que dice de un vistazo cual esta seleccionada, y a 1 px es
// indistinguible del resto. El hover no puede ser `hover:bg-*` (el fondo lo fija el acento por `style`): va con el brillo
// y la opacidad, que funcionan igual en la activa (a opacidad plena) y en las inactivas (al 70 %).
function CompactAccount({
  account,
  active,
  onClick,
  onContextMenu,
}: {
  readonly account: Account;
  readonly active: boolean;
  readonly onClick: () => void;
  readonly onContextMenu: (x: number, y: number) => void;
}): React.JSX.Element {
  const t = useT();
  const style: React.CSSProperties = { background: account.accent.solid, ...(active ? { outline: `2px solid ${account.accent.base}`, outlineOffset: 1 } : { opacity: 0.7 }) };
  return (
    <button
      onClick={onClick}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => openContextMenuFromKey(e, onContextMenu)}
      style={style}
      aria-pressed={active}
      className={`relative flex shrink-0 items-center justify-center rounded-mg-ctl text-ui-md font-bold text-mg-monogram-ink transition-[filter,opacity] duration-150 ease-out hover:!opacity-100 hover:brightness-110 ${SIZE}`}
      data-tip={`${account.alias} · ${account.provider} · ${loginLabel(account)}`}
      aria-label={t('accounts.switcher.accountAria', { alias: account.alias, provider: account.provider, login: loginLabel(account) })}
    >
      {account.monogram}
      <LoginDot account={account} />
    </button>
  );
}

// La cuenta en uso en la cabecera: su monograma, su nombre y ▾. Abre el menú del avatar; el clic derecho sigue dando el menú
// contextual de gestión como en las demás.
function ActivePill({
  account,
  menuOpen,
  onOpen,
  onContextMenu,
}: {
  readonly account: Account;
  readonly menuOpen: boolean;
  readonly onOpen: (anchor: QuickMenuAnchor) => void;
  readonly onContextMenu: (x: number, y: number) => void;
}): React.JSX.Element {
  const t = useT();
  return (
    <button
      onClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        onOpen({ left: rect.left, bottom: rect.bottom });
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      onKeyDown={(e) => openContextMenuFromKey(e, onContextMenu)}
      style={{ border: `2px solid ${account.accent.base}` }}
      aria-pressed
      aria-haspopup="menu"
      aria-expanded={menuOpen}
      className="relative flex h-[26px] shrink-0 items-center gap-[6px] rounded-mg-ctl bg-mg-sel pl-[4px] pr-[7px] text-ui-md font-medium text-mg-text transition-[filter] duration-150 ease-out hover:brightness-110"
      data-tip={`${account.alias} · ${account.provider} · ${loginLabel(account)}`}
      aria-label={t('accounts.switcher.accountAria', { alias: account.alias, provider: account.provider, login: loginLabel(account) })}
    >
      <AccountMonogram account={account} size="xs" />
      <span className="max-w-[140px] truncate">{account.alias}</span>
      <span aria-hidden="true" className="text-mg-muted">▾</span>
      <LoginDot account={account} />
    </button>
  );
}
