import { describe, expect, it, vi } from 'vitest';
import type { MageApi } from '@shared/ipc';
import { DEFAULT_APP_SETTINGS, MAX_COLLAPSED_BRANCHES, type AppSettings } from '@shared/settings';
import { createHistoryActions, settingsWithRenamedConversation, settingsWithoutConversation } from './historyActions';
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

describe('togglePinnedProject', () => {
  it('togglePinnedProject_twice_pinsAndUnpins', () => {
    const { actions, state } = harness({ pinnedProjects: ['otro'] });

    actions.togglePinnedProject('p1');
    const pinned = state().settings.pinnedProjects;
    actions.togglePinnedProject('p1');

    expect(pinned).toEqual(['otro', 'p1']);
    expect(state().settings.pinnedProjects).toEqual(['otro']);
  });

  it('togglePinnedProject_persistsSettingsEachTime', () => {
    const { actions, persistSettings } = harness();

    actions.togglePinnedProject('p1');
    actions.togglePinnedProject('p1');

    expect(persistSettings).toHaveBeenCalledTimes(2);
  });

  it('deleteChatProject_pinnedProject_isUnpinned', () => {
    const project = { id: 'p1', name: 'Uno', instructions: '', cwd: null, sessionIds: [] };
    const { actions, state } = harness({ chatProjects: [project], pinnedProjects: ['p1', 'p2'], projectOrder: ['p:p1'] });

    actions.deleteChatProject('p1');

    expect(state().settings.pinnedProjects).toEqual(['p2']);
    expect(state().settings.chatProjects).toEqual([]);
  });
});

describe('toggleProjectCollapsed', () => {
  it('toggleProjectCollapsed_twice_restoresList', () => {
    const { actions, state } = harness({ collapsedProjects: ['p:otro'] });

    actions.toggleProjectCollapsed('p:uno');
    const folded = state().settings.collapsedProjects;
    actions.toggleProjectCollapsed('p:uno');

    expect(folded).toEqual(['p:otro', 'p:uno']);
    expect(state().settings.collapsedProjects).toEqual(['p:otro']);
  });

  it('toggleProjectCollapsed_clavesDeCarpetaHeredadas_seQuitan', () => {
    const { actions, state } = harness({ collapsedProjects: ['d:c:/otra', 'p:otro'] });

    actions.toggleProjectCollapsed('p:uno');

    expect(state().settings.collapsedProjects).toEqual(['p:otro', 'p:uno']);
  });

  it('toggleProjectCollapsed_persistsSettings', () => {
    const { actions, persistSettings } = harness();

    actions.toggleProjectCollapsed('p:uno');
    actions.toggleProjectCollapsed('p:uno');

    expect(persistSettings).toHaveBeenCalledTimes(2);
  });
});

describe('toggleBranchCollapsed', () => {
  it('toggleBranchCollapsed_twice_restoresList', () => {
    const { actions, state } = harness({ collapsedBranches: ['otra'] });

    actions.toggleBranchCollapsed('madre');
    const folded = state().settings.collapsedBranches;
    actions.toggleBranchCollapsed('madre');

    expect(folded).toEqual(['otra', 'madre']);
    expect(state().settings.collapsedBranches).toEqual(['otra']);
  });

  it('toggleBranchCollapsed_overCap_dropsOldest', () => {
    const full = Array.from({ length: MAX_COLLAPSED_BRANCHES }, (_, index) => `c${index}`);
    const { actions, state, persistSettings } = harness({ collapsedBranches: full });

    actions.toggleBranchCollapsed('nueva');

    const next = state().settings.collapsedBranches;
    expect(next).toHaveLength(MAX_COLLAPSED_BRANCHES);
    expect(next[0]).toBe('c1');
    expect(next.at(-1)).toBe('nueva');
    expect(persistSettings).toHaveBeenCalledTimes(1);
  });
});

describe('settingsWithoutConversation', () => {
  it('deleteConversation_collapsedBranch_prunesId', () => {
    const settings = { ...DEFAULT_APP_SETTINGS, pinnedConversations: ['madre', 'x'], archivedConversations: ['madre'], collapsedBranches: ['madre', 'otra'] };

    const pruned = settingsWithoutConversation(settings, 'madre');

    expect(pruned.collapsedBranches).toEqual(['otra']);
    expect(pruned.pinnedConversations).toEqual(['x']);
    expect(pruned.archivedConversations).toEqual([]);
  });
});

describe('settingsWithRenamedConversation', () => {
  const project = (id: string, sessionIds: string[]) => ({ id, name: id, instructions: '', cwd: null, sessionIds });

  it('settingsWithRenamedConversation_enProyectoYFijada_sustituyeElIdEnSuSitio', () => {
    const settings = { ...DEFAULT_APP_SETTINGS, chatProjects: [project('p1', ['a', 'viejo', 'b']), project('p2', ['c'])], pinnedConversations: ['x', 'viejo', 'y'] };

    const renamed = settingsWithRenamedConversation(settings, { fromId: 'viejo', toId: 'nuevo' });

    expect(renamed.chatProjects.map((p) => p.sessionIds)).toEqual([['a', 'nuevo', 'b'], ['c']]);
    expect(renamed.pinnedConversations).toEqual(['x', 'nuevo', 'y']);
  });

  it('settingsWithRenamedConversation_nuevoYaPresente_noLoDuplica', () => {
    const settings = { ...DEFAULT_APP_SETTINGS, chatProjects: [project('p1', ['viejo', 'nuevo'])], pinnedConversations: ['nuevo', 'viejo'] };

    const renamed = settingsWithRenamedConversation(settings, { fromId: 'viejo', toId: 'nuevo' });

    expect(renamed.chatProjects[0]?.sessionIds).toEqual(['nuevo']);
    expect(renamed.pinnedConversations).toEqual(['nuevo']);
  });

  it('settingsWithRenamedConversation_sinProyectoNiFijada_devuelveLosMismosAjustes', () => {
    const settings = { ...DEFAULT_APP_SETTINGS, chatProjects: [project('p1', ['a'])], pinnedConversations: ['x'] };

    expect(settingsWithRenamedConversation(settings, { fromId: 'viejo', toId: 'nuevo' })).toBe(settings);
  });

  it('settingsWithRenamedConversation_mismoId_devuelveLosMismosAjustes', () => {
    const settings = { ...DEFAULT_APP_SETTINGS, chatProjects: [project('p1', ['a'])], pinnedConversations: ['a'] };

    expect(settingsWithRenamedConversation(settings, { fromId: 'a', toId: 'a' })).toBe(settings);
  });
});

describe('deleteChatProject', () => {
  it('deleteChatProject_collapsed_prunesKey', () => {
    const { actions, state } = harness({
      chatProjects: [{ id: 'uno', name: 'Uno', instructions: '', cwd: null, sessionIds: [] }],
      collapsedProjects: ['p:uno', 'p:otro'],
    });

    actions.deleteChatProject('uno');

    expect(state().settings.collapsedProjects).toEqual(['p:otro']);
  });
});
