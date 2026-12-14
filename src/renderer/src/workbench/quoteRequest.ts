// El atajo «Citar la selección» llega por el catálogo (global) y lo atiende la capa de citas del panel de la pestaña
// activa, que por invariante es el enfocado. Sin selección citable en él, no hace nada.

export const QUOTE_SELECTION_ACTION_ID = 'chat.quoteSelection';

type QuoteRequestListener = (tabId: string) => void;
const listeners = new Set<QuoteRequestListener>();

export function requestQuoteSelection(tabId: string): void {
  for (const listener of listeners) listener(tabId);
}

export function onQuoteSelectionRequest(listener: QuoteRequestListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
