import { create } from 'zustand';
import type { PanelDefinition } from './panelRegistry';

// Qué icono de panel se está arrastrando AHORA MISMO. Es estado de UI de verdad (lo pintan todas las zonas de suelta
// a la vez), así que vive en un store y no en una variable de módulo. El sitio de suelta se RESERVA al empezar el
// arrastre y no cambia mientras dura; el `dragover` solo resalta. Ver docs/arquitectura/interfaz.md#invariantes-y-trampas.
export interface PanelDragState {
  readonly dragging: PanelDefinition | null;
  start: (panel: PanelDefinition) => void;
  end: () => void;
}

export const usePanelDragStore = create<PanelDragState>((set) => ({
  dragging: null,
  start: (panel) => set({ dragging: panel }),
  end: () => set({ dragging: null }),
}));
