import { useCallback } from 'react';
import { DEFAULT_VIEW_STATES, type ViewStateId, type ViewStates } from './viewState';
import { useWorkbenchStore } from './workbenchStore';

// Lo elegido en una vista del centro y cómo cambiarlo. Vive en el store: el panel se desmonta al cambiar de pestaña y al
// volver recupera su cuenta, periodo, búsqueda o filtros. Un cambio parcial conserva el resto.
export function useViewState<K extends ViewStateId>(id: K): readonly [ViewStates[K], (patch: Partial<ViewStates[K]>) => void] {
  const stored = useWorkbenchStore((s) => s.viewStates[id]);
  const patchViewState = useWorkbenchStore((s) => s.patchViewState);
  const patch = useCallback((change: Partial<ViewStates[K]>) => patchViewState(id, change), [id, patchViewState]);
  return [stored ?? DEFAULT_VIEW_STATES[id], patch];
}
