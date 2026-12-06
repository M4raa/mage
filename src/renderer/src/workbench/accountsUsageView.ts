import { formatMicroUsd, microUsdFractionDigits, type AgyUsageSnapshot, type UsageInfo } from '@shared/usage';
import type { DayKey } from '@shared/usageHistory';
import { agyMeters } from './components/settings/accountsSectionModel';
import type { Account } from './types';
import { accountUsageState, type AccountUsageState, type RecommendationCandidate } from './usageAccountModel';

// Días y periodos de «Cuentas y consumo», y el resumen de una línea de cada cuenta (pestañas, libro y recomendación).

const MS_PER_DAY = 86_400_000;
const AGY_PROVIDER_ID = 'agy';
const LOGGED_IN = 'logged_in';
// «all» = todo lo que sigue en disco: desde el primer día con consumo que trae el historial.
export const PERIODS = [7, 30, 'all'] as const;
export type PeriodDays = (typeof PERIODS)[number];

// Una sola regla de dinero para las filas y el total del libro: todos con los decimales del importe que más necesita, así
// una columna no mezcla «$0,0454», «$0,002385» y «$0,047785». No redondea: cada importe sigue siendo exacto.
export function ledgerMoneyFormatter(amounts: readonly number[], locale: string): (microUsd: number) => string {
  const digits = Math.max(...amounts.map(microUsdFractionDigits), microUsdFractionDigits(0));
  return (microUsd) => formatMicroUsd(microUsd, locale, digits);
}

// Los días del periodo elegido que acaban en `today`. Con «all», desde `firstDay` (sin historial o con un primer día
// posterior a hoy, solo hoy); los días sin actividad de en medio también cuentan.
export function periodOf(choice: PeriodDays, today: DayKey, firstDay: DayKey | null): readonly DayKey[] {
  if (choice !== 'all') return lastDays(today, choice);
  if (firstDay === null) return lastDays(today, 1);
  const start = Date.parse(`${firstDay}T00:00:00.000Z`);
  if (Number.isNaN(start)) throw new Error(`Primer dia no valido: ${JSON.stringify(firstDay)}`);
  const days = Math.round((Date.parse(`${today}T00:00:00.000Z`) - start) / MS_PER_DAY) + 1;
  return lastDays(today, Math.max(1, days));
}

// Día LOCAL `YYYY-MM-DD` (el mismo criterio que main al agrupar las transcripciones).
export function localDay(date: Date): DayKey {
  const offset = -date.getTimezoneOffset();
  return new Date(date.getTime() + offset * 60_000).toISOString().slice(0, 10);
}

// Los `count` días que acaban en `today`, del más antiguo al más reciente.
export function lastDays(today: DayKey, count: number): readonly DayKey[] {
  if (!Number.isInteger(count) || count <= 0) throw new Error(`Numero de dias no valido: ${count}`);
  const end = Date.parse(`${today}T00:00:00.000Z`);
  if (Number.isNaN(end)) throw new Error(`Dia no valido: ${JSON.stringify(today)}`);
  return Array.from({ length: count }, (_, i) => new Date(end - (count - 1 - i) * MS_PER_DAY).toISOString().slice(0, 10));
}

// Cómo se llama una cuenta en las pestañas, el libro y la recomendación: «Claude · personal».
export function accountNameOf(account: Pick<Account, 'provider' | 'alias'>): string {
  return `${account.provider} · ${account.alias}`;
}

// Las dos ventanas de una cuenta tal como se leyeron; `null` = aún sin leer (no se inventa un 0 %).
export interface WindowsReading {
  readonly fiveHourPct: number | null;
  readonly weeklyPct: number | null;
  readonly fiveHourResetsAt: number | null;
  readonly weeklyResetsAt: number | null;
}

export const NO_READING: WindowsReading = { fiveHourPct: null, weeklyPct: null, fiveHourResetsAt: null, weeklyResetsAt: null };

