import type { CSSProperties } from 'react';
import type { AccountRow } from '../accountRows';
import { accountNameOf, needsAttention, stateOfSummary, type AccountTabSummary } from '../accountsUsageView';
import { useT } from '../../i18n/uiLanguage';
import { money } from './accountsUsageData';
import { Icon } from './Icon';

// Las pestañas de «Cuentas y consumo»: «Todas» y una por cuenta, cada una con su uso en una línea. Una cuenta que pide
// atención lleva un glifo delante del texto (el color nunca va solo).

interface AccountTabsProps {
  readonly rows: readonly AccountRow[];
  // La cuenta elegida, o null para «Todas».
  readonly selectedId: string | null;
  readonly onSelect: (accountId: string | null) => void;
}

const TAB_CLASS =
  'relative flex h-[54px] min-w-0 flex-none items-center gap-[10px] rounded-t-mg-ctl px-[12px] text-left hover:bg-mg-hover after:absolute after:inset-x-[10px] after:bottom-0 after:h-[2px] after:rounded-[2px]';

export function AccountTabs({ rows, selectedId, onSelect }: AccountTabsProps): React.JSX.Element {
  const t = useT();
  return (
    <div role="tablist" aria-label={t('accountsUsage.accountsAria')} className="flex flex-none gap-[2px] overflow-x-auto overflow-y-hidden border-b border-mg-border-subtle px-[24px]">
      <button
        role="tab" data-accounts-tab="all" aria-selected={selectedId === null} onClick={() => onSelect(null)}
        className={`${TAB_CLASS} ${selectedId === null ? 'after:bg-mg-text' : 'after:bg-transparent'}`}
      >
        <span aria-hidden="true" className="grid h-[26px] w-[26px] flex-none place-items-center rounded-mg-ctl border border-mg-border-ctrl text-mg-sec"><Icon name="user" size={13} /></span>
        <span className="flex min-w-0 flex-col">
          <b className={`truncate text-ui-lg font-semibold ${selectedId === null ? 'text-mg-text' : 'text-mg-body2'}`}>{t('accountsUsage.tab.all')}</b>
          <small className="truncate text-ui-xs text-mg-muted">{t('accountsUsage.tab.count', { count: rows.length })}</small>
        </span>
      </button>
      {rows.map((row) => <AccountTab key={row.account.id} row={row} selected={selectedId === row.account.id} onSelect={() => onSelect(row.account.id)} />)}
    </div>
  );
}

function AccountTab({ row, selected, onSelect }: { readonly row: AccountRow; readonly selected: boolean; readonly onSelect: () => void }): React.JSX.Element {
  const { account } = row;
  return (
    <button
      role="tab" data-accounts-tab={account.id} aria-selected={selected} onClick={onSelect}
      style={{ '--acct': account.accent.base } as CSSProperties}
      className={`${TAB_CLASS} ${selected ? 'after:bg-[var(--acct)]' : 'after:bg-transparent'}`}
    >
      <span aria-hidden="true" className="grid h-[26px] w-[26px] flex-none place-items-center rounded-mg-ctl text-ui-md font-bold text-mg-window" style={{ background: account.accent.base }}>{account.monogram}</span>
      <span className="flex min-w-0 flex-col">
        <b className={`truncate text-ui-lg font-semibold ${selected ? 'text-mg-text' : 'text-mg-body2'} ${row.hidden ? 'opacity-60' : ''}`}>{accountNameOf(account)}</b>
        <TabSummary summary={row.summary} />
      </span>
    </button>
  );
}

// El uso en una línea: las dos ventanas, el gasto frente al presupuesto o por qué no hay nada que enseñar.
function TabSummary({ summary }: { readonly summary: AccountTabSummary }): React.JSX.Element {
  const t = useT();
  const state = stateOfSummary(summary);
  const attention = needsAttention(state);
  return (
    <small className="flex min-w-0 items-center gap-[5px] truncate text-ui-xs tabular-nums text-mg-muted" data-tab-state={state}>
      {attention && <Icon name={state === 'overCap' ? 'warning' : 'error'} size={11} label={t('accountsUsage.tab.attention')} className={state === 'overCap' ? 'text-mg-warn-text' : 'text-mg-danger'} />}
      <span className="truncate">{summaryText(summary, t)}</span>
    </small>
  );
}

const DASH = '—';

function summaryText(summary: AccountTabSummary, t: ReturnType<typeof useT>): string {
  if (summary.kind === 'expired') return t('accountsUsage.tab.expired');
  if (summary.kind === 'noData') return t('accountsUsage.tab.noData');
  if (summary.kind === 'budget') {
    if (summary.budgetMicroUsd === null) return money(summary.spentMicroUsd);
    return t('accountsUsage.budget.value', { spent: money(summary.spentMicroUsd), budget: money(summary.budgetMicroUsd) });
  }
  const pct = (value: number | null): string | number => value ?? DASH;
  return t('accountsUsage.rowWindows', { fiveHour: pct(summary.fiveHourPct), weekly: pct(summary.weeklyPct) });
}
