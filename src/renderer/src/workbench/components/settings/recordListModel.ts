// Lógica pura de la lista de registros de Ajustes: filtrar, agrupar, contar y decidir qué registro queda abierto.
// `RecordList.tsx` solo la pinta. Los registros se identifican por su id (una cadena).

export const ALL_FILTER_ID = 'all';

export interface RecordFilter<T> {
  readonly id: string;
  readonly label: string;
  readonly test: (item: T) => boolean;
}

// Lo mínimo que estas funciones necesitan de la especificación de la lista.
export interface FilterableSpec<T> {
  readonly row: (item: T) => { readonly title: string; readonly sub?: string };
  readonly filters?: readonly RecordFilter<T>[];
  // Texto que también encuentra el buscador aunque la fila no lo pinte (p. ej. el autor o el marketplace).
  readonly searchText?: (item: T) => string;
}

export interface RecordQuery {
  readonly filterId: string;
  readonly query: string;
}

export interface RecordGroup<T> {
  readonly name: string;
  readonly items: readonly T[];
}

// Aplica el filtro elegido y el texto buscado (en el título y en el resumen de la fila, sin distinguir
// mayúsculas). Un filtro que la lista no declara es un error de quien lo pidió, no un «no coincide».
export function filterRecords<T>(items: readonly T[], { filterId, query }: RecordQuery, spec: FilterableSpec<T>): T[] {
  const filter = filterId === ALL_FILTER_ID ? undefined : spec.filters?.find((candidate) => candidate.id === filterId);
  if (filterId !== ALL_FILTER_ID && filter === undefined) {
    throw new Error(`Filtro de la lista desconocido: ${JSON.stringify(filterId)}`);
  }
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (filter !== undefined && !filter.test(item)) return false;
    if (needle.length === 0) return true;
    const row = spec.row(item);
    return `${row.title} ${row.sub ?? ''} ${spec.searchText?.(item) ?? ''}`.toLowerCase().includes(needle);
  });
}

// Agrupa conservando el orden de llegada dentro de cada grupo. Los grupos de `order` van primero y en ese orden
// (solo los que tienen registros); los que `order` no nombra, al final, en el orden en que aparecen.
export function groupRecords<T>(items: readonly T[], groupOf: (item: T) => string, order: readonly string[] = []): RecordGroup<T>[] {
  const byName = new Map<string, T[]>();
  for (const item of items) {
    const name = groupOf(item);
    const bucket = byName.get(name);
    if (bucket === undefined) byName.set(name, [item]);
    else bucket.push(item);
  }
  const known = order.filter((name) => byName.has(name));
  const unknown = [...byName.keys()].filter((name) => !order.includes(name));
  return [...known, ...unknown].map((name) => ({ name, items: byName.get(name) ?? [] }));
}

// Cuántos registros cumple cada filtro (el recuento junto a su botón).
export function countByFilter<T>(items: readonly T[], filters: readonly RecordFilter<T>[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const filter of filters) counts[filter.id] = items.filter(filter.test).length;
  return counts;
}

// Qué registro está abierto: ninguno mientras se crea uno nuevo; el elegido si sigue en la lista y, si no, el primero.
export function resolveSelection(ids: readonly string[], selectedId: string | null, adding: boolean): string | null {
  if (adding) return null;
  if (selectedId !== null && ids.includes(selectedId)) return selectedId;
  return ids[0] ?? null;
}

// Si el borrador de un registro que ya existe difiere de su original. Sin cambios, Guardar está apagado. Los borradores
// son serializables (contrato de `RecordListSpec`) y se construyen con el mismo orden de campos, así que basta JSON.
export function isDraftChanged<D>(original: D, draft: D): boolean {
  return JSON.stringify(original) !== JSON.stringify(draft);
}

// Qué registro queda abierto tras guardar: el id que devuelve `save` (un renombrado lo cambia) o, sin él, el mismo.
export function selectionAfterSave(currentId: string, savedId: string | undefined): string {
  return savedId === undefined || savedId.length === 0 ? currentId : savedId;
}

// Qué registro se abre al quitar `removedId` de `ids` (la lista de antes de quitarlo): el siguiente o, si era el
// último, el anterior. Nada si era el único o si no estaba.
export function nextAfterRemoval(ids: readonly string[], removedId: string): string | null {
  const index = ids.indexOf(removedId);
  if (index < 0) return null;
  return ids[index + 1] ?? ids[index - 1] ?? null;
}
