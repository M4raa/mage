import { useEffect, useState } from 'react';
import { Icon } from './Icon';
import { selectAccount, useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { weeklyWarnPctOf } from '../usageAccountModel';
import { splitActiveRow } from '../accountRows';
import { accountNameOf } from '../accountsUsageView';
import { useLiveAccountRows } from '../useLiveAccountRows';
import { formatApiCredits, formatResetAbsolute, perModelBars, severityForPct, type UsageSeverity } from '../usageView';
import { AccountMonogram } from './AccountMonogram';
import { AccountSummaryLine } from './AccountSummaryLine';
import { WindowTimeline } from './WindowTimeline';
import { formatMicroUsd, type AgyUsageSnapshot, type ApiUsageAmounts, type ApiUsageSnapshot, type UsageInfo } from '@shared/usage';
import type { Account } from '../types';
import type { Translate } from '@shared/i18n/translator';
import { activeFormatLocale, formatInteger } from '../../i18n/format';
import { describeError } from '../describeError';

// Colores de severidad (inline: el sistema de diseno mantiene lo cromatico fuera del CSS). El estado
// "ok" usa el acento de la cuenta; aviso ambar y critico rojo son transversales a la cuenta.
const WARN_COLOR = 'var(--mg-warn)';
const CRIT_COLOR = 'var(--mg-crit)';

// Panel "Uso" del dock izquierdo (F6): dashboard de consumo de la cuenta activa (5h/semanal/por-modelo,
// creditos de API y cuenta atras). Datos reales via UsageService (cacheados en main >=180 s).
export function UsagePanel(): React.JSX.Element {
  const t = useT();
  const account = useWorkbenchStore((s) => selectAccount(s, s.activeAccountId));
  const usage = useWorkbenchStore((s) => (account ? (s.usageByAccount[account.id] ?? null) : null));
  const error = useWorkbenchStore((s) => (account ? (s.usageErrorByAccount[account.id] ?? null) : null));
  const refreshUsage = useWorkbenchStore((s) => s.refreshUsage);
  const accountId = account?.id;

  // Al ABRIR el panel (montaje: la zona estaba cerrada o mostraba otro panel), refresca de una vez —
  // igual que hacia antes el ◔ del rail al abrir el popover flotante. El polling global (App.tsx) ya
  // cubre el resto (>=180 s); esto solo evita una lectura obviamente caducada justo al entrar aqui.
  useEffect(() => {
    if (accountId !== undefined) void refreshUsage(accountId);
    // Solo al montar/cambiar de cuenta — refreshUsage es estable (accion de Zustand).
  }, [accountId]);

  if (account === undefined) return <Hint text={t('usage.panel.noAccount')} />;

  return (
    // h-full (F6: ahora es un panel acoplable mas, no contenido de un popover con su propio tamaño
    // fijo) — sin el, el fondo del panel no llega al suelo de su zona, mismo bug que ya se corrigio en
    // ChatSidebar.tsx.
    // data-volatile-text: todo el panel es el uso real de la cuenta (verify:gui --dump-dom-text no lo vuelca).
    <div className="flex h-full flex-col gap-[14px] p-[14px] text-ui-md" data-volatile-text="true">
      <div className="flex items-center gap-[9px]">
        <AccountMonogram account={account} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-ui-base font-bold text-mg-text">{account.alias}</div>
          <div className="truncate text-ui-xs text-mg-ter">{account.email ?? t('usage.panel.noEmail')}</div>
        </div>
        <button
          onClick={() => void refreshUsage(account.id)}
          data-tip={t('usage.panel.refresh')}
          className="flex h-6 w-6 items-center justify-center rounded-mg-ctl text-mg-muted hover:bg-mg-hover hover:text-mg-body"
        >
          ⟳
        </button>
      </div>

      {account.apiBilled && <Hint text={t('usage.panel.apiBilledNoWindows')} />}
      {!account.apiBilled && account.loginStatus !== 'logged_in' && <Hint text={t('usage.panel.notLoggedIn')} />}
      {error !== null && account.loginStatus === 'logged_in' && (
        <div className="rounded-mg-ctl border border-mg-danger-border bg-mg-danger-bg p-[8px_10px] text-ui-sm text-mg-danger">
          {t('usage.panel.fetchError', { error })}
        </div>
      )}
      {usage === null && error === null && account.loginStatus === 'logged_in' && account.providerId !== 'agy' && (
        <Hint text={account.providerId === 'codex' ? t('usage.panel.noDataYet') : t('usage.panel.loading')} />
      )}

      {account.apiBilled && account.providerId === 'claude' && <ApiUsageSection snapshot={usage?.apiUsage ?? null} />}
      {usage !== null && !account.apiBilled && <UsageBody account={account} usage={usage} />}
      {account.providerId === 'agy' && <AgyUsageSection accountId={account.id} okColor={account.accent.base} />}
      <OtherAccounts activeAccountId={account.id} />
    </div>
  );
}

function ApiUsageSection({ snapshot }: { readonly snapshot: ApiUsageSnapshot | null }): React.JSX.Element {
  const t = useT();
  if (snapshot === null) return <Hint text={t('usage.panel.apiNoTurns')} />;
  return (
    <section data-api-usage="true" aria-label={t('usage.panel.apiAria')} className="flex flex-col gap-[12px] border-t border-mg-border-subtle pt-[10px]">
      <ApiAmounts title={t('usage.panel.apiLastTurn')} amounts={snapshot.lastTurn} />
      <ApiAmounts title={t('usage.panel.apiTotal', { turns: snapshot.turns })} amounts={snapshot.totals} />
    </section>
  );
}

function ApiAmounts({ title, amounts }: { readonly title: string; readonly amounts: ApiUsageAmounts }): React.JSX.Element {
  const t = useT();
  const count = (value: number): string => formatInteger(value);
  return (
    <div className="flex flex-col gap-[5px] text-mg-body">
      <div className="font-semibold text-mg-text">{title}</div>
      <div>
        {t('usage.panel.apiTokens', { total: count(amounts.totalTokens), input: count(amounts.inputTokens), output: count(amounts.outputTokens) })}
      </div>
      {(amounts.cacheReadTokens > 0 || amounts.cacheCreationTokens > 0) &&
        <div>{t('usage.panel.apiCache', { read: count(amounts.cacheReadTokens), creation: count(amounts.cacheCreationTokens) })}</div>}
      <div>{t('usage.panel.apiCost', { cost: formatMicroUsd(amounts.costMicroUsd, activeFormatLocale()) })}</div>
    </div>
  );
}

// Las dos ventanas del plan como línea de tiempo (la semanal con la raya de su tope), los límites por modelo y los créditos de API.
function UsageBody({ account, usage }: { readonly account: Account; readonly usage: UsageInfo }): React.JSX.Element {
  const t = useT();
  // now del render: la nota de ritmo es aproximada (el timer/refrescos la mantienen al dia).
  const now = Date.now();
  const models = perModelBars(usage);
  const accent = account.accent.base;
  const weeklyCap = useWorkbenchStore((s) => weeklyWarnPctOf(s.settings.weeklyWarnPctByAccount, account.id));

  return (
    <>
      <WindowTimeline kind="fiveHour" pct={Math.round(usage.fiveHour.utilization)} resetsAt={usage.fiveHour.resetsAt} now={now} accent={accent} />
      <WindowTimeline kind="weekly" pct={Math.round(usage.sevenDay.utilization)} resetsAt={usage.sevenDay.resetsAt} now={now} accent={accent} capPct={weeklyCap} />

      <section data-usage-limits="true" className="flex flex-col gap-[8px] border-t border-mg-border-subtle pt-[10px]">
        {models.length > 0 && <div className="text-ui-md font-medium text-mg-sec">{t('accountsUsage.limits.title')}</div>}
        {models.map((bar) => <LimitRow key={bar.label} label={bar.label} pct={bar.pct} severity={bar.severity} okColor={accent} />)}
        <div className="flex items-center justify-between text-ui-sm text-mg-ter">
          <span>{t('usage.panel.apiCredits')}</span>
          <span className="text-mg-body">{formatApiCredits(usage.apiCreditsMinor)}</span>
        </div>
      </section>
    </>
  );
}

// Un límite por modelo: nombre, barra y lo gastado.
function LimitRow({ label, pct, severity, okColor }: { readonly label: string; readonly pct: number; readonly severity: UsageSeverity; readonly okColor: string }): React.JSX.Element {
  const color = severityColor(severity, okColor);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)_90px_40px] items-center gap-[8px] text-ui-md text-mg-body2">
      <span className="flex items-center gap-[6px] truncate">
        {severity !== 'ok' && <Icon name={severity === 'critical' ? 'error' : 'warning'} size={12} />}
        <span className="truncate">{label}</span>
      </span>
      <div className="h-[5px] rounded-full bg-mg-track">
        <div className="h-full rounded-full" style={{ width: `${pct}%`, background: color }} />
      </div>
      <span className="text-right tabular-nums" style={{ color }}>{pct} %</span>
    </div>
  );
}

