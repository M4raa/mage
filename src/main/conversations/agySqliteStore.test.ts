import { mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { createAgySqliteStore, repairUnmarkedMageAgyDbs, writeAgyConversationDb } from './agySqliteStore';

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

describe('repairUnmarkedMageAgyDbs', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function conversationsDir(): string {
    const dir = mkdtempSync(join(tmpdir(), 'mage-agy-repair-'));
    dirs.push(dir);
    return dir;
  }

  // Una base como la escribe la migración de Mage, con la versión de esquema que se pida y sentencias extra detrás.
  function mageDb(dir: string, id: string, userVersion: number, extra: readonly string[] = []): string {
    const path = join(dir, `${id}.db`);
    writeAgyConversationDb(path, { steps: [], trajectoryId: `t-${id}`, conversationId: id, metadataBlob: new Uint8Array() });
    const db = new DatabaseSync(path);
    try {
      db.exec(`PRAGMA user_version = ${userVersion}`);
      for (const statement of extra) db.exec(statement);
    } finally {
      db.close();
    }
    return path;
  }

  function userVersionOf(path: string): unknown {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    } finally {
      db.close();
    }
  }

  it('repairUnmarkedMageAgyDbs_escritaPorMageSinMarca_laMarcaComoInicializada', async () => {
    const dir = conversationsDir();
    const path = mageDb(dir, 'c-1', 0);

    const result = await repairUnmarkedMageAgyDbs([dir], () => undefined);

    expect(result).toEqual({ repaired: 1, failed: 0 });
    expect(userVersionOf(path)).toBe(1);
  });

  it('repairUnmarkedMageAgyDbs_yaMarcada_noLaToca', async () => {
    const dir = conversationsDir();
    const path = mageDb(dir, 'c-1', 1);
    const before = statSync(path).mtimeMs;

    const result = await repairUnmarkedMageAgyDbs([dir], () => undefined);

    expect(result).toEqual({ repaired: 0, failed: 0 });
    expect(userVersionOf(path)).toBe(1);
    expect(statSync(path).mtimeMs).toBe(before);
  });

  it('repairUnmarkedMageAgyDbs_deAgyConOtraForma_noLaToca', async () => {
    // Arrange: sin marca, pero una con una tabla que Mage no escribe y otra con la trayectoria de otro origen.
    const dir = conversationsDir();
    const otherTable = mageDb(dir, 'c-1', 0, ['CREATE TABLE `extra` (`idx` integer)']);
    const otherSource = mageDb(dir, 'c-2', 0, ['UPDATE `trajectory_meta` SET `source` = 1']);

    // Act
    const result = await repairUnmarkedMageAgyDbs([dir], () => undefined);

    // Assert
    expect(result).toEqual({ repaired: 0, failed: 0 });
    expect([userVersionOf(otherTable), userVersionOf(otherSource)]).toEqual([0, 0]);
  });

  it('repairUnmarkedMageAgyDbs_unaIlegible_loAvisaYSigueConLasDemas', async () => {
    const dir = conversationsDir();
    writeFileSync(join(dir, 'a-rota.db'), 'esto no es una base SQLite, aunque lo diga el nombre');
    const good = mageDb(dir, 'b-buena', 0);
    const logged: string[] = [];

    const result = await repairUnmarkedMageAgyDbs([dir], (_message, data) => logged.push(String(data.dbPath)));

    expect(result).toEqual({ repaired: 1, failed: 1 });
    expect(logged).toEqual([join(dir, 'a-rota.db')]);
    expect(userVersionOf(good)).toBe(1);
  });

  it('repairUnmarkedMageAgyDbs_carpetaInexistenteOVacia_noHaceNada', async () => {
    const result = await repairUnmarkedMageAgyDbs([join(conversationsDir(), 'no-existe'), conversationsDir()], () => undefined);

    expect(result).toEqual({ repaired: 0, failed: 0 });
  });
});
