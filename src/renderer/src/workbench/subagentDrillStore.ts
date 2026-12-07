import { create } from 'zustand';

// Petición de abrir el detalle de UN subagente en el panel Subagentes (la hace su pestaña de encima del input). El panel
// la atiende al montarse o al llegar, y la borra.

export interface SubagentDrillRequest {
  readonly tabId: string;
  readonly toolUseId: string;
}

interface SubagentDrillState {
  readonly request: SubagentDrillRequest | null;
  readonly requestDrill: (request: SubagentDrillRequest) => void;
  readonly clearRequest: () => void;
}

export const useSubagentDrillStore = create<SubagentDrillState>()((set) => ({
  request: null,
  requestDrill: (request) => set({ request }),
  clearRequest: () => set({ request: null }),
}));