// Las demás cuentas, una línea cada una; pulsar una abre «Cuentas y consumo» en su página. Al pie, el acceso a la vista entera.
function OtherAccounts({ activeAccountId }: { readonly activeAccountId: string }): React.JSX.Element {
  const t = useT();
  const { others } = splitActiveRow(useLiveAccountRows(), activeAccountId);
  const openAccountsUsage = useWorkbenchStore((s) => s.openAccountsUsage);
  return (
    <>
      {others.length > 0 && (
        <section data-usage-others="true" aria-label={t('usage.panel.others')} className="flex flex-col gap-[2px] border-t border-mg-border-subtle pt-[10px]">
          <div className="mb-[4px] text-ui-md font-medium text-mg-sec">{t('usage.panel.others')}</div>
          {others.map((row) => (
            <button key={row.account.id} data-usage-other={row.account.id} onClick={() => openAccountsUsage(row.account.id)} className="flex items-center gap-[9px] rounded-mg-ctl px-[4px] py-[7px] text-left text-ui-lg text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover">
              <AccountMonogram account={row.account} size="xs" />
              <span className="min-w-0 flex-1 truncate font-medium text-mg-text">{accountNameOf(row.account)}</span>
              <span className="flex max-w-[55%] min-w-0 text-ui-md"><AccountSummaryLine summary={row.summary} /></span>
            </button>
          ))}
        </section>
      )}
      <button data-usage-open-accounts="true" onClick={() => openAccountsUsage()} className="flex items-center justify-center gap-[6px] rounded-mg-ctl border border-mg-border-emph px-[10px] py-[6px] text-ui-md text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-hover hover:text-mg-text">
        {t('usage.panel.openAccountsUsage')}
      </button>
    </>
  );
}

