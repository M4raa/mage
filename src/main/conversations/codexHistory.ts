import { join } from 'node:path';
import type { ConversationSummary } from '@shared/conversations';
import { readCodexRolloutHead, TITLE_MAX_CHARS, type CodexRolloutHead } from '@shared/codexTranscript';
import type { LogFn } from '../debug/logBus';
import type { ConversationsDeps } from './conversationsService';
import { isCompressedRollout, rolloutSizeBytes } from './rolloutFile';

// Historial de una cuenta de Codex: los rollouts de `<CODEX_HOME>/sessions/AAAA/MM/DD/rollout-<fecha>-<id>.jsonl`
// (medido con codex-cli 0.160.0). Mismo patrón que `ConversationsService`: solo FS con DI, lectura tolerante
// por fichero y cache por ruta+mtime+tamaño, porque el historial se sondea cada pocos segundos.

const SESSIONS_DIR = 'sessions';
const ROLLOUT_PREFIX = 'rollout-';
// Nombre de un rollout: grupo 2 = hilo, grupo 3 = segmento (solo tras un `thread/revert`). Medida con
// codex-cli 0.164.0. El `.zst` opcional es el rollout que Codex Desktop comprime tras unos días sin escribirse: es el
// MISMO hilo que su `.jsonl`.
export const ROLLOUT_NAME = /^rollout-(\d{4}-\d\d-\d\dT[\d-]+)-([0-9a-f-]{36})(?:_([0-9a-f-]{36}))?\.jsonl(?:\.zst)?$/;
const SESSION_ID = /^[A-Za-z0-9-]+$/;
// El `session_meta` lleva las instrucciones base enteras (decenas de KB): hace falta más cabeza que en Claude
// para llegar al primer mensaje del usuario.
const HEAD_BYTES = 256 * 1024;
const MAX_CONVERSATIONS = 300;
// Cola que se lee para el instante de la última línea (H4, devolución 18). Si no cabe ninguna línea entera, se
// amplía ×4 hasta el tope; más allá, el mtime. Las líneas de Codex son casi siempre de pocos KB.
const TAIL_BYTES = 64 * 1024;
const MAX_TAIL_BYTES = 4 * 1024 * 1024;
const TAIL_GROWTH = 4;
// ISO 8601 completo, como lo escribe Codex («2026-10-26T12:43:35.654Z»): `Date.parse` sola acepta demasiado.
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
// Índice de nombres del CLI (`<CODEX_HOME>/session_index.jsonl`, medido): una línea por cambio con `id` y `thread_name`.
// Crece sin parar y lo reciente es lo que manda, así que solo se lee la cola.
const SESSION_INDEX_FILE = 'session_index.jsonl';
export const SESSION_INDEX_MAX_BYTES = 4 * 1024 * 1024;

export interface CodexThreadNames {
  readonly names: ReadonlyMap<string, string>;
  // Líneas no vacías que no son JSON o no tienen `id` y `thread_name` de texto.
  readonly badLines: number;
}

// Nombre de la línea del índice: null si no es JSON o no trae `id` y `thread_name` de tipo texto; '' si el nombre
// está en blanco (línea válida que no da nombre).
function threadNameOf(line: string): { readonly id: string; readonly name: string } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const { id, thread_name: name } = parsed as { id?: unknown; thread_name?: unknown };
  if (typeof id !== 'string' || typeof name !== 'string') return null;
  return { id, name: name.trim().slice(0, TITLE_MAX_CHARS) };
}

// Los nombres que el CLI guarda para sus hilos: por cada id gana la ÚLTIMA línea con nombre. Un nombre en blanco ni
// da nombre ni cuenta como ilegible; una línea rota se cuenta y se sigue.
export function codexThreadNames(text: string): CodexThreadNames {
  const names = new Map<string, string>();
  let badLines = 0;
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    const entry = threadNameOf(line);
    if (entry === null) badLines += 1;
    else if (entry.name.length > 0) names.set(entry.id, entry.name);
  }
  return { names, badLines };
}

// Los nombres leídos del índice, válidos mientras no cambien su mtime ni su tamaño.
interface CachedThreadNames {
  readonly mtimeMs: number;
  readonly sizeBytes: number;
  readonly names: ReadonlyMap<string, string>;
}

const NO_NAMES: ReadonlyMap<string, string> = new Map();

// Lo leído de un rollout, válido mientras no cambien su mtime ni su tamaño (el tamaño SÍ cambia al escribir).
interface CachedRollout {
  readonly mtimeMs: number;
  readonly sizeBytes: number;
  readonly head: CodexRolloutHead | null;
  readonly lastLineMs: number | null;
}

