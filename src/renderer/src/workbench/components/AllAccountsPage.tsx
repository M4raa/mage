import { useMemo } from 'react';
import type { UsageHistory } from '@shared/usageHistory';
import type { AccountRow } from '../accountRows';
import { accountSharesOf } from '../accountMetrics';
import { accountNameOf } from '../accountsUsageView';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { formatInteger } from '../../i18n/format';
import { detailOf, useMetrics } from './accountsUsageData';
import { Question } from './AccountDetailPage';
import { AccountsLedger } from './AccountsLedger';
import { TopList } from './AccountUsageSections';
import { RecommendationStrip } from './RecommendationStrip';
import { TrendSection } from './UsageDailyChart';
import { TopSection } from './UsageBreakdowns';
import { Icon } from './Icon';

// «Todas»: la recomendación de qué cuenta usar, el libro con una fila por cuenta y, debajo a todo el ancho, cómo va el
// consumo y qué consume más (por cuenta, por modelo y por proyecto).

interface AllAccountsPageProps {
  readonly history: UsageHistory;
  readonly rows: readonly AccountRow[];
  readonly period: readonly string[];
  readonly periodDays: number;
  readonly activeAccountId: string;
  readonly onOpen: (accountId: string) => void;
}

export function AllAccountsPage({ history, rows, period, periodDays, activeAccountId, onOpen }: AllAccountsPageProps): React.JSX.Element {
  const t = useT();
  const adminMode = useWorkbenchStore((s) => s.settings.adminMode);
  const metrics = useMetrics(history, null, period);
  const detail = useMemo(() => detailOf(history, null), [history]);
  const shares = useMemo(() => accountSharesOf(history.accounts, period), [history, period]);
  const accountById = useMemo(() => new Map(rows.map((row) => [row.account.id, row.account])), [rows]);
  if (metrics === null) return <></>;
  // Sin ventanas leídas ni consumo en el historial: solo se explica por qué no hay nada que enseñar.
  const empty = metrics.tokens === 0 && rows.every((row) => row.summary.kind === 'noData');
  const accountLabelOf = (id: string): string => {
    const found = accountById.get(id);
    return found === undefined ? id : accountNameOf(found);
  };
  return (
    <div data-accounts-all="true" className="flex flex-col gap-[18px] p-[18px_24px_28px]">
      {!empty && <RecommendationStrip rows={rows} activeAccountId={activeAccountId} />}
      {empty && <EmptyExplanation />}
      <div className="overflow-x-auto"><AccountsLedger rows={rows} periodDays={periodDays} activeAccountId={activeAccountId} onOpen={onOpen} /></div>
      {metrics.unpriced && <p className="text-ui-sm text-mg-warn-text">{t('accountsUsage.unpriced')}</p>}
      {!empty && (
        <>
          <Question id="trend" title={t('accountsUsage.q.trend')}>
            <TrendSection detail={detail} accounts={history.accounts} period={period} labelOf={accountLabelOf} accentOf={(id) => accountById.get(id)?.accent.base} />
          </Question>
          <Question id="top" title={t('accountsUsage.q.top')}>
            <TopSection metrics={metrics} accounts={{ shares, labelOf: accountLabelOf }} />
          </Question>
        </>
      )}
      {adminMode && (
        <div data-accounts-usage-admin="true" className="flex flex-col gap-[16px] border-t border-mg-border-subtle pt-[14px]">
          <TopList title={t('accountsUsage.admin.tools')} rows={metrics.tools} format={formatInteger} data="tools" />
        </div>
      )}
      <p className="text-ui-sm leading-[1.45] text-mg-muted">{t('accountsUsage.sourceNote')}</p>
    </div>
  );
}

function EmptyExplanation(): React.JSX.Element {
  const t = useT();
  return (
    <div data-accounts-empty="true" className="flex items-start gap-[12px] rounded-mg-card border border-dashed border-mg-border-ctrl p-[14px_16px]">
      <Icon name="info" size={16} className="mt-[1px] text-mg-sec" />
      <div className="flex flex-col gap-[2px] text-ui-lg text-mg-body2">
        <b className="font-semibold text-mg-text">{t('accountsUsage.empty.title')}</b>
        <span>{t('accountsUsage.empty.body')}</span>
      </div>
    </div>
  );
}
