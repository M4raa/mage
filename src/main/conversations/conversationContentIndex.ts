import {
  foldForSearch,
  MIN_CONTENT_QUERY_LENGTH,
  type ContentRole,
  type ContentSearchHit,
  type ContentSearchTarget,
  type ContentSnippet,
} from '@shared/conversationSearch';

// Índice en memoria del texto de las conversaciones (mensajes del usuario y del modelo; ni herramientas ni pensamiento) para
// buscar por contenido sin releer disco en cada pulsación. Una entrada se vuelve a leer solo si cambia la huella que manda
// el historial (fecha y tamaño) y se expulsa la menos usada al pasar del tope. Ver docs/arquitectura/conversaciones.md.

export interface SearchableMessage {
  readonly role: ContentRole;
  readonly text: string;
}

export interface ContentSource {
  // null: la conversación ya no está. Una lectura entera no se interrumpe: cancelar una búsqueda no puede dejar una entrada a medias.
  readMessages(target: ContentSearchTarget): Promise<readonly SearchableMessage[] | null>;
}

export interface ContentIndexDeps {
  readonly source: ContentSource;
  // Cede el turno al bucle de eventos de main entre dos conversaciones: leer cientos no puede dejar sin atender al resto.
  readonly yieldToLoop: () => Promise<void>;
  readonly nowMs: () => number;
  readonly log: (level: 'warn', message: string, data: Record<string, unknown>) => void;
  readonly maxChars?: number;
}

export interface ContentSearchRun {
  readonly query: string;
  readonly targets: readonly ContentSearchTarget[];
  readonly signal: AbortSignal;
  readonly onHits: (hits: readonly ContentSearchHit[]) => void;
}

export interface ContentSearchSummary {
  readonly scanned: number;
  readonly unreadable: number;
  readonly cancelled: boolean;
}

// Tope de texto indexado (caracteres del original; en memoria hay además su versión plegada, el doble).
const DEFAULT_MAX_CHARS = 40_000_000;
// Lo que se entrega a medida que se encuentra: el primer resultado sale al momento y el resto, agrupado.
const BATCH_INTERVAL_MS = 100;
const SNIPPET_CHARS_BEFORE = 40;
const SNIPPET_CHARS_AFTER = 80;
const ELLIPSIS = '…';

const WHITESPACE_RUN = /\s+/g;

export { foldForSearch };

const collapse = (text: string): string => text.replace(WHITESPACE_RUN, ' ');

// El trozo de `text` alrededor de la coincidencia, en una sola línea y con puntos suspensivos donde se cortó.
export function buildSnippet(text: string, start: number, length: number, role: ContentRole): ContentSnippet {
  const from = Math.max(0, start - SNIPPET_CHARS_BEFORE);
  const to = Math.min(text.length, start + length + SNIPPET_CHARS_AFTER);
  const before = `${from > 0 ? ELLIPSIS : ''}${collapse(text.slice(from, start))}`;
  const after = `${collapse(text.slice(start + length, to))}${to < text.length ? ELLIPSIS : ''}`;
  return { before, match: collapse(text.slice(start, start + length)), after, role };
}

interface IndexedMessage {
  readonly role: ContentRole;
  readonly text: string;
  readonly folded: string;
}

interface IndexEntry {
  readonly stamp: string;
  readonly messages: readonly IndexedMessage[];
  readonly chars: number;
}

const keyOf = (target: ContentSearchTarget): string => `${target.provider}:${target.sessionId}`;

function indexMessages(messages: readonly SearchableMessage[], stamp: string): IndexEntry {
  const indexed = messages.map((message): IndexedMessage => ({ role: message.role, text: message.text, folded: foldForSearch(message.text) }));
  return { stamp, messages: indexed, chars: indexed.reduce((sum, message) => sum + message.text.length, 0) };
}

function hitOf(entry: IndexEntry, needle: string, target: ContentSearchTarget): ContentSearchHit | null {
  let matchCount = 0;
  let snippet: ContentSnippet | null = null;
  for (const message of entry.messages) {
    const at = message.folded.indexOf(needle);
    if (at < 0) continue;
    matchCount += 1;
    snippet ??= buildSnippet(message.text, at, needle.length, message.role);
  }
  return snippet === null ? null : { sessionId: target.sessionId, provider: target.provider, matchCount, snippet };
}

