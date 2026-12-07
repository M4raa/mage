import {
  MAX_CONTENT_TARGETS,
  MIN_CONTENT_QUERY_LENGTH,
  type ContentSearchEvent,
  type ContentSearchHit,
  type ContentSearchTarget,
  type ContentSnippet,
} from '@shared/conversationSearch';
import type { ConversationSummary } from '@shared/conversations';
import type { SidebarRow } from './sidebarModel';

// Estado de la búsqueda por contenido del lateral: lo que main va devolviendo mientras lee las conversaciones. Es puro; el
// hook que habla con main está en `components/sidebar/useContentSearch.ts`.

export type ContentSearchStatus = 'idle' | 'searching' | 'done';

export interface ContentSearchState {
  readonly query: string;
  readonly searchId: string | null;
  readonly status: ContentSearchStatus;
  // Conversación (id) → su coincidencia.
  readonly hits: ReadonlyMap<string, ContentSearchHit>;
  readonly unreadable: number;
  // Se repite la misma búsqueda (cambió una huella): lo que se ve se conserva hasta que llegue lo nuevo, para que las filas no
  // parpadeen cada vez que el sondeo del historial actualiza la fecha de una conversación.
  readonly replaceOnFirst: boolean;
}

export const IDLE_CONTENT_SEARCH: ContentSearchState = {
  query: '',
  searchId: null,
  status: 'idle',
  hits: new Map(),
  unreadable: 0,
  replaceOnFirst: false,
};

// El id de una conversación acaba en un nombre de fichero en main: lo que no es un segmento seguro no se busca (y no puede
// tumbar la petición entera).
const SAFE_ID = /^[A-Za-z0-9_-]+$/;

export function isSearchableQuery(query: string): boolean {
  return query.trim().length >= MIN_CONTENT_QUERY_LENGTH;
}

export function beginContentSearch(state: ContentSearchState, query: string, searchId: string): ContentSearchState {
  if (state.query !== query) return { ...IDLE_CONTENT_SEARCH, query, searchId, status: 'searching' };
  return { ...state, searchId, status: 'searching', unreadable: 0, replaceOnFirst: true };
}

export function applyContentSearchEvent(state: ContentSearchState, event: ContentSearchEvent): ContentSearchState {
  if (state.searchId === null || event.searchId !== state.searchId) return state;
  const hits = new Map(state.replaceOnFirst ? [] : state.hits);
  for (const hit of event.hits) hits.set(hit.sessionId, hit);
  return {
    ...state,
    hits,
    status: event.done ? 'done' : 'searching',
    unreadable: event.done ? event.unreadable : state.unreadable,
    replaceOnFirst: false,
  };
}

// Lo que el lateral enseña de la búsqueda por contenido para lo que hay escrito AHORA.
export interface ContentView {
  readonly matchIds: ReadonlySet<string>;
  readonly snippetOf: (sessionId: string) => ContentSnippet | undefined;
  // Falta contenido por leer: o main aún no ha acabado, o el usuario sigue tecleando y la búsqueda no ha arrancado.
  readonly searching: boolean;
  readonly unreadable: number;
}

const NO_CONTENT: ContentView = { matchIds: new Set(), snippetOf: () => undefined, searching: false, unreadable: 0 };

// Los resultados de otra query no se enseñan: durante el retardo de la búsqueda siguen siendo los de la anterior.
export function contentViewOf(state: ContentSearchState, query: string): ContentView {
  const current = query.trim();
  if (!isSearchableQuery(current)) return NO_CONTENT;
  if (state.query !== current) return { ...NO_CONTENT, searching: true };
  return {
    matchIds: new Set(state.hits.keys()),
    snippetOf: (sessionId) => state.hits.get(sessionId)?.snippet,
    searching: state.status === 'searching',
    unreadable: state.status === 'done' ? state.unreadable : 0,
  };
}

const summaryOf =(row: SidebarRow): ConversationSummary | undefined => (row.kind === 'history' ? row.item : row.history);

// Las conversaciones del lateral que están en disco, en el orden de las filas (las más recientes primero), con la huella con
// la que main sabe si tiene que volver a leerlas.
export function contentSearchTargets(rows: readonly SidebarRow[]): ContentSearchTarget[] {
  const targets: ContentSearchTarget[] = [];
  for (const row of rows) {
    const item = summaryOf(row);
    if (item === undefined || !SAFE_ID.test(item.sessionId)) continue;
    targets.push({ provider: item.providerId ?? 'claude', accountDir: item.configDir, cwd: item.cwd, sessionId: item.sessionId, stamp: `${item.updatedAtMs}:${item.sizeBytes}` });
  }
  return targets.slice(0, MAX_CONTENT_TARGETS);
}

// Identifica el conjunto de conversaciones y sus huellas: solo si cambia hay que repetir la búsqueda.
export function targetsKey(targets: readonly ContentSearchTarget[]): string {
  return targets.map((target) => `${target.provider}:${target.sessionId}:${target.stamp}`).join('|');
}
