import type { PersistedTab } from '@shared/state';

// Pila de pestañas cerradas de una ventana, para reabrirlas con el atajo. Modulo PURO e inmutable: la
// pila vive en memoria del store y NO se guarda al reiniciar.
export const CLOSED_TABS_LIMIT = 20;

export interface ClosedTabEntry {
  readonly persisted: PersistedTab;
  // Id de la CONVERSACION de la pestaña: con el que se comprueba si ya esta abierta al reabrir.
  readonly conversationId: string;
}

// Añade arriba y recorta a `CLOSED_TABS_LIMIT`, descartando las mas antiguas (el final del array es la cima).
export function pushClosedTab(stack: readonly ClosedTabEntry[], entry: ClosedTabEntry): readonly ClosedTabEntry[] {
  return [...stack, entry].slice(-CLOSED_TABS_LIMIT);
}

// Saca la de arriba; `null` si la pila esta vacia.
export function popClosedTab(stack: readonly ClosedTabEntry[]): { readonly entry: ClosedTabEntry; readonly rest: readonly ClosedTabEntry[] } | null {
  const entry = stack[stack.length - 1];
  if (entry === undefined) return null;
  return { entry, rest: stack.slice(0, -1) };
}
