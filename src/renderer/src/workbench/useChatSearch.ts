import { useCallback, useEffect, useMemo, useState } from 'react';
import { foldedRowSearchText, nextMatchIndex, searchTexts } from './chatSearch';
import type { ChatRow } from './chatVisibility';

// Ctrl+F llega por el catálogo de atajos (global) y lo atiende el hilo de la pestaña activa, que por invariante es la del
// panel enfocado.
type FindListener = (tabId: string) => void;
const findListeners = new Set<FindListener>();
// Término con el que abrir la búsqueda de una pestaña cuyo hilo puede no estar montado todavía (abrir una conversación
// desde un resultado por contenido del lateral): lo toma el hilo al recibir la petición o al montarse.
const pendingQueryByTab = new Map<string, string>();

export function requestChatFind(tabId: string, query?: string): void {
  if (query !== undefined) pendingQueryByTab.set(tabId, query);
  for (const listener of findListeners) listener(tabId);
}

export function takePendingChatFind(tabId: string): string | undefined {
  const query = pendingQueryByTab.get(tabId);
  pendingQueryByTab.delete(tabId);
  return query;
}

export interface ChatSearchHit {
  readonly rowIndex: number;
  readonly rowKey: string;
  readonly occurrence: number;
}

export interface ChatSearch {
  readonly open: boolean;
  readonly query: string;
  // Coincidencia actual (0-based) o -1 sin ninguna.
  readonly current: number;
  readonly total: number;
  readonly hit: ChatSearchHit | null;
  // Cambia con cada salto pedido, también al repetir la misma coincidencia: el hilo vuelve a llevarla a la vista.
  readonly revealToken: number;
  // Abierta con un término desde fuera, espera a la conversación entera para saltar a la primera coincidencia.
  readonly awaitingFirst: boolean;
  readonly focusToken: number;
  readonly setQuery: (query: string) => void;
  readonly step: (direction: 1 | -1) => void;
  readonly close: () => void;
}

// Estado de la búsqueda de un hilo: busca en TODAS las filas (`allRows`), no solo en la ventana pintada. Empieza por la
// primera coincidencia de la conversación al escribir. `loaded`: la conversación entera está en `allRows`
// (`wholeConversationLoaded`); una búsqueda abierta con un término desde fuera espera a ella para saltar a la primera.
export function useChatSearch(tabId: string, allRows: readonly ChatRow[], keyOf: (row: ChatRow) => string, loaded: boolean): ChatSearch {
  const [open, setOpen] = useState(false);
  const [query, setQueryState] = useState('');
  const [selected, setSelected] = useState(0);
  const [revealToken, setRevealToken] = useState(0);
  const [focusToken, setFocusToken] = useState(0);
  const [awaitingFirst, setAwaitingFirst] = useState(false);
  const openFind = useCallback((pendingQuery: string | undefined) => {
    setOpen(true);
    setFocusToken((n) => n + 1);
    if (pendingQuery === undefined) return;
    setQueryState(pendingQuery);
    setSelected(0);
    setAwaitingFirst(true);
  }, []);
  useEffect(() => {
    const listener: FindListener = (requested) => {
      if (requested === tabId) openFind(takePendingChatFind(tabId));
    };
    findListeners.add(listener);
    return () => {
      findListeners.delete(listener);
    };
  }, [tabId, openFind]);
  // Cambiar de pestaña en el mismo panel cierra la búsqueda de la anterior; la que se pidió para la nueva antes de que su
  // hilo se montara, se abre ahora.
  useEffect(() => {
    setOpen(false);
    setAwaitingFirst(false);
    const pendingQuery = takePendingChatFind(tabId);
    if (pendingQuery !== undefined) openFind(pendingQuery);
  }, [tabId, openFind]);
  useEffect(() => {
    if (!awaitingFirst || !loaded) return;
    setAwaitingFirst(false);
    setSelected(0);
    setRevealToken((n) => n + 1);
  }, [awaitingFirst, loaded]);
  const folded = useMemo(() => (open ? allRows.map(foldedRowSearchText) : []), [open, allRows]);
  const hits = useMemo(() => searchTexts(folded, query), [folded, query]);
  const total = hits.length;
  const current = total === 0 ? -1 : Math.min(selected, total - 1);
  const found = current < 0 ? undefined : hits[current];
  const row = found === undefined ? undefined : allRows[found.item];
  const hit = useMemo<ChatSearchHit | null>(
    () => (found === undefined || row === undefined ? null : { rowIndex: found.item, rowKey: keyOf(row), occurrence: found.occurrence }),
    [found, row, keyOf],
  );
  const setQuery = useCallback((next: string) => {
    setQueryState(next);
    setSelected(0);
    setRevealToken((n) => n + 1);
  }, []);
  const step = useCallback((direction: 1 | -1) => {
    setAwaitingFirst(false);
    setSelected(nextMatchIndex(current, total, direction));
    setRevealToken((n) => n + 1);
  }, [current, total]);
  const close = useCallback(() => {
    setAwaitingFirst(false);
    setOpen(false);
  }, []);
  return { open, query, current, total, hit, revealToken, awaitingFirst, focusToken, setQuery, step, close };
}