// Lo que se leyó de una cuenta: Claude y Codex traen `UsageInfo`; agy, su cuota por grupo (el más gastado de cada ventana).
export function windowsReadingOf(providerId: string, info: UsageInfo | null, agy: AgyUsageSnapshot | null): WindowsReading {
  if (providerId === AGY_PROVIDER_ID) {
    const meters = agyMeters(agy);
    return meters === null ? NO_READING : { fiveHourPct: meters.fiveHour, weeklyPct: meters.weekly, fiveHourResetsAt: null, weeklyResetsAt: null };
  }
  if (info === null) return NO_READING;
  return {
    fiveHourPct: Math.round(info.fiveHour.utilization),
    weeklyPct: Math.round(info.sevenDay.utilization),
    fiveHourResetsAt: info.fiveHour.resetsAt,
    weeklyResetsAt: info.sevenDay.resetsAt,
  };
}

// Lo gastado en el periodo y su presupuesto prorrateado (`null` si la cuenta no tiene precio indicado).
export interface AccountSpend {
  readonly costMicroUsd: number;
  readonly budgetMicroUsd: number | null;
}

export type AccountTabSummary =
  | { readonly kind: 'windows'; readonly fiveHourPct: number | null; readonly weeklyPct: number | null; readonly state: AccountUsageState }
  | { readonly kind: 'budget'; readonly spentMicroUsd: number; readonly budgetMicroUsd: number | null }
  | { readonly kind: 'expired' }
  | { readonly kind: 'noData' };

// El resumen de una línea de una cuenta. Sin datos manda sobre la sesión caducada (no hay nada que enseñar); una de clave de API
// enseña su gasto frente al presupuesto y nunca ventanas.
export function accountTabSummary(account: Pick<Account, 'apiBilled' | 'loginStatus'>, reading: WindowsReading | null, spend: AccountSpend | null, cap: number): AccountTabSummary {
  if (account.apiBilled) {
    return spend === null ? { kind: 'noData' } : { kind: 'budget', spentMicroUsd: spend.costMicroUsd, budgetMicroUsd: spend.budgetMicroUsd };
  }
  if (reading === null || (reading.fiveHourPct === null && reading.weeklyPct === null)) return { kind: 'noData' };
  if (account.loginStatus !== LOGGED_IN) return { kind: 'expired' };
  const { fiveHourPct, weeklyPct } = reading;
  return { kind: 'windows', fiveHourPct, weeklyPct, state: accountUsageState({ subscription: true, loginStatus: account.loginStatus, hasData: true, fiveHourPct, weeklyPct, cap }) };
}

// El estado en una palabra de un resumen (el de «Estado» del libro): una cuenta de clave de API no tiene ventanas que agotar.
export function stateOfSummary(summary: AccountTabSummary): AccountUsageState {
  if (summary.kind === 'windows') return summary.state;
  if (summary.kind === 'expired') return 'sessionExpired';
  return summary.kind === 'noData' ? 'noData' : 'available';
}

const ATTENTION_STATES: readonly AccountUsageState[] = ['exhausted', 'overCap', 'sessionExpired'];

// ¿Hay que mirar esta cuenta? Se pinta con glifo y texto, nunca solo con color.
export function needsAttention(state: AccountUsageState): boolean {
  return ATTENTION_STATES.includes(state);
}

// La cuenta como la ve `recommendNextAccount`.
export function candidateOf(account: Pick<Account, 'id' | 'providerId' | 'apiBilled' | 'loginStatus'>, reading: WindowsReading, hidden: boolean, cap: number): RecommendationCandidate {
  return {
    accountId: account.id,
    providerId: account.providerId,
    subscription: !account.apiBilled,
    loggedIn: account.loginStatus === LOGGED_IN,
    hidden,
    fiveHourPct: reading.fiveHourPct,
    weeklyPct: reading.weeklyPct,
    cap,
    fiveHourResetsAt: reading.fiveHourResetsAt,
  };
}
