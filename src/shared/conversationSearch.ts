import type { AccountProviderId } from './accounts';

// Búsqueda por el contenido de las conversaciones (mensajes del usuario y del modelo). El renderer manda las conversaciones
// que tiene en el lateral y main contesta por eventos: la lectura de cientos de transcripciones no cabe en una respuesta
// que el lateral tenga que esperar. Nunca viaja una ruta: main resuelve el fichero con la cuenta y el id.

// Con un solo carácter casi todo coincide y habría que leer todas las transcripciones para nada.
export const MIN_CONTENT_QUERY_LENGTH = 2;
export const MAX_CONTENT_QUERY_LENGTH = 200;
export const MAX_CONTENT_TARGETS = 5000;

const NON_ASCII = /[^\x00-\x7f]/gu;
const MARKS = /\p{M}/gu;

function foldCodePoint(char: string): string {
  const base = char.normalize('NFD').replace(MARKS, '').toLowerCase();
  if (base.length === char.length) return base;
  const lower = char.toLowerCase();
  return lower.length === char.length ? lower : char;
}

// Sin mayúsculas ni tildes y con la MISMA longitud que el original: así una posición del texto plegado es la del original y
// el resultado se pinta con el texto tal como lo escribieron. Lo usan el índice de main y el filtro por título del lateral:
// las dos búsquedas tienen que coincidir.
export function foldForSearch(text: string): string {
  const folded = text.replace(NON_ASCII, foldCodePoint).toLowerCase();
  if (folded.length === text.length) return folded;
  return Array.from(text, foldCodePoint).join('');
}

export interface ContentSearchTarget {
  readonly provider: AccountProviderId;
  readonly accountDir: string;
  readonly cwd: string;
  readonly sessionId: string;
  // Huella de la conversación (fecha y tamaño del historial): si cambia, el índice la lee otra vez.
  readonly stamp: string;
}

export interface ContentSearchParams {
  readonly searchId: string;
  readonly query: string;
  readonly targets: readonly ContentSearchTarget[];
}

export type ContentRole = 'user' | 'assistant';

// Un trozo del mensaje con la coincidencia en medio, para pintarla resaltada.
export interface ContentSnippet {
  readonly before: string;
  readonly match: string;
  readonly after: string;
  readonly role: ContentRole;
}

export interface ContentSearchHit {
  readonly sessionId: string;
  readonly provider: AccountProviderId;
  // En cuántos mensajes aparece.
  readonly matchCount: number;
  // El primero.
  readonly snippet: ContentSnippet;
}

// Lo que main empuja por CONTENT_SEARCH_CHANNEL. `done` cierra la búsqueda; `unreadable` cuenta las conversaciones que no se
// pudieron leer (ya están en el log de main).
export interface ContentSearchEvent {
  readonly searchId: string;
  readonly hits: readonly ContentSearchHit[];
  readonly done: boolean;
  readonly unreadable: number;
}

export const CONTENT_SEARCH_CHANNEL = 'conversations:contentSearchEvent';
