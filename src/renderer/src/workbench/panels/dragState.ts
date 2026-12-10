import { create } from 'zustand';
import type { PanelDefinition } from './panelRegistry';

// Qué icono se está arrastrando AHORA MISMO. Es estado de UI de verdad (lo pintan todas las zonas de suelta a la vez),
// así que vive en un store y no en una variable de módulo. El sitio de suelta se RESERVA al empezar el arrastre y no
// cambia mientras dura; el `dragover` solo resalta. Lo comparten los iconos de panel y los avatares de cuenta, cada uno
// con su store. Ver docs/arquitectura/interfaz.md#invariantes-y-trampas.
export interface DragState<T> {
  readonly dragging: T | null;
  start: (item: T) => void;
  end: () => void;
}

export function createDragStore<T>() {
  return create<DragState<T>>((set) => ({
    dragging: null,
    start: (item) => set({ dragging: item }),
    end: () => set({ dragging: null }),
  }));
}

export const usePanelDragStore = createDragStore<PanelDefinition>();
