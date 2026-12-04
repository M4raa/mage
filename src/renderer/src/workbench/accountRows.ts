import type { AgyUsageSnapshot, UsageInfo } from '@shared/usage';
import type { DayKey, UsageHistory } from '@shared/usageHistory';
import { computeAccountMetrics, type AccountMetrics } from './accountMetrics';
import { accountTabSummary, windowsReadingOf, type AccountSpend, type AccountTabSummary, type WindowsReading } from './accountsUsageView';
import type { Account } from './types';
import { budgetMeter } from './usageCharts';
import { weeklyWarnPctOf } from './usageAccountModel';

// Una fila por cuenta de «Cuentas y consumo»: lo que leen a la vez las pestañas de cuenta, el libro y la recomendación.
// Se monta una vez por render y se reparte, en vez de recalcular las métricas de cada cuenta en cada componente.

export interface AccountRow {
  readonly account: Account;
  readonly reading: WindowsReading;
  // Tope de aviso semanal de la cuenta.
  readonly cap: number;
  readonly hidden: boolean;
  // null mientras el historial no ha cargado.
  readonly metrics: AccountMetrics | null;
  readonly spend: AccountSpend | null;
  readonly summary: AccountTabSummary;
}

export interface AccountRowsInput {
  readonly accounts: readonly Account[];
  readonly usageByAccount: Readonly<Record<string, UsageInfo | null>>;
  readonly agyUsageByAccount: Readonly<Record<string, AgyUsageSnapshot>>;
  readonly hiddenIds: readonly string[];
  readonly weeklyWarnByAccount: Readonly<Record<string, number>>;
  readonly planPriceByAccount: Readonly<Record<string, number>>;
  readonly history: UsageHistory | null;
  readonly period: readonly DayKey[];
}

export function buildAccountRows(input: AccountRowsInput): readonly AccountRow[] {
  const hiddenIds = new Set(input.hiddenIds);
  const historyById = new Map((input.history?.accounts ?? []).map((entry) => [entry.accountId, entry]));
  return input.accounts.map((account) => {
    const entry = historyById.get(account.id);
    const planPriceMicroUsd = input.planPriceByAccount[account.id] ?? null;
    const metrics =
      input.history === null ? null : computeAccountMetrics({ detail: entry?.detail ?? [], windows: entry?.windows ?? [], period: input.period, planPriceMicroUsd });
    const reading = windowsReadingOf(account.providerId, input.usageByAccount[account.id] ?? null, input.agyUsageByAccount[account.id] ?? null);
    const cap = weeklyWarnPctOf(input.weeklyWarnByAccount, account.id);
    const spend = metrics === null ? null : spendOf(metrics.costMicroUsd, planPriceMicroUsd, input.period.length);
    return { account, reading, cap, hidden: hiddenIds.has(account.id), metrics, spend, summary: accountTabSummary(account, reading, spend, cap) };
  });
}

// Lo gastado y su presupuesto del periodo (el precio mensual prorrateado por días), o null si no hay precio indicado.
function spendOf(costMicroUsd: number, monthlyMicroUsd: number | null, days: number): AccountSpend {
  return { costMicroUsd, budgetMicroUsd: budgetMeter(costMicroUsd, monthlyMicroUsd, days)?.budgetMicroUsd ?? null };
}
