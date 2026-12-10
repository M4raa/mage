import { describe, expect, it } from 'vitest';
import { fixtureCatalogRaw } from '../catalog/catalogFixture';
import { parseTestLibraryCatalog } from './testLibraryCatalog';

describe('parseTestLibraryCatalog', () => {
  it('parseTestLibraryCatalog_validSeed_returnsEntries', () => {
    // Arrange
    const json = JSON.stringify({ catalog: fixtureCatalogRaw() });
    // Act
    const entries = parseTestLibraryCatalog(json, 'seed.json');
    // Assert
    expect(entries.map((e) => e.id)).toEqual(['fixture-plugin']);
  });

  it('parseTestLibraryCatalog_malformedSeed_throwsWithSource', () => {
    // Arrange / Act / Assert
    expect(() => parseTestLibraryCatalog(JSON.stringify({ catalog: {} }), 'seed.json')).toThrow(/seed\.json/);
  });
});
