import { useMemo } from 'react';
import type { UsageHistory } from '@shared/usageHistory';
import { useWorkbenchStore } from '../workbenchStore';
import { tokenSplitOf } from '../usageCharts';
import { formatTokensShort } from '../contextView';
import type { AccountMetrics } from '../accountMetrics';
import type { Account } from '../types';
import { useT } from '../../i18n/uiLanguage';
import { formatInteger } from '../../i18n/format';
import { detailOf, money, useMetrics } from './accountsUsageData';
import { AccountSummaryHeader } from './AccountSummaryHeader';
import { ActivitySection, Kpi, TopList, WindowPeaksSection } from './AccountUsageSections';
import { TrendSection } from './UsageDailyChart';
import { RemainingSection, TokenSplitSection, TopSection } from './UsageBreakdowns';

// La página de una cuenta en «Cuentas y consumo»: su cabecera, cuánto le queda, cómo va, qué consume más, en qué se van los
// tokens y cuándo se trabaja más (y el modo admin).

// Una pregunta de la pantalla: la pregunta es el título y el nombre accesible de la sección.
export function Question({ id, title, children }: { readonly id: string; readonly title: string; readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <section data-usage-question={id} aria-label={title} className="flex flex-col gap-[8px] border-t border-mg-border-subtle pt-[12px]">
      <h3 className="text-ui-xl font-semibold text-mg-text">{title}</h3>
      {children}
    </section>
  );
}

export function AccountDetailPage({ history, account, period }: { readonly history: UsageHistory; readonly account: Account; readonly period: readonly string[] }): React.JSX.Element {
  const t = useT();
  const adminMode = useWorkbenchStore((s) => s.settings.adminMode);
  const metrics = useMetrics(history, account.id, period);
  const detail = useMemo(() => detailOf(history, account.id), [history, account.id]);
  const split = useMemo(() => tokenSplitOf(detail, period), [detail, period]);
  if (metrics === null) return <></>;
  const limitsByDay = new Map(detail.map((day) => [day.day, day.limits.fiveHour + day.limits.weekly + day.limits.other]));
  return (
    <div className="flex flex-col gap-[16px] p-[16px_24px_28px]">
      <AccountSummaryHeader account={account} />
      <Kpis metrics={metrics} account={account} />
      {metrics.unpriced && <p className="text-ui-sm text-mg-warn-text">{t('accountsUsage.unpriced')}</p>}
      <Question id="remaining" title={t('accountsUsage.q.remaining')}>
        <RemainingSection accounts={[account]} history={history} period={period} showName={false} />
      </Question>
      <Question id="trend" title={t('accountsUsage.q.trend')}>
        <TrendSection detail={detail} accounts={null} period={period} labelOf={(id) => id} />
      </Question>
      <Question id="top" title={t('accountsUsage.q.top')}><TopSection metrics={metrics} accounts={null} /></Question>
      <Question id="tokens" title={t('accountsUsage.q.tokens')}><TokenSplitSection split={split} /></Question>
      <Question id="when" title={t('accountsUsage.q.when')}><ActivitySection metrics={metrics} /></Question>
      {adminMode && (
        <div data-accounts-usage-admin="true" className="flex flex-col gap-[16px] border-t border-mg-border-subtle pt-[14px]">
          <TopList title={t('accountsUsage.admin.tools')} rows={metrics.tools} format={formatInteger} data="tools" />
          <WindowPeaksSection windows={metrics.windows} limitsByDay={limitsByDay} period={period} />
        </div>
      )}
      <p className="text-ui-sm leading-[1.45] text-mg-muted">{t('accountsUsage.sourceNote')}</p>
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
      <Kpi data="tokens" label={t('accountsUsage.kpi.tokens')} value={formatTokensShort(metrics.tokens)} />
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
