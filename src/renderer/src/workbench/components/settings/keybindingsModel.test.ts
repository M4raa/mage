import { describe, expect, it } from 'vitest';
import type { KeybindingAction } from '../../keybindings/actionCatalog';
import { conflictNoteValues, countChanged, effectiveKeysOf, filterKeybindings, isChanged, resetConflictOf } from './keybindingsModel';

function action(id: string, label: string, defaultKeys: string | null): KeybindingAction {
  return { id, label, category: 'App', scope: 'global', defaultKeys, rebindable: true };
}

const ACTIONS = [
  action('conversation.new', 'Nueva conversación', 'CmdOrCtrl+N'),
  action('tab.close', 'Cerrar pestaña', 'CmdOrCtrl+W'),
  action('session.compact', 'Compactar', null),
] as const;

// Pinta como Windows/Linux: CmdOrCtrl pasa a «Ctrl».
const display = (keys: string): string => keys.replace('CmdOrCtrl', 'Ctrl');
const NO_FILTER = { query: '', onlyChanged: false } as const;

describe('filterKeybindings', () => {
  it('filterKeybindings_queryMatchesLabel_returnsAction', () => {
    const result = filterKeybindings(ACTIONS, [], { ...NO_FILTER, query: 'CERRAR' }, display);

    expect(result.map((a) => a.id)).toEqual(['tab.close']);
  });

  it('filterKeybindings_queryMatchesEffectiveKeys_returnsAction', () => {
    const overrides = [{ actionId: 'tab.close', keys: 'CmdOrCtrl+Shift+K' }];

    const byOverride = filterKeybindings(ACTIONS, overrides, { ...NO_FILTER, query: 'ctrl + shift+k' }, display);
    const byDefault = filterKeybindings(ACTIONS, overrides, { ...NO_FILTER, query: 'ctrl+w' }, display);

    expect(byOverride.map((a) => a.id)).toEqual(['tab.close']);
    expect(byDefault).toEqual([]);
  });

  it('filterKeybindings_onlyChanged_excludesDefaults', () => {
    const overrides = [
      { actionId: 'tab.close', keys: 'CmdOrCtrl+Shift+K' },
      { actionId: 'conversation.new', keys: 'CmdOrCtrl+N' },
    ];

    const result = filterKeybindings(ACTIONS, overrides, { ...NO_FILTER, onlyChanged: true }, display);

    expect(result.map((a) => a.id)).toEqual(['tab.close']);
  });

  it('filterKeybindings_orphanOverride_ignored', () => {
    const overrides = [{ actionId: 'accion.que.ya.no.existe', keys: 'CmdOrCtrl+Shift+K' }];

    const changed = filterKeybindings(ACTIONS, overrides, { ...NO_FILTER, onlyChanged: true }, display);
    const bySearch = filterKeybindings(ACTIONS, overrides, { ...NO_FILTER, query: 'shift+k' }, display);

    expect(changed).toEqual([]);
    expect(bySearch).toEqual([]);
  });

  it('filterKeybindings_emptyQueryAndNoFilter_returnsAllInOrder', () => {
    const result = filterKeybindings(ACTIONS, [], { query: '   ', onlyChanged: false }, display);

    expect(result.map((a) => a.id)).toEqual(['conversation.new', 'tab.close', 'session.compact']);
  });

  it('filterKeybindings_unboundAction_neverMatchesByKeys', () => {
    const result = filterKeybindings(ACTIONS, [], { ...NO_FILTER, query: 'null' }, display);

    expect(result).toEqual([]);
  });

  it('filterKeybindings_queryAndOnlyChanged_bothApply', () => {
    const overrides = [{ actionId: 'tab.close', keys: 'CmdOrCtrl+Shift+K' }];

    const result = filterKeybindings(ACTIONS, overrides, { query: 'nueva', onlyChanged: true }, display);

    expect(result).toEqual([]);
  });
});

describe('effectiveKeysOf', () => {
  it('effectiveKeysOf_validOverride_returnsOverride', () => {
    expect(effectiveKeysOf(ACTIONS[0], [{ actionId: 'conversation.new', keys: 'CmdOrCtrl+Shift+K' }])).toBe('CmdOrCtrl+Shift+K');
  });

  it('effectiveKeysOf_invalidOverride_fallsBackToDefault', () => {
    expect(effectiveKeysOf(ACTIONS[0], [{ actionId: 'conversation.new', keys: 'Basura++' }])).toBe('CmdOrCtrl+N');
  });

  it('effectiveKeysOf_noOverrideNoDefault_returnsNull', () => {
    expect(effectiveKeysOf(ACTIONS[2], [])).toBeNull();
  });

  it('effectiveKeysOf_unboundOverride_returnsNullInsteadOfDefault', () => {
    expect(effectiveKeysOf(ACTIONS[0], [{ actionId: 'conversation.new', keys: null }])).toBeNull();
  });
});

