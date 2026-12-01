import { describe, expect, it, vi } from 'vitest';
import type { ConversationSummary } from '@shared/conversations';
import { openSidebarRow } from './sidebarOpen';
import type { SidebarRow } from './sidebarModel';
import type { Tab } from './types';

const tab: Tab = { id: 'tab1', accountId: 'acc-a', accountAlias: 'a', cwd: 'C:\\vg\\p', model: 'sonnet', provider: 'claude', title: 'abierta' };
const item: ConversationSummary = { sessionId: 's1', configDir: 'acc-a', cwd: 'C:\\vg\\p', title: 'historica', updatedAtMs: 1, sizeBytes: 1, isScheduled: false };

const deps = () => ({
  setActiveTab: vi.fn(),
  openConversation: vi.fn(),
  active: { id: 'acc-active', providerId: 'claude' },
});

describe('openSidebarRow', () => {
  it('openSidebarRow_tab_activatesTab', () => {
    // Arrange
    const d = deps();
    const row: SidebarRow = { kind: 'tab', tab, accountId: 'acc-a' };

    // Act
    openSidebarRow(row, d);

    // Assert
    expect(d.setActiveTab).toHaveBeenCalledExactlyOnceWith('tab1');
    expect(d.openConversation).not.toHaveBeenCalled();
  });

  it('openSidebarRow_history_opensWithAccountToOpenWith', () => {
    const d = deps();
    const row: SidebarRow = { kind: 'history', item, accountId: 'acc-b' };

    openSidebarRow(row, d);

    // Un historial compartido de Claude se abre con la cuenta activa si es de Claude.
    expect(d.openConversation).toHaveBeenCalledExactlyOnceWith(item, 'acc-active');
    expect(d.setActiveTab).not.toHaveBeenCalled();
  });

  it('openSidebarRow_codexHistory_opensWithItsOwnAccount', () => {
    const d = deps();
    const row: SidebarRow = { kind: 'history', item: { ...item, providerId: 'codex' }, accountId: 'cx-b' };

    openSidebarRow(row, d);

    expect(d.openConversation).toHaveBeenCalledExactlyOnceWith({ ...item, providerId: 'codex' }, 'cx-b');
  });
});
