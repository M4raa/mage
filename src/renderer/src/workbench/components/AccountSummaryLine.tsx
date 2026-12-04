import { needsAttention, stateOfSummary, type AccountTabSummary } from '../accountsUsageView';
import { useT } from '../../i18n/uiLanguage';
import { money } from './accountsUsageData';
import { Icon } from './Icon';

// El uso de una cuenta en una línea: las dos ventanas, el gasto frente al presupuesto o por qué no hay nada que enseñar. Una
// cuenta que pide atención lleva un glifo delante del texto (el color nunca va solo). La leen las pestañas de cuenta, el panel
// Uso, el emergente y el menú del avatar.

const DASH = '—';

export function AccountSummaryLine({ summary, className = '' }: { readonly summary: AccountTabSummary; readonly className?: string }): React.JSX.Element {
  const t = useT();
  const state = stateOfSummary(summary);
  const attention = needsAttention(state);
  return (
    <small className={`flex min-w-0 items-center gap-[5px] truncate tabular-nums text-mg-muted ${className}`} data-tab-state={state}>
      {attention && <Icon name={state === 'overCap' ? 'warning' : 'error'} size={11} label={t('accountsUsage.tab.attention')} className={state === 'overCap' ? 'text-mg-warn-text' : 'text-mg-danger'} />}
      <span className="truncate">{summaryText(summary, t)}</span>
    </small>
  );
}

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