describe('resetConflictOf', () => {
  it('resetConflictOf_defaultFree_returnsNull', () => {
    const overrides = [{ actionId: 'conversation.new', keys: null }];

    expect(resetConflictOf(ACTIONS[0], overrides, ACTIONS)).toBeNull();
  });

  it('resetConflictOf_defaultTakenByOther_returnsOtherActionId', () => {
    const overrides = [
      { actionId: 'conversation.new', keys: null },
      { actionId: 'tab.close', keys: 'CmdOrCtrl+N' },
    ];

    expect(resetConflictOf(ACTIONS[0], overrides, ACTIONS)).toBe('tab.close');
  });

  it('resetConflictOf_ownOverrideOnDefault_isNotAConflict', () => {
    const overrides = [{ actionId: 'conversation.new', keys: 'CmdOrCtrl+Shift+K' }];

    expect(resetConflictOf(ACTIONS[0], overrides, ACTIONS)).toBeNull();
  });

  it('resetConflictOf_actionWithoutDefault_returnsNull', () => {
    const overrides = [{ actionId: 'session.compact', keys: 'CmdOrCtrl+W' }];

    expect(resetConflictOf(ACTIONS[2], overrides, ACTIONS)).toBeNull();
  });

  it('resetConflictOf_defaultTakenByOther_noteShowsDefaultInEachPlatformFormat', () => {
    const overrides = [
      { actionId: 'conversation.new', keys: null },
      { actionId: 'tab.close', keys: 'CmdOrCtrl+N' },
    ];
    const otherActionId = resetConflictOf(ACTIONS[0], overrides, ACTIONS) ?? '';
    const conflict = { keys: ACTIONS[0].defaultKeys ?? '', otherActionId };

    expect(conflictNoteValues(conflict, ACTIONS, false)).toEqual({ keys: 'Ctrl+N', action: 'Cerrar pestaña' });
    expect(conflictNoteValues(conflict, ACTIONS, true)).toEqual({ keys: '⌘N', action: 'Cerrar pestaña' });
  });
});

describe('isChanged / countChanged', () => {
  it('isChanged_overrideEqualToDefault_false', () => {
    expect(isChanged(ACTIONS[0], [{ actionId: 'conversation.new', keys: 'CmdOrCtrl+N' }])).toBe(false);
  });

  it('isChanged_overrideOnUnboundAction_true', () => {
    expect(isChanged(ACTIONS[2], [{ actionId: 'session.compact', keys: 'CmdOrCtrl+Shift+K' }])).toBe(true);
  });

  it('isChanged_unboundOverrideOnActionWithDefault_true', () => {
    expect(isChanged(ACTIONS[0], [{ actionId: 'conversation.new', keys: null }])).toBe(true);
  });

  it('isChanged_invalidOverride_false', () => {
    expect(isChanged(ACTIONS[0], [{ actionId: 'conversation.new', keys: 'Basura++' }])).toBe(false);
  });

  it('conflictNoteValues_windows_enseñaCtrlYElNombreDeLaOtraAccion', () => {
    const values = conflictNoteValues({ keys: 'CmdOrCtrl+N', otherActionId: 'conversation.new' }, ACTIONS, false);

    expect(values).toEqual({ keys: 'Ctrl+N', action: 'Nueva conversación' });
  });

  it('conflictNoteValues_mac_enseñaElSimboloDeCmd', () => {
    const values = conflictNoteValues({ keys: 'CmdOrCtrl+W', otherActionId: 'tab.close' }, ACTIONS, true);

    expect(values).toEqual({ keys: '⌘W', action: 'Cerrar pestaña' });
  });

  it('conflictNoteValues_accionDesconocida_caeAlId', () => {
    const values = conflictNoteValues({ keys: 'CmdOrCtrl+Shift+K', otherActionId: 'accion.eliminada' }, ACTIONS, false);

    expect(values).toEqual({ keys: 'Ctrl+Shift+K', action: 'accion.eliminada' });
  });

  it('countChanged_emptyOverrides_zero', () => {
    expect(countChanged(ACTIONS, [])).toBe(0);
  });

  it('countChanged_mixedOverrides_countsOnlyEffectiveChanges', () => {
    const overrides = [
      { actionId: 'tab.close', keys: 'CmdOrCtrl+Shift+K' },
      { actionId: 'conversation.new', keys: 'CmdOrCtrl+N' },
      { actionId: 'huerfana', keys: 'CmdOrCtrl+Shift+J' },
    ];

    expect(countChanged(ACTIONS, overrides)).toBe(1);
  });
});
