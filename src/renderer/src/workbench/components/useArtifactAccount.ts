import { useWorkbenchStore } from '../workbenchStore';

// Cómo se nombra y de qué color es la cuenta de un artifact en la galería y en el visor.

const FALLBACK_ACCENT = 'var(--color-mg-fill)'; // cuenta que el store ya no conoce

export function useAccountLabel(accountId: string): string {
  const account = useWorkbenchStore((s) => s.accounts.find((candidate) => candidate.id === accountId));
  if (account !== undefined) return `${account.provider} · ${account.alias}`;
  const parts = accountId.split(/[\\/]/);
  return parts[parts.length - 1] ?? accountId;
}

// El color de acento de la cuenta (una variable CSS del tema activo), para su punto en la tarjeta.
export function useAccountAccent(accountId: string): string {
  return useWorkbenchStore((s) => s.accounts.find((candidate) => candidate.id === accountId)?.accent.base ?? FALLBACK_ACCENT);
}
