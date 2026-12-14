import { useMemo } from 'react';
import type { Translate } from '@shared/i18n/translator';
import { WEEKLY_WARN_DEFAULT_PCT } from '@shared/settings';
import { useT } from '../../../i18n/uiLanguage';
import { weeklyWarnPctOf } from '../../usageAccountModel';
import { apiBilledLabel } from '../../accountView';
import type { Account, UsageWindow } from '../../types';
import { useWorkbenchStore, type SettingsIntent } from '../../workbenchStore';
import { AddAccountFlow } from '../AddAccountFlow';
import { AccountDetail } from './AccountDetail';
import { ClaudeCliStatusRow } from './ClaudeCliStatusRow';
import {
  ACCOUNT_GROUP_ORDER,
  accountDraftProblem,
  agyMeters,
  applyAccountDraft,
  canDelete,
  groupOfAccount,
  initialOpenFor,
  isMeterHot,
  toAccountDraft,
  type AccountDraft,
  type AccountDraftActions,
  type MeterWindow,
} from './accountsSectionModel';
import { nothingForProviderText, useProviderFilter } from './ProviderFilterBar';
import { filterByProvider } from './providerFilterModel';
import { RecordList, type RecordListSpec, type RecordRowView } from './RecordList';
import { SettingsPage } from './SettingsKit';
import { accountNeedsAttention } from './settingsSections';

// Eliminar pide confirmación en la línea y no se puede deshacer: borra la carpeta de la cuenta.

const EMPTY_ACCOUNT_DRAFT: AccountDraft = { name: '', accent: null, hidden: false, planPrice: '', weeklyWarnPct: WEEKLY_WARN_DEFAULT_PCT };

interface AccountListDeps {
  readonly accounts: readonly Account[];
  readonly activeAccountId: string;
  readonly hidden: readonly string[];
  readonly accentByAccount: Readonly<Record<string, number>>;
  readonly planPriceByAccount: Readonly<Record<string, number>>;
  readonly weeklyWarnByAccount: Readonly<Record<string, number>>;
  readonly actions: AccountDraftActions;
  readonly deleteAccount: (configDir: string) => Promise<void>;
  readonly intent: SettingsIntent | null;
  readonly t: Translate;
}

function AccountAvatar({ account }: { readonly account: Account }): React.JSX.Element {
  return (
    <span aria-hidden="true" className="grid h-[22px] w-[22px] shrink-0 place-items-center rounded-mg-ctl text-ui-md font-bold text-mg-window" style={{ background: account.accent.base }}>
      {account.monogram}
    </span>
  );
}

interface MeterProps {
  readonly label: string;
  readonly usage: Pick<UsageWindow, 'pct'> & { readonly label?: string };
  readonly kind: MeterWindow;
  // Tope de aviso semanal de la cuenta: solo lo usa el medidor de la semana.
  readonly weeklyCap: number;
}

function Meter({ label, usage, kind, weeklyCap }: MeterProps): React.JSX.Element {
  const pct = Number.isFinite(usage.pct) ? Math.min(100, Math.max(0, Math.round(usage.pct))) : 0;
  const hot = isMeterHot(pct, kind, weeklyCap);
  return (
    <span data-account-meter={kind} data-hot={hot} className="inline-flex flex-col gap-[2px]" title={usage.label}>
      <span className="flex justify-between gap-[6px] text-ui-xs">
        <span>{label}</span>
        <span className="font-mono tabular-nums">{pct} %</span>
      </span>
      <span className="block h-[3px] w-[52px] overflow-hidden rounded-full bg-mg-track">
        <span className={`block h-full rounded-full ${hot ? 'bg-mg-warn' : 'bg-mg-fill'}`} style={{ width: `${pct}%` }} />
      </span>
    </span>
  );
}

// Los medidores de 5 h y 7 d, o «Factura API» en las de clave (no tienen ventanas de suscripción). Una de agy pinta su
// cuota real (`agyUsageByAccount`), no `account.usage`, que para agy no se rellena.
function AccountMeters({ account }: { readonly account: Account }): React.JSX.Element | null {
  const t = useT();
  const agy = useWorkbenchStore((s) => (account.providerId === 'agy' ? (s.agyUsageByAccount[account.id] ?? null) : null));
  const weeklyCap = useWorkbenchStore((s) => weeklyWarnPctOf(s.settings.weeklyWarnPctByAccount, account.id));
  if (account.apiBilled) return <span className="text-mg-warn-text">{apiBilledLabel()}</span>;
  if (account.providerId === 'agy') return <AgyMeters meters={agyMeters(agy)} weeklyCap={weeklyCap} />;
  return (
    <span className="flex items-center gap-[12px]">
      <Meter label={t('settings.accounts.meter.fiveHour')} usage={account.usage.fiveHour} kind="fiveHour" weeklyCap={weeklyCap} />
      <Meter label={t('settings.accounts.meter.weekly')} usage={account.usage.weekly} kind="weekly" weeklyCap={weeklyCap} />
    </span>
  );
}

function AgyMeters({ meters, weeklyCap }: { readonly meters: ReturnType<typeof agyMeters>; readonly weeklyCap: number }): React.JSX.Element | null {
  const t = useT();
  if (meters === null) return null;
  return (
    <span data-agy-meters="true" className="flex items-center gap-[12px]">
      {meters.fiveHour !== null && <Meter label={t('settings.accounts.meter.fiveHour')} usage={{ pct: meters.fiveHour }} kind="fiveHour" weeklyCap={weeklyCap} />}
      {meters.weekly !== null && <Meter label={t('settings.accounts.meter.weekly')} usage={{ pct: meters.weekly }} kind="weekly" weeklyCap={weeklyCap} />}
    </span>
  );
}

