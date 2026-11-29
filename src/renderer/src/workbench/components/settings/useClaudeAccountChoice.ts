import { useMemo, useState } from 'react';
import type { Translate } from '@shared/i18n/translator';
import type { Account } from '../../types';
import { useWorkbenchStore } from '../../workbenchStore';
import { pickClaudeAccount } from './capabilitiesModel';

// Elección de cuenta de Claude de las secciones que leen lo de una cuenta (Skills, MCP, Plugins, Organización).

export interface CapabilityChoice {
  readonly id: string;
  readonly ariaLabel: string;
  readonly value: string;
  readonly options: readonly { readonly id: string; readonly label: string }[];
  readonly onChange: (value: string) => void;
}

// Selector de cuenta de la cabecera: una opción por cuenta, con su alias.
export function accountChoice(t: Translate, accounts: readonly Account[], accountDir: string, onChange: (dir: string) => void): CapabilityChoice {
  return {
    id: 'account',
    ariaLabel: t('capabilities.account.aria'),
    value: accountDir,
    options: accounts.map((account) => ({ id: account.id, label: account.alias })),
    onChange,
  };
}

// Cuentas de Claude del store y la elegida (la activa si es de Claude, si no la primera).
export function useClaudeAccountChoice(): { readonly accounts: readonly Account[]; readonly accountDir: string | null; readonly setAccountDir: (dir: string) => void } {
  const allAccounts = useWorkbenchStore((s) => s.accounts);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const accounts = useMemo(() => allAccounts.filter((account) => account.providerId === 'claude'), [allAccounts]);
  const [picked, setPicked] = useState<string | null>(null);
  const accountDir = pickClaudeAccount(accounts.map((account) => account.id), picked, activeAccountId);
  return { accounts, accountDir, setAccountDir: setPicked };
}
