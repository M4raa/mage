import type { CSSProperties } from 'react';
import type { AccountRow } from '../accountRows';
import { apiBilledLabel } from '../accountView';
import { accountNameOf, stateOfSummary } from '../accountsUsageView';
import { formatTokensShort } from '../contextView';
import { weeklyThresholds } from '../usageAccountModel';
import { severityForPct, type UsageSeverity, type UsageThresholds } from '../usageView';
import type { AccountUsageState } from '../usageAccountModel';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { formatClockTime, formatInteger } from '../../i18n/format';
import { money } from './accountsUsageData';
import { Icon } from './Icon';
import { BUTTON_CLASS } from './settings/SettingsKit';

// El libro de «Todas»: una fila por cuenta con sus dos ventanas en mini-medidores (la semanal con la raya de su tope), el
// consumo del periodo, los topes alcanzados y su estado. La cuenta de clave de API ocupa las dos celdas con su presupuesto.

const FULL_PCT = 100;
const SEVERITY_FILL: Readonly<Record<UsageSeverity, string | undefined>> = { ok: undefined, warn: 'var(--mg-warn)', critical: 'var(--mg-crit)' };
const STATE_STYLE: Readonly<Record<AccountUsageState, { readonly icon: 'check' | 'warning' | 'error' | null; readonly tone: string }>> = {
  available: { icon: 'check', tone: 'text-mg-ok' },
  exhausted: { icon: 'error', tone: 'text-mg-danger' },
  overCap: { icon: 'warning', tone: 'text-mg-warn-text' },
  sessionExpired: { icon: 'error', tone: 'text-mg-danger' },
  noData: { icon: null, tone: 'text-mg-muted' },
};

interface LedgerProps {
  readonly rows: readonly AccountRow[];
  readonly periodDays: number;
  readonly activeAccountId: string;
  readonly onOpen: (accountId: string) => void;
}

const HEAD = 'px-[10px] pb-[8px] text-left text-ui-md font-medium text-mg-muted whitespace-nowrap';

export function AccountsLedger({ rows, periodDays, activeAccountId, onOpen }: LedgerProps): React.JSX.Element {
  const t = useT();
  return (
    <table aria-label={t('accountsUsage.ledger.aria')} data-accounts-ledger="true" className="w-full border-collapse text-ui-lg">
      <thead>
        <tr className="border-b border-mg-border-subtle">
          <th className={HEAD}>{t('accountsUsage.ledger.account')}</th>
          <th className={HEAD}>{t('accountsUsage.ledger.fiveHour')}</th>
          <th className={HEAD}>{t('accountsUsage.ledger.weekly')}</th>
          <th className={`${HEAD} text-right`}>{t('accountsUsage.ledger.cost', { days: periodDays })}</th>
          <th className={`${HEAD} text-right`}>{t('accountsUsage.kpi.tokens')}</th>
          <th className={`${HEAD} text-right`}>{t('accountsUsage.kpi.turns')}</th>
          <th className={`${HEAD} text-right`}>{t('accountsUsage.kpi.limits')}</th>
          <th className={HEAD}>{t('accountsUsage.ledger.state')}</th>
          <th className={HEAD} />
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => <LedgerRow key={row.account.id} row={row} periodDays={periodDays} active={row.account.id === activeAccountId} onOpen={() => onOpen(row.account.id)} />)}
      </tbody>
    </table>
  );
}

const CELL = 'px-[10px] py-[12px] align-middle tabular-nums text-mg-body2';

interface LedgerRowProps {
  readonly row: AccountRow;
  readonly periodDays: number;
  readonly active: boolean;
  readonly onOpen: () => void;
}

