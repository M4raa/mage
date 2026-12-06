import { describe, expect, it } from 'vitest';
import { defaultMigrationMode, LIGHT_DEFAULT_ABOVE_TOKENS } from './migrationMode';

describe('defaultMigrationMode', () => {
  it('defaultMigrationMode_limiteEsMedioMillon', () => {
    expect(LIGHT_DEFAULT_ABOVE_TOKENS).toBe(500_000);
  });

  it.each([
    [499_999, 'full'],
    [500_000, 'full'],
    [500_001, 'light'],
  ] as const)('defaultMigrationMode_%i_%s', (tokens, expected) => {
    expect(defaultMigrationMode(tokens)).toBe(expected);
  });

  it('defaultMigrationMode_costeDesconocido_completa', () => {
    expect(defaultMigrationMode(null)).toBe('full');
  });

  it('defaultMigrationMode_cero_completa', () => {
    expect(defaultMigrationMode(0)).toBe('full');
  });
});
