import { useMemo } from 'react';
import type { Translate } from '@shared/i18n/translator';
import type { ApiUsageSnapshot, UsageInfo } from '@shared/usage';
import type { DailyDetail, UsageHistory } from '@shared/usageHistory';
import { useWorkbenchStore } from '../workbenchStore';
import { limitDaysOf, tokenSplitOf, weeklyPeaksOf, type TokenSplit } from '../usageCharts';
import { perModelBars } from '../usageView';
import { formatTokensShort } from '../contextView';
import { relativeTime } from '../conversationList';
import type { AccountMetrics } from '../accountMetrics';
import type { AccountRow } from '../accountRows';
import type { Account } from '../types';
import { useT } from '../../i18n/uiLanguage';
import { formatInteger } from '../../i18n/format';
import { detailOf, money } from './accountsUsageData';
import { AccountSummaryHeader } from './AccountSummaryHeader';
import { ActivitySection, Kpi, TopList, WindowPeaksSection } from './AccountUsageSections';
import { TrendSection } from './UsageDailyChart';
import { BudgetRow, SEVERITY_COLOR, TokenSplitSection, TopSection } from './UsageBreakdowns';
import { WindowTimeline } from './WindowTimeline';

// La página de una cuenta en «Cuentas y consumo». A la izquierda: su cabecera, cuánto le queda (sus dos ventanas como línea
// de tiempo, o el presupuesto si es de API) y cómo va (con los picos de la semana y el tope). A la derecha, en una columna
// estrecha: las cifras con el reparto de los tokens, los límites por modelo, qué consume más, cuándo se trabaja más y el modo admin.

const SIDE_COLUMN_BASIS_PX = 340;
const MAIN_COLUMN_BASIS_PX = 440;

// Una pregunta de la pantalla: la pregunta es el título y el nombre accesible de la sección.
export function Question({ id, title, children }: { readonly id: string; readonly title: string; readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <section data-usage-question={id} aria-label={title} className="flex flex-col gap-[8px] border-t border-mg-border-subtle pt-[12px]">
      <h3 className="text-ui-xl font-semibold text-mg-text">{title}</h3>
      {children}
    </section>
  );
}

interface AccountUsagePageProps {
  readonly history: UsageHistory;
  readonly row: AccountRow;
  readonly period: readonly string[];
}

export function AccountUsagePage({ history, row, period }: AccountUsagePageProps): React.JSX.Element {
  const t = useT();
  const { account, metrics } = row;
  const usage = useWorkbenchStore((s) => s.usageByAccount[account.id] ?? null);
  const detail = useMemo(() => detailOf(history, account.id), [history, account.id]);
  const split = useMemo(() => tokenSplitOf(detail, period), [detail, period]);
  if (metrics === null) return <></>;
  return (
    <div data-account-page={account.id} className="flex flex-wrap gap-[22px_28px] p-[18px_24px_28px]">
      <div className="flex min-w-0 flex-col gap-[22px]" style={{ flex: `999 1 ${MAIN_COLUMN_BASIS_PX}px` }}>
        <AccountSummaryHeader account={account} note={codexSeenNote(account, usage, t)} />
        <Question id="remaining" title={t('accountsUsage.q.remaining')}>
          <WindowsSection row={row} usage={usage} history={history} period={period} />
        </Question>
        <Question id="trend" title={t('accountsUsage.q.trend')}><AccountTrend row={row} metrics={metrics} detail={detail} period={period} /></Question>
      </div>
      <SidePanel account={account} metrics={metrics} split={split} detail={detail} period={period} usage={usage} />
    </div>
  );
}

// Las ventanas de Codex llegan con la sesión, no por consulta: se dice cuánto hace que Mage las vio por última vez.
function codexSeenNote(account: Account, usage: UsageInfo | null, t: Translate): string | undefined {
  if (account.providerId !== 'codex' || usage === null) return undefined;
  return t('accountsUsage.codex.seen', { ago: relativeTime(usage.fetchedAt) });
}

interface WindowsSectionProps {
  readonly row: AccountRow;
  readonly usage: UsageInfo | null;
  readonly history: UsageHistory;
  readonly period: readonly string[];
}

