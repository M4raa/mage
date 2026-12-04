import type { MageEvent } from '@shared/events';

// Texto del pensamiento del agente, que Mage guarda porque el CLI no lo hace: persiste los bloques `thinking` con
// `"thinking": ""` (solo la firma, medido) aunque en vivo el texto llega (`thinking_delta`), asi que al reanudar
// quedaba «▸ Pensó» sin nada debajo.
// Un fichero por sesion (`<dir>/<sessionId>.jsonl`, una linea por bloque, en orden) y no una clave del indice: se
// escribe en cada turno y puede pesar. El orden es la identidad, contado por la cola: el ultimo texto guardado es el del
// ultimo bloque `thinking` de la rama activa (`@shared/thinkingBlocks`); al rebobinar se quitan del final los de la
// rama descartada (`dropLast`), asi que la cola sigue casando sin inventar un id que el CLI no da.

export interface ThinkingStoreDeps {
  readonly dir: string;
  readonly join: (...parts: readonly string[]) => string;
  readonly exists: (path: string) => boolean;
  readonly mkdir: (path: string) => void;
  readonly appendFile: (path: string, data: string) => void;
  readonly readFile: (path: string) => string;
  readonly removeFile: (path: string) => void;
  // Reescritura completa del fichero, para la compactacion. Se inyecta atomica (tmp y rename): un corte a mitad se
  // llevaria todo el pensamiento de la conversacion.
  readonly writeFile: (path: string, data: string) => void;
}

// Tope por bloque: un pensamiento largo ronda unos pocos kB y un turno degenerado no debe dejar megabytes que haya que leer al abrir.
export const MAX_THINKING_CHARS = 64 * 1024;
// Tope por conversacion: al pasarse se dejan los mas recientes (al reanudar interesa lo ultimo que penso el agente).
export const MAX_THINKING_BLOCKS = 400;
// Cuantos bloques se dejan acumular antes de compactar. La histeresis abarata el recorte: compactar en cuanto se pasa de
// 400 reescribiria el fichero en cada turno; con 500 se reescribe una vez cada 100. El tope solo en `read()` dejaba
// crecer el .jsonl sin limite (decenas de MB leidos y parseados en main al abrir).
export const COMPACT_AT_BLOCKS = 500;

export class ThinkingStore {
  // Bloques ya escritos por sesion, para decidir cuando compactar sin preguntarle al disco.
  private readonly counts = new Map<string, number>();

  constructor(private readonly deps: ThinkingStoreDeps) {}

  // Guarda un bloque de pensamiento completo. Ignora el vacio: un bloque sin texto descuadraria la correspondencia por orden con la transcripcion.
  append(sessionId: string, text: string): void {
    if (sessionId.length === 0) throw new Error(`sessionId vacio al guardar un pensamiento: ${JSON.stringify(sessionId)}`);
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    if (!this.deps.exists(this.deps.dir)) this.deps.mkdir(this.deps.dir);
    const capped = trimmed.length > MAX_THINKING_CHARS ? `${trimmed.slice(0, MAX_THINKING_CHARS)}…` : trimmed;
    const path = this.pathFor(sessionId);
    this.deps.appendFile(path, `${JSON.stringify(capped)}\n`);
    // La cuenta se lleva en memoria para no tocar disco en cada turno. La primera vez de cada sesion se cuenta leyendo
    // (el proceso puede arrancar sobre un fichero ya crecido). La linea ya esta escrita: contar leyendo da el total final
    // y solo se suma uno cuando la cuenta venia de memoria.
    const known = this.counts.get(sessionId);
    const count = known === undefined ? this.readAll(path).length : known + 1;
    if (count <= COMPACT_AT_BLOCKS) {
      this.counts.set(sessionId, count);
      return;
    }
    const kept = this.readAll(path).slice(-MAX_THINKING_BLOCKS);
    this.deps.writeFile(path, kept.map((entry) => `${JSON.stringify(entry)}\n`).join(''));
    this.counts.set(sessionId, kept.length);
  }

  // Los pensamientos de una conversacion, en orden. Vacio si no hay fichero (sin pensamiento o anterior a este almacen).
  read(sessionId: string): readonly string[] {
    const texts = this.readAll(this.pathFor(sessionId));
    // El recorte tambien se aplica aqui: un fichero ya crecido no se compacta hasta su siguiente turno y no hay que servir miles de bloques al panel.
    return texts.length > MAX_THINKING_BLOCKS ? texts.slice(texts.length - MAX_THINKING_BLOCKS) : texts;
  }

  // Todas las lineas validas del fichero, en orden. Vacio si no existe.
  private readAll(path: string): readonly string[] {
    if (!this.deps.exists(path)) return [];
    const texts: string[] = [];
    for (const line of this.deps.readFile(path).split('\n')) {
      if (line.trim().length === 0) continue;
      // Una linea rota no tumba la lectura: se descarta (escribir es append, solo la ultima puede quedar a medias).
      try {
        const parsed: unknown = JSON.parse(line);
        if (typeof parsed === 'string') texts.push(parsed);
      } catch {
        continue;
      }
    }
    return texts;
  }

  // Quita los `count` pensamientos MAS RECIENTES (los de la rama que descarta un rebobinado). Reescritura atomica.
  dropLast(sessionId: string, count: number): void {
    if (!Number.isInteger(count) || count < 0) throw new Error(`Numero de pensamientos a quitar invalido: ${JSON.stringify(count)}`);
    const path = this.pathFor(sessionId);
    if (count === 0 || !this.deps.exists(path)) return;
    const kept = this.readAll(path).slice(0, -count);
    this.deps.writeFile(path, kept.map((entry) => `${JSON.stringify(entry)}\n`).join(''));
    this.counts.set(sessionId, kept.length);
  }

  // Se llama al borrar una conversacion: si no, quedaria un fichero huerfano por cada una borrada.
  forget(sessionId: string): void {
    this.counts.delete(sessionId);
    const path = this.pathFor(sessionId);
    if (this.deps.exists(path)) this.deps.removeFile(path);
  }

  private pathFor(sessionId: string): string {
    // El sessionId viene de fuera: se sanea antes de meterlo en una ruta (un `..` o barras escribirian donde no deben).
    const safe = sessionId.replace(/[^A-Za-z0-9_-]/g, '_');
    return this.deps.join(this.deps.dir, `${safe}.jsonl`);
  }
}

// Acumulador de los `thinking_delta` de una sesion. El CLI no marca el final de un bloque: se deduce al llegar un
// evento que no es un delta de pensamiento. La decision es pura (estado a accion), sin disco ni procesos.
export class ThinkingBuffer {
  private buffer = '';

  // Devuelve el texto completo del bloque si este evento lo cierra, o null si no hay nada que cerrar.
  accept(event: MageEvent): string | null {
    if (event.kind === 'thinking_delta') {
      this.buffer += event.text;
      return null;
    }
    // Todo lo demas (texto de respuesta, herramienta, fin de turno) cierra el bloque en curso, si lo hay.
    if (this.buffer.length === 0) return null;
    const text = this.buffer;
    this.buffer = '';
    return text;
  }

  // Cierre forzado al terminar la sesion: el ultimo bloque puede no tener ningun evento detras.
  flush(): string | null {
    if (this.buffer.length === 0) return null;
    const text = this.buffer;
    this.buffer = '';
    return text;
  }
}
