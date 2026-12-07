import { describe, expect, it } from 'vitest';
import { KEYBINDING_ACTIONS } from './actionCatalog';
import { shortcutText } from './resolver';
import { SIDEBAR_SEARCH_ACTION_ID, SIDEBAR_SEARCH_DEFAULT_KEYS, sidebarSearchShortcut } from './sidebarSearchShortcut';

describe('sidebarSearchShortcut', () => {
  it('sidebarSearchShortcut_noOverride_isDefaultKeysInEachPlatformFormat', () => {
    expect(sidebarSearchShortcut([], false)).toBe('Ctrl+K');
    expect(sidebarSearchShortcut([], true)).toBe('⌘K');
  });

  it('sidebarSearchShortcut_validOverride_followsTheReassignedKey', () => {
    const overrides = [{ actionId: SIDEBAR_SEARCH_ACTION_ID, keys: 'CmdOrCtrl+Shift+P' }];

    expect(sidebarSearchShortcut(overrides, false)).toBe('Ctrl+Shift+P');
    expect(sidebarSearchShortcut(overrides, true)).toBe('⇧⌘P');
  });

  it('sidebarSearchShortcut_malformedOverride_fallsBackToDefault', () => {
    const overrides = [{ actionId: SIDEBAR_SEARCH_ACTION_ID, keys: 'Meta+++Raro' }];

    expect(sidebarSearchShortcut(overrides, false)).toBe('Ctrl+K');
  });

  it('sidebarSearchShortcut_unboundOverride_returnsNullLikeTheCatalog', () => {
    // Sin combinación (se la quitó otra acción): el chip no se pinta en vez de enseñar la de serie.
    const overrides = [{ actionId: SIDEBAR_SEARCH_ACTION_ID, keys: null }];

    expect(sidebarSearchShortcut(overrides, false)).toBeNull();
    expect(sidebarSearchShortcut(overrides, true)).toBeNull();
    expect(shortcutText(SIDEBAR_SEARCH_ACTION_ID, overrides, false)).toBeNull();
  });

  it('sidebarSearchShortcut_otherActionOverride_isIgnored', () => {
    expect(sidebarSearchShortcut([{ actionId: 'tab.close', keys: 'CmdOrCtrl+Q' }], false)).toBe('Ctrl+K');
  });

  it('sidebarSearchShortcut_matchesCatalogResolution', () => {
    // El módulo hoja y el resolutor del catálogo no pueden discrepar.
    const overrides = [{ actionId: SIDEBAR_SEARCH_ACTION_ID, keys: 'Alt+K' }];
    const action = KEYBINDING_ACTIONS.find((a) => a.id === SIDEBAR_SEARCH_ACTION_ID);

    expect(action?.defaultKeys).toBe(SIDEBAR_SEARCH_DEFAULT_KEYS);
    expect(sidebarSearchShortcut(overrides, false)).toBe(shortcutText(SIDEBAR_SEARCH_ACTION_ID, overrides, false));
    expect(sidebarSearchShortcut([], true)).toBe(shortcutText(SIDEBAR_SEARCH_ACTION_ID, [], true));
  });
});