function LedgerRow({ row, periodDays, active, onOpen }: LedgerRowProps): React.JSX.Element {
  const t = useT();
  const { account, summary } = row;
  // Sin historial cargado, o sin nada leído ni consumido, las cifras son un guion (no un 0 inventado).
  const metrics = row.metrics === null || (summary.kind === 'noData' && row.metrics.tokens === 0) ? null : row.metrics;
  const dash = <span className="text-mg-muted">—</span>;
  return (
    <tr data-ledger-row={account.id} style={{ '--acct': account.accent.base } as CSSProperties} className="border-b border-mg-border-subtle hover:bg-mg-hover">
      <td className={CELL}>
        <span className="flex items-center gap-[10px]">
          <span aria-hidden="true" className="grid h-[26px] w-[26px] flex-none place-items-center rounded-mg-ctl text-ui-md font-bold text-mg-window" style={{ background: account.accent.base }}>{account.monogram}</span>
          <span className="flex min-w-0 flex-col">
            <b className={`truncate font-semibold ${row.hidden ? 'text-mg-muted' : 'text-mg-text'}`}>{accountNameOf(account)}</b>
            <small className="truncate text-ui-sm text-mg-muted">{account.apiBilled ? apiBilledLabel() : t('accountsUsage.subscription')}{active ? ` · ${t('accountsUsage.inUse')}` : ''}</small>
          </span>
        </span>
      </td>
      <WindowCells row={row} periodDays={periodDays} />
      <td className={`${CELL} text-right font-semibold text-mg-text`}>{metrics === null ? dash : money(metrics.costMicroUsd)}</td>
      <td className={`${CELL} text-right`}>{metrics === null ? dash : formatTokensShort(metrics.tokens)}</td>
      <td className={`${CELL} text-right`}>{metrics === null ? dash : formatInteger(metrics.turns)}</td>
      <td className={`${CELL} text-right`}>{metrics === null || account.apiBilled ? dash : formatInteger(metrics.limits.fiveHour + metrics.limits.weekly + metrics.limits.other)}</td>
      <td className={`${CELL} whitespace-nowrap`}><StateCell row={row} /></td>
      <td className={`${CELL} text-right`}>
        <button type="button" data-ledger-open={account.id} aria-label={t('accountsUsage.ledger.open', { name: accountNameOf(account) })} onClick={onOpen} className="grid h-[26px] w-[26px] place-items-center rounded-mg-ctl text-mg-sec hover:bg-mg-hover hover:text-mg-text">
          <Icon name="chevron" size={13} />
        </button>
      </td>
    </tr>
  );
}

// Las dos celdas de ventanas: dos mini-medidores, un presupuesto (clave de API) o un guion si no hay nada que enseñar.
function WindowCells({ row, periodDays }: { readonly row: AccountRow; readonly periodDays: number }): React.JSX.Element {
  const t = useT();
  const { account, summary, reading } = row;
  if (account.apiBilled && summary.kind === 'budget') return <td colSpan={2} className={CELL}><BudgetMini row={row} periodDays={periodDays} /></td>;
  if (summary.kind !== 'windows') {
    const text = summary.kind === 'noData' ? '—' : t('accountsUsage.tab.noData');
    return <><td className={CELL}><MiniNone text={text} /></td><td className={CELL}><MiniNone text={text} /></td></>;
  }
  const weekly = weeklyThresholds(row.cap);
  return (
    <>
      <td className={CELL}><MiniMeter label={t('accountsUsage.ledger.fiveHour')} pct={reading.fiveHourPct} resetsAt={reading.fiveHourResetsAt} account={account.accent.base} /></td>
      <td className={CELL}><MiniMeter label={t('accountsUsage.ledger.weekly')} pct={reading.weeklyPct} resetsAt={reading.weeklyResetsAt} account={account.accent.base} thresholds={weekly} cap={row.cap} /></td>
    </>
  );
}

function MiniNone({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <div className="flex w-[150px] flex-col gap-[5px]">
      <span className="text-mg-muted">{text}</span>
      <div className="h-[6px] rounded-full border border-dashed border-mg-border-ctrl" />
    </div>
  );
}

interface MiniMeterProps {
  readonly label: string;
  readonly pct: number | null;
  readonly resetsAt: number | null;
  readonly account: string;
  readonly thresholds?: UsageThresholds;
  // Tope de aviso semanal: pinta su raya y marca el medidor con `data-weekly-cap`.
  readonly cap?: number;
}

