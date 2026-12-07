import type { Account } from '../types';
import { t } from '../../i18n/uiLanguage';

// Insignia de login de una cuenta, compartida por sus dos representaciones: el avatar compacto de la cabecera
// (`AccountSwitcher`) y el que pinta el raíl. Está en un módulo propio para que los colores del punto no diverjan:
// es lo único que distingue «sin login» de «login expirado» de un vistazo.

export function loginDot(account: Account): { className: string; style?: React.CSSProperties } {
  if (account.loginStatus === 'logged_in') return { className: 'bg-mg-idle' };
  if (account.loginStatus === 'expired') return { className: '', style: { background: 'var(--mg-warn)' } };
  return { className: '', style: { background: 'var(--color-mg-danger-emph)' } };
}

export function loginLabel(account: Account): string {
  if (account.loginStatus === 'logged_in') return t('accounts.login.loggedIn');
  if (account.loginStatus === 'expired') return t('accounts.login.expired');
  return t('accounts.login.none');
}