// «¿Cuánto me queda?»: las dos ventanas del plan como línea de tiempo, o el presupuesto de una cuenta de clave de API.
function WindowsSection({ row, usage, history, period }: WindowsSectionProps): React.JSX.Element {
  const t = useT();
  const { account, reading, cap } = row;
  if (account.apiBilled) return <ApiRemaining account={account} history={history} period={period} snapshot={usage?.apiUsage ?? null} />;
  if (reading.fiveHourPct === null && reading.weeklyPct === null) return <p data-windows-empty="true" className="text-ui-sm text-mg-muted">{t('accountsUsage.windowsNoData')}</p>;
  const now = Date.now();
  const accent = account.accent.base;
  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(240px,1fr))] gap-[26px]">
      {reading.fiveHourPct !== null && <WindowTimeline kind="fiveHour" pct={reading.fiveHourPct} resetsAt={reading.fiveHourResetsAt} now={now} accent={accent} />}
      {reading.weeklyPct !== null && <WindowTimeline kind="weekly" pct={reading.weeklyPct} resetsAt={reading.weeklyResetsAt} now={now} accent={accent} capPct={cap} />}
    </div>
  );
}

// Una cuenta de API no tiene ventanas: su gasto frente al presupuesto y lo que Mage midió de sus turnos.
function ApiRemaining({ account, history, period, snapshot }: { readonly account: Account; readonly history: UsageHistory; readonly period: readonly string[]; readonly snapshot: ApiUsageSnapshot | null }): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex flex-col gap-[14px]">
      <BudgetRow account={account} history={history} period={period} />
      <section data-api-measured="true" aria-label={t('accountsUsage.api.measured')} className="flex flex-col gap-[6px]">
        <h4 className="text-ui-md text-mg-sec">{t('accountsUsage.api.measured')}</h4>
        {snapshot === null ? <p className="text-ui-sm text-mg-muted">{t('usage.panel.apiNoTurns')}</p> : <MeasuredTurns snapshot={snapshot} />}
      </section>
    </div>
  );
}

function MeasuredTurns({ snapshot }: { readonly snapshot: ApiUsageSnapshot }): React.JSX.Element {
  const t = useT();
  return (
    <div className="grid grid-cols-2 gap-[10px]">
      <Kpi data="apiLastTurn" label={t('accountsUsage.api.lastTurn')} value={money(snapshot.lastTurn.costMicroUsd)} hint={t('accountsUsage.api.lastTurnTokens', { tokens: formatTokensShort(snapshot.lastTurn.totalTokens) })} />
      <Kpi data="apiTotal" label={t('accountsUsage.api.total')} value={t('accountsUsage.api.totalTurns', { count: snapshot.turns })} hint={t('accountsUsage.api.sinceSignup')} />
    </div>
  );
}

// «¿Cómo voy?» de una cuenta: el coste por día y, si es de suscripción y se leyó la ventana semanal, su pico diario con la raya
// del tope; los días en que llegó a un tope llevan una ▲.
function AccountTrend({ row, metrics, detail, period }: { readonly row: AccountRow; readonly metrics: AccountMetrics; readonly detail: readonly DailyDetail[]; readonly period: readonly string[] }): React.JSX.Element {
  const peaks = useMemo(() => (row.account.apiBilled ? null : weeklyPeaksOf(metrics.windows, period)), [row.account.apiBilled, metrics.windows, period]);
  const limitDays = useMemo(() => limitDaysOf(detail, period), [detail, period]);
  return (
    <TrendSection detail={detail} accounts={null} period={period} labelOf={(id) => id} peaks={peaks ?? undefined} capPct={peaks === null ? undefined : row.cap} limitDays={limitDays} />
  );
}

interface SidePanelProps {
  readonly account: Account;
  readonly metrics: AccountMetrics;
  readonly split: TokenSplit;
  readonly detail: readonly DailyDetail[];
  readonly period: readonly string[];
  readonly usage: UsageInfo | null;
}

// La columna estrecha de la derecha; el reparto de tokens va pegado a las cifras, junto a «Tokens».
function SidePanel({ account, metrics, split, detail, period, usage }: SidePanelProps): React.JSX.Element {
  const t = useT();
  return (
    <aside className="flex min-w-0 flex-col gap-[22px]" style={{ flex: `1 1 ${SIDE_COLUMN_BASIS_PX}px` }}>
      <Kpis metrics={metrics} account={account} />
      <Question id="tokens" title={t('accountsUsage.q.tokens')}><TokenSplitSection split={split} /></Question>
      {metrics.unpriced && <p className="text-ui-sm text-mg-warn-text">{t('accountsUsage.unpriced')}</p>}
      {!account.apiBilled && usage !== null && <ModelLimits usage={usage} />}
      <Question id="top" title={t('accountsUsage.q.top')}><TopSection metrics={metrics} accounts={null} stacked /></Question>
      <Question id="when" title={t('accountsUsage.q.when')}><ActivitySection metrics={metrics} /></Question>
      <AdminBlock metrics={metrics} detail={detail} period={period} />
      <p className="text-ui-sm leading-[1.45] text-mg-muted">{t('accountsUsage.sourceNote')}</p>
    </aside>
  );
}

