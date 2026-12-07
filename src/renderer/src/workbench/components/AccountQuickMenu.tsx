import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { useLocalPopover } from '../localPopovers';
import { menuDirectionFor, menuVariantsFor } from '../motionPresets';
import { quickMenuEntries } from '../accountSwitch';
import { apiBilledLabel } from '../accountView';
import { accountNameOf } from '../accountsUsageView';
import type { AccountRow } from '../accountRows';
import { weeklyThresholds } from '../usageAccountModel';
import { useLiveAccountRows } from '../useLiveAccountRows';
import { useT } from '../../i18n/uiLanguage';
import { loginLabel } from './accountBadge';
import { AccountMonogram } from './AccountMonogram';
import { AccountSummaryLine } from './AccountSummaryLine';
import { Icon } from './Icon';
import { MENU_ITEM_CLASS, MENU_PANEL_CLASS } from './menuSkin';
import { UsageBar } from './UsageBar';

// El menú del avatar de la cabecera: la cuenta en uso con sus dos ventanas, «Cambiar a» con las que se pueden elegir y su uso en
// una línea, y las dos salidas: «Ver el consumo» y «Gestionar cuentas…» (Ajustes › Cuentas). Se abre desde la píldora de la
// cuenta en uso y se cierra con Escape, con un clic fuera o al elegir algo.

const MENU_WIDTH_PX = 344;
const MENU_MARGIN_PX = 10;
const MENU_GAP_PX = 4;

export interface QuickMenuAnchor {
  readonly left: number;
  readonly bottom: number;
}

export function AccountQuickMenu({ anchor, onClose }: { readonly anchor: QuickMenuAnchor; readonly onClose: () => void }): React.JSX.Element {
  const t = useT();
  const menuRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: MENU_WIDTH_PX, height: 0 });
  useLocalPopover(true); // el menú existe solo abierto
  const { active, others } = useQuickMenuRows();
  const requestAccountSwitch = useWorkbenchStore((s) => s.requestAccountSwitch);
  const openAccountsUsage = useWorkbenchStore((s) => s.openAccountsUsage);
  const openSettings = useWorkbenchStore((s) => s.openSettings);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (menu !== null) setSize({ width: menu.offsetWidth, height: menu.offsetHeight });
  }, []);

  useEffect(() => {
    menuRef.current?.querySelector<HTMLElement>('[role="menuitemradio"], [role="menuitem"]')?.focus();
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  const pick = (action: () => void) => (): void => {
    action();
    onClose();
  };
  const requestedTop = anchor.bottom + MENU_GAP_PX;
  const left = Math.max(0, Math.min(anchor.left, window.innerWidth - size.width - MENU_MARGIN_PX));
  const top = Math.max(0, Math.min(requestedTop, window.innerHeight - size.height - MENU_MARGIN_PX));

  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998]" onClick={onClose} onContextMenu={(e) => { e.preventDefault(); onClose(); }} />
      <motion.div
        variants={menuVariantsFor(menuDirectionFor(requestedTop, top))}
        initial="initial"
        animate="animate"
        exit="exit"
        ref={menuRef}
        role="menu"
        aria-label={t('accounts.quick.aria')}
        data-account-quick-menu="true"
        style={{ position: 'fixed', left, top, zIndex: 9999, width: MENU_WIDTH_PX, maxHeight: `calc(100vh - ${top + MENU_MARGIN_PX}px)` }}
        className={`flex flex-col overflow-y-auto ${MENU_PANEL_CLASS}`}
      >
        {active !== undefined && <ActiveCard row={active} />}
        {others.length > 0 && <div className="px-[9px] pb-[3px] pt-[8px] text-ui-sm font-medium text-mg-muted">{t('accounts.quick.switchTo')}</div>}
        {others.map((row) => (
          <button key={row.account.id} role="menuitemradio" aria-checked={false} data-quick-account={row.account.id} onClick={pick(() => requestAccountSwitch(row.account.id))} className={`${MENU_ITEM_CLASS} gap-[10px] py-[8px]`}>
            <AccountMonogram account={row.account} size="sm" />
            <span className="flex min-w-0 flex-1 flex-col">
              <b className="truncate text-ui-lg font-semibold text-mg-text">{accountNameOf(row.account)}</b>
              <AccountSummaryLine summary={row.summary} className="text-ui-md" />
            </span>
          </button>
        ))}
        <hr className="my-[5px] border-mg-border-subtle" />
        <button role="menuitem" data-quick-usage="true" onClick={pick(() => openAccountsUsage())} className={MENU_ITEM_CLASS}>
          <Icon name="panelUsage" size={14} />
          {t('accounts.quick.viewUsage')}
        </button>
        <button role="menuitem" data-quick-manage="true" onClick={pick(() => openSettings('accounts'))} className={MENU_ITEM_CLASS}>
          <Icon name="gear" size={14} />
          {t('accounts.quick.manage')}
          <small className="ml-auto text-ui-sm text-mg-muted">{t('accounts.quick.manageHint')}</small>
        </button>
      </motion.div>
    </>,
    document.body,
  );
}

// Las filas del menú: la cuenta en uso y, detrás, las que se pueden elegir (sin ocultas ni cuentas de clave de API).
function useQuickMenuRows(): { readonly active: AccountRow | undefined; readonly others: readonly AccountRow[] } {
  const rows = useLiveAccountRows();
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const hiddenIds = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  return useMemo(() => {
    const byId = new Map(rows.map((row) => [row.account.id, row]));
    const entries = quickMenuEntries(rows.map((row) => row.account), activeAccountId, hiddenIds).flatMap((account) => byId.get(account.id) ?? []);
    return { active: entries.find((row) => row.account.id === activeAccountId), others: entries.filter((row) => row.account.id !== activeAccountId) };
  }, [rows, activeAccountId, hiddenIds]);
}

// La cuenta en uso: quién es y, si es de suscripción, sus dos ventanas con la raya del tope en la semanal.
function ActiveCard({ row }: { readonly row: AccountRow }): React.JSX.Element {
  const t = useT();
  const { account, reading, cap } = row;
  const kind = account.apiBilled ? apiBilledLabel() : t('accountsUsage.subscription');
  return (
    <section data-quick-active={account.id} className="mb-[4px] flex flex-col gap-[10px] rounded-mg-ctl bg-mg-sel p-[12px]">
      <header className="flex items-center gap-[12px]">
        <AccountMonogram account={account} size="lg" />
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-[8px]">
            <b className="truncate text-ui-xl font-semibold text-mg-text">{accountNameOf(account)}</b>
            <small className="flex-none text-ui-md text-mg-muted">{t('accountsUsage.inUse')}</small>
          </span>
          <small className="truncate text-ui-md text-mg-muted">{`${account.provider} · ${kind} · ${loginLabel(account)}`}</small>
        </div>
      </header>
      {account.apiBilled || (reading.fiveHourPct === null && reading.weeklyPct === null) ? (
        <AccountSummaryLine summary={row.summary} className="text-ui-md" />
      ) : (
        <div className="grid grid-cols-2 gap-[12px]">
          {reading.fiveHourPct !== null && <UsageBar windowId="5h" label={t('accountsUsage.ledger.fiveHour')} pct={reading.fiveHourPct} value={`${reading.fiveHourPct} %`} accent={account.accent.base} />}
          {reading.weeklyPct !== null && <UsageBar windowId="7d" label={t('accountsUsage.ledger.weekly')} pct={reading.weeklyPct} value={`${reading.weeklyPct} %`} accent={account.accent.base} thresholds={weeklyThresholds(cap)} cap={cap} />}
        </div>
      )}
    </section>
  );
}
