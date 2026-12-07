import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_APP_SETTINGS, type ProviderFilter } from '@shared/settings';
import { createSettingsActions, type SettingsDeps } from './settingsActions';
import type { WorkbenchState } from './workbenchStore';

// setSettingsProviderFilter: valida el valor, lo guarda y lo persiste al momento (se recuerda entre arranques).

function setup() {
  let state = { settings: DEFAULT_APP_SETTINGS } as unknown as WorkbenchState;
  const persistSettingsNow = vi.fn();
  const deps = {
    mage: {},
    get: () => state,
    set: (fn: (s: WorkbenchState) => Partial<WorkbenchState>) => {
      state = { ...state, ...fn(state) };
    },
    persistSettings: vi.fn(),
    persistSettingsNow,
  } as unknown as SettingsDeps;
  return { actions: createSettingsActions(deps), persistSettingsNow, current: () => state.settings.settingsProviderFilter };
}

describe('setSettingsProviderFilter', () => {
  it('setSettingsProviderFilter_porDefecto_esTodos', () => {
    expect(setup().current()).toBe('all');
  });

  it.each(['claude', 'codex', 'agy', 'other', 'all'] as const)('setSettingsProviderFilter_%s_guardaYPersiste', (filter) => {
    const { actions, persistSettingsNow, current } = setup();

    actions.setSettingsProviderFilter(filter);

    expect(current()).toBe(filter);
    expect(persistSettingsNow).toHaveBeenCalledTimes(1);
  });

  it('setSettingsProviderFilter_valorDesconocido_lanzaConElValorYNoGuarda', () => {
    const { actions, persistSettingsNow, current } = setup();

    expect(() => actions.setSettingsProviderFilter('gemini' as ProviderFilter)).toThrow('"gemini"');
    expect(current()).toBe('all');
    expect(persistSettingsNow).not.toHaveBeenCalled();
  });
});
