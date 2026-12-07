import { useT } from '../../i18n/uiLanguage';
import { apiBilledLabel } from '../accountView';
import type { Account } from '../types';
import { useWorkbenchStore } from '../workbenchStore';
import { loginLabel } from './accountBadge';
import { canBeSelected } from './settings/accountsSectionModel';
import { BUTTON_CLASS } from './settings/SettingsKit';

// Cabecera mínima de la cuenta elegida en «Cuentas y consumo»: quién es, cómo factura y su sesión, con dos atajos. Aquí
// no se gestiona nada: nombre, color, ocultar, eliminar, precio y sesión viven en Ajustes › Cuentas.

// `note`: una frase al final de las etiquetas (en Codex, cuánto hace que se vieron sus ventanas).
export function AccountSummaryHeader({ account, note }: { readonly account: Account; readonly note?: string }): React.JSX.Element {
  const t = useT();
  const hidden = useWorkbenchStore((s) => s.settings.hiddenAccounts.includes(account.id));
  return (
    <section data-account-card={account.id} className="flex flex-col gap-[10px] rounded-mg-card border border-mg-border-subtle p-[12px_14px]">
      <div className="flex items-center gap-[10px]">
        <span aria-hidden="true" className="grid h-[38px] w-[38px] flex-none place-items-center rounded-mg-ctl text-ui-2xl font-bold text-mg-window" style={{ background: account.accent.base }}>{account.monogram}</span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-ui-2xl font-semibold text-mg-text">{account.provider} · {account.alias}</span>
          <span className="truncate text-ui-sm text-mg-muted">{account.email ?? account.id}</span>
        </div>
        <UseAccountButton account={account} />
        <AccountSettingsButton account={account} />
      </div>
      <div className="flex flex-wrap items-center gap-[4px] text-ui-xs">
        <Chip warn={account.apiBilled}>{account.apiBilled ? apiBilledLabel() : t('accountsUsage.subscription')}</Chip>
        {!account.apiBilled && <Chip warn={account.loginStatus !== 'logged_in'}>{loginLabel(account)}</Chip>}
        {hidden && <Chip>{t('accountsUsage.hiddenChip')}</Chip>}
        {note !== undefined && <span data-account-note="true" className="px-[4px] text-mg-muted">{note}</span>}
      </div>
    </section>
  );
}

function Chip({ children, warn = false }: { readonly children: React.ReactNode; readonly warn?: boolean }): React.JSX.Element {
  return <span className={`rounded-[4px] border px-[5px] leading-[15px] ${warn ? 'border-mg-warn-border text-mg-warn-text' : 'border-mg-border-subtle text-mg-sec'}`}>{children}</span>;
}

// «Usar para lo nuevo»: los chats nuevos empiezan en esta cuenta. Una de clave de API no puede serlo, y la que ya lo es dice «En uso».
function UseAccountButton({ account }: { readonly account: Account }): React.JSX.Element | null {
  const t = useT();
  const isActive = useWorkbenchStore((s) => s.activeAccountId === account.id);
  const requestAccountSwitch = useWorkbenchStore((s) => s.requestAccountSwitch);
  if (!canBeSelected(account)) return null;
  if (isActive) return <span data-account-in-use={account.id} className="text-ui-md text-mg-sec">{t('accountsUsage.inUse')}</span>;
  return (
    <button type="button" data-usage-account-use={account.id} onClick={() => requestAccountSwitch(account.id)} className={BUTTON_CLASS}>
      {t('accountsUsage.useForNew')}
    </button>
  );
}

function AccountSettingsButton({ account }: { readonly account: Account }): React.JSX.Element {
  const t = useT();
  const openSettings = useWorkbenchStore((s) => s.openSettings);
  return (
    <button type="button" data-account-settings={account.id} onClick={() => openSettings('accounts', { kind: 'account', accountId: account.id })} className={BUTTON_CLASS}>
      {t('accountsUsage.accountSettings')}
    </button>
  );
}
