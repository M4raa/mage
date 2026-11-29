import type { AccountProviderId } from '@shared/accounts';
import type { ConversationSummary } from '@shared/conversations';
import type { PersistedTab } from '@shared/state';

// Pila de pestañas cerradas de una ventana, para reabrirlas con el atajo. Modulo PURO e inmutable: la
// pila vive en memoria del store y NO se guarda al reiniciar.
export const CLOSED_TABS_LIMIT = 20;

const CLI_PROVIDERS: readonly AccountProviderId[] = ['claude', 'codex', 'agy'];

export interface ClosedTabEntry {
  readonly persisted: PersistedTab;
  // Id de la CONVERSACION de la pestaña: con el que se comprueba si ya esta abierta al reabrir.
  readonly conversationId: string;
}

// Añade arriba y recorta a `CLOSED_TABS_LIMIT`, descartando las mas antiguas (el final del array es la cima).
export function pushClosedTab(stack: readonly ClosedTabEntry[], entry: ClosedTabEntry): readonly ClosedTabEntry[] {
  return [...stack, entry].slice(-CLOSED_TABS_LIMIT);
}

// La fila del historial con la que se abriría esta conversación, para cuando el historial aún no la lista (tarda en
// refrescarse). Sin `providerId` para un proveedor del usuario: se abre como Claude, igual que su fila del historial.
export function summaryOfClosedTab(entry: ClosedTabEntry, nowMs: number): ConversationSummary {
  const { persisted, conversationId } = entry;
  const providerId = CLI_PROVIDERS.find((id) => id === persisted.provider);
  return {
    sessionId: conversationId, configDir: persisted.resolvedConfigDir ?? persisted.accountId, cwd: persisted.cwd, title: persisted.title,
    updatedAtMs: nowMs, sizeBytes: 0, isScheduled: false, ...(providerId === undefined ? {} : { providerId }),
  };
}

// Saca la de arriba; `null` si la pila esta vacia.
export function popClosedTab(stack: readonly ClosedTabEntry[]): { readonly entry: ClosedTabEntry; readonly rest: readonly ClosedTabEntry[] } | null {
  const entry = stack[stack.length - 1];
  if (entry === undefined) return null;
  return { entry, rest: stack.slice(0, -1) };
}