// Una barra de uso en pequeño (las del `/usage` de agy: nombre, porcentaje y reset).
function WindowRow({
  title,
  pct,
  label,
  severity,
  okColor,
}: {
  readonly title: string;
  readonly pct: number;
  readonly label: string;
  readonly severity: UsageSeverity;
  readonly okColor: string;
}): React.JSX.Element {
  const color = severityColor(severity, okColor);
  return (
    <div className="flex flex-col gap-[5px]">
      <div className="flex items-center justify-between text-ui-sm text-mg-ter">
        <span className="flex items-center gap-[6px] truncate">
          {severity !== 'ok' && <Icon name={severity === 'critical' ? 'error' : 'warning'} size={12} />}
          {title}
        </span>
        <span style={{ color }}>
          {pct}% · {label}
        </span>
      </div>
      <div className="h-[4px] rounded-[2px] bg-mg-track">
        <div className="h-full rounded-[2px]" style={{ width: `${pct}%`, background: color }} />
      </div>
    </div>
  );
}

function severityColor(severity: UsageSeverity, okColor: string): string {
  if (severity === 'critical') return CRIT_COLOR;
  if (severity === 'warn') return WARN_COLOR;
  return okColor;
}

// Suscripcion de agy (M9): su `/usage` es gratis (medido en 1.2.14). Solo se pinta si agy contesta;
// sin agy instalado, nada. Se pide al abrir el panel y con su propio boton (main cachea 180 s).
function AgyUsageSection({ accountId, okColor }: { readonly accountId: string; readonly okColor: string }): React.JSX.Element | null {
  const t = useT();
  const [snapshot, setSnapshot] = useState<AgyUsageSnapshot | null>(null);
  const load = (): void => {
    window.mage
      .readAgyUsage(accountId)
      .then(setSnapshot)
      .catch((err: unknown) => setSnapshot({ status: 'unavailable', reason: err instanceof Error ? describeError(err) : String(err), fetchedAt: Date.now() }));
  };
  useEffect(load, [accountId]);
  if (snapshot === null || snapshot.status !== 'ok' || snapshot.groups.length === 0) return null;
  const now = Date.now();
  return (
    <section aria-label={t('usage.panel.agyAria')} data-agy-usage="true" className="flex flex-col gap-[8px] border-t border-mg-border-subtle pt-[10px]">
      <div className="flex items-center justify-between">
        <div className="text-ui-2xs font-medium text-mg-ter">{t('usage.panel.agyTitle')}</div>
        <button onClick={load} data-tip={t('usage.panel.agyRefresh')} aria-label={t('usage.panel.agyRefresh')} className="flex h-5 w-5 items-center justify-center rounded-[5px] text-mg-muted hover:bg-mg-hover hover:text-mg-body">
          ⟳
        </button>
      </div>
      {snapshot.groups.flatMap((group) =>
        group.buckets.map((bucket) => (
          <WindowRow
            key={bucket.id}
            title={`${group.name} · ${agyWindowLabel(t, bucket.window)}`}
            pct={bucket.usedPercent}
            label={formatResetAbsolute(bucket.resetsAt, now, bucket.window !== '5h')}
            severity={severityForPct(bucket.usedPercent)}
            okColor={okColor}
          />
        )),
      )}
    </section>
  );
}

// Etiqueta de cada ventana de agy: guarda la CLAVE y se traduce al pintar. Una ventana desconocida sale con su id.
const AGY_WINDOW_LABEL_KEY: Readonly<Partial<Record<string, 'usage.panel.agyWindow5h' | 'usage.panel.agyWindowWeekly'>>> = {
  '5h': 'usage.panel.agyWindow5h',
  weekly: 'usage.panel.agyWindowWeekly',
};

function agyWindowLabel(t: Translate, windowId: string): string {
  const key = AGY_WINDOW_LABEL_KEY[windowId];
  return key === undefined ? windowId : t(key);
}

function Hint({ text }: { readonly text: string }): React.JSX.Element {
  return <div className="text-ui-md text-mg-muted">{text}</div>;
}
