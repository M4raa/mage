import { describe, expect, it, vi } from 'vitest';
import type { MageApi } from '@shared/ipc';
import { DEFAULT_APP_SETTINGS, type AppSettings } from '@shared/settings';
import { createHistoryActions } from './historyActions';
import type { WorkbenchState } from './workbenchStore';

// Estado mínimo con los ajustes de partida: las acciones solo leen y escriben `settings` y `tabs`.
function harness(settings: Partial<AppSettings> = {}): {
  readonly actions: ReturnType<typeof createHistoryActions>;
  readonly state: () => WorkbenchState;
  readonly persistSettings: ReturnType<typeof vi.fn>;
} {
  let current = { settings: { ...DEFAULT_APP_SETTINGS, ...settings }, tabs: [] } as unknown as WorkbenchState;
  const persistSettings = vi.fn();
  const actions = createHistoryActions({
    mage: {} as MageApi,
    get: () => current,
    set: (update) => {
      current = { ...current, ...(typeof update === 'function' ? update(current) : update) };
    },
    persistSettings,
    persistTabs: vi.fn(),
  });
  return { actions, state: () => current, persistSettings };
}

describe('toggleProjectCollapsed', () => {
  it('toggleProjectCollapsed_twice_restoresList', () => {
    const { actions, state } = harness({ collapsedProjects: ['d:c:/otra'] });

    actions.toggleProjectCollapsed('p:uno');
    const folded = state().settings.collapsedProjects;
    actions.toggleProjectCollapsed('p:uno');

    expect(folded).toEqual(['d:c:/otra', 'p:uno']);
    expect(state().settings.collapsedProjects).toEqual(['d:c:/otra']);
  });

  it('toggleProjectCollapsed_persistsSettings', () => {
    const { actions, persistSettings } = harness();

    actions.toggleProjectCollapsed('p:uno');
    actions.toggleProjectCollapsed('p:uno');

    expect(persistSettings).toHaveBeenCalledTimes(2);
  });
});

describe('deleteChatProject', () => {
  it('deleteChatProject_collapsed_prunesKey', () => {
    const { actions, state } = harness({
      chatProjects: [{ id: 'uno', name: 'Uno', instructions: '', cwd: null, sessionIds: [] }],
      collapsedProjects: ['p:uno', 'd:c:/otra'],
    });

    actions.deleteChatProject('uno');

    expect(state().settings.collapsedProjects).toEqual(['d:c:/otra']);
  });
});
