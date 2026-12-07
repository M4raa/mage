import { useEffect, useMemo, useRef, useState } from 'react';
import { t as translate } from '../../../i18n/uiLanguage';
import {
  IDLE_CONTENT_SEARCH,
  applyContentSearchEvent,
  beginContentSearch,
  contentSearchTargets,
  isSearchableQuery,
  targetsKey,
  type ContentSearchState,
} from '../../contentSearchModel';
import { reportActionError } from '../../notificationStore';
import type { SidebarRow } from '../../sidebarModel';

// Se espera a que el usuario deje de teclear: cada pulsación lanzaría una búsqueda que la siguiente cancela.
const DEBOUNCE_MS = 250;

// La búsqueda por contenido del lateral: pide a main que lea las conversaciones y va recogiendo lo que encuentra. Los
// resultados por título no esperan a esto (los filtra `applySidebarFilter` al instante). Se repite si cambia la query o
// la huella de alguna conversación; main reutiliza su índice, así que repetirla es barato.
export function useContentSearch(query: string, rows: readonly SidebarRow[]): ContentSearchState {
  const [state, setState] = useState<ContentSearchState>(IDLE_CONTENT_SEARCH);
  const targets = useMemo(() => contentSearchTargets(rows), [rows]);
  const key = useMemo(() => targetsKey(targets), [targets]);
  const latestTargets = useRef(targets);
  latestTargets.current = targets;

  useEffect(() => window.mage.onContentSearchEvent((event) => setState((current) => applyContentSearchEvent(current, event))), []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!isSearchableQuery(trimmed) || key.length === 0) {
      setState((current) => (current.status === 'idle' ? current : IDLE_CONTENT_SEARCH));
      return undefined;
    }
    const searchId = crypto.randomUUID();
    const timer = setTimeout(() => {
      setState((current) => beginContentSearch(current, trimmed, searchId));
      window.mage.searchConversationContent({ searchId, query: trimmed, targets: latestTargets.current }).catch((err: unknown) => {
        setState((current) => applyContentSearchEvent(current, { searchId, hits: [], done: true, unreadable: 0 }));
        reportActionError(translate('sidebar.search.contentFailed'), err, 'conversations', 'content-search');
      });
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      void window.mage.cancelConversationContentSearch(searchId);
    };
  }, [query, key]);

  return state;
}
