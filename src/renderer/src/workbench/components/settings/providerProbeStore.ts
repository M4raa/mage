import { create } from 'zustand';
import type { ProviderProbeParams, ProviderProbeResult } from '@shared/ipc';
import { describeError } from '../../describeError';

// Sondeo de los proveedores (su ejecutable o su endpoint y los modelos que ofrecen). Vive aquí, y no en cada ficha,
// porque lo leen dos sitios a la vez: la lista de Proveedores y el contador de problemas de la navegación. Se sondea
// UNA vez por apertura de Ajustes (`probeAll`) y a mano con «Comprobar» (`probe`).

export interface ProbeState {
  readonly loading: boolean;
  readonly result: ProviderProbeResult | null;
  // El sondeo en sí no pudo ni ejecutarse (IPC): no es un fallo del proveedor, es del canal.
  readonly failure: string | null;
}

// Lo que se sondeó: el id y la URL con la que se hizo (cambiarla es justo el momento de volver a comprobar).
export interface ProbeRequest {
  readonly id: string;
  readonly baseUrl: string | null;
}

type ProbeSlot = ProbeState & { readonly baseUrl: string | null };

export interface ProviderProbeApi {
  readonly probeProvider: (params: ProviderProbeParams) => Promise<ProviderProbeResult>;
}

interface ProviderProbeStoreState {
  readonly probes: Readonly<Record<string, ProbeSlot>>;
  // Sondea los que aún no tienen resultado con esa URL; llamarlo otra vez en la misma apertura no repite nada.
  probeAll: (requests: readonly ProbeRequest[]) => Promise<void>;
  // Sondea uno ahora, aunque ya tenga resultado («Comprobar»).
  probe: (request: ProbeRequest) => Promise<void>;
  // Olvida todo al cerrar Ajustes: la siguiente apertura vuelve a sondear.
  reset: () => void;
}

export function createProviderProbeStore(api: ProviderProbeApi) {
  // Cada `reset` abre una generación nueva: la respuesta de una anterior llega tarde y no se guarda.
  let generation = 0;
  return create<ProviderProbeStoreState>((set, get) => {
    const write = (request: ProbeRequest, slot: ProbeState, forGeneration: number): void => {
      if (forGeneration !== generation) return;
      set((state) => ({ probes: { ...state.probes, [request.id]: { ...slot, baseUrl: request.baseUrl } } }));
    };
    const probe = async (request: ProbeRequest): Promise<void> => {
      const started = generation;
      write(request, { loading: true, result: null, failure: null }, started);
      try {
        const result = await api.probeProvider({ providerId: request.id, baseUrl: request.baseUrl });
        write(request, { loading: false, result, failure: null }, started);
      } catch (err) {
        write(request, { loading: false, result: null, failure: describeError(err) }, started);
      }
    };
    return {
      probes: {},
      probe,
      probeAll: async (requests) => {
        const pending = requests.filter((request) => {
          const known = get().probes[request.id];
          return known === undefined || known.baseUrl !== request.baseUrl;
        });
        await Promise.all(pending.map(probe));
      },
      reset: () => {
        generation += 1;
        set({ probes: {} });
      },
    };
  });
}

export const useProviderProbeStore = createProviderProbeStore({ probeProvider: (params) => window.mage.probeProvider(params) });
