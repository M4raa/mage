import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { AGY_NATIVE_FIXTURE_ID, AGY_NATIVE_FIXTURE_USAGE, seedAgyNativeUsageIndex, seedProviderHistory } from './providerHistoryFixtures.mjs';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

describe('seedProviderHistory', () => {
  it('seedProviderHistory_codexRollout_mtimeIsNow', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mage-phf-'));
    const before = Date.now() - 1000;
    const fx = seedProviderHistory({ userDataDir: dir, repoRoot });
    try {
      const day = join(fx.codexHome, 'sessions', '2026', '10', '05');
      const files = readdirSync(day).filter((name) => name.endsWith('.jsonl'));
      expect(files).toHaveLength(1);
      expect(statSync(join(day, files[0])).mtimeMs).toBeGreaterThanOrEqual(before);
    } finally {
      fx.cleanup();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('seedAgyNativeUsageIndex', () => {
  it('seedAgyNativeUsageIndex_indiceConEntradas_anadeLaSuyaSinPisarlas', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mage-phf-'));
    const file = join(dir, 'conversation-index.json');
    try {
      writeFileSync(file, JSON.stringify({ version: 2, conversations: { otra: { accountId: 'x' } }, artifacts: { u: {} } }));

      seedAgyNativeUsageIndex(file);

      const index = JSON.parse(readFileSync(file, 'utf-8'));
      expect(index.conversations.otra).toEqual({ accountId: 'x' });
      expect(index.conversations[AGY_NATIVE_FIXTURE_ID]).toEqual({ provider: 'agy', providerUsage: AGY_NATIVE_FIXTURE_USAGE });
      expect(index.artifacts).toEqual({ u: {} });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
