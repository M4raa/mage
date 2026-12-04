import type { PeriodDays } from './accountsUsageView';
import { NO_FILTERS, type ArtifactFilters } from './artifactsLibraryModel';
import { ACCOUNTS_USAGE_TAB_ID, ARTIFACTS_LIBRARY_TAB_ID, SCHEDULED_TASKS_TAB_ID } from './viewTabs';

// Lo que el usuario eligió en cada vista del centro (cuenta y periodo, búsqueda, filtros). Vive en el store, por id de vista
// y solo en memoria de la sesión: un panel se desmonta al cambiar de pestaña y, sin esto, volvería a su estado de serie.
// Cerrar la pestaña con su ✕ lo olvida. No se guardan diálogos abiertos ni el visor: no son una elección de filtro.

export type ScheduledTasksTab = 'mine' | 'desktop';

export interface ViewStates {
  readonly [ACCOUNTS_USAGE_TAB_ID]: { readonly accountId: string | null; readonly periodDays: PeriodDays };
  readonly [SCHEDULED_TASKS_TAB_ID]: { readonly tab: ScheduledTasksTab; readonly query: string };
  readonly [ARTIFACTS_LIBRARY_TAB_ID]: { readonly filters: ArtifactFilters };
}

// Las vistas que guardan estado; novedades no tiene filtros.
export type ViewStateId = keyof ViewStates;

// Periodo de serie de «Cuentas y consumo».
export const DEFAULT_PERIOD_DAYS: PeriodDays = 30;

export const DEFAULT_VIEW_STATES: ViewStates = {
  [ACCOUNTS_USAGE_TAB_ID]: { accountId: null, periodDays: DEFAULT_PERIOD_DAYS },
  [SCHEDULED_TASKS_TAB_ID]: { tab: 'mine', query: '' },
  [ARTIFACTS_LIBRARY_TAB_ID]: { filters: NO_FILTERS },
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
