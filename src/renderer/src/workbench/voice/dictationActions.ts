import type { DictationNotice, DictationState } from './useDictation';

// El aviso solo se pinta en la pestaña donde se dictó: en otra no, y al volver a ella sale.
export function noticeForTab(notice: DictationNotice | null, tabId: string): DictationNotice | null {
  return notice !== null && notice.tabId === tabId ? notice : null;
}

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
