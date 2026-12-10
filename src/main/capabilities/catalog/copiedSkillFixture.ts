// Entradas de catálogo inventadas para los tests: una skill de distribución «copiada» (instalador de ficheros propios)
// y un plugin enlazado con marketplace propio. El catálogo incluido en la app solo trae MCP enlazados.
import { sha256Hex } from '../ownedFilesInstaller';
import { loadBundledCatalog, parseLibraryCatalog, type LibraryCatalogEntry } from './libraryCatalog';

export const FIXTURE_SKILL_ID = 'fixture-skill';
export const FIXTURE_PLUGIN_ID = 'fixture-plugin';
export const FIXTURE_MARKETPLACE_SOURCE = 'https://example.com/fixture-market.git';
const FIXTURE_FILES: Readonly<Record<string, string>> = {
  'SKILL.md': '---\nname: fixture-skill\ndescription: Skill de prueba\n---\nCuerpo de prueba\n',
  LICENSE: 'MIT License\n\nTexto de prueba\n',
};
const FIXTURE_COMMIT = '0123456789abcdef0123456789abcdef01234567';

export function fixtureCatalogRaw(): { version: number; entries: Record<string, any>[] } {
  const files = Object.entries(FIXTURE_FILES).map(([relPath, text]) => ({ relPath, sha256: sha256Hex(Buffer.from(text, 'utf8')) }));
  return {
    version: 1,
    entries: [
      {
        title: 'fixture-skill',
        summary: 'Skill de prueba',
        publisher: 'Prueba',
        provenance: {
          repo: 'https://example.com/fixture',
          ref: 'v1.0.0',
          commit: FIXTURE_COMMIT,
          path: 'skills/fixture-skill',
          retrievedAt: '2026-01-01',
        },
        license: { spdx: 'MIT', url: 'https://example.com/fixture/LICENSE' },
        distribution: 'copied',
        platforms: ['win32', 'darwin', 'linux'],
        scopes: ['user', 'project'],
        runsCode: false,
        components: [{ engine: 'both', kind: 'skill', count: 1 }],
        contentPrefix: 'skills/fixture-skill/',
        package: {
          id: FIXTURE_SKILL_ID,
          version: '1.0.0',
          source: { url: 'https://example.com/fixture/tree/skills/fixture-skill', sha256: files[0]!.sha256 },
          license: 'MIT',
          kind: 'skill',
          engines: ['claude', 'codex'],
          files,
          requires: {},
        },
      },
      {
        title: 'fixture-plugin',
        summary: 'Plugin de prueba',
        publisher: 'Prueba',
        provenance: { repo: 'https://example.com/fixture', ref: 'v1.0.0', retrievedAt: '2026-01-01' },
        license: { spdx: 'MIT', url: 'https://example.com/fixture/LICENSE' },
        distribution: 'linked',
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

export function fixtureSkillEntry(): LibraryCatalogEntry {
  return parseLibraryCatalog(fixtureCatalogRaw())[0]!;
}

export function fixturePluginEntry(): LibraryCatalogEntry {
  return parseLibraryCatalog(fixtureCatalogRaw())[1]!;
}

// El catálogo real más las entradas de prueba.
export function catalogWithFixtures(): readonly LibraryCatalogEntry[] {
  return [...parseLibraryCatalog(fixtureCatalogRaw()), ...loadBundledCatalog()];
}

export function fixtureContentsOf(entry: LibraryCatalogEntry): ReadonlyMap<string, Buffer> {
  if (entry.id !== FIXTURE_SKILL_ID) throw new Error(`Sin contenido de prueba para ${entry.id}`);
  return new Map(Object.entries(FIXTURE_FILES).map(([relPath, text]) => [relPath, Buffer.from(text, 'utf8')]));
}
