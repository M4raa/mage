import type { LoginStatus } from '@shared/accounts';
import { WEEKLY_WARN_DEFAULT_PCT } from '@shared/settings';
import { t } from '../i18n/uiLanguage';
import { formatClockTime, formatDayMonth, formatWeekdayShort } from '../i18n/format';
import { formatCountdown, formatProjection, formatResetAbsolute, projectWindowExhaustion, USAGE_CRIT_PCT, USAGE_WARN_PCT, type UsageProjection, type UsageThresholds } from './usageView';

// Modelos puros de «Cuentas y consumo»: el tope de aviso semanal por cuenta, la línea de tiempo de una ventana, el estado
// de una cuenta y la recomendación de cuál usar a continuación. Sin reloj ni store: `now` y los datos se inyectan.

const FULL_PCT = 100;

// El tope de aviso semanal guardado de la cuenta, o el de por defecto si no tiene.
export function weeklyWarnPctOf(map: Readonly<Record<string, number>>, accountId: string): number {
  return map[accountId] ?? WEEKLY_WARN_DEFAULT_PCT;
}

// Umbrales de la ventana SEMANAL: avisa al tope o al 80 %, lo que llegue antes. La de 5 h no los usa: se agota y se espera.
export function weeklyThresholds(cap: number): UsageThresholds {
  if (!Number.isFinite(cap)) throw new Error(`Tope semanal no valido: ${cap}`);
  return { warn: Math.min(cap, USAGE_WARN_PCT), crit: USAGE_CRIT_PCT };
}

export interface WindowTimeline {
  readonly usedPct: number;
  // Cuánto de la ventana ha pasado; null si no se sabe cuándo se restablece o el reloj no cuadra.
  readonly elapsedPct: number | null;
  readonly startsAt: number | null;
  readonly resetsAt: number | null;
  // Se ha gastado más de lo que toca por el tiempo pasado.
  readonly ahead: boolean;
  readonly projection: UsageProjection;
}

export interface WindowTimelineInput {
  readonly pct: number;
  readonly resetsAt: number | null;
  readonly windowMs: number;
  readonly now: number;
}

// La raya «ahora» de una ventana: lo gastado frente a lo transcurrido.
export function windowTimeline({ pct, resetsAt, windowMs, now }: WindowTimelineInput): WindowTimeline {
  if (!Number.isFinite(pct)) throw new Error(`Uso de ventana no valido: ${pct}`);
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error(`Duracion de ventana no valida: ${windowMs}`);
  const usedPct = clampPct(pct);
  const elapsedMs = elapsedOf(resetsAt, windowMs, now);
  const elapsedPct = elapsedMs === null ? null : clampPct((elapsedMs / windowMs) * FULL_PCT);
  return {
    usedPct,
    elapsedPct,
    startsAt: elapsedMs === null ? null : now - elapsedMs,
    resetsAt,
    ahead: elapsedPct !== null && usedPct > elapsedPct,
    projection: projectWindowExhaustion(pct, resetsAt, windowMs, now),
  };
}

// Lo que lleva pasado de la ventana, o null si no se sabe cuándo se restablece, el reset ya pasó o `resetsAt` queda más
// lejos que la propia ventana (reloj incoherente): no se inventa una raya «ahora».
function elapsedOf(resetsAt: number | null, windowMs: number, now: number): number | null {
  if (resetsAt === null || resetsAt <= now) return null;
  const elapsedMs = windowMs - (resetsAt - now);
  return elapsedMs < 0 ? null : elapsedMs;
}

export type WindowKind = 'fiveHour' | 'weekly';

export interface AxisLabels {
  readonly from: string;
  readonly to: string;
}

const UNKNOWN_TIME = '—';

const weekdayAndDate = (epochMs: number): string => `${formatWeekdayShort(epochMs)} ${formatDayMonth(epochMs)}`;

// Los extremos del eje de una ventana: horas en la de 5 h y día de la semana con fecha en la semanal; «—» si no se sabe.
export function timelineAxisLabels(startsAt: number | null, resetsAt: number | null, kind: WindowKind): AxisLabels {
  const format = kind === 'fiveHour' ? formatClockTime : weekdayAndDate;
  return { from: startsAt === null ? UNKNOWN_TIME : format(startsAt), to: resetsAt === null ? UNKNOWN_TIME : format(resetsAt) };
}

// La nota de ritmo de una ventana, ya traducida: lo gastado frente al tiempo pasado (con «por encima del ritmo» si procede) y
// la proyección; si está agotada, cuándo se restablece. `withWeekday` pone el día en la hora de restablecimiento (la semanal).
export function paceNote(timeline: WindowTimeline, now: number, withWeekday: boolean): string {
  if (timeline.usedPct >= FULL_PCT) return exhaustedNote(timeline.resetsAt, now, withWeekday);
  const projection = formatProjection(timeline.projection);
  return projection === null ? paceSentence(timeline) : `${paceSentence(timeline)} ${projection}.`;
}

function paceSentence(timeline: WindowTimeline): string {
  const used = timeline.usedPct;
  if (timeline.elapsedPct === null) return t('accountsUsage.pace.usedOnly', { used });
  const elapsed = Math.round(timeline.elapsedPct);
  return timeline.ahead ? t('accountsUsage.pace.ahead', { used, elapsed }) : t('accountsUsage.pace.onTrack', { used, elapsed });
}

