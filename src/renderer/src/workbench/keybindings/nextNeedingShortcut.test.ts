import { describe, expect, it } from 'vitest';
import { nextNeedingShortcut } from './nextNeedingShortcut';
import { KEYBINDING_ACTIONS } from './actionCatalog';
import { shortcutText } from './resolver';

describe('nextNeedingShortcut', () => {
  it('nextNeedingShortcut_noOverride_isDefaultKeys', () => {
    expect(nextNeedingShortcut([], false)).toBe('Ctrl+J');
    expect(nextNeedingShortcut([], true)).toBe('⌘+J');
  });

  it('nextNeedingShortcut_validOverride_winsOverDefault', () => {
    const overrides = [{ actionId: 'conversation.nextNeeding', keys: 'CmdOrCtrl+Shift+J' }];

    expect(nextNeedingShortcut(overrides, false)).toBe('Ctrl+Shift+J');
  });

  it('nextNeedingShortcut_malformedOverride_fallsBackToDefault', () => {
    const overrides = [{ actionId: 'conversation.nextNeeding', keys: 'Meta+++Raro' }];

    expect(nextNeedingShortcut(overrides, false)).toBe('Ctrl+J');
  });

  it('nextNeedingShortcut_otherActionOverride_isIgnored', () => {
    expect(nextNeedingShortcut([{ actionId: 'tab.close', keys: 'CmdOrCtrl+Q' }], false)).toBe('Ctrl+J');
  });

  it('nextNeedingShortcut_matchesCatalogResolution', () => {
    // El módulo hoja y el resolutor del catálogo no pueden discrepar.
    const overrides = [{ actionId: 'conversation.nextNeeding', keys: 'Alt+J' }];

    expect(KEYBINDING_ACTIONS.some((a) => a.id === 'conversation.nextNeeding')).toBe(true);
    expect(nextNeedingShortcut(overrides, false)).toBe(shortcutText('conversation.nextNeeding', overrides, false));
    expect(nextNeedingShortcut([], false)).toBe(shortcutText('conversation.nextNeeding', [], false));
  });
});
