import { describe, expect, it, vi } from 'vitest';
import type { BrowserEntryState } from '@shared/browser';
import { browserPanelViewOf, hostIsCovered, indexStates, placesView, sameBounds, shouldRevealBrowser, toWindowBounds } from './browserPanelModel';

const stateOf = (sessionId: string, control: BrowserEntryState['control'] = 'idle'): BrowserEntryState => ({
  sessionId,
  url: 'http://localhost:3000/',
  title: '',
  canGoBack: false,
  canGoForward: false,
  zoomPercent: 100,
  loading: false,
  control,
  lastAction: null,
  poppedOut: false,
});

describe('browserPanelViewOf', () => {
  it('browserPanelViewOf_noSession_noSession', () => {
    expect(browserPanelViewOf(undefined, {})).toEqual({ kind: 'noSession' });
    expect(browserPanelViewOf('', {})).toEqual({ kind: 'noSession' });
  });

  it('browserPanelViewOf_withoutState_closed', () => {
    expect(browserPanelViewOf('A', {})).toEqual({ kind: 'closed', sessionId: 'A' });
  });

  it('browserPanelViewOf_withState_open', () => {
    const state = stateOf('A');

    expect(browserPanelViewOf('A', indexStates([state]))).toEqual({ kind: 'open', state });
  });
});

describe('toWindowBounds', () => {
  it('toWindowBounds_zoom125_scaledRounded', () => {
    expect(toWindowBounds({ left: 10.4, top: 20, width: 300, height: 200.2 }, 1.25)).toEqual({ x: 13, y: 25, width: 375, height: 250 });
  });

  it('toWindowBounds_negative_clampedZero', () => {
    expect(toWindowBounds({ left: -5, top: -1, width: 10, height: 10 }, 1)).toEqual({ x: 0, y: 0, width: 10, height: 10 });
  });

  it('toWindowBounds_invalidZoom_throws', () => {
    const rect = { left: 0, top: 0, width: 1, height: 1 };

    expect(() => toWindowBounds(rect, 0)).toThrow('0');
    expect(() => toWindowBounds(rect, Number.NaN)).toThrow('NaN');
  });
});

describe('sameBounds', () => {
  it('sameBounds_cases', () => {
    const rect = { x: 1, y: 2, width: 3, height: 4 };

    expect(sameBounds(null, null)).toBe(true);
    expect(sameBounds(null, rect)).toBe(false);
    expect(sameBounds(rect, { ...rect })).toBe(true);
    expect(sameBounds(rect, { ...rect, width: 5 })).toBe(false);
  });
});

describe('shouldRevealBrowser', () => {
  it('shouldRevealBrowser_agentStartsOnActive_true', () => {
    expect(shouldRevealBrowser({}, indexStates([stateOf('A', 'agent')]), 'A')).toBe(true);
    expect(shouldRevealBrowser(indexStates([stateOf('A', 'idle')]), indexStates([stateOf('A', 'agent')]), 'A')).toBe(true);
  });

  it('shouldRevealBrowser_alreadyAgent_false', () => {
    const states = indexStates([stateOf('A', 'agent')]);

    expect(shouldRevealBrowser(states, states, 'A')).toBe(false);
  });

  it('shouldRevealBrowser_otherSession_false', () => {
    expect(shouldRevealBrowser({}, indexStates([stateOf('B', 'agent')]), 'A')).toBe(false);
  });

  it('shouldRevealBrowser_noActive_false', () => {
    expect(shouldRevealBrowser({}, indexStates([stateOf('A', 'agent')]), undefined)).toBe(false);
  });

  it('shouldRevealBrowser_userControl_false', () => {
    expect(shouldRevealBrowser({}, indexStates([stateOf('A', 'user')]), 'A')).toBe(false);
  });
});

describe('hostIsCovered', () => {
  const RECT = { left: 0, top: 0, width: 200, height: 100 };
  const STEP = 48;
  // Esquina inferior derecha interior (margen de 2 px) y centro del RECT de las pruebas.
  const CORNER = { x: 198, y: 98 };
  const CENTER = { x: 100, y: 50 };

  it('hostIsCovered_nadaEncima_false', () => {
    const hitsHost = vi.fn(() => true);

    expect(hostIsCovered(RECT, STEP, hitsHost)).toBe(false);
  });

  it('hostIsCovered_unPuntoFuera_true', () => {
    const hitsHost = (x: number, y: number): boolean => !(x === CENTER.x && y === CENTER.y);

    expect(hostIsCovered(RECT, STEP, hitsHost)).toBe(true);
  });

  it('hostIsCovered_esquinaTapada_true', () => {
    const hitsHost = (x: number, y: number): boolean => !(x === CORNER.x && y === CORNER.y);

    expect(hostIsCovered(RECT, STEP, hitsHost)).toBe(true);
  });

  it('hostIsCovered_rectVacio_false', () => {
    const hitsHost = vi.fn(() => false);

    expect(hostIsCovered({ ...RECT, width: 0 }, STEP, hitsHost)).toBe(false);
    expect(hostIsCovered({ ...RECT, height: -1 }, STEP, hitsHost)).toBe(false);
    expect(hitsHost).not.toHaveBeenCalled();
  });

  it('hostIsCovered_rejilla_pruebaCadaPaso', () => {
    const calls: Array<[number, number]> = [];
    const hitsHost = (x: number, y: number): boolean => {
      calls.push([x, y]);
      return true;
    };

    hostIsCovered(RECT, STEP, hitsHost);

    const xs = new Set(calls.map(([x]) => x));
    const ys = new Set(calls.map(([, y]) => y));
    expect([...xs].sort((a, b) => a - b)).toEqual([2, 50, 98, 100, 146, 194, 198]);
    expect([...ys].sort((a, b) => a - b)).toEqual([2, 50, 98]);
    expect(calls).toHaveLength(19);
  });

  it('hostIsCovered_rectMenorQueElMargen_pruebaElCentro', () => {
    const calls: Array<[number, number]> = [];

    hostIsCovered({ left: 10, top: 20, width: 2, height: 2 }, STEP, (x, y) => {
      calls.push([x, y]);
      return true;
    });

    expect(calls).toContainEqual([11, 21]);
  });

  it('hostIsCovered_pasoInvalido_lanzaConElValor', () => {
    expect(() => hostIsCovered(RECT, 0, () => true)).toThrow('0');
  });
});

describe('placesView', () => {
  it('placesView_sinNavegador_false', () => {
    expect(placesView(null, 'panel')).toBe(false);
    expect(placesView(null, 'window')).toBe(false);
  });

  it('placesView_visor_siempreQueHayaNavegador', () => {
    expect(placesView(stateOf('A'), 'viewer')).toBe(true);
    expect(placesView(null, 'viewer')).toBe(false);
  });

  it('placesView_dentro_soloElPanel', () => {
    expect(placesView(stateOf('A'), 'panel')).toBe(true);
    expect(placesView(stateOf('A'), 'window')).toBe(false);
  });

  it('placesView_fuera_soloLaVentanaPropia', () => {
    const out = { ...stateOf('A'), poppedOut: true };

    expect(placesView(out, 'panel')).toBe(false);
    expect(placesView(out, 'window')).toBe(true);
  });
});
