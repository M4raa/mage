import { basename } from 'node:path';
import { localized, UserFacingError } from '@shared/i18n/localizedText';

export type ConversationAccountKind = 'claude' | 'codex' | 'agy';

// Qué sabe main de las cuentas: la forma de un config dir de Claude y el registro de las de Codex y agy.
export interface ConversationAccountLookup {
  readonly isClaudeConfigDir: (dir: string) => boolean;
  readonly isRegistered: (provider: 'codex' | 'agy', dir: string) => boolean;
}

// Frontera de administrar conversaciones: nunca se toca una ruta arbitraria que llegue por IPC. Una pestaña puede
// seguir apuntando a una cuenta que se borró; eso se dice con el nombre de la cuenta.
export function requireConversationAccount(lookup: ConversationAccountLookup, accountDir: string): ConversationAccountKind {
  if (lookup.isRegistered('codex', accountDir)) return 'codex';
  if (lookup.isRegistered('agy', accountDir)) return 'agy';
  if (lookup.isClaudeConfigDir(accountDir)) return 'claude';
  throw new UserFacingError(localized('errors.conversations.accountMissing', { name: basename(accountDir) || accountDir, path: accountDir }));
}
