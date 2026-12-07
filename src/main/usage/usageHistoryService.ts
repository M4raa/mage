import type { DayDetail, DayKey, UsageHistory } from '@shared/usageHistory';
import type { OwnerKeyer } from '../accounts/accountOwnerKey';
import { parseCodexLines, type CodexParseState } from './codexUsage';
import { parseAgySteps } from './agyHistoryUsage';
import type { AgyStep } from '../conversations/agyHistory';
import { aggregateHistory, INITIAL_PARSE_STATE, localDayKey, localTimeOf, mergeDayMaps, parseUsageLines, recordWindowPeak, type FileUsage, type ParseState, type WindowPeaks } from './usageHistory';

// Servicio de «Cuentas y consumo»: consumo por días leyendo las transcripciones de Claude, los registros de Codex y
// las conversaciones de agy, y foto diaria de las ventanas de la suscripción. Medido en una máquina real: 615
// transcripciones y 850 MB solo del último mes, así que nada de releer: las transcripciones solo crecen por el final, y
// por fichero se guarda hasta qué byte se leyó y lo que sumaba. Al abrir la pantalla solo se lee lo nuevo; la primera
// pasada es la única cara. Se guarda todo lo que hay en disco (el periodo «Todo»): la caché solo tiene los días con
// actividad, y el periodo de 7 o 30 días lo recorta el renderer.

// Trozo de lectura: acota la memoria con transcripciones de cientos de MB.
const CHUNK_BYTES = 8 * 1024 * 1024;
const NEWLINE = 0x0a;

// Formato de los registros de una raíz: las transcripciones de Claude, los registros de Codex o las conversaciones de agy.
export type TranscriptFormat = 'claude' | 'codex' | 'agy';

export interface TranscriptRoot {
  readonly dir: string; // un `projects/` de Claude o un `sessions/` de Codex
  readonly ownerAccountId?: string; // cuenta de Codex o de agy: sus registros son de esa cuenta
  readonly format?: TranscriptFormat; // sin él, Claude
}

export interface TranscriptFile {
  readonly path: string;
  readonly sessionId: string;
  readonly sizeBytes: number;
  readonly mtimeMs: number;
}

export interface CachedFile {
  readonly offset: number;
  readonly mtimeMs?: number; // solo agy: la base no crece por el final y se compara por tamaño y fecha
  readonly sessionId: string;
  readonly ownerAccountId?: string;
  readonly state: ParseState & CodexParseState;
  readonly days: Readonly<Record<DayKey, DayDetail>>;
}

// Versión 4: las claves de dueño llevan la sal local (la 3 las guardaba como SHA-256 sin sal). Una caché anterior se
// reconstruye releyendo las transcripciones una vez; de las anteriores se conserva la foto de ventanas, que no se puede
// releer.
export const USAGE_HISTORY_CACHE_VERSION = 4;

export interface UsageHistoryCache {
  readonly version: typeof USAGE_HISTORY_CACHE_VERSION;
  // Identificador de la clave local con la que se hicieron las claves de dueño de `files`; con otra, se releen.
  readonly ownerKeyId?: string;
  readonly files: Readonly<Record<string, CachedFile>>;
  readonly windows: Readonly<Record<string, Readonly<Record<DayKey, WindowPeaks>>>>;
}

export const EMPTY_CACHE: UsageHistoryCache = { version: USAGE_HISTORY_CACHE_VERSION, files: {}, windows: {} };

export interface UsageHistoryDeps {
  readonly roots: () => readonly TranscriptRoot[];
  readonly listTranscripts: (root: string, format: TranscriptFormat) => Promise<readonly TranscriptFile[]>;
  // Pasos de una conversación de agy (SQLite en solo lectura).
  readonly readAgySteps: (path: string) => readonly AgyStep[];
  // Bytes [start, end) del fichero.
  readonly readRange: (path: string, start: number, end: number) => Promise<Buffer>;
  readonly loadCache: () => UsageHistoryCache;
  readonly saveCache: (cache: UsageHistoryCache) => void;
  readonly accountIds: () => readonly string[];
  readonly accountOf: (sessionId: string) => string | undefined;
  // Cuenta de Mage por la clave que anota el CLI en la transcripción (accountOwnerKey); se pide una vez por pasada.
  readonly accountsByOwnerKey: () => ReadonlyMap<string, string>;
  // Resume el uuid de cuenta de una línea `session-owner` con la clave local, y el identificador de esa clave.
  readonly ownerKeyOf: OwnerKeyer;
  readonly ownerKeyId: () => string;
  readonly now: () => number;
  readonly offsetMinutes: () => number;
  readonly log: (level: 'info' | 'warn', message: string, data?: unknown) => void;
}

export class UsageHistoryService {
  private cache: UsageHistoryCache | null = null;
  private running: Promise<UsageHistory> | null = null;

  constructor(private readonly deps: UsageHistoryDeps) {}

  // Una sola pasada a la vez: dos aperturas seguidas de la pantalla comparten la misma.
  history(): Promise<UsageHistory> {
    this.running ??= this.build().finally(() => {
      this.running = null;
    });
    return this.running;
  }

  // Foto de las ventanas 5 h / 7 d de una cuenta (lo más alto del día). La lectura viene del endpoint o del stream.
  recordWindows(accountId: string, reading: WindowPeaks): void {
    if (accountId.trim().length === 0) throw new Error(`accountId vacio al guardar las ventanas: ${JSON.stringify(accountId)}`);
    const cache = this.current();
    const day = this.dayOf(this.deps.now());
    const peaks = recordWindowPeak(cache.windows[accountId], day, reading);
    this.save({ ...cache, windows: { ...cache.windows, [accountId]: peaks } });
  }

