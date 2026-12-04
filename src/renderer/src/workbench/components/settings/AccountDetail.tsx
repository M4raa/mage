import { ACCOUNT_ALIAS_MAX, WEEKLY_WARN_MAX_PCT, WEEKLY_WARN_MIN_PCT, WEEKLY_WARN_STEP_PCT } from '@shared/settings';
import { useT } from '../../../i18n/uiLanguage';
import { apiBilledLabel } from '../../accountView';
import type { Account } from '../../types';
import { useWorkbenchStore } from '../../workbenchStore';
import { SessionButtons } from '../AccountUsageActions';
import { loginLabel } from '../accountBadge';
import { ColorSwatches } from '../TabContextMenu';
import { accountDraftProblem, canBeSelected, type AccountDraft } from './accountsSectionModel';
import { BUTTON_CLASS, FormField, LockNote, RangeField, SettingsField, SwitchField, TextField } from './SettingsKit';

// El detalle de una cuenta en Ajustes › Cuentas: lo que se edita con Guardar (nombre, color, ocultar, precio, tope) y lo que solo se
// ve o se hace al momento (cómo factura, sesión, carpeta, usarla).

interface AccountDetailProps {
  readonly account: Account;
  readonly draft: AccountDraft;
  readonly setDraft: (next: AccountDraft) => void;
}

export function AccountDetail({ account, draft, setDraft }: AccountDetailProps): React.JSX.Element {
  const t = useT();
  const isActive = useWorkbenchStore((s) => s.activeAccountId === account.id);
  // La cuenta activa siempre se ve en la barra: ocultarla la dejaría sin cuenta a la vista.
  const cannotHide = !draft.hidden && isActive;
  return (
    <>
      <FormField labelKey="settings.accounts.field.name" hint={t('settings.accounts.field.nameHint')}>
        <TextField
          value={draft.name}
          onChange={(name) => setDraft({ ...draft, name: name.slice(0, ACCOUNT_ALIAS_MAX) })}
          ariaLabel={t('settings.accounts.field.nameAria')}
        />
      </FormField>
      <FormField labelKey="settings.accounts.field.color">
        {/* Las muestras traen el margen de un menú: se anula para alinearlas con el resto del formulario. */}
        <div className="-mx-[10px] -my-[6px]">
          <ColorSwatches
            label={t('accounts.menu.colorLabel')}
            autoTip={t('accounts.menu.colorAuto')}
            selected={draft.accent ?? undefined}
            onPick={(accent) => setDraft({ ...draft, accent: accent ?? null })}
          />
        </div>
      </FormField>
      <SettingsField labelKey="settings.accounts.field.hidden" hint={cannotHide ? t('accountsUsage.hideActiveTip') : t('settings.accounts.field.hiddenHint')}>
        <SwitchField checked={draft.hidden} onChange={(hidden) => setDraft({ ...draft, hidden })} ariaLabel={t('settings.accounts.field.hiddenAria')} disabled={cannotHide} />
      </SettingsField>
      <PlanPriceField account={account} draft={draft} setDraft={setDraft} />
      {!account.apiBilled && <WeeklyWarnField draft={draft} setDraft={setDraft} />}
      <AccountFacts account={account} />
      <DailyUseField account={account} isActive={isActive} />
    </>
  );
}

const formatPercent = (value: number): string => `${value} %`;

// El precio mensual del plan o, en una cuenta de clave de API, su presupuesto mensual: es el mismo ajuste.
function PlanPriceField({ account, draft, setDraft }: AccountDetailProps): React.JSX.Element {
  const t = useT();
  const budget = account.apiBilled;
  return (
    <FormField
      labelKey={budget ? 'settings.accounts.field.budget' : 'settings.accounts.field.planPrice'}
      hint={t(budget ? 'settings.accounts.field.budgetHint' : 'settings.accounts.field.planPriceHint')}
    >
      <TextField
        value={draft.planPrice}
        onChange={(planPrice) => setDraft({ ...draft, planPrice })}
        ariaLabel={t(budget ? 'settings.accounts.field.budgetAria' : 'settings.accounts.field.planPriceAria')}
        placeholder="20"
        numeric
        invalid={accountDraftProblem(draft) !== null}
      />
    </FormField>
  );
}

// El tope de aviso de la ventana semanal de una suscripción (la de 5 h no lo usa: se agota y se espera).
function WeeklyWarnField({ draft, setDraft }: Pick<AccountDetailProps, 'draft' | 'setDraft'>): React.JSX.Element {
  const t = useT();
  return (
    <FormField labelKey="settings.accounts.field.weeklyWarn" hint={t('settings.accounts.field.weeklyWarnHint')}>
      <RangeField
        value={draft.weeklyWarnPct}
        min={WEEKLY_WARN_MIN_PCT}
        max={WEEKLY_WARN_MAX_PCT}
        step={WEEKLY_WARN_STEP_PCT}
        format={formatPercent}
        onChange={(weeklyWarnPct) => setDraft({ ...draft, weeklyWarnPct })}
        ariaLabel={t('settings.accounts.field.weeklyWarnAria')}
      />
    </FormField>
  );
}

// Cómo factura, la sesión y la carpeta de la cuenta: solo lectura, salvo iniciar o refrescar la sesión.
function AccountFacts({ account }: { readonly account: Account }): React.JSX.Element {
  const t = useT();
  return (
    <FormField labelKey="settings.accounts.field.billing">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-[16px] gap-y-[6px] text-ui-lg">
        <dt className="text-mg-ter">{t('settings.accounts.fact.type')}</dt>
        <dd className="text-mg-body">{account.apiBilled ? apiBilledLabel() : t('accountsUsage.subscription')}</dd>
        <dt className="text-mg-ter">{t('settings.accounts.fact.session')}</dt>
        <dd className="flex flex-col items-start gap-[6px] text-mg-body">
          {account.apiBilled ? t('settings.accounts.fact.noSession') : sessionText(account)}
          <SessionButtons account={account} />
        </dd>
        <dt className="text-mg-ter">{t('settings.accounts.fact.folder')}</dt>
        <dd className="break-all font-mono text-mg-body">{account.id}</dd>
      </dl>
    </FormField>
  );
}

function sessionText(account: Account): string {
  return account.email === null ? loginLabel(account) : `${loginLabel(account)} · ${account.email}`;
}

// «Usar esta cuenta»: los chats nuevos empiezan en ella. Una de clave de API no puede serlo.
function DailyUseField({ account, isActive }: { readonly account: Account; readonly isActive: boolean }): React.JSX.Element {
  const t = useT();
  const requestAccountSwitch = useWorkbenchStore((s) => s.requestAccountSwitch);
  const closeSettings = useWorkbenchStore((s) => s.closeSettings);
  const selectAccount = (): void => {
    requestAccountSwitch(account.id);
    // La pregunta de «¿cambio de cuenta con este chat abierto?» sale detrás de Ajustes: se cierra para verla.
    if (useWorkbenchStore.getState().accountSwitchPrompt !== null) closeSettings();
  };
  return (
    <FormField labelKey="settings.accounts.field.daily">
      {!canBeSelected(account) && <LockNote>{t('settings.accounts.apiCannotBeSelected')}</LockNote>}
      {canBeSelected(account) && isActive && <p className="text-ui-lg text-mg-body2">{t('settings.accounts.isSelected')}</p>}
      {canBeSelected(account) && !isActive && (
        <button type="button" onClick={selectAccount} data-account-use={account.id} className={`${BUTTON_CLASS} self-start`}>
          {t('settings.accounts.use')}
        </button>
      )}
    </FormField>
  );
}
