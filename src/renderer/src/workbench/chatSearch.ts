// Buscar dentro de una conversación (Ctrl+F): sin distinguir mayúsculas ni tildes, sobre el texto de TODAS las filas del
// hilo (no solo las pintadas). Puro: el resaltado en el DOM y el salto los hace `BlockChat`.
import { runsText, type ChatRow } from './chatVisibility';

// Coincidencia en posiciones del texto ORIGINAL, [start, end).
export interface TextMatch {
  readonly start: number;
  readonly end: number;
}

// La `occurrence`-ésima coincidencia del texto `item`.
export interface SearchHit {
  readonly item: number;
  readonly occurrence: number;
}

const COMBINING_MARK = /\p{M}/u;

// Misma regla que el buscador de Ajustes (descomponer, quitar las marcas, minúsculas), carácter a carácter para poder
// volver a las posiciones originales: `start[i]`/`end[i]` son las del carácter original del que sale la unidad `i`.
function foldWithOrigins(text: string): { readonly folded: string; readonly start: readonly number[]; readonly end: readonly number[] } {
  let folded = '';
  const start: number[] = [];
  const end: number[] = [];
  let at = 0;
  for (const char of text) {
    const piece = char.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    for (let unit = 0; unit < piece.length; unit++) {
      start.push(at);
      end.push(at + char.length);
    }
    folded += piece;
    at += char.length;
  }
  return { folded, start, end };
}

// La misma regla sobre un texto entero, sin posiciones: para contar en toda la conversación.
export function foldSearchText(text: string): string {
  return text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

// Coincidencias sin solapar. Una consulta vacía o solo de espacios no encuentra nada. El final se alarga sobre las marcas
// que siguen (una tilde descompuesta va con su letra).
export function findMatches(text: string, query: string): readonly TextMatch[] {
  if (query.trim().length === 0) return [];
  const needle = foldSearchText(query);
  const { folded, start, end } = foldWithOrigins(text);
  const matches: TextMatch[] = [];
  for (let at = folded.indexOf(needle); at !== -1; at = folded.indexOf(needle, at + needle.length)) {
    let to = end[at + needle.length - 1] ?? text.length;
    while (to < text.length && COMBINING_MARK.test(text[to] ?? '')) to += 1;
    matches.push({ start: start[at] ?? 0, end: to });
  }
  return matches;
}

// Coincidencias en textos YA plegados (`foldSearchText`), en orden de texto y de aparición.
export function searchTexts(foldedTexts: readonly string[], query: string): readonly SearchHit[] {
  if (query.trim().length === 0) return [];
  const needle = foldSearchText(query);
  const hits: SearchHit[] = [];
  foldedTexts.forEach((text, item) => {
    let occurrence = 0;
    for (let at = text.indexOf(needle); at !== -1; at = text.indexOf(needle, at + needle.length)) hits.push({ item, occurrence: occurrence++ });
  });
  return hits;
}

// Texto plegado de cada bloque, calculado una vez: con miles de filas, plegarlas todas en cada tecla o en cada delta del
// turno en vivo costaría más que buscar. Los bloques del store no cambian de identidad si no cambian de contenido.
const foldedByBlock = new WeakMap<object, string>();

export function foldedRowSearchText(row: ChatRow): string {
  if (row.kind !== 'block') return '';
  const cached = foldedByBlock.get(row.block);
  if (cached !== undefined) return cached;
  const folded = foldSearchText(chatRowSearchText(row));
  foldedByBlock.set(row.block, folded);
  return folded;
}

// Siguiente (o anterior) coincidencia dando la vuelta; desde «ninguna» (-1) va a la primera o a la última. -1 sin ninguna.
export function nextMatchIndex(current: number, total: number, direction: 1 | -1): number {
  if (total <= 0) return -1;
  if (current < 0) return direction === 1 ? 0 : total - 1;
  return (current + direction + total) % total;
}

export interface ThreadLoadState {
  readonly isFinal: boolean;
  readonly tailOnly: boolean;
  // Hay una lectura de la transcripción de esta pestaña (abierta o hecha).
  readonly reading: boolean;
  readonly rows: number;
}

// ¿Está en el hilo la conversación entera, para saltar a su PRIMERA coincidencia? Con solo la cola de una conversación
// grande, no: lo anterior llega después. Sin lectura (una pestaña viva de Codex o agy no relee su historial), lo pintado
// es todo lo que hay; una pestaña recién creada aún no ha abierto la suya y no tiene filas.
export function wholeConversationLoaded(state: ThreadLoadState): boolean {
  if (!state.reading) return state.rows > 0;
  return state.isFinal && !state.tailOnly;
}

// Lo que se busca de cada fila: el texto de los mensajes. Las líneas plegadas (pensamiento, subagentes, una herramienta
// que falló) no tienen texto propio en el hilo.
export function chatRowSearchText(row: ChatRow): string {
  if (row.kind !== 'block') return '';
  const block = row.block;
  switch (block.kind) {
    case 'user':
    case 'system':
    case 'command-output':
      return block.text;
    case 'agent':
      return runsText(block.runs);
    case 'error':
      return block.message;
    default:
      return '';
  }
}
