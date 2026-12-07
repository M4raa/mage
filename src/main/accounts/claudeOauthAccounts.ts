import type { AccountInfo } from '@shared/accounts';

// Cuentas con acceso a las APIs de claude.ai que van con el OAuth de la suscripción (la lista de artifacts y el dictado):
// las de Claude por suscripción con sesión. Las de clave de API no tienen ese OAuth, así que no salen (sin error). Una
// sesión caducada sí cuenta: se renueva al usarla.
export function claudeOauthAccountDirs(accounts: readonly AccountInfo[]): readonly string[] {
  return accounts
    .filter((account) => account.providerId === 'claude' && account.authKind === 'subscription' && account.loginStatus !== 'logged_out')
    .map((account) => account.configDir);
}
