import { useEffect, useMemo, useState } from 'react';
import type { UsageHistory } from '@shared/usageHistory';
import { useWorkbenchStore } from '../workbenchStore';
import { ACCOUNTS_USAGE_TAB_ID } from '../viewTabs';
import { useViewState } from '../useViewState';
import { localDay, periodOf, PERIODS, type PeriodDays } from '../accountsUsageView';
import { buildAccountRows, type AccountRow } from '../accountRows';
import { describeError } from '../describeError';
import { usageHistorySource } from '../usageHistorySource';
import { Icon } from './Icon';
import { AccountUsagePage } from './AccountUsagePage';
import { AccountTabs } from './AccountTabs';
import { AllAccountsPage } from './AllAccountsPage';
import { useT } from '../../i18n/uiLanguage';

// «Cuentas y consumo»: una vista del centro (pestaña `mage:consumo`). Arriba, las pestañas de cuenta («Todas» y una por
// cuenta, con su uso en una línea); debajo, la página de «Todas» (recomendación, libro y gráficos) o la de la cuenta elegida.
// Se abre al pulsar el resumen de uso de la barra de estado y se cierra con la ✕ de su pestaña. No gestiona cuentas: eso
// vive en Ajustes › Cuentas.

type Load = { readonly kind: 'loading' } | { readonly kind: 'ready'; readonly history: UsageHistory } | { readonly kind: 'error'; readonly message: string };

function useUsageHistory(): { readonly load: Load; readonly reload: () => void } {
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [round, setRound] = useState(0);
  useEffect(() => {
    let alive = true;
    setLoad((current) => (current.kind === 'ready' ? current : { kind: 'loading' }));
    usageHistorySource
      .load()
      .then((history) => alive && setLoad({ kind: 'ready', history }))
      .catch((err: unknown) => alive && setLoad({ kind: 'error', message: describeError(err) }));
    return () => {
      alive = false;
    };
  }, [round]);
  return { load, reload: () => setRound((r) => r + 1) };
}

// Las filas de las cuentas (ventanas, métricas y resumen), montadas una vez y repartidas a pestañas, libro y recomendación.
function useAccountRows(history: UsageHistory | null, period: readonly string[]): readonly AccountRow[] {
  const accounts = useWorkbenchStore((s) => s.accounts);
  const usageByAccount = useWorkbenchStore((s) => s.usageByAccount);
  const agyUsageByAccount = useWorkbenchStore((s) => s.agyUsageByAccount);
  const hiddenIds = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  const weeklyWarnByAccount = useWorkbenchStore((s) => s.settings.weeklyWarnPctByAccount);
  const planPriceByAccount = useWorkbenchStore((s) => s.settings.planPriceMicroUsdByAccount);
  return useMemo(
    () => buildAccountRows({ accounts, usageByAccount, agyUsageByAccount, hiddenIds, weeklyWarnByAccount, planPriceByAccount, history, period }),
    [accounts, usageByAccount, agyUsageByAccount, hiddenIds, weeklyWarnByAccount, planPriceByAccount, history, period],
  );
}

export function AccountsUsagePane({ focused, split }: { readonly focused: boolean; readonly split: boolean }): React.JSX.Element {
  const t = useT();
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const accounts = useWorkbenchStore((s) => s.accounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const refreshUsage = useWorkbenchStore((s) => s.refreshUsage);
  const { load, reload } = useUsageHistory();
  const [{ accountId, periodDays }, patchView] = useViewState(ACCOUNTS_USAGE_TAB_ID);
  const setPeriodDays = (days: PeriodDays): void => patchView({ periodDays: days });
  const setAccountId = (id: string | null): void => patchView({ accountId: id });
  const history = load.kind === 'ready' ? load.history : null;
  const period = useMemo(() => periodOf(periodDays, localDay(new Date()), history?.fromDay ?? null), [periodDays, history]);
  const rows = useAccountRows(history, period);

  // Ventanas frescas de cada cuenta al abrir (main cachea; las de API no consultan nada).
  useEffect(() => {
    // `refreshUsage` guarda su propio error por cuenta (usageErrorByAccount): no rechaza.
    for (const account of accounts) void refreshUsage(account.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir
  }, []);

  // Mismo contrato que `ChatPane`: interactuar con el panel lo enfoca, y el panel enfocado es `activeTabId`.
  const take = (): void => {
    if (!focused) setActiveTab(ACCOUNTS_USAGE_TAB_ID);
  };

  const selected = rows.find((row) => row.account.id === accountId) ?? null;
  return (
    <section
      aria-labelledby="accounts-usage-title"
      data-accounts-usage="true"
      onMouseDownCapture={take}
      onFocusCapture={take}
      className={`relative flex min-h-0 min-w-0 flex-1 flex-col bg-mg-window ${
        split ? (focused ? 'outline outline-1 -outline-offset-1 outline-mg-border-emph' : 'opacity-80') : ''
      }`}
    >
      <header className="flex items-center gap-[10px] border-b border-mg-border-subtle p-[12px_18px]">
        <h2 id="accounts-usage-title" className="flex-1 text-ui-hero font-semibold text-mg-text">{t('accountsUsage.title')}</h2>
        <PeriodPicker value={periodDays} onChange={setPeriodDays} />
        <button onClick={reload} className="flex items-center gap-[5px] rounded-mg-ctl border border-mg-border-emph px-[9px] py-[3px] text-ui-sm text-mg-body2 hover:bg-mg-hover">
          <Icon name="refresh" size={12} />
          {t('accountsUsage.refresh')}
        </button>
      </header>
      {periodDays === 'all' && <p data-usage-period-note="true" className="border-b border-mg-border-subtle px-[18px] py-[5px] text-right text-ui-sm text-mg-muted">{t('accountsUsage.periodAllNote')}</p>}
      <AccountTabs rows={rows} selectedId={selected?.account.id ?? null} onSelect={setAccountId} />
      <main className="min-h-0 flex-1 overflow-y-auto" data-accounts-usage-detail={selected?.account.id ?? 'all'}>
        {load.kind === 'loading' && <p className="p-[18px_24px] text-ui-md text-mg-muted">{t('accountsUsage.loading')}</p>}
        {load.kind === 'error' && <p role="alert" className="p-[18px_24px] text-ui-md text-mg-danger">{t('accountsUsage.loadError', { error: load.message })}</p>}
        {history !== null && selected === null && (
          <AllAccountsPage history={history} rows={rows} period={period} periodDays={period.length} activeAccountId={activeAccountId} onOpen={setAccountId} />
        )}
        {history !== null && selected !== null && <AccountUsagePage history={history} row={selected} period={period} />}
      </main>
    </section>
  );
}

function PeriodPicker({ value, onChange }: { readonly value: PeriodDays; readonly onChange: (days: PeriodDays) => void }): React.JSX.Element {
  const t = useT();
  return (
    <div role="radiogroup" aria-label={t('accountsUsage.periodAria')} className="flex overflow-hidden rounded-mg-ctl border border-mg-border-ctrl">
      {PERIODS.map((days) => (
        <button key={days} role="radio" aria-checked={value === days} onClick={() => onChange(days)} className={`px-[10px] py-[3px] text-ui-md ${value === days ? 'bg-mg-sel text-mg-sel-ink' : 'text-mg-sec hover:bg-mg-hover'}`}>
          {days === 'all' ? t('accountsUsage.periodAll') : t('accountsUsage.period', { days })}
        </button>
      ))}
    </div>
  );
}

