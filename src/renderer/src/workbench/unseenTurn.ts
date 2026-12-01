// «Tu turno» de una pestaña: acabó su turno y nadie lo ha visto. Módulo PURO sobre el mapa por pestaña del
// store (`unseenTurnByChat`). Las dos funciones devuelven LA MISMA referencia cuando no cambia nada, para que
// el store no avise a los componentes de un cambio que no existe.
export type UnseenTurns = Readonly<Record<string, true>>;

// Un turno acabó en `tabId`: se marca solo si la pestaña no está en ningún panel visible.
export function markTurnEnded(map: UnseenTurns, tabId: string, visibleIds: readonly string[]): UnseenTurns {
  if (visibleIds.includes(tabId) || map[tabId] === true) return map;
  return { ...map, [tabId]: true };
}

// La pestaña se miró (se activó), se cerró o empezó otro turno: ya no hay nada sin ver.
export function clearUnseenTurn(map: UnseenTurns, tabId: string): UnseenTurns {
  if (map[tabId] !== true) return map;
  const { [tabId]: _seen, ...rest } = map;
  return rest;
}
