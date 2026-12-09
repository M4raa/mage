import { describe, expect, it } from 'vitest';
import { isBeforeHalf } from './dragGeometry';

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
