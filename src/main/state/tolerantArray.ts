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

// Esquema de lista que nunca falla: un elemento que no se entiende (un valor de una versión posterior, una entrada
// corrupta) se descarta solo, sin llevarse por delante los demás. `onDiscard` recibe cuántos, solo si hubo alguno.
export function tolerantArray<T>(item: z.ZodType<T>, onDiscard: (discarded: number) => void) {
  // `.optional()`: en zod 4 una clave ausente solo llega al transform si el esquema la admite como opcional; si no,
  // el objeto falla entero con `nonoptional`.
  return z.unknown().optional().transform((value) => {
    const { items, discarded } = keepValidItems(value, item);
    if (discarded > 0) onDiscard(discarded);
    return items;
  });
}
