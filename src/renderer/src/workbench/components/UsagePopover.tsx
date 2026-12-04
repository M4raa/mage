import { formatMicroUsd, type UsageInfo } from '@shared/usage';
import { useWorkbenchStore } from '../workbenchStore';
import { splitActiveRow, type AccountRow } from '../accountRows';
import { accountNameOf } from '../accountsUsageView';
import { weeklyThresholds } from '../usageAccountModel';
import { SEVEN_DAY_WINDOW_MS, formatProjection, formatResetAbsolute, projectWindowExhaustion } from '../usageView';
import { useLiveAccountRows } from '../useLiveAccountRows';
import { useT } from '../../i18n/uiLanguage';
import { activeFormatLocale, formatInteger } from '../../i18n/format';
import { AccountMonogram } from './AccountMonogram';
import { AccountSummaryLine } from './AccountSummaryLine';
import { Icon } from './Icon';
import { UsageBar } from './UsageBar';

// Emergente de uso de la barra de estado (al pasar por encima o con el foco del resumen; el contenedor lo coloca). La cuenta en
// uso va arriba con sus dos medidores —la semanal con la raya de su tope— y la proyección; las demás, en una línea cada una; y
// el pie lleva a «Cuentas y consumo». Lee las ventanas de `usageByAccount`, no de `account.usage`: el relleno de este último
// pintaba 0 % en las cuentas que aún no se habían consultado. Sin dato → «sin dato», nunca un 0 % falso. Las horas de reset son
// absolutas: el emergente está siempre montado y una cuenta atrás se congelaba.
export function UsagePopover(): React.JSX.Element {
  const t = useT();
  const rows = useLiveAccountRows();
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const usageByAccount = useWorkbenchStore((s) => s.usageByAccount);
  const openAccountsUsage = useWorkbenchStore((s) => s.openAccountsUsage);
  const { active, others } = splitActiveRow(rows, activeAccountId);
  const now = Date.now();

  return (
    <div
      data-usage-popover="true"
      role="group"
      aria-label={t('usage.popover.title')}
      className="flex max-h-[min(70vh,560px)] w-[328px] flex-col overflow-y-auto rounded-mg-card border border-mg-border-pop bg-mg-popover text-ui-sm mg-shadow-pop"
    >
      {active !== undefined && <ActiveUsage row={active} info={usageByAccount[active.account.id] ?? null} now={now} />}
      {others.map((row) => <OtherUsage key={row.account.id} row={row} />)}
      <footer className="sticky bottom-0 mt-auto flex border-t border-mg-border-subtle bg-mg-popover p-[8px_12px_9px]">
        <button onClick={() => openAccountsUsage()} className="ml-auto flex items-center gap-[4px] rounded-mg-ctl px-[8px] py-[4px] text-ui-md text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-text">
          {t('usage.popover.openAccountsUsage')}
          <Icon name="chevron" size={11} />
        </button>
      </footer>
    </div>
  );
}

function ActiveUsage({ row, info, now }: { readonly row: AccountRow; readonly info: UsageInfo | null; readonly now: number }): React.JSX.Element {
  const t = useT();
  const { account } = row;
  return (
    <section data-usage-account={account.alias} data-usage-active="true" className="flex flex-col gap-[10px] p-[11px_14px_12px]">
      <header className="flex items-center gap-[8px]">
        <AccountMonogram account={account} size="sm" />
        <b className="min-w-0 flex-1 truncate text-ui-lg font-semibold text-mg-text">{accountNameOf(account)}</b>
        <small className="text-mg-muted">{t('accountsUsage.inUse')}</small>
      </header>
      <ActiveWindows row={row} info={info} now={now} />
    </section>
  );
}

// Los medidores de la cuenta en uso, o por qué no los hay (clave de API, sin lectura todavía).
function ActiveWindows({ row, info, now }: { readonly row: AccountRow; readonly info: UsageInfo | null; readonly now: number }): React.JSX.Element {
  const t = useT();
  const { account, reading, cap } = row;
  if (account.apiBilled) return <p className="text-ui-md text-mg-ter">{apiLine(info, t)}</p>;
  if (reading.fiveHourPct === null && reading.weeklyPct === null) return <p className="text-ui-md text-mg-muted">{t('usage.popover.noData')}</p>;
  const line = (pct: number, resetsAt: number | null, withWeekday: boolean): string => t('usage.popover.windowLine', { percent: pct, reset: formatResetAbsolute(resetsAt, now, withWeekday) });
  const projection = info === null ? null : formatProjection(projectWindowExhaustion(info.sevenDay.utilization, info.sevenDay.resetsAt, SEVEN_DAY_WINDOW_MS, now));
  return (
    <>
      {reading.fiveHourPct !== null && <UsageBar windowId="5h" label="5 h" pct={reading.fiveHourPct} value={line(reading.fiveHourPct, reading.fiveHourResetsAt, false)} accent={account.accent.base} />}
      {reading.weeklyPct !== null && (
        <UsageBar windowId="7d" label="7 d" pct={reading.weeklyPct} value={line(reading.weeklyPct, reading.weeklyResetsAt, true)} accent={account.accent.base} thresholds={weeklyThresholds(cap)} cap={cap} />
      )}
      {projection !== null && <p data-usage-projection="true" className="text-ui-sm text-mg-muted">{projection}</p>}
    </>
  );
}

function apiLine(info: UsageInfo | null, t: ReturnType<typeof useT>): string {
  if (info?.apiUsage === undefined) return t('usage.popover.apiNoTurns');
  return t('usage.popover.apiTotals', { tokens: formatInteger(info.apiUsage.totals.totalTokens), cost: formatMicroUsd(info.apiUsage.totals.costMicroUsd, activeFormatLocale()) });
}

function OtherUsage({ row }: { readonly row: AccountRow }): React.JSX.Element {
  const { account } = row;
  return (
    <div data-usage-account={account.alias} className="flex items-center gap-[10px] border-t border-mg-border-subtle px-[14px] py-[7px]">
      <AccountMonogram account={account} size="xs" />
      <span className="min-w-0 flex-1 truncate text-ui-lg font-medium text-mg-text">{accountNameOf(account)}</span>
      <span data-usage-line="true" className="flex max-w-[60%] min-w-0 text-ui-md"><AccountSummaryLine summary={row.summary} /></span>
    </div>
  );
}
