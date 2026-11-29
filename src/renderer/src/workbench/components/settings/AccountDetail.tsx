import { ACCOUNT_ALIAS_MAX } from '@shared/settings';
import { useT } from '../../../i18n/uiLanguage';
import { apiBilledLabel } from '../../accountView';
import type { Account } from '../../types';
import { useWorkbenchStore } from '../../workbenchStore';
import { SessionButtons } from '../AccountUsageActions';
import { loginLabel } from '../accountBadge';
import { ColorSwatches } from '../TabContextMenu';
import { canBeSelected, type AccountDraft } from './accountsSectionModel';
import { BUTTON_CLASS, FormField, LockNote, SettingsField, SwitchField, TextField } from './SettingsKit';

// El detalle de una cuenta en Ajustes › Cuentas: lo que se edita con Guardar (nombre, color, ocultar) y lo que solo se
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
      <AccountFacts account={account} />
      <DailyUseField account={account} isActive={isActive} />
    </>
  );
}

// Cómo factura, la sesión y la carpeta de la cuenta: solo lectura, salvo iniciar o refrescar la sesión.
function AccountFacts({ account }: { readonly account: Account }): React.JSX.Element {
  const t = useT();
  return (
    <FormField labelKey="settings.accounts.field.billing">
      <dl className="grid grid-cols-[max-content_minmax(0,1fr)] gap-x-[16px] gap-y-[6px] text-[11.5px]">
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
      {canBeSelected(account) && isActive && <p className="text-[11.5px] text-mg-body2">{t('settings.accounts.isSelected')}</p>}
      {canBeSelected(account) && !isActive && (
        <button type="button" onClick={selectAccount} data-account-use={account.id} className={`${BUTTON_CLASS} self-start`}>
          {t('settings.accounts.use')}
        </button>
      )}
    </FormField>
  );
}
