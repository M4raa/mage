import type { DictationState } from './useDictation';

// El atajo de dictar: alterna solo si hay dictado en esta pestaña. Devuelve si se queda con la tecla.
export function dictateAction(available: boolean, toggle: () => void): boolean {
  if (!available) return false;
  toggle();
  return true;
}

// Escape cancela el dictado activo (también el que se está abriendo o cerrando) y se queda con la tecla.
export function escapeCancelsDictation(state: DictationState, key: string): boolean {
  return key === 'Escape' && state !== 'idle';
}
