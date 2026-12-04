import { useCallback, useEffect, useMemo, useState } from 'react';
import { foldedRowSearchText, nextMatchIndex, searchTexts } from './chatSearch';
import type { ChatRow } from './chatVisibility';

// Ctrl+F llega por el catálogo de atajos (global) y lo atiende el hilo de la pestaña activa, que por invariante es la del
// panel enfocado.
type FindListener = (tabId: string) => void;
const findListeners = new Set<FindListener>();

export function requestChatFind(tabId: string): void {
  for (const listener of findListeners) listener(tabId);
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
  readonly focusToken: number;
  readonly setQuery: (query: string) => void;
  readonly step: (direction: 1 | -1) => void;
  readonly close: () => void;
}

// Estado de la búsqueda de un hilo: busca en TODAS las filas (`allRows`), no solo en la ventana pintada. Empieza por la
// primera coincidencia de la conversación al escribir.
export function useChatSearch(tabId: string, allRows: readonly ChatRow[], keyOf: (row: ChatRow) => string): ChatSearch {
  const [open, setOpen] = useState(false);
  const [query, setQueryState] = useState('');
  const [selected, setSelected] = useState(0);
  const [revealToken, setRevealToken] = useState(0);
  const [focusToken, setFocusToken] = useState(0);
  useEffect(() => {
    const listener: FindListener = (requested) => {
      if (requested !== tabId) return;
      setOpen(true);
      setFocusToken((n) => n + 1);
    };
    findListeners.add(listener);
    return () => {
      findListeners.delete(listener);
    };
  }, [tabId]);
  // Cambiar de pestaña en el mismo panel cierra la búsqueda de la anterior.
  useEffect(() => setOpen(false), [tabId]);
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
    setSelected(nextMatchIndex(current, total, direction));
    setRevealToken((n) => n + 1);
  }, [current, total]);
  const close = useCallback(() => setOpen(false), []);
  return { open, query, current, total, hit, revealToken, focusToken, setQuery, step, close };
}
