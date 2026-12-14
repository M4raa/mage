import { describe, expect, it } from 'vitest';
import { KEYBINDING_ACTIONS } from './actionCatalog';
import { PANEL_REGISTRY } from '../panels/panelRegistry';
import { findConflict } from './conflicts';

describe('KEYBINDING_ACTIONS — panel.toggle.<id> (I10b)', () => {
  it('generaUnaAccionPorCadaPanelSalvoConversationsYPermissions', () => {
    const panelToggleIds = KEYBINDING_ACTIONS.filter((a) => a.id.startsWith('panel.toggle.')).map((a) => a.id);
    const esperados = PANEL_REGISTRY.filter((p) => p.id !== 'conversations' && p.id !== 'permissions').map(
      (p) => `panel.toggle.${p.id}`,
    );
    expect(panelToggleIds.sort()).toEqual([...esperados].sort());
  });

  it('conversationsYPermissions_noGeneranAccionPropia_yaTienenAppToggleSidebarEInspector', () => {
    const ids = KEYBINDING_ACTIONS.map((a) => a.id);
    expect(ids).not.toContain('panel.toggle.conversations');
    expect(ids).not.toContain('panel.toggle.permissions');
    expect(ids).toContain('app.toggleSidebar');
    expect(ids).toContain('app.toggleInspector');
  });

  it('todasLasAccionesDelCatalogo_tienenIdUnico', () => {
    const ids = KEYBINDING_ACTIONS.map((a) => a.id);
    expect(ids.length).toBe(new Set(ids).size);
  });
});

describe('permisos', () => {
  it('catalogo_permisos_cuatroTeclas1a4', () => {
    const keysOf = (id: string) => KEYBINDING_ACTIONS.find((a) => a.id === id)?.defaultKeys;

    expect(['permission.allow', 'permission.allowSession', 'permission.allowAlways', 'permission.deny'].map(keysOf)).toEqual(['1', '2', '3', '4']);
  });
});

describe('tab.reopenClosed', () => {
  it('catalogo_reopenClosed_esCmdOrCtrlShiftTEnElScopeGlobal', () => {
    const action = KEYBINDING_ACTIONS.find((a) => a.id === 'tab.reopenClosed');

    expect(action).toMatchObject({ scope: 'global', defaultKeys: 'CmdOrCtrl+Shift+T', rebindable: true });
  });
});

describe('conversation.nextNeeding', () => {
  it('catalogo_nextNeeding_esCmdOrCtrlJEnElScopeGlobal', () => {
    const action = KEYBINDING_ACTIONS.find((a) => a.id === 'conversation.nextNeeding');

    expect(action).toMatchObject({ scope: 'global', defaultKeys: 'CmdOrCtrl+J', rebindable: true });
  });

  it('catalogo_nextNeeding_ningunaOtraAccionGlobalUsaSuTecla', () => {
    const sameKeys = KEYBINDING_ACTIONS.filter((a) => a.scope === 'global' && a.defaultKeys === 'CmdOrCtrl+J');

    expect(sameKeys.map((a) => a.id)).toEqual(['conversation.nextNeeding']);
  });
});

describe('prompt.dictate', () => {
  it('catalogo_dictate_esCmdOrCtrlShiftMEnElScopePrompt', () => {
    const action = KEYBINDING_ACTIONS.find((a) => a.id === 'prompt.dictate');

    expect(action).toMatchObject({ scope: 'prompt', defaultKeys: 'CmdOrCtrl+Shift+M', rebindable: true });
  });

  it('catalogo_dictate_ningunaOtraAccionUsaSuTecla', () => {
    const sameKeys = KEYBINDING_ACTIONS.filter((a) => a.defaultKeys === 'CmdOrCtrl+Shift+M');

    expect(sameKeys.map((a) => a.id)).toEqual(['prompt.dictate']);
  });

  it('catalogo_dictate_tieneEtiquetaYCategoriaDelPrompt', () => {
    const action = KEYBINDING_ACTIONS.find((a) => a.id === 'prompt.dictate');

    expect(action?.label).toBeTruthy();
    expect(action?.category).toBe(KEYBINDING_ACTIONS.find((a) => a.id === 'prompt.send')?.category);
  });
});

describe('chat.quoteSelection', () => {
  it('catalogo_quoteSelection_esAltQEnElScopeGlobal', () => {
    const action = KEYBINDING_ACTIONS.find((a) => a.id === 'chat.quoteSelection');

    expect(action).toMatchObject({ scope: 'global', defaultKeys: 'Alt+Q', rebindable: true });
    expect(action?.label).toBeTruthy();
  });

  it('catalogo_quoteSelection_sinConflictoPorDefecto', () => {
    const conflict = findConflict({ actionId: 'chat.quoteSelection', keys: 'Alt+Q', overrides: [], catalog: KEYBINDING_ACTIONS });
    const sameKeys = KEYBINDING_ACTIONS.filter((a) => a.defaultKeys === 'Alt+Q');

    expect(conflict).toBeNull();
    expect(sameKeys.map((a) => a.id)).toEqual(['chat.quoteSelection']);
  });
});

describe('prompt.sendNow', () => {
  it('catalogo_sendNow_esCmdOrCtrlEnterEnElScopePrompt', () => {
    const action = KEYBINDING_ACTIONS.find((a) => a.id === 'prompt.sendNow');

    expect(action).toMatchObject({ scope: 'prompt', defaultKeys: 'CmdOrCtrl+Enter', rebindable: true });
  });
});
