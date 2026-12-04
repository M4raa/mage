import { existsSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { isDeepStrictEqual } from 'node:util';
import type { AgyStep, AgyStore } from './agyHistory';
import { AGY_DB_SCHEMA, type AgyDbContent } from './nativeWriters';

// Lectura real de las bases de agy: SQLite en SOLO LECTURA (agy puede tener la conversación abierta; nunca se
// escribe en ella). Cada consulta abre y cierra: el historial se sondea poco y no se retienen manejadores.

interface StepRow {
  readonly idx: number;
  readonly step_type: number;
  readonly step_payload: Uint8Array | null;
}

interface SummaryRow {
  readonly conversation_id: string;
  readonly title: string;
}

function toStep(row: StepRow): AgyStep {
  return { index: row.idx, stepType: row.step_type, payload: row.step_payload ?? new Uint8Array() };
}

function withDb<T>(dbPath: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return run(db);
  } finally {
    db.close();
  }
}

export function createAgySqliteStore(): AgyStore {
  return {
    exists: existsSync,
    listDir: (path) => readdirSync(path),
    stat: (path) => {
      const stat = statSync(path);
      return { mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
    },
    readSteps: (dbPath) => withDb(dbPath, (db) => (db.prepare('SELECT idx, step_type, step_payload FROM steps ORDER BY idx').all() as unknown as StepRow[]).map(toStep)),
    readFirstUserStep: (dbPath) =>
      withDb(dbPath, (db) => {
        const row = db.prepare('SELECT idx, step_type, step_payload FROM steps WHERE step_type = 14 ORDER BY idx LIMIT 1').get() as unknown as StepRow | undefined;
        return row === undefined ? null : toStep(row);
      }),
    readSummaryTitles: (dbPath) =>
      withDb(dbPath, (db) => {
        const rows = db.prepare('SELECT conversation_id, title FROM conversation_summaries WHERE title IS NOT NULL AND length(trim(title)) > 0').all() as unknown as SummaryRow[];
        return new Map(rows.map((row) => [row.conversation_id, row.title]));
      }),
  };
}

// agy 1.3.1 reanuda una base escrita así (medido con `spike/agy-resume-synth-spike.mjs --mode minimal`).
const AGY_TRAJECTORY_TYPE = 4;
const AGY_SOURCE = 17;
const AGY_STEP_DONE = 3;
// Versión de esquema con la que agy marca sus bases (todas las medidas, desde julio de 2026). agy 1.3.1 abría una base
// sin ella; agy 1.5.24 la rechaza al cargarla («trajectory db is not initialized», `spike/migration-order-spike.mjs`).
const AGY_SCHEMA_VERSION = 1;

export interface AgyRepairResult {
  readonly repaired: number;
  readonly failed: number;
}

export type AgyRepairLog = (message: string, data: Record<string, unknown>) => void;

// Marca con la versión de esquema las bases que la migración de Mage escribió sin ella (agy 1.5.24 no las abre). Solo una
// base sin marca y con la forma exacta que escribe Mage: su esquema y su única trayectoria con el tipo y el origen de
// Mage. Una base de agy, aunque estuviera sin marca, no se toca. Idempotente; una base que falla se avisa y se sigue, y
// entre una y otra se cede el turno al bucle de eventos.
export async function repairUnmarkedMageAgyDbs(conversationDirs: readonly string[], logFailure: AgyRepairLog): Promise<AgyRepairResult> {
  let repaired = 0;
  let failed = 0;
  for (const dbPath of conversationDirs.flatMap((dir) => agyDbFilesIn(dir, logFailure))) {
    try {
      if (markIfUnmarkedMageDb(dbPath)) repaired += 1;
    } catch (err) {
      failed += 1;
      logFailure('No se pudo revisar la versión de esquema de una conversación de agy', { dbPath, error: err instanceof Error ? err.message : String(err) });
    }
    await new Promise((done) => setImmediate(done));
  }
  return { repaired, failed };
}

function agyDbFilesIn(dir: string, logFailure: AgyRepairLog): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir).filter((name) => name.endsWith('.db')).sort().map((name) => join(dir, name));
  } catch (err) {
    logFailure('No se pudo listar una carpeta de conversaciones de agy', { dir, error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

function markIfUnmarkedMageDb(dbPath: string): boolean {
  if (!withDb(dbPath, isUnmarkedMageDb)) return false;
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`PRAGMA user_version = ${AGY_SCHEMA_VERSION}`);
    return true;
  } finally {
    db.close();
  }
}

function isUnmarkedMageDb(db: DatabaseSync): boolean {
  if ((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version !== 0) return false;
  const rows = db.prepare("SELECT sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all() as unknown as { sql: string | null }[];
  const schema = rows.map((row) => row.sql ?? '').sort();
  if (!isDeepStrictEqual(schema, [...AGY_DB_SCHEMA].sort())) return false;
  const meta = db.prepare('SELECT trajectory_type, source FROM trajectory_meta').all() as unknown as { trajectory_type: number; source: number }[];
  return meta.length === 1 && meta[0]!.trajectory_type === AGY_TRAJECTORY_TYPE && meta[0]!.source === AGY_SOURCE;
}

export function writeAgyConversationDb(dbPath: string, content: AgyDbContent): void {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec('BEGIN');
    for (const statement of AGY_DB_SCHEMA) db.exec(statement);
    db.exec(`PRAGMA user_version = ${AGY_SCHEMA_VERSION}`);
    db.prepare('INSERT INTO trajectory_meta (trajectory_id, cascade_id, trajectory_type, source) VALUES (?, ?, ?, ?)').run(content.trajectoryId, content.conversationId, AGY_TRAJECTORY_TYPE, AGY_SOURCE);
    db.prepare('INSERT INTO trajectory_metadata_blob (id, data) VALUES (?, ?)').run('main', content.metadataBlob);
    const insert = db.prepare('INSERT INTO steps (idx, step_type, status, has_subtrajectory, metadata, step_payload, step_format) VALUES (?, ?, ?, 0, ?, ?, 0)');
    for (const step of content.steps) insert.run(step.idx, step.stepType, AGY_STEP_DONE, step.metadata, step.payload);
    db.exec('COMMIT');
  } finally {
    db.close();
  }
}
