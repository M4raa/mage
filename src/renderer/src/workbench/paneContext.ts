import { createContext, useContext } from 'react';
import type { StoreApi, UseBoundStore } from 'zustand';
import { useWorkbenchStore } from './workbenchStore';
import { transcriptStoreForTab, type TranscriptStoreState } from './transcriptStore';

// Qué conversación pinta CADA panel del centro cuando el espacio de trabajo está dividido.
//
// Un contexto y no una prop: `BlockChat` y `PromptBar` leen el estado del motor por `tabId` en una veintena de
// selectores repartidos entre cinco subcomponentes, y un contexto cambia la respuesta a «¿de qué pestaña hablo?» en
// un solo sitio.
//
// Sin proveedor (todo lo que vive FUERA del centro: dock, lateral, atajos, widget) vale el `activeTabId` global, que
// por invariante es SIEMPRE el del panel enfocado: dividir no obliga a tocar ninguno de esos consumidores.
const PaneTabContext = createContext<string | null>(null);

export const PaneTabProvider = PaneTabContext.Provider;

export function usePaneTabId(): string {
  const fromPane = useContext(PaneTabContext);
  const globalActive = useWorkbenchStore((s) => s.activeTabId);
  return fromPane ?? globalActive;
}

// El store de transcripción que le toca a quien pregunta. Misma regla que `usePaneTabId`: dentro de un `ChatPane` es
// la conversación de ESE panel (el panel no enfocado de una división hidrata con su propia transcripción); fuera es
// la pestaña ACTIVA, que es lo que significan Logs, Contexto, Agentes y la StatusBar.
//
// Devuelve el hook, no el estado: el llamador aplica su propio selector y solo se re-renderiza con lo que mira. Que
// la identidad del hook cambie al cambiar de pestaña es correcto: zustand se apoya en `useSyncExternalStore`, que se
// re-suscribe cuando cambia la función de suscripción.
export function usePaneTranscriptStore(): UseBoundStore<StoreApi<TranscriptStoreState>> {
  return transcriptStoreForTab(usePaneTabId());
}
