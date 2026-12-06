import { describe, expect, it } from 'vitest';
import { formatMicroUsd, formatMicroUsdRounded, microUsdFractionDigits } from './usage';

describe('formatMicroUsdRounded', () => {
  it.each([
    [0, '$0,00'],
    [1, '< $0,01'],
    [4_000, '< $0,01'],
    [5_000, '< $0,01'],
    [9_999, '< $0,01'],
    [10_000, '$0,01'],
    [14_999, '$0,01'],
    [15_000, '$0,02'],
    [45_400, '$0,05'],
    [999_995, '$1,00'],
    [412_300_000, '$412,30'],
    [123_456_789_012, '$123456,79'],
    [Number.MAX_SAFE_INTEGER, '$9007199254,74'],
  ])('formatMicroUsdRounded_%i_%s', (amount, text) => {
    expect(formatMicroUsdRounded(amount, 'es-ES')).toBe(text);
  });

  it('formatMicroUsdRounded_localeEnUs_puntoDecimal', () => {
    expect(formatMicroUsdRounded(412_300_000, 'en-US')).toBe('$412.30');
    expect(formatMicroUsdRounded(4_000, 'en-US')).toBe('< $0.01');
  });

  it('formatMicroUsdRounded_sumaDeImportesPequenos_sePuedeSumarAntesDeFormatear', () => {
    const parts = [4_000, 4_000, 4_000];
    expect(parts.map((part) => formatMicroUsdRounded(part, 'es-ES'))).toEqual(['< $0,01', '< $0,01', '< $0,01']);
    expect(formatMicroUsdRounded(parts.reduce((sum, part) => sum + part, 0), 'es-ES')).toBe('$0,01');
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('formatMicroUsdRounded_importeInvalido_lanza_%s', (amount) => {
    expect(() => formatMicroUsdRounded(amount, 'es-ES')).toThrow(/microUSD/);
  });
});

describe('microUsdFractionDigits', () => {
  it.each([
    [0, 2],
    [1_000_000, 2],
    [450_000, 2],
    [1_500_000, 2],
    [45_400, 4],
    [1_234_500, 4],
    [2_385, 6],
    [47_785, 6],
    [19, 6],
    [123_456_789_012, 6],
  ])('microUsdFractionDigits_%i_%i', (amount, digits) => {
    expect(microUsdFractionDigits(amount)).toBe(digits);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('microUsdFractionDigits_importeInvalido_lanza_%s', (amount) => {
    expect(() => microUsdFractionDigits(amount)).toThrow(/microUSD/);
  });
});

describe('formatMicroUsd', () => {
  it('formatMicroUsd_importeExacto_losDecimalesJustosConDosComoMinimo', () => {
    expect(formatMicroUsd(0, 'en-US')).toBe('$0.00');
    expect(formatMicroUsd(412_300_000, 'es-ES')).toBe('$412,30');
    expect(formatMicroUsd(45_400, 'es-ES')).toBe('$0,0454');
    expect(formatMicroUsd(2_385, 'es-ES')).toBe('$0,002385');
    expect(formatMicroUsd(123_456_789_012, 'en-US')).toBe('$123456.789012');
  });
});