  private async build(): Promise<UsageHistory> {
    const previous = this.current().files;
    const files: Record<string, CachedFile> = {};
    let invalid = 0;
    for (const root of this.deps.roots()) {
      for (const file of await this.deps.listTranscripts(root.dir, root.format ?? 'claude')) {
        const updated = await this.updateFile(file, root, previous[file.path]);
        invalid += updated.invalid;
        files[file.path] = updated.entry;
      }
    }
    if (invalid > 0) this.deps.log('warn', 'Líneas de transcripción ilegibles al calcular el consumo', { lineas: invalid });
    this.save({ ...this.current(), files });
    return this.aggregate(files);
  }

  // agy (SQLite) no crece por el final: con la base (o su -wal) cambiada, se relee entera; si no, lo guardado. El
  // «offset» es el tamaño de base + wal y `mtimeMs` la última escritura de cualquiera de los dos.
  private updateAgyFile(file: TranscriptFile, root: TranscriptRoot, cached: CachedFile | undefined): { entry: CachedFile; invalid: number } {
    if (cached !== undefined && cached.offset === file.sizeBytes && cached.mtimeMs === file.mtimeMs) return { entry: cached, invalid: 0 };
    const parsed = parseAgySteps(this.deps.readAgySteps(file.path), (ms) => localTimeOf(ms, this.deps.offsetMinutes()));
    const owner = root.ownerAccountId === undefined ? {} : { ownerAccountId: root.ownerAccountId };
    return { entry: { offset: file.sizeBytes, mtimeMs: file.mtimeMs, sessionId: file.sessionId, ...owner, state: INITIAL_PARSE_STATE, days: parsed.days }, invalid: parsed.invalidSteps };
  }

  // Lee solo lo que el fichero creció desde la última vez. Si encogió (se reescribió), desde el principio.
  private async updateFile(file: TranscriptFile, root: TranscriptRoot, cached: CachedFile | undefined): Promise<{ entry: CachedFile; invalid: number }> {
    if (root.format === 'agy') return this.updateAgyFile(file, root, cached);
    const fresh = cached === undefined || file.sizeBytes < cached.offset;
    let entry: CachedFile = fresh
      ? { offset: 0, sessionId: file.sessionId, ...(root.ownerAccountId === undefined ? {} : { ownerAccountId: root.ownerAccountId }), state: INITIAL_PARSE_STATE, days: {} }
      : cached;
    let invalid = 0;
    while (entry.offset < file.sizeBytes) {
      const end = Math.min(file.sizeBytes, entry.offset + CHUNK_BYTES);
      const bytes = await this.deps.readRange(file.path, entry.offset, end);
      const lastNewline = bytes.lastIndexOf(NEWLINE);
      if (lastNewline < 0) break; // una línea a medio escribir (o más larga que el trozo): se lee la próxima vez
      const lines = bytes.subarray(0, lastNewline).toString('utf8').split('\n');
      const timeOf = (ms: number) => localTimeOf(ms, this.deps.offsetMinutes());
      const parsed = root.format === 'codex' ? parseCodexLines(lines, entry.state, timeOf) : parseUsageLines(lines, entry.state, timeOf, this.deps.ownerKeyOf);
      invalid += parsed.invalidLines;
      entry = { ...entry, offset: entry.offset + lastNewline + 1, state: parsed.state, days: mergeDayMaps(entry.days, parsed.days) };
    }
    return { entry, invalid };
  }

  private aggregate(files: Readonly<Record<string, CachedFile>>): UsageHistory {
    const list: FileUsage[] = Object.values(files).map((file) => ({
      sessionId: file.sessionId,
      days: file.days,
      ...(file.ownerAccountId === undefined ? {} : { ownerAccountId: file.ownerAccountId }),
      ...(file.state.ownerKey === undefined ? {} : { ownerKey: file.state.ownerKey }),
      ...(file.state.cwd === undefined ? {} : { cwd: file.state.cwd }),
    }));
    const byOwnerKey = this.deps.accountsByOwnerKey();
    return aggregateHistory({
      files: list,
      accountIds: this.deps.accountIds(),
      accountOf: this.deps.accountOf,
      accountOfOwner: (ownerKey) => byOwnerKey.get(ownerKey),
      windows: this.current().windows,
      fromDay: firstActiveDay(list) ?? this.dayOf(this.deps.now()),
      generatedAt: this.deps.now(),
    });
  }

  // Una caché hecha con otra clave local (o con ninguna) tiene claves de dueño que ya no casan: se relee todo, con la
  // foto de ventanas, que no se puede releer.
  private current(): UsageHistoryCache {
    if (this.cache !== null) return this.cache;
    const loaded = this.deps.loadCache();
    const keyId = this.deps.ownerKeyId();
    this.cache = loaded.ownerKeyId === keyId ? loaded : { ...EMPTY_CACHE, ownerKeyId: keyId, windows: loaded.windows };
    return this.cache;
  }

  private save(cache: UsageHistoryCache): void {
    this.cache = cache;
    this.deps.saveCache(cache);
  }

  private dayOf(ms: number): DayKey {
    return localDayKey(ms, this.deps.offsetMinutes());
  }
}

// El día más antiguo con consumo de cualquier fichero (`YYYY-MM-DD` ordena como texto), o undefined sin ninguno.
function firstActiveDay(files: readonly FileUsage[]): DayKey | undefined {
  let first: DayKey | undefined;
  for (const file of files) {
    for (const day of Object.keys(file.days)) if (first === undefined || day < first) first = day;
  }
  return first;
}
