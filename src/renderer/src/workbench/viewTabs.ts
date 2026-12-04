import type { SplitLayout } from '@shared/state';
import { RELEASE_NOTES_TAB_ID } from './releaseNotes';
import { findLeafPath } from './splitLayout';

// Las vistas del centro: pseudo-pestañas que viven en el árbol de paneles pero no en `tabs` (no son una
// conversación: sin cuenta, sin sesión y sin persistencia, `restoreTabs` las poda al arrancar).

// Id reservado de «Cuentas y consumo».
export const ACCOUNTS_USAGE_TAB_ID = 'mage:consumo';

// Id reservado de «Tareas programadas».
export const SCHEDULED_TASKS_TAB_ID = 'mage:tareas';

// Id reservado de la biblioteca de Artifacts.
export const ARTIFACTS_LIBRARY_TAB_ID = 'mage:artifacts';

export const VIEW_TAB_IDS: readonly string[] = [RELEASE_NOTES_TAB_ID, ACCOUNTS_USAGE_TAB_ID, SCHEDULED_TASKS_TAB_ID, ARTIFACTS_LIBRARY_TAB_ID];

export function isViewTab(id: string): boolean {
  return VIEW_TAB_IDS.includes(id);
}

// La primera vista que sigue en el árbol tras cerrar `closedTabId`, o null si no queda ninguna.
export function remainingViewTab(layout: SplitLayout, closedTabId: string): string | null {
  return VIEW_TAB_IDS.find((id) => id !== closedTabId && findLeafPath(layout, id) !== null) ?? null;
}
