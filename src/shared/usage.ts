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
const MICRO_PER_CENT = 10_000;

function assertMicroUsd(amount: number): void {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(`Coste microUSD invalido: ${amount}`);
}

// Los decimales que necesita un importe para escribirse sin perder nada (mínimo 2, máximo 6: un microUSD).
export function microUsdFractionDigits(amount: number): number {
  assertMicroUsd(amount);
  const significant = String(amount % MICRO_PER_USD).padStart(MICRO_FRACTION_DIGITS, '0').replace(/0+$/, '');
  return Math.max(MIN_FRACTION_DIGITS, significant.length);
}

// Un importe en dólares exacto (sin redondear), con los decimales justos (mínimo 2).
export function formatMicroUsd(amount: number, locale: string): string {
  const digits = microUsdFractionDigits(amount);
  const whole = Math.floor(amount / MICRO_PER_USD);
  const fraction = String(amount % MICRO_PER_USD).padStart(MICRO_FRACTION_DIGITS, '0').slice(0, digits);
  return `$${localizeDecimalPoint(`${whole}.${fraction}`, locale)}`;
}

// Un importe en dólares con dos decimales, para mostrarlo en una tabla: redondea al céntimo (medio hacia arriba) y lo que
// es mayor que cero pero no llega a un céntimo se escribe «< $0,01», no «$0,00». El exacto lo da `formatMicroUsd`.
export function formatMicroUsdRounded(amount: number, locale: string): string {
  assertMicroUsd(amount);
  if (amount === 0) return `$${localizeDecimalPoint('0.00', locale)}`;
  if (amount < MICRO_PER_CENT) return `< $${localizeDecimalPoint('0.01', locale)}`;
  const cents = (BigInt(amount) + BigInt(MICRO_PER_CENT / 2)) / BigInt(MICRO_PER_CENT);
  const text = cents.toString().padStart(3, '0');
  return `$${localizeDecimalPoint(`${text.slice(0, -2)}.${text.slice(-2)}`, locale)}`;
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
