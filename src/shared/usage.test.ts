import { describe, expect, it } from 'vitest';
import { formatMicroUsd, microUsdFractionDigits } from './usage';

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
  it('formatMicroUsd_sinDecimalesPedidos_losJustosConDosComoMinimo', () => {
    expect(formatMicroUsd(0, 'en-US')).toBe('$0.00');
    expect(formatMicroUsd(45_400, 'es-ES')).toBe('$0,0454');
    expect(formatMicroUsd(2_385, 'es-ES')).toBe('$0,002385');
  });

  it('formatMicroUsd_conDecimalesPedidos_losRellenaConCeros', () => {
    expect(formatMicroUsd(45_400, 'es-ES', 6)).toBe('$0,045400');
    expect(formatMicroUsd(0, 'en-US', 6)).toBe('$0.000000');
    expect(formatMicroUsd(1_500_000, 'en-US', 4)).toBe('$1.5000');
    expect(formatMicroUsd(123_456_789_012, 'en-US', 6)).toBe('$123456.789012');
  });

  it('formatMicroUsd_conMenosDecimalesDeLosQueNecesita_lanzaEnVezDeRedondear', () => {
    expect(() => formatMicroUsd(2_385, 'en-US', 4)).toThrow(/2385/);
  });

  it.each([1, 7, 2.5, Number.NaN])('formatMicroUsd_decimalesFueraDeRango_lanza_%s', (digits) => {
    expect(() => formatMicroUsd(0, 'en-US', digits)).toThrow(/decimales/);
  });
});
