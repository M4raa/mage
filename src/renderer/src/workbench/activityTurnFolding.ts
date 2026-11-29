import type { Block } from './types';

// Turnos plegables del panel Actividad. Puro: el componente solo guarda `manual` (lo que el usuario abrió o cerró
// a mano) por pestaña, sin persistirlo.

// Elecciones manuales por clave de turno: `true` abierto, `false` cerrado. Sin entrada, manda el valor por defecto.
export type ManualTurnState = Readonly<Record<string, boolean>>;

// Por defecto solo está abierto el turno en curso, que siempre es el último (o el último si no hay ninguno en curso).
// Al llegar un turno nuevo, el anterior deja de ser el último y se pliega salvo que el usuario lo abriera a mano.
export function isTurnOpen(key: string, lastKey: string | null, manual: ManualTurnState): boolean {
  return manual[key] ?? key === lastKey;
}

// Nuevo estado manual tras pulsar la cabecera de `key`: invierte lo que se estaba viendo.
export function toggledManual(manual: ManualTurnState, key: string, lastKey: string | null): ManualTurnState {
  return { ...manual, [key]: !isTurnOpen(key, lastKey, manual) };
}

// Número de cada paso dentro de su turno (1, 2, 3…), alineado con `steps`. Una herramienta de subagente va sin número
// y no gasta el contador: cuelga del paso del subagente.
export function stepNumbers(steps: readonly Block[]): readonly (number | null)[] {
  let next = 1;
  return steps.map((step) => {
    if (step.kind === 'tool' && step.parentToolUseId !== null) return null;
    const number = next;
    next += 1;
    return number;
  });
}
