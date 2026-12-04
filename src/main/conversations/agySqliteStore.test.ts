import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgySqliteStore, writeAgyConversationDb } from './agySqliteStore';

// Base de resúmenes sintética con la forma medida en agy (`conversation_summaries`: `conversation_id`, `title`…).
describe('createAgySqliteStore.readSummaryTitles', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function tempDb(statements: readonly string[]): string {
    const dir = mkdtempSync(join(tmpdir(), 'mage-agy-summaries-'));
    dirs.push(dir);
    const path = join(dir, 'conversation_summaries.db');
    const db = new DatabaseSync(path);
    try {
      for (const statement of statements) db.exec(statement);
    } finally {
      db.close();
    }
    return path;
  }

  it('readSummaryTitles_filasConYSinTitulo_soloDevuelveLasNoVacias', () => {
    const path = tempDb([
      'CREATE TABLE conversation_summaries (conversation_id TEXT PRIMARY KEY, title TEXT, preview TEXT)',
      "INSERT INTO conversation_summaries VALUES ('a-1', 'Con título', 'p'), ('b-2', NULL, 'p'), ('c-3', '   ', 'p'), ('d-4', '', 'p')",
    ]);

    const titles = createAgySqliteStore().readSummaryTitles(path);

    expect([...titles.entries()]).toEqual([['a-1', 'Con título']]);
  });

  it('readSummaryTitles_sinLaTabla_lanza', () => {
    const path = tempDb(['CREATE TABLE otra (x TEXT)']);

    expect(() => createAgySqliteStore().readSummaryTitles(path)).toThrow('conversation_summaries');
  });
});

describe('writeAgyConversationDb', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('writeAgyConversationDb_baseNueva_quedaMarcadaComoInicializada', () => {
    // Arrange
    const dir = mkdtempSync(join(tmpdir(), 'mage-agy-write-'));
    dirs.push(dir);
    const path = join(dir, 'conversations', 'c-1.db');
    const content = { steps: [], trajectoryId: 't-1', conversationId: 'c-1', metadataBlob: new Uint8Array() };

    // Act
    writeAgyConversationDb(path, content);

    // Assert: sin la versión de esquema que pone agy, agy 1.5.24 no la abre («trajectory db is not initialized»).
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 });
    } finally {
      db.close();
    }
  });
});