export class ConversationContentIndex {
  private readonly entries = new Map<string, IndexEntry>();
  private readonly inFlight = new Map<string, Promise<IndexEntry | null>>();
  private totalChars = 0;
  private readonly maxChars: number;

  constructor(private readonly deps: ContentIndexDeps) {
    this.maxChars = deps.maxChars ?? DEFAULT_MAX_CHARS;
  }

  // Busca `query` en las conversaciones, en el orden dado, y entrega lo que encuentra a medida que lo encuentra. Una
  // conversación que no se puede leer se cuenta y se anota en el log, y la búsqueda sigue.
  async search(run: ContentSearchRun): Promise<ContentSearchSummary> {
    const needle = foldForSearch(run.query).trim();
    if (needle.length < MIN_CONTENT_QUERY_LENGTH) {
      throw new Error(`Consulta demasiado corta para buscar en el contenido (mínimo ${MIN_CONTENT_QUERY_LENGTH} caracteres): ${JSON.stringify(run.query)}`);
    }
    const pending: ContentSearchHit[] = [];
    let delivered = 0;
    let lastFlushMs = this.deps.nowMs();
    let scanned = 0;
    let unreadable = 0;
    const flush = (): void => {
      if (pending.length === 0 || run.signal.aborted) return;
      delivered += pending.length;
      lastFlushMs = this.deps.nowMs();
      run.onHits(pending.splice(0));
    };
    for (const target of run.targets) {
      if (run.signal.aborted) break;
      const outcome = await this.entryFor(target);
      scanned += 1;
      if (outcome === 'unreadable') unreadable += 1;
      else if (outcome !== null) {
        const hit = hitOf(outcome, needle, target);
        if (hit !== null) pending.push(hit);
      }
      if (delivered === 0 || this.deps.nowMs() - lastFlushMs >= BATCH_INTERVAL_MS) flush();
      await this.deps.yieldToLoop();
    }
    flush();
    return { scanned, unreadable, cancelled: run.signal.aborted };
  }

  private async entryFor(target: ContentSearchTarget): Promise<IndexEntry | 'unreadable' | null> {
    const key = keyOf(target);
    const cached = this.entries.get(key);
    if (cached?.stamp === target.stamp) {
      this.entries.delete(key);
      this.entries.set(key, cached);
      return cached;
    }
    try {
      return await this.load(key, target);
    } catch (error) {
      this.deps.log('warn', 'No se pudo leer una conversación para buscar en su contenido', { sessionId: target.sessionId, provider: target.provider, error: error instanceof Error ? error.message : String(error) });
      return 'unreadable';
    }
  }

  // Dos búsquedas seguidas sobre la misma conversación comparten la lectura.
  private load(key: string, target: ContentSearchTarget): Promise<IndexEntry | null> {
    const flightKey = `${key}@${target.stamp}`;
    const running = this.inFlight.get(flightKey);
    if (running !== undefined) return running;
    const reading = this.read(key, target).finally(() => this.inFlight.delete(flightKey));
    this.inFlight.set(flightKey, reading);
    return reading;
  }

  private async read(key: string, target: ContentSearchTarget): Promise<IndexEntry | null> {
    const messages = await this.deps.source.readMessages(target);
    this.drop(key);
    if (messages === null) return null;
    const entry = indexMessages(messages, target.stamp);
    // Una conversación que por sí sola pasa del tope se busca esta vez y no se guarda.
    if (entry.chars <= this.maxChars) this.store(key, entry);
    return entry;
  }

  private store(key: string, entry: IndexEntry): void {
    this.entries.set(key, entry);
    this.totalChars += entry.chars;
    for (const [oldKey, old] of this.entries) {
      if (this.totalChars <= this.maxChars || oldKey === key) break;
      this.entries.delete(oldKey);
      this.totalChars -= old.chars;
    }
  }

  private drop(key: string): void {
    const old = this.entries.get(key);
    if (old === undefined) return;
    this.entries.delete(key);
    this.totalChars -= old.chars;
  }
}
