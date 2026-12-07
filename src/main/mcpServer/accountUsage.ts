import type { AgyUsageGroup, AgyUsageSnapshot, UsageInfo, UsageWindowInfo } from '@shared/usage';
import type { UsageAccountEntry, UsageWindow } from './types';

// Lo que `mage_get_usage` cuenta de cada cuenta. PURO: sin reloj, sin red ni disco; el puerto de main pone el uso ya leído.
// Solo las cuentas de suscripción de Claude, Codex y agy tienen ventanas; las de API las dejan en null. Las de Claude
// y Codex salen de su `UsageInfo`; las de agy, de su `/usage` (`agyUsageEntryOf`).

export const MAX_USAGE_ERROR_CHARS = 200;
const MAX_PERCENT = 100;

export interface UsageAccount {
  readonly id: string;
  readonly provider: string;
  readonly name: string;
  readonly billing: UsageAccountEntry['billing'];
}

// Porcentaje entero 0–100 (el endpoint da enteros gruesos; el stream, fracciones ya redondeadas) y el reset en ISO UTC.
// Un valor que no es un número finito no se inventa: la ventana entera es null.
export function usageWindowOf(window: UsageWindowInfo | undefined): UsageWindow | null {
  if (window === undefined || !Number.isFinite(window.utilization)) return null;
  const percent = Math.min(MAX_PERCENT, Math.max(0, Math.round(window.utilization)));
  return { percent, resetsAt: isoOrNull(window.resetsAt) };
}

function isoOrNull(epochMs: number | null): string | null {
  if (epochMs === null || !Number.isFinite(epochMs)) return null;
  const date = new Date(epochMs);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function hasWindows(account: UsageAccount): boolean {
  return account.billing === 'subscription' && (account.provider === 'claude' || account.provider === 'codex');
}

export function usageEntryOf(account: UsageAccount, usage: UsageInfo | null): UsageAccountEntry {
  const base = { accountId: account.id, provider: account.provider, name: account.name, billing: account.billing };
  if (usage === null || !hasWindows(account)) return { ...base, fiveHour: null, weekly: null };
  return { ...base, fiveHour: usageWindowOf(usage.fiveHour), weekly: usageWindowOf(usage.sevenDay) };
}

const GEMINI_GROUP_NAME = /gemini/i;
const AGY_WEEKLY_WINDOW = 'weekly';
const AGY_FIVE_HOUR_WINDOW = '5h';

// Las ventanas son las del grupo de Gemini; si agy da un solo grupo con otro nombre se usa ese, y con varios y ninguno de
// Gemini no se adivina (mejor sin dato que el de otro modelo).
function geminiGroupOf(groups: readonly AgyUsageGroup[]): AgyUsageGroup | undefined {
  return groups.find((group) => GEMINI_GROUP_NAME.test(group.name)) ?? (groups.length === 1 ? groups[0] : undefined);
}

function agyWindowOf(group: AgyUsageGroup | undefined, window: string): UsageWindow | null {
  const bucket = group?.buckets.find((candidate) => candidate.window === window);
  return bucket === undefined ? null : usageWindowOf({ utilization: bucket.usedPercent, resetsAt: bucket.resetsAt });
}

// El `/usage` de agy ya trae el porcentaje gastado entero y el reset en epoch; la cuenta gratuita no tiene cubo de 5 h.
export function agyUsageEntryOf(account: UsageAccount, snapshot: AgyUsageSnapshot): UsageAccountEntry {
  if (snapshot.status === 'unavailable') return failedUsageEntry(account, snapshot.reason);
  const group = geminiGroupOf(snapshot.groups);
  const base = { accountId: account.id, provider: account.provider, name: account.name, billing: account.billing };
  return { ...base, fiveHour: agyWindowOf(group, AGY_FIVE_HOUR_WINDOW), weekly: agyWindowOf(group, AGY_WEEKLY_WINDOW) };
}

// Una cuenta que falla va con su error y sin ventanas: no tumba a las demás. El texto se acota (nunca lleva credenciales).
export function failedUsageEntry(account: UsageAccount, cause: unknown): UsageAccountEntry {
  const reason = cause instanceof Error ? cause.message : String(cause);
  return { accountId: account.id, provider: account.provider, name: account.name, billing: account.billing, fiveHour: null, weekly: null, error: `usage_unavailable: ${reason}`.slice(0, MAX_USAGE_ERROR_CHARS) };
}