// «Límites por modelo»: los límites activos del plan (uno por grupo o modelo) con su % consumido.
function ModelLimits({ usage }: { readonly usage: UsageInfo }): React.JSX.Element | null {
  const t = useT();
  const bars = perModelBars(usage);
  if (bars.length === 0) return null;
  return (
    <Question id="limits" title={t('accountsUsage.limits.title')}>
      <div className="flex flex-col gap-[8px]">
        {bars.map((bar) => (
          <div key={bar.label} data-model-limit={bar.label} data-severity={bar.severity} className="grid grid-cols-[minmax(0,1fr)_96px_36px] items-center gap-[8px] text-ui-sm">
            <span className="truncate text-mg-body2" title={bar.label}>{bar.label}</span>
            <div className="h-[6px] overflow-hidden rounded-full bg-mg-track"><div className="h-full rounded-full" style={{ width: `${bar.pct}%`, background: SEVERITY_COLOR[bar.severity] }} /></div>
            <span className="text-right tabular-nums text-mg-body">{bar.pct} %</span>
          </div>
        ))}
      </div>
    </Question>
  );
}

// Solo con el modo admin (Ctrl+Shift+F12): herramientas y picos de las dos ventanas.
function AdminBlock({ metrics, detail, period }: { readonly metrics: AccountMetrics; readonly detail: readonly DailyDetail[]; readonly period: readonly string[] }): React.JSX.Element | null {
  const t = useT();
  const adminMode = useWorkbenchStore((s) => s.settings.adminMode);
  if (!adminMode) return null;
  const limitsByDay = new Map(detail.map((day) => [day.day, day.limits.fiveHour + day.limits.weekly + day.limits.other]));
  return (
    <div data-accounts-usage-admin="true" className="flex flex-col gap-[16px] border-t border-mg-border-subtle pt-[14px]">
      <TopList title={t('accountsUsage.admin.tools')} rows={metrics.tools} format={formatInteger} data="tools" />
      <WindowPeaksSection windows={metrics.windows} limitsByDay={limitsByDay} period={period} />
    </div>
  );
}

function Kpis({ metrics, account }: { readonly metrics: AccountMetrics; readonly account: Account }): React.JSX.Element {
  const t = useT();
  const utilization = metrics.utilization;
  const value = metrics.value;
  const subscription = !account.apiBilled;
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-[10px]" data-accounts-usage-kpis="true">
      <Kpi data="cost" label={t('accountsUsage.kpi.cost')} value={money(metrics.costMicroUsd)} tip={t('accountsUsage.kpi.costTip')} />
      <Kpi data="tokens" label={t('accountsUsage.kpi.tokens')} value={formatTokensShort(metrics.tokens)} tip={t('accountsUsage.kpi.tokensTip')} />
      <Kpi data="turns" label={t('accountsUsage.kpi.turns')} value={formatInteger(metrics.turns)} hint={t('accountsUsage.kpi.conversations', { count: metrics.conversations })} />
      <Kpi data="limits" label={t('accountsUsage.kpi.limits')} value={formatInteger(metrics.limits.fiveHour + metrics.limits.weekly + metrics.limits.other)} hint={t('accountsUsage.kpi.limitsHint', { fiveHour: metrics.limits.fiveHour, weekly: metrics.limits.weekly })} />
      {subscription && (
        <Kpi
          data="utilization"
          label={t('accountsUsage.kpi.utilization')}
          value={utilization.avgPct === null ? t('accountsUsage.kpi.noData') : `${utilization.avgPct} %`}
          hint={t('accountsUsage.kpi.utilizationWeeks', { withData: utilization.weeksWithData, weeks: utilization.weeks })}
          tip={t('accountsUsage.kpi.utilizationTip')}
        />
      )}
      {subscription && (
        <Kpi
          data="value"
          label={t('accountsUsage.kpi.value')}
          value={value?.ratio === null || value?.ratio === undefined ? t('accountsUsage.kpi.noData') : t('accountsUsage.kpi.valueRatio', { ratio: value.ratio.toFixed(1) })}
          hint={value === null ? t('accountsUsage.kpi.valueNoPlan') : t('accountsUsage.kpi.valuePaid', { paid: money(value.planCostMicroUsd) })}
          tip={t('accountsUsage.kpi.valueTip')}
        />
      )}
    </div>
  );
}