function MiniMeter({ label, pct, resetsAt, account, thresholds, cap }: MiniMeterProps): React.JSX.Element {
  const t = useT();
  if (pct === null) return <MiniNone text="—" />;
  const shown = Math.min(FULL_PCT, pct);
  const fill = SEVERITY_FILL[severityForPct(pct, thresholds)] ?? account;
  const resets = resetsAt === null ? '' : t('accountsUsage.ledger.resetsAt', { time: formatClockTime(resetsAt) });
  return (
    <div className="flex w-[150px] flex-col gap-[5px]">
      <div className="flex items-baseline gap-[6px]">
        <b className="text-ui-xl font-semibold text-mg-text">{pct} %</b>
        {cap === undefined && pct >= FULL_PCT && <small className="ml-auto truncate text-ui-sm text-mg-muted">{resets}</small>}
      </div>
      <div
        role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={FULL_PCT} aria-valuenow={shown} aria-valuetext={t('accountsUsage.remaining.used', { pct })}
        data-weekly-cap={cap} className="relative h-[6px] rounded-full bg-mg-track"
      >
        <div className="h-full min-w-[2px] rounded-full" style={{ width: `${shown}%`, background: fill }} />
        {cap !== undefined && <span aria-hidden="true" title={t('accountsUsage.ledger.cap', { pct: cap })} className="absolute -bottom-[3px] -top-[3px] w-[2px] -translate-x-1/2 rounded-[1px] bg-mg-text" style={{ left: `${cap}%` }} />}
      </div>
    </div>
  );
}

function BudgetMini({ row, periodDays }: { readonly row: AccountRow; readonly periodDays: number }): React.JSX.Element {
  const t = useT();
  const { spend } = row;
  if (spend === null || spend.budgetMicroUsd === null || spend.budgetMicroUsd === 0) return <span className="text-mg-muted">{t('accountsUsage.ledger.noWindows')}</span>;
  const pct = Math.floor((spend.costMicroUsd * FULL_PCT) / spend.budgetMicroUsd);
  const fill = SEVERITY_FILL[severityForPct(pct)] ?? row.account.accent.base;
  return (
    <div className="flex max-w-[390px] flex-col gap-[5px]">
      <div className="flex items-baseline gap-[6px]">
        <b className="text-ui-xl font-semibold text-mg-text">{t('accountsUsage.budget.value', { spent: money(spend.costMicroUsd), budget: money(spend.budgetMicroUsd) })}</b>
        <small className="text-ui-sm text-mg-muted">{t('accountsUsage.ledger.budgetPct', { pct })} · {t('accountsUsage.ledger.noWindows')}</small>
      </div>
      <div role="meter" aria-label={t('accountsUsage.budget.label', { days: periodDays })} aria-valuemin={0} aria-valuemax={FULL_PCT} aria-valuenow={Math.min(FULL_PCT, pct)} className="h-[6px] rounded-full bg-mg-track">
        <div className="h-full min-w-[2px] rounded-full" style={{ width: `${Math.min(FULL_PCT, pct)}%`, background: fill }} />
      </div>
    </div>
  );
}

// El estado con glifo y texto; la sesión caducada lleva a Ajustes › Cuentas, donde se gestiona.
function StateCell({ row }: { readonly row: AccountRow }): React.JSX.Element {
  const t = useT();
  const openSettings = useWorkbenchStore((s) => s.openSettings);
  const state = stateOfSummary(row.summary);
  const style = STATE_STYLE[state];
  const resetsAt = state === 'exhausted' ? row.reading.fiveHourResetsAt : null;
  return (
    <span className="flex flex-col items-start gap-[3px]" data-ledger-state={state}>
      <span className={`flex items-center gap-[5px] font-semibold ${style.tone}`}>
        {style.icon !== null && <Icon name={style.icon} size={12} />}
        {t(`accountsUsage.state.${state}`)}
      </span>
      {resetsAt !== null && <small className="text-ui-sm text-mg-muted">{t('accountsUsage.ledger.resetsAt', { time: formatClockTime(resetsAt) })}</small>}
      {state === 'sessionExpired' && (
        <button type="button" data-ledger-settings={row.account.id} onClick={() => openSettings('accounts', { kind: 'account', accountId: row.account.id })} className={BUTTON_CLASS}>
          {t('accountsUsage.ledger.settings')}
        </button>
      )}
    </span>
  );
}
