import { describe, expect, it } from 'vitest';
import { dropZoneOf, isBeforeHalf } from './dragGeometry';

const RECT = { top: 100, left: 200, width: 26, height: 28 };

describe('isBeforeHalf', () => {
  it('isBeforeHalf_verticalMitadDeArriba_true', () => {
    expect(isBeforeHalf(RECT, 999, 110, 'vertical')).toBe(true);
    expect(isBeforeHalf(RECT, 999, 120, 'vertical')).toBe(false);
  });

  it('isBeforeHalf_horizontalMitadDerecha_false', () => {
    expect(isBeforeHalf(RECT, 220, 0, 'horizontal')).toBe(false);
    expect(isBeforeHalf(RECT, 205, 0, 'horizontal')).toBe(true);
  });

  it('isBeforeHalf_justoEnElCentro_false', () => {
    expect(isBeforeHalf(RECT, 213, 114, 'vertical')).toBe(false);
    expect(isBeforeHalf(RECT, 213, 114, 'horizontal')).toBe(false);
  });
});

// Icono de 40 × 40 en (100, 100): los cuartos caen en 110 y 130.
const SQUARE = { top: 100, left: 100, width: 40, height: 40 };

describe('dropZoneOf', () => {
  it('dropZoneOf_centro_merge', () => {
    expect(dropZoneOf(SQUARE, 120, 0, 'horizontal')).toBe('merge');
    expect(dropZoneOf(SQUARE, 110, 0, 'horizontal')).toBe('merge');
  });

  it('dropZoneOf_primerCuarto_before', () => {
    expect(dropZoneOf(SQUARE, 100, 0, 'horizontal')).toBe('before');
    expect(dropZoneOf(SQUARE, 109.9, 0, 'horizontal')).toBe('before');
  });

  it('dropZoneOf_ultimoCuarto_after', () => {
    expect(dropZoneOf(SQUARE, 130, 0, 'horizontal')).toBe('after');
    expect(dropZoneOf(SQUARE, 139, 0, 'horizontal')).toBe('after');
  });

  it('dropZoneOf_vertical_usaLaY', () => {
    expect(dropZoneOf(SQUARE, 0, 105, 'vertical')).toBe('before');
    expect(dropZoneOf(SQUARE, 0, 120, 'vertical')).toBe('merge');
    expect(dropZoneOf(SQUARE, 0, 135, 'vertical')).toBe('after');
  });

  it('dropZoneOf_rectDeAnchoCero_lanzaConElRect', () => {
    expect(() => dropZoneOf({ ...SQUARE, width: 0 }, 100, 0, 'horizontal')).toThrow('"width":0');
  });
});
