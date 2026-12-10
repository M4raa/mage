import { describe, expect, it } from 'vitest';
import { boundsToPersist, enterWelcomeMode, exitWelcomeMode, isInWelcomeMode, welcomeBounds, type Rect, type WelcomeModeWindow } from './welcomeWindowMode';

const WORK_AREA: Rect = { x: 0, y: 0, width: 1920, height: 1040 };

// Doble de una BrowserWindow con lo que el modo bienvenida lee y cambia.
function fakeWindow(initial: { bounds: Rect; maximized?: boolean; minimum?: [number, number] }): WelcomeModeWindow & { readonly state: Record<string, unknown> } {
  const state = { bounds: initial.bounds, maximized: initial.maximized ?? false, maximizable: true, minimum: initial.minimum ?? [900, 600], maximum: [0, 0] };
  return {
    state,
    getBounds: () => state.bounds,
    getNormalBounds: () => state.bounds,
    isMaximized: () => state.maximized,
    isMaximizable: () => state.maximizable,
    getMinimumSize: () => [...state.minimum],
    setMinimumSize: (width, height) => {
      state.minimum = [width, height];
    },
    getMaximumSize: () => [...state.maximum],
    setMaximumSize: (width, height) => {
      state.maximum = [width, height];
    },
    setBounds: (bounds) => {
      state.bounds = bounds;
    },
    setMaximizable: (maximizable) => {
      state.maximizable = maximizable;
    },
    maximize: () => {
      state.maximized = true;
    },
    unmaximize: () => {
      state.maximized = false;
    },
  };
}

describe('welcomeWindowMode', () => {
  it('welcomeBounds_conVentana_centraEnSuCentro', () => {
    const offscreen: Rect = { x: -1400, y: 0, width: 1200, height: 800 };

    expect(welcomeBounds(offscreen, WORK_AREA)).toEqual({ x: -1180, y: 160, width: 760, height: 480 });
  });

  it('welcomeBounds_sinVentana_centraEnElAreaDeTrabajo', () => {
    expect(welcomeBounds(null, WORK_AREA)).toEqual({ x: 580, y: 280, width: 760, height: 480 });
  });

  it('enterWelcomeMode_ventanaMaximizada_760x480FijaYSinMaximizar', () => {
    const window = fakeWindow({ bounds: { x: 100, y: 50, width: 1200, height: 800 }, maximized: true });

    enterWelcomeMode(window, { workArea: WORK_AREA, current: window.getBounds(), maximized: true });

    expect(window.state).toMatchObject({ bounds: { x: 320, y: 210, width: 760, height: 480 }, maximized: false, maximizable: false, minimum: [760, 480], maximum: [760, 480] });
    expect(isInWelcomeMode(window)).toBe(true);
  });

  it('exitWelcomeMode_restauraBoundsMaximizadaYMinimo', () => {
    const before: Rect = { x: 100, y: 50, width: 1200, height: 800 };
    const window = fakeWindow({ bounds: before, maximized: true });
    enterWelcomeMode(window, { workArea: WORK_AREA, current: before, maximized: true });

    exitWelcomeMode(window);

    expect(window.state).toEqual({ bounds: before, maximized: true, maximizable: true, minimum: [900, 600], maximum: [0, 0] });
    expect(isInWelcomeMode(window)).toBe(false);
  });

  it('exitWelcomeMode_fueraDelModo_noTocaNada', () => {
    const window = fakeWindow({ bounds: { x: 1, y: 2, width: 1000, height: 700 } });

    exitWelcomeMode(window);

    expect(window.state).toEqual({ bounds: { x: 1, y: 2, width: 1000, height: 700 }, maximized: false, maximizable: true, minimum: [900, 600], maximum: [0, 0] });
  });

  it('enterWelcomeMode_dosVeces_conservaElEstadoDeLaPrimera', () => {
    const before: Rect = { x: 100, y: 50, width: 1200, height: 800 };
    const window = fakeWindow({ bounds: before });
    enterWelcomeMode(window, { workArea: WORK_AREA, current: before, maximized: false });

    enterWelcomeMode(window, { workArea: WORK_AREA, current: window.getBounds(), maximized: false });
    exitWelcomeMode(window);

    expect(window.state['bounds']).toEqual(before);
  });

  it('boundsToPersist_enModoBienvenida_losPrevios', () => {
    const before: Rect = { x: 100, y: 50, width: 1200, height: 800 };
    const window = fakeWindow({ bounds: before });
    enterWelcomeMode(window, { workArea: WORK_AREA, current: null, maximized: true });

    expect(boundsToPersist(window)).toEqual({ bounds: before, maximized: true });
  });

  it('boundsToPersist_fueraDelModo_losDeLaVentana', () => {
    const window = fakeWindow({ bounds: { x: 3, y: 4, width: 1000, height: 700 }, maximized: true });

    expect(boundsToPersist(window)).toEqual({ bounds: { x: 3, y: 4, width: 1000, height: 700 }, maximized: true });
  });
});
