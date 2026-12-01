// Lógica pura de los campos de Ajustes (sin React ni store), para poder probarla sola.

export interface IntegerLimits {
  readonly min: number;
  readonly max: number;
}

const INTEGER_PATTERN = /^-?\d+$/;

// Qué hace la confirmación en la línea con una tecla. Escape la cierra y NO sube al diálogo: si subiera, cerraría
// Ajustes entero en vez de solo la pregunta. Cualquier otra tecla sigue su camino.
export function confirmKeyAction(key: string): 'cancel' | null {
  return key === 'Escape' ? 'cancel' : null;
}

// Convierte lo que el usuario ha escrito en un entero dentro de los límites. Un borrador vacío, no numérico o
// decimal no es un valor (devuelve null, y el campo vuelve al que tenía); uno fuera de rango se acota. Acotar aquí
// y no solo en el store evita que `3` en un campo de mínimo 4 000 se pierda sin más.
export function parseBoundedInteger(draft: string, limits: IntegerLimits): number | null {
  if (limits.min > limits.max) throw new Error(`Límites inválidos: min=${limits.min} es mayor que max=${limits.max}`);
  const text = draft.trim();
  if (!INTEGER_PATTERN.test(text)) return null;
  return Math.min(limits.max, Math.max(limits.min, Number(text)));
}
