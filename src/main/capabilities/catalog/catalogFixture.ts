// Entrada de catálogo inventada para los tests: un plugin enlazado con marketplace propio. El catálogo incluido en la
// app solo trae MCP.
import { loadBundledCatalog, parseLibraryCatalog, type LibraryCatalogEntry } from './libraryCatalog';

export const FIXTURE_PLUGIN_ID = 'fixture-plugin';
export const FIXTURE_MARKETPLACE_SOURCE = 'https://example.com/fixture-market.git';

export function fixtureCatalogRaw(): { version: number; entries: Record<string, any>[] } {
  return {
    version: 1,
    entries: [
      {
        title: 'fixture-plugin',
        summary: 'Plugin de prueba',
        publisher: 'Prueba',
        provenance: { repo: 'https://example.com/fixture', ref: 'v1.0.0', retrievedAt: '2026-01-01' },
        license: { spdx: 'MIT', url: 'https://example.com/fixture/LICENSE' },
        platforms: ['win32', 'darwin', 'linux'],
        scopes: ['user', 'project'],
        runsCode: true,
        components: [
          { engine: 'claude', kind: 'skill', count: 3 },
          { engine: 'claude', kind: 'agent', count: 2 },
          { engine: 'claude', kind: 'command', count: 4 },
          { engine: 'claude', kind: 'hook', names: ['hooks/hooks.json'] },
          { engine: 'codex', kind: 'skill', count: 3 },
          { engine: 'codex', kind: 'mcp', names: ['chrome-devtools'] },
          { engine: 'codex', kind: 'hook', names: ['hooks/codex-hooks.json'] },
        ],
        package: {
          id: FIXTURE_PLUGIN_ID,
          version: '1.0.0',
          source: { url: 'https://example.com/fixture/tree/v1.0.0', sha256: '0'.repeat(64) },
          license: 'MIT',
          kind: 'plugin',
          engines: ['claude', 'codex'],
          files: [],
          requires: {},
          native: {
            type: 'plugin',
            name: FIXTURE_PLUGIN_ID,
            marketplace: { name: 'fixture-market', source: FIXTURE_MARKETPLACE_SOURCE, ref: 'v1.0.0' },
          },
        },
      },
    ],
  };
}

export function fixturePluginEntry(): LibraryCatalogEntry {
  return parseLibraryCatalog(fixtureCatalogRaw())[0]!;
}

// El catálogo real más la entrada de prueba.
export function catalogWithFixtures(): readonly LibraryCatalogEntry[] {
  return [...parseLibraryCatalog(fixtureCatalogRaw()), ...loadBundledCatalog()];
}
