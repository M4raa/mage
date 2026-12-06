import { useMemo } from 'react';
import { formatMicroUsd, formatMicroUsdRounded } from '@shared/usage';
import type { DailyDetail, UsageHistory } from '@shared/usageHistory';
import { combineDetail, computeAccountMetrics, withUnattributed, type AccountMetrics } from '../accountMetrics';
import { useWorkbenchStore } from '../workbenchStore';
import { activeFormatLocale } from '../../i18n/format';

// Datos que comparten las páginas de «Cuentas y consumo» (la de «Todas» y la de una cuenta).

// Una sola regla para todo el dinero de la pantalla: dos decimales, y el importe exacto (`exactMoney`) en la ayuda de la cifra.
export const money = (microUsd: number): string => formatMicroUsdRounded(microUsd, activeFormatLocale());
export const exactMoney = (microUsd: number): string => formatMicroUsd(microUsd, activeFormatLocale());

// Detalle diario de una cuenta, o de todo lo leído con `accountId` null (también lo no atribuido).
export function detailOf(history: UsageHistory, accountId: string | null): readonly DailyDetail[] {
  if (accountId === null) return combineDetail(withUnattributed(history));
  return history.accounts.find((entry) => entry.accountId === accountId)?.detail ?? [];
}

// Métricas de una cuenta (o de todas, con `accountId` null) en el periodo.
export function useMetrics(history: UsageHistory | null, accountId: string | null, period: readonly string[]): AccountMetrics | null {
  const plan = useWorkbenchStore((s) => (accountId === null ? undefined : s.settings.planPriceMicroUsdByAccount[accountId]));
  return useMemo(() => {
    if (history === null) return null;
    const account = accountId === null ? undefined : history.accounts.find((entry) => entry.accountId === accountId);
    const detail = detailOf(history, accountId);
    return computeAccountMetrics({ detail, windows: account?.windows ?? [], period, planPriceMicroUsd: plan ?? null });
  }, [history, accountId, period, plan]);
}
