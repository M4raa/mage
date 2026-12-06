import { z } from 'zod';

export interface TolerantItems<T> {
  readonly items: T[];
  readonly discarded: number;
}

// Lista de un fichero leída elemento a elemento: se quedan los que casan con `item`, en su orden, y se cuentan los
// demás. Ausente (`undefined`) es una lista vacía sin descartes; cualquier otro valor que no sea una lista, `null`
// incluido, cuenta como un descarte.
export function keepValidItems<T>(value: unknown, item: z.ZodType<T>): TolerantItems<T> {
  if (value === undefined) return { items: [], discarded: 0 };
  if (!Array.isArray(value)) return { items: [], discarded: 1 };
  const items: T[] = [];
  for (const element of value) {
    const parsed = item.safeParse(element);
    if (parsed.success) items.push(parsed.data);
  }
  return { items, discarded: value.length - items.length };
}

export interface TolerantEntries<V> {
  readonly entries: Record<string, V>;
  readonly discarded: number;
}

const ENTRY_KEY = z.string().min(1);

// Mapa de un fichero (por cuenta, por proveedor) leído entrada a entrada: se quedan las de clave no vacía cuyo valor
// casa con `entry`, en su orden, y se cuentan las demás. Ausente (`undefined`) es un mapa vacío sin descartes;
// cualquier otro valor que no sea un objeto, `null` y las listas incluidos, cuenta como un descarte.
export function keepValidEntries<V>(value: unknown, entry: z.ZodType<V>): TolerantEntries<V> {
  if (value === undefined) return { entries: {}, discarded: 0 };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { entries: {}, discarded: 1 };
  const { items, discarded } = keepValidItems(Object.entries(value), z.tuple([ENTRY_KEY, entry]));
  return { entries: Object.fromEntries(items), discarded };
}

// Esquema que nunca falla: lo que conserva `keep` y, solo si descartó algo, cuántos a `onDiscard`.
function tolerantField<T>(keep: (value: unknown) => readonly [kept: T, discarded: number], onDiscard: (discarded: number) => void) {
  // `.optional()`: en zod 4 una clave ausente solo llega al transform si el esquema la admite como opcional; si no,
  // el objeto falla entero con `nonoptional`.
  return z.unknown().optional().transform((value) => {
    const [kept, discarded] = keep(value);
    if (discarded > 0) onDiscard(discarded);
    return kept;
  });
}

// Esquema de lista que nunca falla: un elemento que no se entiende (un valor de una versión posterior, una entrada
// corrupta) se descarta solo, sin llevarse por delante los demás.
export function tolerantArray<T>(item: z.ZodType<T>, onDiscard: (discarded: number) => void) {
  return tolerantField((value) => {
    const { items, discarded } = keepValidItems(value, item);
    return [items, discarded] as const;
  }, onDiscard);
}

// Lo mismo para un mapa: una entrada con la clave vacía o un valor que no casa se descarta sola.
export function tolerantRecord<V>(entry: z.ZodType<V>, onDiscard: (discarded: number) => void) {
  return tolerantField((value) => {
    const { entries, discarded } = keepValidEntries(value, entry);
    return [entries, discarded] as const;
  }, onDiscard);
}
