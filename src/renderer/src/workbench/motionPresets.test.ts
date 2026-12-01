import { describe, expect, it } from 'vitest';
import type { Variants } from 'motion/react';
import * as presets from './motionPresets';

const ANIMATABLE = new Set(['opacity', 'x', 'y', 'scale', 'rotate', 'transition']);
// No animables, declarados por variante: `height` empuja lo de debajo; `pointerEvents` solo cambia al salir.
const EXTRA_KEYS: Record<string, string> = { DISCLOSURE_VARIANTS: 'height', PANEL_CONTENT_VARIANTS: 'pointerEvents' };

const exportedVariants = (): [string, Variants][] =>
  Object.entries(presets).filter(
    (e): e is [string, Variants] =>
      e[0].endsWith('_VARIANTS') && typeof e[1] === 'object',
  );

describe('motionPresets', () => {
  it('presets_exitShorterThanEnter', () => {
    for (const [name, v] of exportedVariants()) {
      const enter = (v.animate as { transition: { duration: number } }).transition.duration;
      const exit = (v.exit as { transition: { duration: number } }).transition.duration;
      expect(exit, name).toBeLessThan(enter);
      expect(exit, name).toBeCloseTo(enter * presets.EXIT_FACTOR, 6);
    }
  });

  it('presets_onlyOpacityAndTransform', () => {
    for (const [name, v] of exportedVariants()) {
      const extra = EXTRA_KEYS[name];
      const allowed = extra === undefined ? ANIMATABLE : new Set([...ANIMATABLE, extra]);
      for (const state of Object.values(v)) {
        for (const key of Object.keys(state as object)) expect(allowed.has(key), `${name}.${key}`).toBe(true);
      }
    }
  });
});

describe('menuVariantsFor', () => {
  const origin = (v: Variants, state: string): unknown => (v[state] as { transformOrigin?: string }).transformOrigin;

  it('menuVariantsFor_abajo_creceDesdeElBordeSuperior', () => {
    const v = presets.menuVariantsFor('down');
    for (const state of ['initial', 'animate', 'exit']) expect(origin(v, state), state).toBe('top');
  });

  it('menuVariantsFor_arriba_creceDesdeElBordeInferior', () => {
    const v = presets.menuVariantsFor('up');
    for (const state of ['initial', 'animate', 'exit']) expect(origin(v, state), state).toBe('bottom');
  });

  it('menuVariantsFor_crecimiento_scaleYDe092A1SinDesplazamiento', () => {
    const v = presets.menuVariantsFor('down');
    expect(v.initial).toMatchObject({ opacity: 0, scaleY: 0.92 });
    expect(v.animate).toMatchObject({ opacity: 1, scaleY: 1 });
    expect(Object.keys(v.initial as object)).not.toContain('y');
  });

  it('menuVariantsFor_salida_masRapidaQueLaEntradaPorExitFactor', () => {
    const v = presets.menuVariantsFor('up');
    const enter = (v.animate as { transition: { duration: number } }).transition.duration;
    const exit = (v.exit as { transition: { duration: number } }).transition.duration;
    expect(exit).toBeCloseTo(enter * presets.EXIT_FACTOR, 6);
  });

  it('menuVariantsFor_mismaDireccion_mismoObjeto', () => {
    expect(presets.menuVariantsFor('down')).toBe(presets.menuVariantsFor('down'));
  });
});

describe('menuDirectionFor', () => {
  it('menuDirectionFor_cabeDebajo_abajo', () => {
    expect(presets.menuDirectionFor(300, 300)).toBe('down');
  });

  it('menuDirectionFor_clampSubeElMenu_arriba', () => {
    expect(presets.menuDirectionFor(700, 540)).toBe('up');
  });

  it('menuDirectionFor_clampNoPuedeBajarlo_abajo', () => {
    expect(presets.menuDirectionFor(-5, 0)).toBe('down');
  });
});