// Instante de una línea del rollout validado en la frontera, o null si la línea no es JSON (truncada a medio
// escribir) o su `timestamp` no es un ISO real. Que una línea no valga es un caso esperado: se mira la anterior.
export function rolloutLineTimestampMs(line: string): number | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  const timestamp = typeof parsed === 'object' && parsed !== null ? (parsed as { timestamp?: unknown }).timestamp : undefined;
  if (typeof timestamp !== 'string' || !ISO_TIMESTAMP.test(timestamp)) return null;
  const ms = Date.parse(timestamp);
  return Number.isFinite(ms) ? ms : null;
}

// La última línea con instante válido, recorriendo desde el final.
function lastTimestampMs(lines: readonly string[]): number | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    const ms = line.trim().length === 0 ? null : rolloutLineTimestampMs(line);
    if (ms !== null) return ms;
  }
  return null;
}

// Los ficheros de un hilo: el rollout original (no se modifica nunca) y un segmento por cada revert.
interface RolloutGroup {
  readonly original: string | null;
  readonly segments: readonly string[];
}

// La ruta sin el `.zst`: la de un hilo comprimido y la de su `.jsonl` coinciden.
const logicalPath = (path: string): string => (isCompressedRollout(path) ? path.slice(0, -'.zst'.length) : path);

type MutableGroups =Map<string, { original: string | null; segments: string[] }>;

export class CodexHistoryService {
  private readonly cache = new Map<string, CachedRollout>();
  private readonly indexCache = new Map<string, CachedThreadNames>();
  private readonly warnedNames = new Set<string>();

  constructor(
    private readonly deps: ConversationsDeps,
    private readonly log: LogFn,
    // Así una copia de «Guardar una copia antes» (U3) sale como «Copia de …».
    private readonly decorateTitle?: (threadId: string, title: string) => string,
  ) {}

  list(home: string): ConversationSummary[] {
    if (home.trim().length === 0) throw new Error(`CODEX_HOME vacio al listar conversaciones: ${JSON.stringify(home)}`);
    const summaries: ConversationSummary[] = [];
    const names = this.threadNames(home);
    for (const group of this.rolloutGroups(home).values()) {
      const summary = this.describeGroup(group, home, names);
      if (summary !== null) summaries.push(summary);
    }
    summaries.sort((a, b) => b.updatedAtMs - a.updatedAtMs);
    return summaries.slice(0, MAX_CONVERSATIONS);
  }

