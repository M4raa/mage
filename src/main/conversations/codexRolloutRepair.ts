import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isRecord } from '../engine/jsonRpc';
import { CODEX_WRITER_CLI_VERSION, CODEX_WRITER_ORIGINATOR, CODEX_WRITER_SOURCE } from './nativeWriters';

// La migración hacia Codex escribía en el `session_meta` el proveedor `openai` fijo; ahora escribe el de la cuenta destino
// (ver docs/arquitectura/conversaciones.md#invariantes-y-trampas), pero Codex reanuda con el del hilo y lo ya migrado a una
// cuenta por clave, o a una cuyo config.toml declara otro proveedor, no se reanuda. Esta reparación, al arrancar, reescribe
// ese campo en los rollouts que ESCRIBIÓ LA MIGRACIÓN (los reconoce su firma, no un campo suelto) y solo en las cuentas
// conocidas. Un rollout comprimido (`.zst`) no se toca: Mage no reescribe lo que Codex Desktop comprime.

const ROLLOUT_PREFIX = 'rollout-';
const ROLLOUT_EXT = '.jsonl';
const TMP_SUFFIX = '.mage-repair.tmp';
const NEWLINE = 0x0a;
// El `session_meta` de la migración mide centenares de bytes; el de Codex lleva las instrucciones base (miles). Una primera
// línea más larga que esto no es de la migración y ni se parsea.
const MAX_MIGRATED_META_BYTES = 8 * 1024;

export interface CodexRepairTarget {
  readonly sessionsDir: string;
  readonly provider: string;
}

export interface CodexRepairResult {
  readonly repaired: number;
  readonly failed: number;
}

export type CodexRepairLog = (message: string, data: Record<string, unknown>) => void;

export interface CodexRepairDeps {
  readonly rename: (from: string, to: string) => void;
  readonly stat: (path: string) => { readonly size: number; readonly mtimeMs: number };
}

// La primera línea de un rollout de la migración, ya parseada.
export interface MageMigratedMeta {
  readonly type: 'session_meta';
  readonly payload: Record<string, unknown> & { model_provider: string };
}

const REAL_DEPS: CodexRepairDeps = { rename: renameSync, stat: statSync };

// ¿Es esta primera línea (ya parseada) el `session_meta` que escribe la migración de Mage? Su originador, su origen y su
// versión son los del escritor, y no lleva las instrucciones base que Codex escribe siempre.
export function isMageMigratedMeta(first: unknown): first is MageMigratedMeta {
  if (!isRecord(first) || first.type !== 'session_meta' || !isRecord(first.payload)) return false;
  const meta = first.payload;
  return meta.originator === CODEX_WRITER_ORIGINATOR && meta.source === CODEX_WRITER_SOURCE && meta.cli_version === CODEX_WRITER_CLI_VERSION
    && typeof meta.model_provider === 'string' && !('base_instructions' in meta);
}

// Pone en cada rollout de la migración el proveedor de su cuenta. Idempotente (no toca lo que ya lo lleva); un rollout que
// falla se avisa con su ruta y se sigue, y entre uno y otro se cede el turno al bucle de eventos.
export async function repairMigratedCodexRollouts(targets: readonly CodexRepairTarget[], logFailure: CodexRepairLog, deps: CodexRepairDeps = REAL_DEPS): Promise<CodexRepairResult> {
  let repaired = 0;
  let failed = 0;
  for (const { sessionsDir, provider } of targets) {
    for (const path of rolloutFilesIn(sessionsDir, logFailure)) {
      try {
        if (repairOne(path, provider, deps)) repaired += 1;
      } catch (err) {
        failed += 1;
        logFailure('No se pudo revisar el proveedor de un rollout de Codex migrado', { path, error: err instanceof Error ? err.message : String(err) });
      }
      await new Promise((done) => setImmediate(done));
    }
  }
  return { repaired, failed };
}

// Los `rollout-*.jsonl` (sin comprimir) de `sessions/AAAA/MM/DD`. De paso borra la copia temporal que dejó una pasada que
// murió a medias.
function rolloutFilesIn(dir: string, logFailure: CodexRepairLog): string[] {
  if (!existsSync(dir)) return [];
  try {
    return readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return rolloutFilesIn(path, logFailure);
      if (entry.name.endsWith(TMP_SUFFIX)) { rmSync(path, { force: true }); return []; }
      return entry.name.startsWith(ROLLOUT_PREFIX) && entry.name.endsWith(ROLLOUT_EXT) ? [path] : [];
    });
  } catch (err) {
    logFailure('No se pudo listar una carpeta de rollouts de Codex', { path: dir, error: err instanceof Error ? err.message : String(err) });
    return [];
  }
}

// La primera línea del rollout si cabe en `MAX_MIGRATED_META_BYTES` (si no, es de Codex), o null.
function readShortFirstLine(path: string): string | null {
  const fd = openSync(path, 'r');
  try {
    const head = Buffer.alloc(MAX_MIGRATED_META_BYTES);
    const read = readSync(fd, head, 0, head.length, 0);
    const end = head.subarray(0, read).indexOf(NEWLINE);
    return end < 0 ? null : head.toString('utf8', 0, end);
  } finally {
    closeSync(fd);
  }
}

function repairOne(path: string, provider: string, deps: CodexRepairDeps): boolean {
  const line = readShortFirstLine(path);
  if (line === null) return false;
  const first: unknown = JSON.parse(line);
  if (!isMageMigratedMeta(first) || first.payload.model_provider === provider) return false;
  replaceProvider(path, first, provider, deps);
  return true;
}

// Reescribe la primera línea en una copia y la renombra sobre el original. Si el rollout cambió mientras tanto (una sesión
// de Codex abierta lo estaba ampliando) no lo sustituye: se pierde una pasada, nunca líneas.
function replaceProvider(path: string, first: MageMigratedMeta, provider: string, deps: CodexRepairDeps): void {
  const before = deps.stat(path);
  const bytes = readFileSync(path);
  const rest = bytes.subarray(bytes.indexOf(NEWLINE));
  const tmp = `${path}${TMP_SUFFIX}`;
  first.payload.model_provider = provider;
  try {
    writeFileSync(tmp, Buffer.concat([Buffer.from(JSON.stringify(first)), rest]));
    const after = deps.stat(path);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) throw new Error('El rollout cambió mientras se reparaba; se reintenta en el próximo arranque');
    deps.rename(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}
