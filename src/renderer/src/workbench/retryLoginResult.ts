import type { LoginStatus, RefreshLoginOutcome } from '@shared/accounts';

type RefreshLoginResultKey =
  | 'accountsUsage.refreshLoginResult.renewed'
  | 'accountsUsage.refreshLoginResult.fresh'
  | 'accountsUsage.refreshLoginResult.rejected'
  | 'accountsUsage.refreshLoginResult.unavailable'
  | 'accountsUsage.refreshLoginResult.noSession'
  | 'accountsUsage.refreshLoginResult.off';

const REFRESH_LOGIN_RESULT_KEY: Readonly<Record<RefreshLoginOutcome, RefreshLoginResultKey>> = {
  renewed: 'accountsUsage.refreshLoginResult.renewed',
  fresh: 'accountsUsage.refreshLoginResult.fresh',
  rejected: 'accountsUsage.refreshLoginResult.rejected',
  unavailable: 'accountsUsage.refreshLoginResult.unavailable',
  'no-session': 'accountsUsage.refreshLoginResult.noSession',
  off: 'accountsUsage.refreshLoginResult.off',
};

// Línea bajo los botones de sesión tras «Refrescar sesión»: nunca acaba en silencio.
export function refreshLoginResultKey(outcome: RefreshLoginOutcome): RefreshLoginResultKey {
  return REFRESH_LOGIN_RESULT_KEY[outcome];
}

// Línea bajo los botones de sesión tras «Volver a comprobar». `checked` es el estado que dejó la última relectura (null
// si aún no se ha pulsado); solo vale mientras la cuenta siga en ese estado: una comprobación hecha con la sesión
// vigente no dice nada de la caducidad de después.
export function retryLoginResultKey(current: LoginStatus, checked: LoginStatus | null): 'accountsUsage.retryLoginNoSession' | 'accountsUsage.retryLoginStillExpired' | null {
  if (checked !== current) return null;
  if (current === 'logged_out') return 'accountsUsage.retryLoginNoSession';
  if (current === 'expired') return 'accountsUsage.retryLoginStillExpired';
  return null;
}
