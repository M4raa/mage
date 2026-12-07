import type { PeriodDays } from './accountsUsageView';
import { NO_FILTERS, type ArtifactFilters } from './artifactsLibraryModel';
import { ACCOUNTS_USAGE_TAB_ID } from './viewTabs';

// Lo que el usuario eligió en cada vista del centro y en cada herramienta (cuenta y periodo, búsqueda, filtros). Vive en el
// store, por id y solo en memoria de la sesión: el panel se desmonta al cambiar de pestaña o al cerrar la ventana y, sin
// esto, volvería a su estado de serie. Cerrar la pestaña de una vista con su ✕ lo olvida; cerrar la ventana de una
// herramienta no. No se guardan diálogos abiertos ni el visor: no son una elección de filtro.

export type ScheduledTasksTab = 'mine' | 'desktop';

export interface ViewStates {
  readonly [ACCOUNTS_USAGE_TAB_ID]: { readonly accountId: string | null; readonly periodDays: PeriodDays };
  readonly scheduledTasks: { readonly tab: ScheduledTasksTab; readonly query: string };
  readonly artifacts: { readonly filters: ArtifactFilters };
}

// Las vistas que guardan estado; novedades no tiene filtros.
export type ViewStateId = keyof ViewStates;

// Periodo de serie de «Cuentas y consumo».
export const DEFAULT_PERIOD_DAYS: PeriodDays = 30;

export const DEFAULT_VIEW_STATES: ViewStates = {
  [ACCOUNTS_USAGE_TAB_ID]: { accountId: null, periodDays: DEFAULT_PERIOD_DAYS },
  scheduledTasks: { tab: 'mine', query: '' },
  artifacts: { filters: NO_FILTERS },
};

export type ViewStateMap = { readonly [K in ViewStateId]?: ViewStates[K] };

// El estado guardado de la vista, o el de serie si el usuario aún no ha elegido nada.
export function viewStateOf<K extends ViewStateId>(map: ViewStateMap, id: K): ViewStates[K] {
  return map[id] ?? DEFAULT_VIEW_STATES[id];
}

// Un mapa nuevo con `patch` aplicado sobre el estado de la vista.
export function withViewState<K extends ViewStateId>(map: ViewStateMap, id: K, patch: Partial<ViewStates[K]>): ViewStateMap {
  return { ...map, [id]: { ...viewStateOf(map, id), ...patch } };
}

// Un mapa sin el estado de `id` (el mismo si no lo tenía: cerrar una conversación no cambia nada aquí).
export function withoutViewState(map: ViewStateMap, id: string): ViewStateMap {
  if (!(id in map)) return map;
  const { [id as ViewStateId]: _forgotten, ...rest } = map;
  return rest;
}
