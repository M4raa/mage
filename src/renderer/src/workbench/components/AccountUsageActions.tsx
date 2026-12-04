import { useState } from 'react';
import type { LoginStatus } from '@shared/accounts';
import { useWorkbenchStore } from '../workbenchStore';
import { reportActionError } from '../notificationStore';
import type { Account } from '../types';
import { CliLoginPanel, useCliLogin } from './CliLoginPanel';
import { retryLoginResultKey } from '../retryLoginResult';
import { useT } from '../../i18n/uiLanguage';

const BUTTON = 'rounded-mg-ctl border border-mg-border-ctrl px-[9px] py-[3px] text-ui-md text-mg-body2 hover:bg-mg-hover disabled:opacity-40';

// Iniciar, volver a comprobar o refrescar la sesión. Lo pinta el detalle de Ajustes › Cuentas, dentro de un formulario: por
// eso sus botones son `type="button"` y no envían Guardar.
export function SessionButtons({ account }: { readonly account: Account }): React.JSX.Element {
  const t = useT();
  const refreshAccounts = useWorkbenchStore((s) => s.refreshAccounts);
  const refreshLogin = useWorkbenchStore((s) => s.refreshLogin);
  const login = useCliLogin(() => {
    void refreshAccounts().catch((err: unknown) => reportActionError(t('sidebar.orphan.refreshFailed'), err, 'accounts'));
  });
  const [refreshing, setRefreshing] = useState(false);
  // «Iniciar sesión» solo sin sesión; con el token caducado basta con que su CLI lo renueve (P-038).
  const claudeSubscription = account.providerId === 'claude' && !account.apiBilled;
  const runRefresh = (): void => {
    setRefreshing(true);
    refreshLogin(account.id)
      .catch((err: unknown) => reportActionError(t('accountsUsage.refreshLoginFailed'), err, 'accounts'))
      .finally(() => setRefreshing(false));
  };
  const retry = useRetryLogin(account.id);
  const loggedOut = claudeSubscription && account.loginStatus === 'logged_out';
  // «Volver a comprobar» también con la sesión caducada: otra instalación puede haberla renovado ya en el disco.
  const canRecheck = loggedOut || (claudeSubscription && account.loginStatus === 'expired');
  const resultKey = canRecheck ? retryLoginResultKey(account.loginStatus, retry.checkedStatus) : null;
  return (
    <div className="flex flex-col items-end gap-[6px]">
      <div className="flex gap-[6px]">
        {loggedOut && <button type="button" className={BUTTON} onClick={() => login.begin(account.id, account.email)} disabled={login.phase === 'starting' || login.phase === 'submitting'}>{t('accountsUsage.login')}</button>}
        {canRecheck && <button type="button" className={BUTTON} onClick={retry.run} disabled={retry.busy} data-retry-login={account.id}>{t('accountsUsage.retryLogin')}</button>}
        {claudeSubscription && account.loginStatus === 'expired' && <button type="button" className={BUTTON} onClick={runRefresh} disabled={refreshing} data-refresh-login={account.id} data-tip={t('accountsUsage.refreshLoginTip')}>{refreshing ? t('accountsUsage.refreshLoginBusy') : t('accountsUsage.refreshLogin')}</button>}
      </div>
      {resultKey !== null && <span data-retry-login-result={account.id} className="max-w-[260px] text-right text-ui-sm text-mg-muted">{t(resultKey)}</span>}
      <CliLoginPanel login={login} />
    </div>
  );
}

// «Volver a comprobar»: relee del disco el login de la cuenta (no renueva nada). `checkedStatus` es el estado que dejó la
// relectura: la línea de «sin sesión» o de «sigue caducada» solo sale si la cuenta SIGUE así después de reintentar.
function useRetryLogin(accountId: string): { readonly run: () => void; readonly busy: boolean; readonly checkedStatus: LoginStatus | null } {
  const t = useT();
  const reloadLogin = useWorkbenchStore((s) => s.reloadLogin);
  const [busy, setBusy] = useState(false);
  const [checkedStatus, setCheckedStatus] = useState<LoginStatus | null>(null);
  const run = (): void => {
    setBusy(true);
    setCheckedStatus(null);
    reloadLogin(accountId)
      .then(() => setCheckedStatus(useWorkbenchStore.getState().accounts.find((a) => a.id === accountId)?.loginStatus ?? null))
      .catch((err: unknown) => reportActionError(t('accountsUsage.retryLoginFailed'), err, 'accounts'))
      .finally(() => setBusy(false));
  };
  return { run, busy, checkedStatus };
}

