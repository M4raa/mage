import { describe, expect, it } from 'vitest';
import { fixtureCatalogRaw, fixtureContentsOf, fixtureSkillEntry } from '../catalog/copiedSkillFixture';
import { parseTestLibraryCatalog } from './testLibraryCatalog';

function seedJson(contents: Record<string, Record<string, string>>): string {
  return JSON.stringify({ catalog: fixtureCatalogRaw(), contents });
}

describe('parseTestLibraryCatalog', () => {
  it('parseTestLibraryCatalog_validSeed_returnsEntriesAndContents', () => {
    // Arrange
    const entry = fixtureSkillEntry();
    const contents = Object.fromEntries([...fixtureContentsOf(entry)].map(([relPath, bytes]) => [relPath, bytes.toString('utf8')]));
    // Act
    const seeded = parseTestLibraryCatalog(seedJson({ [entry.id]: contents }), 'seed.json');
    // Assert
    expect(seeded.entries.map((e) => e.id)).toEqual(['fixture-skill', 'fixture-plugin']);
    expect([...seeded.contentsOf(entry).keys()]).toEqual(['SKILL.md', 'LICENSE']);
  });

  it('parseTestLibraryCatalog_entryWithoutContents_throwsWithId', () => {
    // Arrange
    const seeded = parseTestLibraryCatalog(seedJson({}), 'seed.json');
    // Act / Assert
    expect(() => seeded.contentsOf(fixtureSkillEntry())).toThrow(/fixture-skill/);
  });

  it('parseTestLibraryCatalog_malformedSeed_throwsWithSource', () => {
    // Arrange / Act / Assert
    expect(() => parseTestLibraryCatalog(JSON.stringify({ catalog: {} }), 'seed.json')).toThrow(/seed\.json/);
  });
});