function accountRow(account: Account, deps: AccountListDeps, hiddenIds: ReadonlySet<string>): RecordRowView {
  const { t } = deps;
  const hidden = hiddenIds.has(account.id);
  const tags = [
    account.apiBilled ? t('settings.accounts.keyBilling') : t('accountsUsage.subscription'),
    account.id === deps.activeAccountId ? t('settings.accounts.selected') : null,
    hidden ? t('settings.accounts.hiddenTag') : null,
  ];
  const problem = account.loginStatus === 'expired' ? t('settings.accounts.row.expired') : t('settings.accounts.row.loggedOut');
  return {
    title: account.alias,
    lead: <AccountAvatar account={account} />,
    sub: tags.filter((tag): tag is string => tag !== null).join(' · '),
    note: accountNeedsAttention(account) ? { text: `· ${problem}`, tone: 'warn' } : undefined,
    side: <AccountMeters account={account} />,
    dim: hidden,
    data: { 'data-settings-account': account.id },
  };
}

export function accountListSpec(deps: AccountListDeps): RecordListSpec<Account, AccountDraft> {
  const { t } = deps;
  const hiddenIds = new Set(deps.hidden);
  const draftOf = (account: Account): AccountDraft =>
    toAccountDraft({
      account,
      accent: deps.accentByAccount[account.id],
      hidden: hiddenIds.has(account.id),
      planPriceMicroUsd: deps.planPriceByAccount[account.id],
      weeklyWarnPct: weeklyWarnPctOf(deps.weeklyWarnByAccount, account.id),
    });
  return {
    listKey: 'accounts',
    items: deps.accounts,
    idOf: (account) => account.id,
    row: (account) => accountRow(account, deps, hiddenIds),
    groupOf: groupOfAccount,
    groupOrder: ACCOUNT_GROUP_ORDER,
    filters: [
      { id: 'needs', label: t('settings.accounts.filter.needs'), test: accountNeedsAttention },
      { id: 'hidden', label: t('settings.accounts.filter.hidden'), test: (account) => hiddenIds.has(account.id) },
    ],
    toDraft: (account) => (account === null ? EMPTY_ACCOUNT_DRAFT : draftOf(account)),
    renderForm: ({ item, draft, setDraft }) => (item === null ? null : <AccountDetail account={item} draft={draft} setDraft={setDraft} />),
    validate: (draft) => {
      const problem = accountDraftProblem(draft);
      return problem === null ? null : t(problem);
    },
    save: (account, draft) => applyAccountDraft(deps.actions, account, draftOf(account), draft),
    canRemove: canDelete,
    remove: (account) => deps.deleteAccount(account.id),
    removeLabel: t('accounts.menu.delete'),
    removeConfirmLabel: t('accounts.delete.confirm'),
    removeText: (account) => t('settings.accounts.deleteConfirm', { folder: account.id }),
    addLabel: t('accounts.add.title'),
    addLabelKey: 'accounts.add.title',
    addPanel: ({ close }) => <AddAccountFlow onClose={close} />,
    initialOpen: initialOpenFor(deps.intent, deps.accounts),
    empty: { title: t('settings.accounts.emptyTitle'), text: t('settings.accounts.emptyText') },
    state: 'ready',
  };
}

export function AccountsSection(): React.JSX.Element {
  const t = useT();
  const accounts = useWorkbenchStore((s) => s.accounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const hidden = useWorkbenchStore((s) => s.settings.hiddenAccounts);
  const accentByAccount = useWorkbenchStore((s) => s.settings.accentByAccount);
  const intent = useWorkbenchStore((s) => s.settingsIntent);
  const planPriceByAccount = useWorkbenchStore((s) => s.settings.planPriceMicroUsdByAccount);
  const weeklyWarnByAccount = useWorkbenchStore((s) => s.settings.weeklyWarnPctByAccount);
  const rename = useWorkbenchStore((s) => s.renameAccount);
  const setAccent = useWorkbenchStore((s) => s.setAccountAccent);
  const setHidden = useWorkbenchStore((s) => s.setAccountHidden);
  const setPlanPrice = useWorkbenchStore((s) => s.setPlanPrice);
  const setWeeklyWarnPct = useWorkbenchStore((s) => s.setWeeklyWarnPct);
  const deleteAccount = useWorkbenchStore((s) => s.deleteAccount);
  const filter = useProviderFilter();
  const targetId = intent?.kind === 'account' ? intent.accountId : null;
  const shown = useMemo(() => filterByProvider(accounts, filter, (account) => account.providerId, (account) => account.id === targetId), [accounts, filter, targetId]);
  const base = accountListSpec({
    accounts: shown,
    activeAccountId,
    hidden,
    accentByAccount,
    planPriceByAccount,
    weeklyWarnByAccount,
    actions: { rename, setAccent, setHidden, setPlanPrice, setWeeklyWarnPct },
    deleteAccount,
    intent,
    t,
  });
  const spec = filter === 'all' ? base : { ...base, empty: { title: nothingForProviderText(t, filter) } };
  return (
    <SettingsPage wide>
      <ClaudeCliStatusRow />
      <RecordList spec={spec} />
    </SettingsPage>
  );
}
