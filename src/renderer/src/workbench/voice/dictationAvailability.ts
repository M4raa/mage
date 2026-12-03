import { CLAUDE_PROVIDER_ID } from '@shared/providers';
import type { Account, Tab } from '../types';

type TabFacts = Pick<Tab, 'provider' | 'accountId' | 'resolvedConfigDir'>;
type AccountFacts = Pick<Account, 'id' | 'providerId' | 'apiBilled' | 'loginStatus'>;

// El dictado es del CLI de Claude y solo con el login de la suscripción: la pestaña es de Claude y su cuenta es de Claude
// por suscripción (no clave de API) con sesión (una caducada vale: main la renueva). Es el mismo filtro que aplica main
// (`claudeOauthAccountDirs`); el del renderer solo decide si se ofrece el botón. Codex, agy y el runtime propio quedan
// fuera por el proveedor de la pestaña.
export function dictationAvailable(tab: TabFacts | undefined, accounts: readonly AccountFacts[]): boolean {
  if (tab === undefined || tab.provider !== CLAUDE_PROVIDER_ID) return false;
  const accountDir = tab.resolvedConfigDir ?? tab.accountId;
  const account = accounts.find((candidate) => candidate.id === accountDir);
  if (account === undefined) return false;
  return account.providerId === CLAUDE_PROVIDER_ID && !account.apiBilled && account.loginStatus !== 'logged_out';
}
