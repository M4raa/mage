import type {
  WidgetAgent,
  WidgetAgentStatus,
  WidgetAlert,
  WidgetSnapshot,
  WidgetUsage,
} from '@shared/widget';
import type { ConversationLockStatus } from '@shared/conversationLock';
import type { Account, ChatStatus, Tab } from './types';
import { weeklyThresholds, weeklyWarnPctOf } from './usageAccountModel';
import { severityForPct, type UsageSeverity, type UsageThresholds } from './usageView';
import { t } from '../i18n/uiLanguage';
import { displayTitle } from './conversationTitle';

// Mapeo PURO del estado del workbench al snapshot compacto del WIDGET FLOTANTE (M3). Sin efectos ni
// dependencia del reloj (los labels de uso ya vienen formateados en account.usage). Se testea aparte.

// Entrada minima que necesita el snapshot (subconjunto de WorkbenchState): asi la funcion es pura y
// testable sin construir el store entero ni sus acciones.
export interface WidgetViewInput {
  readonly tabs: readonly Tab[];
  readonly accounts: readonly Account[];
  readonly activeAccountId: string;
  readonly statusByChat: Readonly<Record<string, ChatStatus>>;
  readonly sessionIdByChat?: Readonly<Record<string, string>>;
  readonly lockByChat?: Readonly<Record<string, ConversationLockStatus>>;
  // Tope de aviso semanal por cuenta (ajuste `weeklyWarnPctByAccount`); sin él, el de por defecto.
  readonly weeklyWarnPctByAccount?: Readonly<Record<string, number>>;
}

// Rango de urgencia de cada estado: ordena los agentes (mas urgente primero) y decide "activo".
const STATUS_RANK: Record<WidgetAgentStatus, number> = {
  error: 3,
  needs_permission: 2,
  streaming: 1,
  idle: 0,
};

// Construye el snapshot completo. `resolvedTheme` viaja en el snapshot para que el widget conmute de
// tema al instante (lo resuelve el caller). `tokenOverrides` (opcional) son los colores de un tema
// importado activo (Open VSX) que el widget inyecta sobre el tema base.
export function toWidgetSnapshot(
  input: WidgetViewInput,
  resolvedTheme: 'light' | 'dark',
  tokenOverrides?: Readonly<Record<string, string>>,
): WidgetSnapshot {
  const activeAccount = input.accounts.find((a) => a.id === input.activeAccountId);
  return {
    theme: resolvedTheme,
    agents: buildAgents(input),
    usage: activeAccount === undefined ? null : toWidgetUsage(activeAccount, weeklyCapOf(input, activeAccount)),
    alerts: buildAlerts(input, activeAccount),
    ...(tokenOverrides === undefined ? {} : { tokenOverrides }),
  };
}

// Mapea cada pestana a un agente y las ordena por urgencia (activas primero), preservando el orden
// original entre iguales (sort estable via indice).
function buildAgents(input: WidgetViewInput): readonly WidgetAgent[] {
  const accentById = new Map(input.accounts.map((a) => [a.id, a.accent.base]));
  return input.tabs
    .map((tab, index) => ({ agent: toAgent(tab, { status: input.statusByChat[tab.id] ?? 'idle', accentById, input }), index }))
    .sort((a, b) => STATUS_RANK[b.agent.status] - STATUS_RANK[a.agent.status] || a.index - b.index)
    .map((entry) => entry.agent);
}

interface AgentContext {
  readonly status: ChatStatus;
  readonly accentById: ReadonlyMap<string, string>;
  readonly input: WidgetViewInput;
}

function toAgent(tab: Tab, ctx: AgentContext): WidgetAgent {
  const sessionId = ctx.input.sessionIdByChat?.[tab.id];
  return {
    tabId: tab.id,
    title: displayTitle(tab.title),
    accountAlias: tab.accountAlias,
    accentBase: ctx.accentById.get(tab.accountId) ?? '',
    status: ctx.status,
    ...(sessionId === undefined ? {} : { sessionId }),
    readOnly: ctx.input.lockByChat?.[tab.id]?.owner === false,
  };
}

function weeklyCapOf(input: WidgetViewInput, account: Account): number {
  return weeklyWarnPctOf(input.weeklyWarnPctByAccount ?? {}, account.id);
}

function toWidgetUsage(account: Account, weeklyCap: number): WidgetUsage {
  return {
    fiveHour: { pct: account.usage.fiveHour.pct, label: account.usage.fiveHour.label },
    weekly: { pct: account.usage.weekly.pct, label: account.usage.weekly.label, warnPct: weeklyCap },
  };
}

// Alertas ordenadas por urgencia: errores (critical), uso sobre umbral, permisos pendientes (warn).
function buildAlerts(input: WidgetViewInput, activeAccount: Account | undefined): readonly WidgetAlert[] {
  const errors = tabsWithStatus(input, 'error').map(
    (tab): WidgetAlert => ({ kind: 'error', severity: 'critical', text: t('app.widget.alertError', { title: displayTitle(tab.title) }) }),
  );
  const usage = activeAccount === undefined ? [] : usageAlerts(activeAccount, weeklyCapOf(input, activeAccount));
  const permissions = tabsWithStatus(input, 'needs_permission').map(
    (tab): WidgetAlert => ({ kind: 'permission', severity: 'warn', text: t('app.widget.alertPermission', { title: displayTitle(tab.title) }) }),
  );
  return [...errors, ...usage, ...permissions];
}

// Una alerta por cada ventana de uso (5h/semanal) que cruza umbral. Reutiliza severityForPct; la semanal con su tope.
function usageAlerts(account: Account, weeklyCap: number): readonly WidgetAlert[] {
  const windows: readonly { readonly label: string; readonly pct: number; readonly thresholds?: UsageThresholds }[] = [
    { label: '5h', pct: account.usage.fiveHour.pct },
    { label: t('app.widget.weeklyWindow'), pct: account.usage.weekly.pct, thresholds: weeklyThresholds(weeklyCap) },
  ];
  const alerts: WidgetAlert[] = [];
  for (const window of windows) {
    const severity = severityForPct(window.pct, window.thresholds);
    if (severity !== 'ok') {
      alerts.push({ kind: 'usage', severity: mapSeverity(severity), text: t('app.widget.usageAlert', { window: window.label, pct: window.pct }) });
    }
  }
  return alerts;
}

function tabsWithStatus(input: WidgetViewInput, status: ChatStatus): readonly Tab[] {
  return input.tabs.filter((tab) => (input.statusByChat[tab.id] ?? 'idle') === status);
}

// severityForPct devuelve 'ok'|'warn'|'critical'; el snapshot solo distingue warn/critical (el ok no
// genera alerta). Se mapea explicitamente (nunca llega 'ok' aqui: el caller lo filtra antes).
function mapSeverity(severity: UsageSeverity): 'warn' | 'critical' {
  return severity === 'critical' ? 'critical' : 'warn';
}