  // Los nombres del CLI, con caché por mtime+tamaño: el aviso de líneas ilegibles sale al leer una versión nueva del
  // fichero, así que una sola vez por versión. Un índice ilegible se avisa una vez y el historial sigue con los primeros mensajes.
  private threadNames(home: string): ReadonlyMap<string, string> {
    const path = join(home, SESSION_INDEX_FILE);
    if (!this.deps.exists(path)) return NO_NAMES;
    try {
      const stat = this.deps.statFile(path);
      const cached = this.indexCache.get(path);
      if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.sizeBytes) return cached.names;
      const { names, badLines } = codexThreadNames(this.readIndexTail(path, stat.sizeBytes));
      if (badLines > 0) this.log('warn', `${SESSION_INDEX_FILE} de Codex con ${badLines} líneas ilegibles`, { file: path });
      this.indexCache.set(path, { mtimeMs: stat.mtimeMs, sizeBytes: stat.sizeBytes, names });
      return names;
    } catch (error) {
      this.warnOnce(path, `${SESSION_INDEX_FILE} de Codex ilegible: los títulos salen del primer mensaje`, error);
      return NO_NAMES;
    }
  }

  // La cola del índice; si no cabe entero, su primera línea está cortada (y puede traer UTF-8 partido): no cuenta.
  private readIndexTail(path: string, sizeBytes: number): string {
    const text = this.deps.readSuffix(path, SESSION_INDEX_MAX_BYTES);
    if (sizeBytes <= SESSION_INDEX_MAX_BYTES) return text;
    const firstBreak = text.indexOf('\n');
    return firstBreak < 0 ? '' : text.slice(firstBreak + 1);
  }

  // Ruta del rollout original de una conversación, o null. El id se valida: nunca llega un segmento de ruta del renderer.
  findRollout(home: string, sessionId: string): string | null {
    this.assertSessionId(sessionId);
    return this.rolloutGroups(home).get(sessionId)?.original ?? null;
  }

  // true si el hilo tiene algún rollout (original o solo segmentos).
  hasThread(home: string, threadId: string): boolean {
    this.assertSessionId(threadId);
    return this.rolloutGroups(home).has(threadId);
  }

  // true si el hilo tiene algún segmento (hubo un `thread/revert`): su contenido vigente sale de `thread/turns/list`.
  hasSegments(home: string, threadId: string): boolean {
    this.assertSessionId(threadId);
    return (this.rolloutGroups(home).get(threadId)?.segments.length ?? 0) > 0;
  }

  // Modo de historial del hilo: el de la cabecera del original o, sin original, del primer segmento. null si no hay hilo.
  historyModeOf(home: string, threadId: string): 'legacy' | 'paginated' | null {
    this.assertSessionId(threadId);
    const first = this.threadFiles(home, threadId)[0];
    if (first === undefined) return null;
    return this.read(first, this.deps.statFile(first)).head?.historyMode ?? null;
  }

  // Los hilos hijos (p. ej. de `review/start`) cuyo `parent_thread_id` es `threadId`, por la cabecera de su primer fichero.
  childThreadsOf(home: string, threadId: string): readonly string[] {
    this.assertSessionId(threadId);
    const children: string[] = [];
    for (const [id, group] of this.rolloutGroups(home)) {
      const first = group.original ?? group.segments[0];
      if (id === threadId || first === undefined) continue;
      if (this.read(first, this.deps.statFile(first)).head?.parentThreadId === threadId) children.push(id);
    }
    return children;
  }

  // Los ficheros de un hilo: el original, si lo hay, y los segmentos.
  threadFiles(home: string, threadId: string): readonly string[] {
    this.assertSessionId(threadId);
    const group = this.rolloutGroups(home).get(threadId);
    if (group === undefined) return [];
    return group.original === null ? group.segments : [group.original, ...group.segments];
  }

  private assertSessionId(sessionId: string): void {
    if (!SESSION_ID.test(sessionId)) throw new Error(`sessionId de Codex no valido: ${JSON.stringify(sessionId)}`);
  }

  private rolloutGroups(home: string): Map<string, RolloutGroup> {
    const root = join(home, SESSIONS_DIR);
    const groups: MutableGroups = new Map();
    if (!this.deps.exists(root)) return groups;
    for (const year of this.dirs(root)) {
      for (const month of this.dirs(join(root, year))) {
        for (const day of this.dirs(join(root, year, month))) {
          const dir = join(root, year, month, day);
          for (const file of this.deps.listDir(dir)) this.addRollout(groups, dir, file);
        }
      }
    }
    for (const group of groups.values()) group.segments.sort();
    return groups;
  }

  private addRollout(groups: MutableGroups, dir: string, file: string): void {
    if (!file.startsWith(ROLLOUT_PREFIX) || !/\.jsonl(\.zst)?$/.test(file)) return;
    const match = ROLLOUT_NAME.exec(file);
    if (match === null) {
      this.warnUnmatchedName(file);
      return;
    }
    const threadId = match[2]!;
    let group = groups.get(threadId);
    if (group === undefined) {
      group = { original: null, segments: [] };
      groups.set(threadId, group);
    }
    const path = join(dir, file);
    if (match[3] === undefined) group.original = this.newerOf(group.original, path);
    else this.addSegment(group.segments, path);
  }

  // Un segmento que ya estaba (su `.jsonl` o su `.jsonl.zst`) se sustituye por el más reciente; si no, se añade.
  private addSegment(segments: string[], path: string): void {
    const at = segments.findIndex((existing) => logicalPath(existing) === logicalPath(path));
    if (at < 0) segments.push(path);
    else segments[at] = this.newerOf(segments[at]!, path);
  }

  // De dos ficheros del MISMO hilo (`.jsonl` y `.jsonl.zst`: Codex escribe en el `.jsonl` un hilo que ya estaba
  // comprimido), el de mtime más reciente; en empate, el `.jsonl`. Otro hilo o ninguno: el candidato.
  private newerOf(current: string | null, candidate: string): string {
    if (current === null || logicalPath(current) !== logicalPath(candidate)) return candidate;
    const diff = this.mtimeOf(candidate) - this.mtimeOf(current);
    if (diff !== 0) return diff > 0 ? candidate : current;
    return isCompressedRollout(candidate) ? current : candidate;
  }

  // Codex comprime y borra el `.jsonl`: entre el listado y este stat puede desaparecer, y entonces el otro gana.
  private mtimeOf(path: string): number {
    try {
      return this.deps.statFile(path).mtimeMs;
    } catch {
      return Number.NEGATIVE_INFINITY;
    }
  }

  // El historial se sondea cada pocos segundos: un nombre que no casa se avisa una sola vez.
  private warnUnmatchedName(file: string): void {
    this.warnOnce(file, 'Rollout de Codex con un nombre que no casa con la regla del historial: se ignora');
  }

  private warnOnce(key: string, message: string, error?: unknown): void {
    if (this.warnedNames.has(key)) return;
    this.warnedNames.add(key);
    this.log('warn', message, error === undefined ? { file: key } : { file: key, error: error instanceof Error ? error.message : String(error) });
  }

  private dirs(parent: string): string[] {
    return this.deps.listDir(parent).filter((name) => this.deps.isDirectory(join(parent, name)));
  }

  // null si un fichero desaparece, es ilegible o el hilo no tiene ningún mensaje real del usuario. El título es el
  // nombre que guarda el CLI y, sin él, el primer mensaje.
  private describeGroup(group: RolloutGroup, home: string, names: ReadonlyMap<string, string>): ConversationSummary | null {
    try {
      const paths = group.original === null ? group.segments : [group.original, ...group.segments];
      const first = paths[0];
      if (first === undefined) return null;
      const head = this.read(first, this.deps.statFile(first)).head;
      if (head === null || head.title.length === 0) return null;
      let updatedAtMs = 0;
      let sizeBytes = 0;
      for (const path of paths) {
        const stat = this.deps.statFile(path);
        // Codex no mueve el mtime al escribir (H4, medido): manda la última línea si es posterior.
        updatedAtMs = Math.max(updatedAtMs, stat.mtimeMs, this.read(path, stat).lastLineMs ?? stat.mtimeMs);
        sizeBytes += stat.sizeBytes;
      }
      const title = names.get(head.sessionId) ?? head.title;
      return {
        sessionId: head.sessionId,
        configDir: home,
        cwd: head.cwd,
        title: this.decorateTitle?.(head.sessionId, title) ?? title,
        updatedAtMs,
        sizeBytes,
        isScheduled: false,
        providerId: 'codex',
      };
    } catch {
      return null;
    }
  }

  private read(path: string, stat: { readonly mtimeMs: number; readonly sizeBytes: number }): CachedRollout {
    const cached = this.cache.get(path);
    if (cached !== undefined && cached.mtimeMs === stat.mtimeMs && cached.sizeBytes === stat.sizeBytes) return cached;
    const entry: CachedRollout = { mtimeMs: stat.mtimeMs, sizeBytes: stat.sizeBytes, ...this.readContent(path, stat.sizeBytes) };
    this.cache.set(path, entry);
    return entry;
  }

  // Cabeza y última línea. Un `.zst` que no se puede descomprimir (corrupto o por encima del tope) se queda sin cabeza,
  // como un rollout sin mensajes: no sale en la lista, se avisa UNA vez y, al quedar en la caché, no se reintenta en cada sondeo.
  private readContent(path: string, sizeBytes: number): Pick<CachedRollout, 'head' | 'lastLineMs'> {
    if (!isCompressedRollout(path)) return this.parseContent(path, sizeBytes);
    try {
      return this.parseContent(path, rolloutSizeBytes(path));
    } catch (error) {
      this.warnOnce(path, 'Rollout comprimido de Codex ilegible: se ignora', error);
      return { head: null, lastLineMs: null };
    }
  }

  // `sizeBytes` es el del CONTENIDO (descomprimido, si lo estaba): sobre él se acota la cola.
  private parseContent(path: string, sizeBytes: number): Pick<CachedRollout, 'head' | 'lastLineMs'> {
    const head = readCodexRolloutHead(this.deps.readPrefix(path, HEAD_BYTES).split(/\r?\n/));
    // También la de los segmentos sin título: su última línea cuenta para la fecha del hilo.
    return { head, lastLineMs: this.lastLineMs(path, sizeBytes) };
  }

  // Lectura ACOTADA de la cola: los últimos KB, ampliando solo si ninguna línea entera cabe. La primera línea de
  // una ventana que no empieza en el byte 0 está cortada (y puede traer UTF-8 partido): no cuenta.
  private lastLineMs(path: string, sizeBytes: number): number | null {
    let window = Math.min(TAIL_BYTES, sizeBytes);
    while (window > 0) {
      const lines = this.deps.readSuffix(path, window).split(/\r?\n/);
      const found = lastTimestampMs(window < sizeBytes ? lines.slice(1) : lines);
      if (found !== null || window >= sizeBytes || window >= MAX_TAIL_BYTES) return found;
      window = Math.min(window * TAIL_GROWTH, sizeBytes, MAX_TAIL_BYTES);
    }
    return null;
  }
}