// Sin hora de restablecimiento, o con la hora ya pasada (dato rancio), solo se dice que está agotada.
function exhaustedNote(resetsAt: number | null, now: number, withWeekday: boolean): string {
  if (resetsAt === null || resetsAt <= now) return t('accountsUsage.pace.exhaustedUnknown');
  return t('accountsUsage.pace.exhausted', { when: formatResetAbsolute(resetsAt, now, withWeekday), in: formatCountdown(resetsAt, now) });
}

export type AccountUsageState = 'noData' | 'sessionExpired' | 'exhausted' | 'overCap' | 'available';

export interface AccountUsageStateInput {
  readonly subscription: boolean;
  readonly loginStatus: LoginStatus;
  readonly hasData: boolean;
  readonly fiveHourPct: number | null;
  readonly weeklyPct: number | null;
  readonly cap: number;
}

// Estado de una cuenta en una línea, en este orden: sin datos, sesión sin vigor, 5 h agotada, semanal sobre el tope.
// Una cuenta de clave de API no tiene ventanas, así que solo puede estar sin datos o disponible.
export function accountUsageState(input: AccountUsageStateInput): AccountUsageState {
  const { subscription, loginStatus, hasData, fiveHourPct, weeklyPct, cap } = input;
  if (!hasData) return 'noData';
  if (!subscription) return 'available';
  if (loginStatus !== 'logged_in') return 'sessionExpired';
  if (fiveHourPct !== null && fiveHourPct >= FULL_PCT) return 'exhausted';
  if (weeklyPct !== null && weeklyPct >= cap) return 'overCap';
  return 'available';
}

// Una cuenta tal como la ve la recomendación; el componente la monta desde el store. `null` = ventana aún sin leer.
export interface RecommendationCandidate {
  readonly accountId: string;
  readonly providerId: string;
  readonly subscription: boolean;
  readonly loggedIn: boolean;
  readonly hidden: boolean;
  readonly fiveHourPct: number | null;
  readonly weeklyPct: number | null;
  readonly cap: number;
  readonly fiveHourResetsAt: number | null;
}

export type Recommendation =
  | { readonly kind: 'switch' | 'stay'; readonly accountId: string; readonly fiveHourLeftPct: number; readonly weeklyLeftPct: number }
  | { readonly kind: 'none'; readonly activeResetsAt: number | null }
  | { readonly kind: 'hidden' };

interface EligibleCandidate {
  readonly candidate: RecommendationCandidate;
  readonly fiveHourPct: number;
  readonly weeklyPct: number;
  readonly order: number;
}

// Qué cuenta usar para lo próximo: la suscripción con más margen en sus dos ventanas, primero entre las del proveedor de
// la cuenta en uso (cambiar de Claude a Codex no es una alternativa equivalente).
export function recommendNextAccount(candidates: readonly RecommendationCandidate[], activeAccountId: string): Recommendation {
  if (!candidates.some((candidate) => candidate.fiveHourPct !== null || candidate.weeklyPct !== null)) return { kind: 'hidden' };
  const active = candidates.find((candidate) => candidate.accountId === activeAccountId);
  const best = eligibleOf(candidates).sort(byMargin(active?.providerId))[0];
  if (best === undefined) return { kind: 'none', activeResetsAt: active?.fiveHourResetsAt ?? null };
  return {
    kind: best.candidate.accountId === activeAccountId ? 'stay' : 'switch',
    accountId: best.candidate.accountId,
    fiveHourLeftPct: FULL_PCT - clampPct(best.fiveHourPct),
    weeklyLeftPct: FULL_PCT - clampPct(best.weeklyPct),
  };
}

// Elegible: suscripción con sesión, a la vista, con las dos ventanas leídas, la de 5 h sin agotar y la semanal bajo su tope.
function eligibleOf(candidates: readonly RecommendationCandidate[]): EligibleCandidate[] {
  const eligible: EligibleCandidate[] = [];
  candidates.forEach((candidate, order) => {
    const { fiveHourPct, weeklyPct } = candidate;
    if (!candidate.subscription || !candidate.loggedIn || candidate.hidden) return;
    if (fiveHourPct === null || weeklyPct === null) return;
    if (fiveHourPct < FULL_PCT && weeklyPct < candidate.cap) eligible.push({ candidate, fiveHourPct, weeklyPct, order });
  });
  return eligible;
}

// Las del proveedor en uso primero; dentro de cada grupo, la de menor `max(5 h, semanal)`; un empate lo decide el orden de entrada.
function byMargin(activeProviderId: string | undefined): (a: EligibleCandidate, b: EligibleCandidate) => number {
  const rank = (entry: EligibleCandidate): number => (entry.candidate.providerId === activeProviderId ? 0 : 1);
  const load = (entry: EligibleCandidate): number => Math.max(entry.fiveHourPct, entry.weeklyPct);
  return (a, b) => rank(a) - rank(b) || load(a) - load(b) || a.order - b.order;
}

// % entero saneado a [0,100].
function clampPct(value: number): number {
  return Math.max(0, Math.min(FULL_PCT, Math.round(value)));
}
