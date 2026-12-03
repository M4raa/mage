import { useMemo } from 'react';
import { formatMicroUsd, type AgyUsageSnapshot, type UsageInfo } from '@shared/usage';
import { useWorkbenchStore } from '../workbenchStore';
import { formatResetAbsolute } from '../usageView';
import { visibleAccounts } from '../accountView';
import type { Account } from '../types';
import { useT } from '../../i18n/uiLanguage';
import { activeFormatLocale, formatInteger } from '../../i18n/format';

// Popover «Uso general» con el uso de TODAS las cuentas. Se ancla SOLO desde el resumen de la status
// bar (hover/foco); el posicionamiento lo pone el contenedor. P-028, punto 22: por cuenta, las dos
// ventanas con su % y la HORA del reset (absoluta: el popover esta siempre montado y una cuenta atras
// se congelaba). Lee `usageByAccount`, no `account.usage`: el relleno de este ultimo pintaba 0 % en
// las cuentas que aun no se habian consultado. Sin dato -> «sin dato», nunca un 0 % falso.
export function UsagePopover(): React.JSX.Element {
  const allAccounts = useWorkbenchStore((s) => s.accounts);
  const hidden = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const accounts = useMemo(() => visibleAccounts(allAccounts, hidden, activeAccountId), [allAccounts, hidden, activeAccountId]);
  const usageByAccount = useWorkbenchStore((s) => s.usageByAccount);
  const agyUsageByAccount = useWorkbenchStore((s) => s.agyUsageByAccount);
  const now = Date.now();
  const t = useT();

  return (
    <div
      data-usage-popover="true"
      className="flex max-h-[min(70vh,560px)] w-[260px] flex-col gap-2 overflow-y-auto rounded-mg-card border border-mg-border-pop bg-mg-popover p-[11px_12px] text-[10.5px] mg-shadow-pop"
    >
      <div className="text-[9.5px] font-bold tracking-[.08em] text-mg-ter">{t('usage.popover.title')}</div>
      {accounts.map((a) => (
        <AccountUsageRow key={a.id} account={a} info={usageByAccount[a.id] ?? null} agy={a.providerId === 'agy' ? (agyUsageByAccount[a.id] ?? null) : undefined} now={now} />
      ))}
    </div>
  );
}

function AccountUsageRow({
  account,
  info,
  agy,
  now,
}: {
  readonly account: Account;
  readonly info: UsageInfo | null;
  // Solo en cuentas de agy: su `/usage` (undefined = no es de agy; null = aún sin consultar).
  readonly agy?: AgyUsageSnapshot | null;
  readonly now: number;
}): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex flex-col gap-[3px]" data-usage-account={account.alias}>
      <div className="flex items-center gap-[6px] text-mg-body2">
        <span className="h-[6px] w-[6px] rounded-[2px]" style={{ background: account.accent.base }} />
        {account.alias} · {account.provider}
        {info === null && !account.apiBilled && agy === undefined && <span className="ml-auto text-mg-muted">{t('usage.popover.noData')}</span>}
        {agy !== undefined && !account.apiBilled && (agy === null || agy.status !== 'ok') && <span className="ml-auto text-mg-muted">{t('usage.popover.noData')}</span>}
      </div>
      {account.apiBilled && <div className="text-mg-ter">{info?.apiUsage === undefined ? t('usage.popover.apiNoTurns') :
        t('usage.popover.apiTotals', { tokens: formatInteger(info.apiUsage.totals.totalTokens), cost: formatMicroUsd(info.apiUsage.totals.costMicroUsd, activeFormatLocale()) })}</div>}
      {agy?.status === 'ok' && !account.apiBilled && agy.groups.flatMap((group) => group.buckets.map((bucket) => (
        <WindowLine key={bucket.id} label={bucket.window === '5h' ? '5 h' : '7 d'} pct={bucket.usedPercent} accent={account.accent.base}
          reset={`${group.name} · ${formatResetAbsolute(bucket.resetsAt, now, bucket.window !== '5h')}`} />
      )))}
      {info !== null && !account.apiBilled && (
        <>
          <WindowLine label="5 h" pct={info.fiveHour.utilization} reset={formatResetAbsolute(info.fiveHour.resetsAt, now, false)} accent={account.accent.base} />
          <WindowLine label="7 d" pct={info.sevenDay.utilization} reset={formatResetAbsolute(info.sevenDay.resetsAt, now, true)} accent={account.accent.base} />
        </>
      )}
    </div>
  );
}

function WindowLine({
  label,
  pct,
  reset,
  accent,
}: {
  readonly label: string;
  readonly pct: number;
  readonly reset: string;
  readonly accent: string;
}): React.JSX.Element {
  const shown = Number.isFinite(pct) ? Math.max(0, Math.min(100, Math.round(pct))) : 0;
  const t = useT();
  return (
    <div className="flex items-center gap-[6px]">
      <span className="w-[22px] text-mg-ter">{label}</span>
      <div className="h-[3px] flex-1 rounded-[2px] bg-mg-border-emph">
        <div className="h-full rounded-[2px]" style={{ width: `${shown}%`, background: accent }} />
      </div>
      <span className="text-mg-text" data-usage-window={label}>
        {t('usage.popover.windowLine', { percent: shown, reset })}
      </span>
    </div>
  );
}
