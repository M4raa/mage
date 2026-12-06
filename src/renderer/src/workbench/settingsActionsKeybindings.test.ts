import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, type KeybindingOverride } from '@shared/settings';
import { KEYBINDING_ACTIONS, type GuardContext } from './keybindings/actionCatalog';
import { resolveKeyEvent } from './keybindings/resolver';
import { effectiveKeysOf } from './components/settings/keybindingsModel';
import { createSettingsActions, type SettingsDeps } from './settingsActions';
import type { WorkbenchState } from './workbenchStore';

// «Quitársela y usarla aquí» sobre el store real: la otra acción se queda SIN combinación (no vuelve a la de serie,
// que puede ser la misma) y «Restablecer» borra el override.

const NEW_ACTION = 'app.toggleSidebar';
const OTHER_ACTION = 'conversation.new'; // de serie CmdOrCtrl+N
const KEYS = 'CmdOrCtrl+N';
const NO_GUARD_CONTEXT: GuardContext = {
  promptTextEmpty: false,
  permissionPending: false,
  questionPending: false,
  turnRunning: false,
  dialogOrPopoverOpen: false,
  focusInEditableText: false,
};

function setup(initial: readonly KeybindingOverride[] = []) {
  let state = { settings: { ...DEFAULT_APP_SETTINGS, keybindingOverrides: initial } } as unknown as WorkbenchState;
  const persistSettings = vi.fn();
  const deps = {
    mage: {},
    get: () => state,
    set: (fn: (s: WorkbenchState) => Partial<WorkbenchState>) => {
      state = { ...state, ...fn(state) };
    },
    persistSettings,
    persistSettingsNow: vi.fn(),
  } as unknown as SettingsDeps;
  return { actions: createSettingsActions(deps), persistSettings, overrides: () => state.settings.keybindingOverrides };
}

function keysOf(actionId: string, overrides: readonly KeybindingOverride[]): string | null {
  const action = KEYBINDING_ACTIONS.find((a) => a.id === actionId);
  if (action === undefined) throw new Error(`Acción desconocida en el test: ${actionId}`);
  return effectiveKeysOf(action, overrides);
}

function actionForCtrlN(overrides: readonly KeybindingOverride[]): string | null {
  return resolveKeyEvent({
    event: { code: 'KeyN', ctrlKey: true, metaKey: false, altKey: false, shiftKey: false },
    activeScopes: ['global'],
    overrides,
    isMac: false,
    focusInEditableText: false,
    guardContext: NO_GUARD_CONTEXT,
  });
}

// Lo que hace «Quitársela y usarla aquí»: la otra, sin combinación; esta, con la suya.
function unlinkAndUse(actions: ReturnType<typeof setup>['actions']): void {
  actions.setKeybindingOverride(OTHER_ACTION, null);
  actions.setKeybindingOverride(NEW_ACTION, KEYS);
}

describe('setKeybindingOverride / resetKeybinding', () => {
  it('setKeybindingOverride_otraConSuCombinacionDeSerie_quedaSinCombinacionYSoloDisparaLaNueva', () => {
    const { actions, overrides } = setup();

    unlinkAndUse(actions);

    expect(keysOf(OTHER_ACTION, overrides())).toBeNull();
    expect(keysOf(NEW_ACTION, overrides())).toBe(KEYS);
    expect(actionForCtrlN(overrides())).toBe(NEW_ACTION);
  });

  it('setKeybindingOverride_otraConOverride_quedaSinCombinacion', () => {
    const { actions, overrides } = setup([{ actionId: OTHER_ACTION, keys: 'CmdOrCtrl+Shift+K' }]);
    actions.setKeybindingOverride(NEW_ACTION, 'CmdOrCtrl+Shift+K');
    actions.setKeybindingOverride(OTHER_ACTION, null);

    expect(keysOf(OTHER_ACTION, overrides())).toBeNull();
    expect(overrides()).toEqual([
      { actionId: NEW_ACTION, keys: 'CmdOrCtrl+Shift+K' },
      { actionId: OTHER_ACTION, keys: null },
    ]);
  });

  it('setKeybindingOverride_null_guardaSinCombinacionYPersiste', () => {
    const { actions, overrides, persistSettings } = setup();

    actions.setKeybindingOverride(OTHER_ACTION, null);

    expect(overrides()).toEqual([{ actionId: OTHER_ACTION, keys: null }]);
    expect(persistSettings).toHaveBeenCalledTimes(1);
  });

  it('resetKeybinding_accionSinCombinacion_vuelveALaDeSerie', () => {
    const { actions, overrides, persistSettings } = setup([{ actionId: OTHER_ACTION, keys: null }]);

    actions.resetKeybinding(OTHER_ACTION);

    expect(overrides()).toEqual([]);
    expect(keysOf(OTHER_ACTION, overrides())).toBe(KEYS);
    expect(persistSettings).toHaveBeenCalledTimes(1);
  });

  it('resetKeybinding_accionSinOverride_noCambiaNada', () => {
    const { actions, overrides } = setup([{ actionId: NEW_ACTION, keys: KEYS }]);

    actions.resetKeybinding(OTHER_ACTION);

    expect(overrides()).toEqual([{ actionId: NEW_ACTION, keys: KEYS }]);
  });
});
