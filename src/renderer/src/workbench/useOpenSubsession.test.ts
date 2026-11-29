import { describe, expect, it, vi } from 'vitest';
import { openSubsessionByConversation } from './useOpenSubsession';
import type { WorkbenchState } from './workbenchStore';

const CONVERSATION_ID = 'c-hija';

// Estado mínimo que lee la función; el resto del store no interviene.
function stateWith(over: Record<string, unknown>): WorkbenchState {
  const base = {
    backgroundSessions: {},
    tabs: [],
    sessionIdByChat: {},
    allConversationHistory: [],
    accounts: [],
    activeAccountId: 'acc1',
    openDelegatedSession: vi.fn(),
    openConversation: vi.fn(),
    setActiveTab: vi.fn(),
    focusPrompt: vi.fn(),
  };
  return { ...base, ...over } as unknown as WorkbenchState;
}

const delegatedEntry = {
  's-hija': { sessionId: 's-hija', conversationId: CONVERSATION_ID, state: 'done', accountId: 'acc1', hostSession: { sessionId: 's-hija' } },
};
const historyRow = { item: { sessionId: CONVERSATION_ID, title: 'hija' }, accountId: 'acc1' };

describe('openSubsessionByConversation', () => {
  it('openSubsessionByConversation_delegadaViva_live', async () => {
    const openDelegatedSession = vi.fn().mockResolvedValue(true);
    const notifyMissing = vi.fn();
    const state = stateWith({ backgroundSessions: delegatedEntry, openDelegatedSession });

    const result = await openSubsessionByConversation(CONVERSATION_ID, { getState: () => state, notifyMissing });

    expect(result).toBe('live');
    expect(openDelegatedSession).toHaveBeenCalledWith('s-hija');
    expect(notifyMissing).not.toHaveBeenCalled();
  });

  it('openSubsessionByConversation_delegadaCerradaYEnElHistorial_abreElHistorial', async () => {
    const openConversation = vi.fn().mockResolvedValue(undefined);
    const before = stateWith({ backgroundSessions: delegatedEntry, openDelegatedSession: vi.fn().mockResolvedValue(false) });
    const after = stateWith({ allConversationHistory: [historyRow], openConversation });
    const getState = vi.fn().mockReturnValueOnce(before).mockReturnValue(after);
    const notifyMissing = vi.fn();

    const result = await openSubsessionByConversation(CONVERSATION_ID, { getState, notifyMissing });

    expect(result).toBe('history');
    expect(openConversation).toHaveBeenCalledWith(historyRow.item, expect.anything());
    expect(notifyMissing).not.toHaveBeenCalled();
  });

  it('openSubsessionByConversation_delegadaCerradaYSinHistorial_missingYAvisa', async () => {
    const before = stateWith({ backgroundSessions: delegatedEntry, openDelegatedSession: vi.fn().mockResolvedValue(false) });
    const after = stateWith({});
    const getState = vi.fn().mockReturnValueOnce(before).mockReturnValue(after);
    const notifyMissing = vi.fn();

    const result = await openSubsessionByConversation(CONVERSATION_ID, { getState, notifyMissing });

    expect(result).toBe('missing');
    expect(notifyMissing).toHaveBeenCalledTimes(1);
  });

  it('openSubsessionByConversation_pestanaAbierta_tab', async () => {
    const setActiveTab = vi.fn();
    const focusPrompt = vi.fn();
    const state = stateWith({ tabs: [{ id: 'tab9', resumeSessionId: CONVERSATION_ID }], setActiveTab, focusPrompt });
    const notifyMissing = vi.fn();

    const result = await openSubsessionByConversation(CONVERSATION_ID, { getState: () => state, notifyMissing });

    expect(result).toBe('tab');
    expect(setActiveTab).toHaveBeenCalledWith('tab9');
    expect(focusPrompt).toHaveBeenCalledTimes(1);
    expect(notifyMissing).not.toHaveBeenCalled();
  });
});
