import { describe, expect, it } from 'vitest';
import { confirmKeyAction, parseBoundedInteger } from './settingsKitModel';

const LIMITS = { min: 4_000, max: 120_000 } as const;

describe('parseBoundedInteger', () => {
  it('parseBoundedInteger_insideLimits_returnsValue', () => {
    expect(parseBoundedInteger('24000', LIMITS)).toBe(24_000);
    expect(parseBoundedInteger('  8000 ', LIMITS)).toBe(8_000);
    expect(parseBoundedInteger('4000', LIMITS)).toBe(4_000);
    expect(parseBoundedInteger('120000', LIMITS)).toBe(120_000);
  });

  it('parseBoundedInteger_belowMin_returnsMin', () => {
    expect(parseBoundedInteger('10', LIMITS)).toBe(4_000);
    expect(parseBoundedInteger('-5', LIMITS)).toBe(4_000);
    expect(parseBoundedInteger('-5', { min: 0, max: 1_440 })).toBe(0);
  });

  it('parseBoundedInteger_aboveMax_returnsMax', () => {
    expect(parseBoundedInteger('999999', LIMITS)).toBe(120_000);
    expect(parseBoundedInteger('9'.repeat(400), LIMITS)).toBe(120_000);
  });

  it('parseBoundedInteger_emptyOrNonNumeric_returnsNull', () => {
    expect(parseBoundedInteger('', LIMITS)).toBeNull();
    expect(parseBoundedInteger('   ', LIMITS)).toBeNull();
    expect(parseBoundedInteger('abc', LIMITS)).toBeNull();
    expect(parseBoundedInteger('12a', LIMITS)).toBeNull();
    expect(parseBoundedInteger('1e3', LIMITS)).toBeNull();
  });

  it('parseBoundedInteger_decimal_returnsNull', () => {
    // Los ajustes son enteros: un decimal no se redondea a escondidas, se rechaza.
    expect(parseBoundedInteger('12.5', LIMITS)).toBeNull();
    expect(parseBoundedInteger('12,5', LIMITS)).toBeNull();
  });

  it('parseBoundedInteger_inverseLimits_throwsWithValues', () => {
    expect(() => parseBoundedInteger('5', { min: 10, max: 1 })).toThrow('min=10');
  });
});

describe('confirmKeyAction', () => {
  it('confirmKeyAction_escape_cancelsOnlyTheConfirmation', () => {
    // «cancel» = la confirmación se cierra y la tecla NO sube al diálogo (que cerraría Ajustes).
    expect(confirmKeyAction('Escape')).toBe('cancel');
  });

  it('confirmKeyAction_otherKeys_leaveTheEventAlone', () => {
    expect(confirmKeyAction('Enter')).toBeNull();
    expect(confirmKeyAction('Tab')).toBeNull();
    expect(confirmKeyAction('')).toBeNull();
    expect(confirmKeyAction('escape')).toBeNull();
  });
});
