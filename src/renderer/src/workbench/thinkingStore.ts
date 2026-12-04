import { create } from 'zustand';

// Pensamientos que Mage guarda de una conversación, porque el CLI los persiste VACÍOS (medido: sus bloques
// `thinking` llevan solo la firma). Store propio y no un campo del de transcripción: no vienen del mismo fichero (la
// transcripción la escribe el CLI, esto lo escribe Mage).
//
// Indexado POR SESIÓN, no de una en una: con el espacio dividido hay varios paneles hidratando a la vez y con un solo
// hueco el último `load` borraría los pensamientos del panel anterior. Cada respuesta tardía escribe en SU clave y
// ninguna puede pisar a otra.
export interface ThinkingStoreState {
  readonly textsBySession: Readonly<Record<string, readonly string[]>>;
  load: (sessionId: string) => Promise<void>;
}

export const useThinkingStore = create<ThinkingStoreState>((set) => ({
  textsBySession: {},
  load: async (sessionId) => {
    if (sessionId.length === 0) return;
    try {
      const texts = await window.mage.readThinking(sessionId);
      set((s) => ({ textsBySession: { ...s.textsBySession, [sessionId]: texts } }));
    } catch (err) {
      // No es critico: sin esto el bloque "▸ Pensó" se queda como estaba, sin cuerpo. Se traza igual.
      console.warn('No se pudieron leer los pensamientos guardados:', err);
    }
  },
}));
