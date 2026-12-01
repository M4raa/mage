import { reduceEvent, useWorkbenchStore } from './workbenchStore';
import { disposeTranscriptStore, transcriptStoreForTab, type TranscriptStoreState } from './transcriptStore';
import type { StoreApi, UseBoundStore } from 'zustand';
import { transcriptToBlocks } from './transcriptToBlocks';
import { usePanelLayoutStore } from './panelLayoutStore';
import { PANEL_REGISTRY } from './panels/panelRegistry';
import { notify, useNotificationStore } from './notificationStore';
import { useCodexAppsStore } from './codexAppsStore';
import { useMcpStore } from './mcpStore';
import { useTaskStore } from './tasks/taskStore';
import { restoreTabs, toPersistedWorkspace } from './workspaceView';
import { t } from '../i18n/uiLanguage';
import { usageHistorySource } from './usageHistorySource';
import { sweepIdleSessions } from './idleSessionCloser';
import { linkOpener } from './linkOpener';
import { artifactsSource } from './artifactsSource';
import { launchCardIpc } from './launchCards';
import { SEARCH_ENTRIES } from './components/settings/settingsSearch';

// Asidero SOLO de desarrollo para `pnpm verify:gui`: deja medir el DOM del chat sin gastar un turno
// real ni spawnear el CLI. Sin el, el harness no puede hidratar una conversacion (el store de Zustand
// es de ambito de modulo, el preload solo expone suscripciones que dispara `main`, y las
// transcripciones se resuelven desde `homedir()`, no desde el perfil aislado del harness).
//
// NO entra en el bundle de produccion: `App.tsx` lo carga con un import DINAMICO bajo
// `import.meta.env.DEV`, que Vite reemplaza por `false` al construir, asi que Rollup elimina la rama y
// el modulo entero. Comprobado en el "hecho" de la Fase A con `grep __mageDev out/renderer/assets`.
export interface MageDevBridge {
  readonly codexAppsStore: typeof useCodexAppsStore;
  // El harness pone en él el estado de un servidor MCP (p. ej. uno que falla) sin arrancar ningún CLI, y lo devuelve al acabar.
  readonly mcpStore: typeof useMcpStore;
  readonly store: typeof useWorkbenchStore;
  // 4.1: ya no hay un store global, hay uno por pestaña. El puente entrega el de la ACTIVA, que es lo
  // que el harness siempre quiso decir (mide el panel enfocado) — asi sus llamadas no cambian.
  readonly transcriptStore: UseBoundStore<StoreApi<TranscriptStoreState>>;
  // El de una pestaña CONCRETA: con el workspace dividido hay dos paneles hidratando a la vez y "el
  // activo" ya no alcanza para montar ese estado (comprobacion de 4.3).
  readonly transcriptStoreFor: typeof transcriptStoreForTab;
  // La restauracion del harness libera tambien los listeners de las pestañas ficticias que retiro.
  readonly disposeTranscriptStore: typeof disposeTranscriptStore;
  readonly toPersistedWorkspace: typeof toPersistedWorkspace;
  // `window.mage` no se puede sustituir, así que el harness restaura un workspace inventado por el mapeo real.
  readonly restoreTabs: typeof restoreTabs;
  readonly transcriptToBlocks: typeof transcriptToBlocks;
  // El reducer REAL de eventos del motor. Con el, el harness puede inyectar un evento (p.ej. un
  // `permission_request` de AskUserQuestion) sin sesion viva: `handleEvent` no vale, porque resuelve la
  // pestaña por `sessionId` y una conversacion recien abierta todavia no tiene ninguno.
  readonly reduceEvent: typeof reduceEvent;
  // Layout de paneles + catalogo. Con los dos, el harness puede montar el estado que reporta un
  // usuario ("nueve iconos apilados en una columna") en vez de esperar a toparselo por casualidad.
  readonly panelStore: typeof usePanelLayoutStore;
  readonly panelRegistry: typeof PANEL_REGISTRY;
  // Notificaciones propias: el harness inyecta avisos (sin cerrar una pestaña de verdad) y vacia el store
  // al acabar cada comprobacion.
  readonly notify: typeof notify;
  readonly notifications: typeof useNotificationStore;
  // Tareas (F8): el harness enlaza una tarea a una pestaña ficticia para medir su franja sin lanzar nada.
  readonly taskStore: typeof useTaskStore;
  // verify:gui: textos en el idioma activo desde las funciones que corren en el renderer (Z06).
  readonly t: typeof t;
  // El harness siembra el historial de «Cuentas y consumo» sustituyendo `load` (y lo devuelve al acabar).
  readonly usageHistorySource: typeof usageHistorySource;
  // Punto 23: el harness barre unas pestañas concretas con un reloj adelantado.
  readonly sweepIdleSessions: typeof sweepIdleSessions;
  // El harness espía cómo se abre fuera un enlace del chat (y así no abre el navegador del sistema).
  readonly linkOpener: typeof linkOpener;
  // El harness siembra la lista de artifacts y la visibilidad de una tarjeta (y lo devuelve al acabar).
  readonly artifactsSource: typeof artifactsSource;
  // El harness espía «Lanzar» y «Cancelar» de la tarjeta de una delegada (y así no llega nada a main).
  readonly launchCardIpc: typeof launchCardIpc;
  // El índice de la búsqueda de Ajustes: el harness comprueba que cada etiqueta visible está en él.
  readonly settingsSearchEntries: typeof SEARCH_ENTRIES;
}

(window as unknown as { __mageDev?: MageDevBridge }).__mageDev = {
  codexAppsStore: useCodexAppsStore,
  mcpStore: useMcpStore,
  store: useWorkbenchStore,
  // Getter, no valor: la pestaña activa cambia durante la propia verificacion.
  get transcriptStore() {
    return transcriptStoreForTab(useWorkbenchStore.getState().activeTabId);
  },
  transcriptStoreFor: transcriptStoreForTab,
  disposeTranscriptStore,
  toPersistedWorkspace,
  restoreTabs,
  transcriptToBlocks,
  reduceEvent,
  panelStore: usePanelLayoutStore,
  panelRegistry: PANEL_REGISTRY,
  notify,
  notifications: useNotificationStore,
  taskStore: useTaskStore,
  t,
  usageHistorySource,
  sweepIdleSessions,
  linkOpener,
  artifactsSource,
  launchCardIpc,
  settingsSearchEntries: SEARCH_ENTRIES,
};
