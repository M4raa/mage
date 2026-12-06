// Tipo de dominio del USO de una cuenta (un CLAUDE_CONFIG_DIR), derivado de GET /api/oauth/usage.
// Es SEGURO por diseno: NUNCA incluye el token OAuth ni ningun dato sensible; es lo unico que cruza
// el IPC main->renderer sobre uso. El token se lee en main (UsageService) solo para el header
// Authorization y jamas se emite. Dinero en enteros de "minor units"; porcentajes/tokens enteros.

import { localizeDecimalPoint } from './i18n/format';

// Una ventana de uso de la suscripcion (5h o 7 dias). `utilization` es el % consumido (entero grueso,
// con lag en el endpoint). `resetsAt` es el epoch ms del proximo reset (null si el endpoint no lo da).
export interface UsageWindowInfo {
  readonly utilization: number; // 0..100 (% consumido de la ventana)
  readonly resetsAt: number | null; // epoch ms del reset; null si ausente
}

// Un limite concreto del desglose `limits[]` (p.ej. por modelo/grupo). Permite las barras "por-modelo".
export interface UsageLimit {
  readonly kind: string; // p.ej. "model" | "overall" ...
  readonly group: string | null; // etiqueta del grupo/modelo (o null)
  readonly percent: number; // 0..100 consumido
  readonly severity: string | null; // severidad reportada por el endpoint (o null)
  readonly resetsAt: number | null; // epoch ms del reset (o null)
  readonly isActive: boolean; // si el limite esta activo
}

// Snapshot de uso agregado de una cuenta. `apiCreditsMinor` = spend.used.amount_minor en unidades
// menores (0 => no factura API, util para confirmar que se consume la suscripcion). `fetchedAt` es
// el epoch ms en que se obtuvo (para la cuenta atras relativa en el renderer).
export interface UsageInfo {
  readonly fiveHour: UsageWindowInfo;
  readonly sevenDay: UsageWindowInfo;
  readonly limits: readonly UsageLimit[];
  readonly apiCreditsMinor: number | null;
  readonly fetchedAt: number; // epoch ms
  readonly apiUsage?: ApiUsageSnapshot;
}

export interface ApiUsageAmounts {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly totalTokens: number;
  readonly costMicroUsd: number;
}

export interface ApiUsageSnapshot {
  readonly turns: number;
  readonly totals: ApiUsageAmounts;
  readonly lastTurn: ApiUsageAmounts;
  readonly updatedAtMs: number;
}

const MICRO_PER_USD = 1_000_000;
const MICRO_FRACTION_DIGITS = 6;
const MIN_FRACTION_DIGITS = 2;

// Los decimales que necesita un importe para escribirse sin perder nada (mínimo 2, máximo 6: un microUSD).
export function microUsdFractionDigits(amount: number): number {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(`Coste microUSD invalido: ${amount}`);
  const significant = String(amount % MICRO_PER_USD).padStart(MICRO_FRACTION_DIGITS, '0').replace(/0+$/, '');
  return Math.max(MIN_FRACTION_DIGITS, significant.length);
}

// Un importe en dólares exacto (sin redondear). Sin `fractionDigits` lleva los justos; con él, esos decimales rellenados con
// ceros, para que varios importes de una misma columna se escriban con la misma precisión.
export function formatMicroUsd(amount: number, locale: string, fractionDigits?: number): string {
  const needed = microUsdFractionDigits(amount);
  const digits = fractionDigits ?? needed;
  if (!Number.isInteger(digits) || digits < MIN_FRACTION_DIGITS || digits > MICRO_FRACTION_DIGITS) throw new Error(`Numero de decimales fuera de rango (${MIN_FRACTION_DIGITS}-${MICRO_FRACTION_DIGITS}): ${digits}`);
  if (digits < needed) throw new Error(`Decimales insuficientes para ${amount} microUSD: ${digits} de ${needed}`);
  const whole = Math.floor(amount / MICRO_PER_USD);
  const fraction = String(amount % MICRO_PER_USD).padStart(MICRO_FRACTION_DIGITS, '0').slice(0, digits);
  return `$${localizeDecimalPoint(`${whole}.${fraction}`, locale)}`;
}

// Uso de la suscripción de agy, de su `/usage` (gratis). `usedPercent` = 100 - lo que queda.
export interface AgyUsageBucket {
  readonly id: string;
  readonly name: string;
  readonly window: string;
  readonly usedPercent: number; // 0..100, entero
  readonly resetsAt: number | null; // epoch ms
}

export interface AgyUsageGroup {
  readonly name: string;
  readonly buckets: readonly AgyUsageBucket[];
}

export type AgyUsageSnapshot =
  | { readonly status: 'ok'; readonly groups: readonly AgyUsageGroup[]; readonly fetchedAt: number }
  | { readonly status: 'unavailable'; readonly reason: string; readonly fetchedAt: number };
