import { describe, expect, it } from 'vitest';
import catalogJson from './catalog.json';
import { fixtureCatalogRaw, fixturePluginEntry } from './catalogFixture';
import { loadBundledCatalog, parseLibraryCatalog } from './libraryCatalog';

type RawCatalog = { version: number; entries: Record<string, any>[] };
const rawCopy = (): RawCatalog => structuredClone(catalogJson) as unknown as RawCatalog;

describe('parseLibraryCatalog', () => {
  it('parseLibraryCatalog_bundledCatalog_parsesTheThreeMcpEntries', () => {
    // Arrange / Act
    const entries = parseLibraryCatalog(catalogJson);
    // Assert
    expect(entries.map((e) => e.id)).toEqual(['context7', 'exa-mcp', 'firecrawl-mcp']);
    expect(entries.every((e) => e.package.kind === 'mcp')).toBe(true);
  });

  it('parseLibraryCatalog_pluginFixture_parses', () => {
    // Arrange / Act
    const entry = fixturePluginEntry();
    // Assert
    expect(entry).toMatchObject({ id: 'fixture-plugin', package: { kind: 'plugin' } });
  });

  it('parseLibraryCatalog_duplicatedId_throwsWithId', () => {
    // Arrange
    const raw = rawCopy();
    raw.entries[1]!.package.id = raw.entries[0]!.package.id;
    // Act / Assert
    expect(() => parseLibraryCatalog(raw)).toThrow(/id repetido context7/);
  });

  it('parseLibraryCatalog_licenseMismatch_throws', () => {
    // Arrange
    const raw = fixtureCatalogRaw();
    raw.entries[0]!.license.spdx = 'Apache-2.0';
    // Act / Assert
    expect(() => parseLibraryCatalog(raw)).toThrow(/no es la del paquete/);
  });

  it('parseLibraryCatalog_entryWithFiles_throws', () => {
    // Arrange
    const raw = rawCopy();
    const linked = raw.entries.find((e) => e.package.id === 'context7')!;
    linked.package.files = [{ relPath: 'x.md', sha256: '0'.repeat(64) }];
    // Act / Assert
    expect(() => parseLibraryCatalog(raw)).toThrow(/context7: una entrada del catálogo no lleva ficheros/);
  });

  // Lo que traían los catálogos que copiaban skills ya no entra: una skill necesita ficheros y el catálogo no los admite.
  it('parseLibraryCatalog_copiedSkill_throws', () => {
    // Arrange
    const raw = fixtureCatalogRaw();
    const entry = raw.entries[0]!;
    entry.package = { ...entry.package, kind: 'skill', files: [{ relPath: 'SKILL.md', sha256: '0'.repeat(64) }], native: undefined };
    // Act / Assert
    expect(() => parseLibraryCatalog(raw)).toThrow(/fixture-plugin: una entrada del catálogo no lleva ficheros/);
  });

  it('parseLibraryCatalog_impossibleRetrievedAt_throws', () => {
    // Arrange
    const raw = fixtureCatalogRaw();
    raw.entries[0]!.provenance.retrievedAt = '2026-02-30';
    // Act / Assert
    expect(() => parseLibraryCatalog(raw)).toThrow();
  });

  it('parseLibraryCatalog_httpProvenance_throws', () => {
    // Arrange
    const raw = fixtureCatalogRaw();
    raw.entries[0]!.provenance.repo = 'http://example.com';
    // Act / Assert
    expect(() => parseLibraryCatalog(raw)).toThrow();
  });

  it('parseLibraryCatalog_wrongVersion_throwsWithValue', () => {
    // Arrange
    const raw = rawCopy();
    raw.version = 2;
    // Act / Assert
    expect(() => parseLibraryCatalog(raw)).toThrow(/Catálogo de la biblioteca inválido/);
  });

  it('parseLibraryCatalog_null_throws', () => {
    // Arrange / Act / Assert
    expect(() => parseLibraryCatalog(null)).toThrow(/Catálogo de la biblioteca inválido/);
  });
});

describe('loadBundledCatalog', () => {
  it('loadBundledCatalog_everyEntry_hasPinnedVersionAndHttpsProvenance', () => {
    // Arrange / Act
    const entries = loadBundledCatalog();
    // Assert
    for (const entry of entries) {
      expect(entry.package.version).not.toMatch(/latest|\^|~|\*/);
      expect(entry.provenance.repo.startsWith('https://')).toBe(true);
    }
  });

  it('loadBundledCatalog_everyLicense_isMitWithHttpsUrl', () => {
    // Arrange / Act
    const entries = loadBundledCatalog();
    // Assert
    expect(entries.every((e) => e.license.spdx === 'MIT' && e.license.url.startsWith('https://'))).toBe(true);
  });

  it('loadBundledCatalog_mcpArgs_pinExactNpmVersion', () => {
    // Arrange
    const mcps = loadBundledCatalog().filter((e) => e.package.kind === 'mcp');
    // Act / Assert
    expect(mcps.length).toBeGreaterThan(0);
    for (const entry of mcps) {
      const native = entry.package.native;
      const last = native?.type === 'mcpStdio' ? native.args.at(-1) : undefined;
      expect(last?.endsWith(`@${entry.package.version}`)).toBe(true);
    }
  });
});
