import { WEEKLY_WARN_DEFAULT_PCT } from '@shared/settings';
import type { AgyUsageSnapshot } from '@shared/usage';
import { formatPlanPriceUsd, parsePlanPriceUsd } from '../../planPrice';
import type { Account } from '../../types';
import { weeklyThresholds } from '../../usageAccountModel';
import { severityForPct } from '../../usageView';
import type { SettingsIntent } from '../../workbenchStore';
import type { PlainKey } from './SettingsKit';

// Lógica pura de Ajustes › Cuentas: en qué grupo cae una cuenta, qué puede hacerse con ella y cómo se aplica el
// borrador del detalle. `AccountsSection.tsx` solo lo pinta.

// Los fabricantes, en el orden de la lista. Son nombres de producto: no se traducen.
export const ACCOUNT_GROUP_ORDER = ['Claude', 'Codex', 'Antigravity'] as const;

const GROUP_BY_PROVIDER: Readonly<Record<string, (typeof ACCOUNT_GROUP_ORDER)[number]>> = {
  claude: 'Claude',
  codex: 'Codex',
  agy: 'Antigravity',
};

// Ventana de 5 h en el `/usage` de agy; cualquier otra es la semanal (igual que el popover de uso).
const AGY_FIVE_HOUR_WINDOW = '5h';

export interface AgyMeters {
  readonly fiveHour: number | null;
  readonly weekly: number | null;
}

// Los medidores de una cuenta de agy por suscripción: su cuota va por grupo de modelos, así que cada ventana enseña el
// grupo más gastado (el que antes se agota). null si aún no se leyó o agy no la dio: no se pinta un 0 % inventado.
export function agyMeters(snapshot: AgyUsageSnapshot | null): AgyMeters | null {
  if (snapshot === null || snapshot.status !== 'ok') return null;
  const buckets = snapshot.groups.flatMap((group) => group.buckets);
  const most = (fiveHour: boolean): number | null => {
    const used = buckets.filter((bucket) => (bucket.window === AGY_FIVE_HOUR_WINDOW) === fiveHour).map((bucket) => bucket.usedPercent);
    return used.length === 0 ? null : Math.max(...used);
  };
  return { fiveHour: most(true), weekly: most(false) };
}

export type MeterWindow = 'fiveHour' | 'weekly';

// ¿Se pinta en ámbar el medidor pequeño de la lista? Las mismas reglas que el resto de la app: la de 5 h avisa al 80 % y la
// semanal al tope de aviso de su cuenta (o al 80 %, lo que llegue antes).
export function isMeterHot(pct: number, kind: MeterWindow, weeklyCap: number): boolean {
  const thresholds = kind === 'weekly' ? weeklyThresholds(weeklyCap) : undefined;
  return severityForPct(pct, thresholds) !== 'ok';
}

// El grupo de una cuenta. Un proveedor que la lista no conoce cae en su propio nombre, así que sigue saliendo.
export function groupOfAccount(account: Pick<Account, 'providerId' | 'provider'>): string {
  return GROUP_BY_PROVIDER[account.providerId] ?? account.provider;
}

// Una cuenta de clave de API nunca es la «seleccionada»: no inicia sesión ni puede ser la de por defecto.
export function canBeSelected(account: Pick<Account, 'apiBilled'>): boolean {
  return !account.apiBilled;
}

// La principal (`~/.claude`) no se elimina.
export function canDelete(account: Pick<Account, 'isMain'>): boolean {
  return !account.isMain;
}

// Con qué abre la lista según lo que pidió quien abrió Ajustes: el alta, o una cuenta que sigue existiendo. Una cuenta
// que ya no está (se eliminó entre medias) no se abre: la lista empieza por la primera.
export function initialOpenFor(
  intent: SettingsIntent | null,
  accounts: readonly Pick<Account, 'id'>[],
): { readonly id?: string; readonly adding?: boolean } | undefined {
  if (intent === null) return undefined;
  if (intent.kind === 'addAccount') return { adding: true };
  return accounts.some((account) => account.id === intent.accountId) ? { id: intent.accountId } : undefined;
}

// Lo que el detalle edita con Guardar. `accent` es el índice del color o `null` para el automático; `planPrice` es el
// texto en dólares que teclea el usuario (vacío = sin precio) y `weeklyWarnPct` el tope de aviso de la ventana semanal.
export interface AccountDraft {
  readonly name: string;
  readonly accent: number | null;
  readonly hidden: boolean;
  readonly planPrice: string;
  readonly weeklyWarnPct: number;
}

// Lo guardado de una cuenta, tal como lo trae el store, para montar su borrador.
export interface AccountDraftSource {
  readonly account: Pick<Account, 'alias'>;
  readonly accent: number | undefined;
  readonly hidden: boolean;
  readonly planPriceMicroUsd: number | undefined;
  readonly weeklyWarnPct: number;
}

export function toAccountDraft(source: AccountDraftSource): AccountDraft {
  const { account, accent, hidden, planPriceMicroUsd, weeklyWarnPct } = source;
  const planPrice = planPriceMicroUsd === undefined ? '' : formatPlanPriceUsd(planPriceMicroUsd);
  return { name: account.alias, accent: accent ?? null, hidden, planPrice, weeklyWarnPct };
}

// La clave del motivo por el que el borrador no se puede guardar, o null si vale.
export function accountDraftProblem(draft: AccountDraft): PlainKey | null {
  return parsePlanPriceUsd(draft.planPrice).kind === 'invalid' ? 'settings.accounts.field.planPriceInvalid' : null;
}

// El nombre que se guarda: volver al de la carpeta (null) si no cambia o se deja en blanco.
export function aliasToStore(name: string, baseAlias: string | undefined): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0 || trimmed === (baseAlias ?? '')) return null;
  return trimmed;
}

// Las acciones del store que el borrador usa, inyectadas para poder probarlo sin él.
export interface AccountDraftActions {
  readonly rename: (accountId: string, alias: string | null) => void;
  readonly setAccent: (accountId: string, colorIndex: number | undefined) => void;
  readonly setHidden: (accountId: string, hidden: boolean) => void;
  readonly setPlanPrice: (accountId: string, microUsd: number | null) => void;
  readonly setWeeklyWarnPct: (accountId: string, pct: number | null) => void;
}

// Guarda solo lo que cambió: cada acción del store persiste los ajustes, y no hay por qué hacerlo en vano. Un precio que
// no se entiende lanza antes de guardar nada (la UI ya lo frena con `accountDraftProblem`).
export function applyAccountDraft(actions: AccountDraftActions, account: Pick<Account, 'id' | 'baseAlias'>, before: AccountDraft, after: AccountDraft): void {
  const price = after.planPrice.trim() === before.planPrice.trim() ? null : parsePlanPriceUsd(after.planPrice);
  if (price?.kind === 'invalid') throw new Error(`Precio del plan no valido: ${JSON.stringify(after.planPrice)}`);
  if (after.name.trim() !== before.name.trim()) actions.rename(account.id, aliasToStore(after.name, account.baseAlias));
  if (after.accent !== before.accent) actions.setAccent(account.id, after.accent ?? undefined);
  if (after.hidden !== before.hidden) actions.setHidden(account.id, after.hidden);
  if (price !== null) actions.setPlanPrice(account.id, price.kind === 'ok' ? price.microUsd : null);
  if (after.weeklyWarnPct !== before.weeklyWarnPct) {
    actions.setWeeklyWarnPct(account.id, after.weeklyWarnPct === WEEKLY_WARN_DEFAULT_PCT ? null : after.weeklyWarnPct);
  }
}
