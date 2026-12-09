import { useCallback } from 'react';
import { useT } from '../i18n/uiLanguage';
import { findSubsession } from './delegationView';
import { backgroundOfConversation } from './backgroundWork';
import { notify, reportActionError } from './notificationStore';
import { accountToOpenWith } from './sidebarModel';
import { useWorkbenchStore, type WorkbenchState } from './workbenchStore';

export interface OpenSubsessionDeps {
  readonly getState: () => WorkbenchState;
  readonly notifyMissing: () => void;
}

// Dónde acabó abierta: su sesión viva, una pestaña que ya estaba, la conversación del historial, o en ningún sitio.
export type OpenSubsessionResult = 'tab' | 'live' | 'history' | 'missing';

// Abre la conversación del historial con la misma regla de cuenta que el lateral.
async function openFromHistory(state: WorkbenchState, entry: { readonly item: Parameters<WorkbenchState['openConversation']>[0]; readonly accountId: string }): Promise<void> {
  const active = state.accounts.find((account) => account.id === state.activeAccountId);
  const row = { kind: 'history', item: entry.item, accountId: entry.accountId } as const;
  await state.openConversation(entry.item, accountToOpenWith(row, active === undefined ? undefined : { id: active.id, providerId: active.providerId }));
}

// Abre una subsesión por su id de conversación: su sesión viva si sigue sin pestaña; si ya se cerró sola, la pestaña
// si está abierta o la fila del historial (recargado); y si tampoco está, `notifyMissing`.
export async function openSubsessionByConversation(conversationId: string, deps: OpenSubsessionDeps): Promise<OpenSubsessionResult> {
  const first = deps.getState();
  const delegated = backgroundOfConversation(first.backgroundSessions, conversationId);
  if (delegated?.hostSession !== undefined && (await first.openDelegatedSession(delegated.sessionId))) return 'live';
  const state = deps.getState();
  const target = findSubsession(conversationId, { tabs: state.tabs, sessionIdByChat: state.sessionIdByChat, history: state.allConversationHistory });
  if (target.kind === 'tab') {
    state.setActiveTab(target.tabId);
    state.focusPrompt();
    return 'tab';
  }
  if (target.kind === 'history') {
    await openFromHistory(state, target.entry);
    return 'history';
  }
  deps.notifyMissing();
  return 'missing';
}

// La subsesión ya no está en ninguna parte (ni viva, ni pestaña, ni historial).
export function notifySubsessionMissing(t: ReturnType<typeof useT>): void {
  notify({ level: 'info', title: t('chat.delegation.cardMissing'), source: 'delegation', dedupeKey: 'delegation-missing' });
}

export function useOpenSubsession(): (conversationId: string) => void {
  const t = useT();
  return useCallback((conversationId: string): void => {
    const notifyMissing = (): void => notifySubsessionMissing(t);
    openSubsessionByConversation(conversationId, { getState: useWorkbenchStore.getState, notifyMissing })
      .catch((err: unknown) => reportActionError(t('errors.workbench.openDelegatedFailed'), err, 'chat'));
  }, [t]);
}
