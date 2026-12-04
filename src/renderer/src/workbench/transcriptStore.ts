import { create, type UseBoundStore, type StoreApi } from 'zustand';
import type { TranscriptEntry, TranscriptParseError, TranscriptTailPosition } from '@shared/transcripts';
import { TRANSCRIPT_TAIL_START } from '@shared/transcripts';
import type { OpenTranscriptParams, TranscriptBatchPayload } from '@shared/ipc';
import { renderLocalized } from '@shared/i18n/localizedText';
import { t } from '../i18n/uiLanguage';
import { describeError } from './describeError';

export interface TranscriptStoreState {
  // Id de la lectura activa; lo genera el renderer y ES la identidad (filtra los mensajes del canal).
  // Se fija ANTES de invocar main -> ningun lote/error puede llegar antes de que el store lo conozca
  // (el error por fichero inexistente se emite de forma sincrona en main, sin espera de I/O).
  readonly transcriptId: string | null;
  readonly entries: readonly TranscriptEntry[];
  readonly errors: readonly TranscriptParseError[];
  readonly isFinal: boolean;
  // Solo se tiene la COLA de una lectura entera (lote `tail`): ya se puede pintar el final, pero no está completa.
  readonly tailOnly: boolean;
  readonly totalLinesSoFar: number;
  // Posición de reanudación tras el último lote recibido. `refresh()` la manda de vuelta a main en vez de releer el
  // fichero entero desde el principio en cada turno.
  readonly tailPosition: TranscriptTailPosition;
  readonly errorMessage: string | null;
  // El error es que la conversacion no existe en la cuenta (Codex o agy), no un fallo de lectura.
  readonly missing: boolean;
  // Ultimos params abiertos: permiten reintentar (refresh) sin que el panel tenga que conocerlos.
  readonly lastParams: OpenTranscriptParams | null;
  // Abre la transcripción de una sesión DESDE EL PRINCIPIO; cancela cualquier lectura anterior en curso. Para una
  // sesión NUEVA (cambio de pestaña); para releer la misma, `refresh()`.
  open: (params: OpenTranscriptParams) => Promise<void>;
  // Continúa la ÚLTIMA transcripción abierta desde donde se dejó (no relee desde el principio): útil cuando el
  // fichero aún no existía al primer intento (posición 0, equivalente a abrir) o para ver lo más reciente de una
  // sesión en vivo. No hace nada si no se abrió ninguna.
  refresh: () => void;
  // Cancela la lectura en curso (p. ej. al cambiar de pestaña o cerrar el panel de logs).
  cancel: () => void;
  // Pide a main lo anterior a la cola de una lectura entera (lote `tail`). Lo llama el hilo al pintar las primeras filas:
  // pedirlo antes hacía que ese lote grande se procesara en el renderer delante del primer pintado (medido: una tarea de
  // 212 ms). Sin nadie que lo llame, lo pide el propio store pasado `EARLIER_FALLBACK_MS`. No hace nada si no espera.
  continueEarlier: () => void;
}

// Estado que un lote entrante añade al que ya hay. PURO (estado + payload -> parche), para poder
// probar la acumulacion sin Electron ni `window`. Devuelve un parche VACIO cuando el lote no es de
// esta lectura (otra instancia del store, o una apertura ya reemplazada): filtrar aqui dentro y no
// antes es lo que cierra la carrera — el filtro y la acumulacion tienen que mirar la MISMA
// instantanea, y con dos lotes en el mismo tick la de `getState()` ya esta vieja.
export function applyTranscriptBatch(
  current: Pick<TranscriptStoreState, 'transcriptId' | 'entries' | 'errors'>,
  payload: TranscriptBatchPayload,
): Partial<TranscriptStoreState> {
  if (current.transcriptId !== payload.transcriptId) return {};
  // Fallo terminal de lectura (fichero inexistente, error de FS): cierra la carga con el mensaje.
  if (payload.error !== undefined) return { errorMessage: renderLocalized(t, payload.error), isFinal: true, missing: payload.missing === true };
  if (payload.batch === undefined) return {};
  const batch = payload.batch;
  return {
    entries: batch.reset ? [...batch.entries] : [...current.entries, ...batch.entries],
    errors: batch.reset ? [...batch.errors] : [...current.errors, ...batch.errors],
    isFinal: batch.isFinal,
    tailOnly: batch.tail === true,
    totalLinesSoFar: batch.totalLinesSoFar,
    // Posición tras ESTE lote (ya acumulada desde main si esta lectura era una reanudación): guardarla en cada lote,
    // no solo al final, deja el estado siempre consistente.
    tailPosition: { bytesRead: batch.bytesReadSoFar, rawLineNumber: batch.rawLineNumber, totalLinesSoFar: batch.totalLinesSoFar },
  };
}

// Respaldo: una lectura con la cola recibida pide lo anterior aunque ningún hilo lo haya hecho (una cola sin filas
// visibles, un store que solo leen Logs o Contexto).
const EARLIER_FALLBACK_MS = 1_000;

type BatchListener = (payload: TranscriptBatchPayload) => void;

// UNA suscripción al canal de lotes para todos los stores: cada oyente que cruza el `contextBridge` recibe su propia
// copia del lote, y con una por pestaña una transcripción grande se copiaba tantas veces como pestañas abiertas (medido:
// ~80 ms por copia con 12 000 entradas). Los oyentes de aquí reciben el mismo objeto.
export function createTranscriptBatchHub(subscribe: (listener: BatchListener) => () => void): { add: (listener: BatchListener) => () => void } {
  const listeners = new Set<BatchListener>();
  let unsubscribe: (() => void) | null = null;
  const dispatch = (payload: TranscriptBatchPayload): void => {
    for (const listener of listeners) listener(payload);
  };
  return {
    add: (listener) => {
      listeners.add(listener);
      unsubscribe ??= subscribe(dispatch);
      return () => {
        listeners.delete(listener);
        if (listeners.size > 0 || unsubscribe === null) return;
        unsubscribe();
        unsubscribe = null;
      };
    },
  };
}

const batchHub = createTranscriptBatchHub((listener) => window.mage.onTranscriptBatch(listener));

// Factoría de stores de transcripción: cada instancia mantiene UNA lectura activa y recibe los lotes del canal (por
// `batchHub`) filtrando por SU propio transcriptId (UUID), así que conviven varias (la principal y la del detalle de
// subagentes) ignorando mutuamente los lotes de la otra.
// Lo ya leído de cada sesión, POR INSTANCIA de store: con la caché, `open()` de una sesión ya leída reanuda igual que
// `refresh()` (misma lectura incremental) en vez de releer el .jsonl desde el byte cero. Se guarda por sessionId y no
// por pestaña: es la SESIÓN la que tiene un fichero y un offset. Ver docs/arquitectura/interfaz-chat.md#invariantes-y-trampas.
interface CachedTranscript {
  readonly entries: TranscriptStoreState['entries'];
  readonly errors: TranscriptStoreState['errors'];
  readonly totalLinesSoFar: number;
  readonly tailPosition: TranscriptStoreState['tailPosition'];
}

// Un store y su cancelacion. La cancelacion hace falta porque hay un store POR PESTAÑA y cada uno
// tiene su oyente en `batchHub`: sin quitarlo al cerrar la pestaña, el oyente y las entradas ya
// leidas se quedarian vivos para siempre.
interface TranscriptStoreHandle {
  readonly use: UseBoundStore<StoreApi<TranscriptStoreState>>;
  readonly dispose: () => void;
}

function createTranscriptStore(): TranscriptStoreHandle {
  const readSoFar = new Map<string, CachedTranscript>();
  // Lectura cuya cola ya llegó y que aún no ha pedido lo anterior, y su respaldo por tiempo.
  let awaitingEarlier: string | null = null;
  let earlierFallback: ReturnType<typeof setTimeout> | null = null;
  const stopAwaitingEarlier = (): void => {
    awaitingEarlier = null;
    if (earlierFallback !== null) clearTimeout(earlierFallback);
    earlierFallback = null;
  };
  const awaitEarlier = (transcriptId: string): void => {
    stopAwaitingEarlier();
    awaitingEarlier = transcriptId;
    earlierFallback = setTimeout(() => useStore.getState().continueEarlier(), EARLIER_FALLBACK_MS);
  };

  const useStore = create<TranscriptStoreState>((set, get) => ({
    transcriptId: null,
    entries: [],
    errors: [],
    isFinal: false,
    tailOnly: false,
    totalLinesSoFar: 0,
    tailPosition: TRANSCRIPT_TAIL_START,
    errorMessage: null,
    missing: false,
    lastParams: null,

    open: async (params) => {
      get().cancel(); // cancela la lectura anterior en main (evita fugas de fs.ReadStream)
      // Id generado AQUI y fijado de forma sincrona antes del invoke: cierra la carrera por la que un
      // error/lote temprano llegaba antes de conocer el id y se descartaba (colgaba en "Cargando…").
      const transcriptId = crypto.randomUUID();
      // Si ya se leyó esta sesión en esta instancia, se retoman sus entradas y su offset en vez de empezar de cero.
      const cached = readSoFar.get(params.sessionId);
      set({
        transcriptId,
        entries: cached?.entries ?? [],
        errors: cached?.errors ?? [],
        isFinal: false,
        tailOnly: false,
        totalLinesSoFar: cached?.totalLinesSoFar ?? 0,
        tailPosition: cached?.tailPosition ?? TRANSCRIPT_TAIL_START,
        errorMessage: null,
        missing: false,
        lastParams: params,
      });
      try {
        await window.mage.openTranscript(transcriptId, { ...params, resumeFrom: get().tailPosition });
      } catch (err) {
        // Si otra apertura ya reemplazo esta (el transcriptId cambio), ignora este fallo tardio.
        if (get().transcriptId !== transcriptId) return;
        set({ errorMessage: err instanceof Error ? describeError(err) : String(err), isFinal: true });
      }
    },

    // NO reinicia `entries`, `errors` ni `tailPosition`: continúa desde la posición del último lote recibido (lectura
    // incremental). Con `tailPosition` en cero (nunca se leyó nada, o el primer intento falló por fichero
    // inexistente) equivale a `open()`.
    refresh: () => {
      const { lastParams, tailPosition } = get();
      if (lastParams === null) return;
      get().cancel();
      const transcriptId = crypto.randomUUID();
      set({ transcriptId, isFinal: false, tailOnly: false, errorMessage: null, missing: false });
      void window.mage.openTranscript(transcriptId, { ...lastParams, resumeFrom: tailPosition }).catch((err: unknown) => {
        if (get().transcriptId !== transcriptId) return;
        set({ errorMessage: err instanceof Error ? describeError(err) : String(err), isFinal: true });
      });
    },

    cancel: () => {
      const { transcriptId } = get();
      stopAwaitingEarlier();
      if (transcriptId !== null) void window.mage.cancelTranscript(transcriptId);
      set({ transcriptId: null });
    },

    // En el fotograma siguiente: quien lo llama acaba de montar las filas de la cola y ese fotograma aún no se ha pintado.
    continueEarlier: () => {
      const transcriptId = awaitingEarlier;
      if (transcriptId === null) return;
      stopAwaitingEarlier();
      requestAnimationFrame(() => {
        if (get().transcriptId !== transcriptId) return;
        window.mage.continueTranscript(transcriptId).catch((err: unknown) => {
          if (get().transcriptId !== transcriptId) return;
          set({ errorMessage: err instanceof Error ? describeError(err) : String(err), isFinal: true });
        });
      });
    },
  }));

  // Suscripción ÚNICA a nivel de instancia (no por componente): acumula lotes del transcriptId activo e ignora los
  // que lleguen para OTRO transcriptId (otra instancia, o una apertura ya reemplazada). Guarda de entorno: el
  // registro de paneles importa este módulo y los tests de lógica corren en Node sin `window`; sin la guarda,
  // crear el store rompería `pnpm test` aunque nadie invoque `render()`. En Electron `window.mage` siempre existe.
  let unsubscribe: (() => void) | null = null;
  if (typeof window !== 'undefined') {
    // Actualizador FUNCIONAL: leer el estado con getState() antes de setState hacia que dos lotes del
    // mismo tick escribieran los dos sobre la misma instantanea, y el segundo perdia las entradas del
    // primero. No se habia observado, pero es una carrera real y el arreglo cuesta una linea.
    unsubscribe = batchHub.add((payload) => {
      if (useStore.getState().transcriptId !== payload.transcriptId) return;
      useStore.setState((current) => applyTranscriptBatch(current, payload));
      if (payload.batch?.tail === true) awaitEarlier(payload.transcriptId);
      // La cache se refresca con lo que acaba de quedar en el store (P11). Se hace AQUI y no en
      // `open`/`refresh` porque es el unico punto por el que pasan todas las lecturas.
      const s = useStore.getState();
      const sessionId = s.lastParams?.sessionId;
      if (sessionId !== undefined) {
        readSoFar.set(sessionId, { entries: s.entries, errors: s.errors, totalLinesSoFar: s.totalLinesSoFar, tailPosition: s.tailPosition });
      }
    });
  }

  return {
    use: useStore,
    dispose: () => {
      useStore.getState().cancel();
      if (unsubscribe !== null) unsubscribe();
      readSoFar.clear();
    },
  };
}

// UNA instancia por pestaña, no una global: con un solo store siguiendo a `activeTabId`, en un espacio dividido el
// panel NO enfocado leería la transcripción del enfocado, su hidratación nunca coincidiría y se quedaría con el chat
// vacío teniendo historial en disco.
//
// Quien pide el store decide QUÉ pestaña le toca a través de `usePaneTabId()` (`usePaneTranscriptStore` en
// paneContext.ts): dentro de un `ChatPane`, la suya; fuera (paneles del dock, Logs, Contexto y la StatusBar), la
// ACTIVA, que por invariante es la del panel enfocado.
const storesByTab = new Map<string, TranscriptStoreHandle>();

export function transcriptStoreForTab(tabId: string): UseBoundStore<StoreApi<TranscriptStoreState>> {
  const existing = storesByTab.get(tabId);
  if (existing !== undefined) return existing.use;
  const created = createTranscriptStore();
  storesByTab.set(tabId, created);
  return created.use;
}

// La llama `closeTab`, con el mismo motivo que los `without(...)` de sus mapas por pestaña: sin esto el store de cada
// pestaña cerrada se queda con sus entradas en memoria y con su oyente del canal corriendo en cada lote.
export function disposeTranscriptStore(tabId: string): void {
  const handle = storesByTab.get(tabId);
  if (handle === undefined) return;
  storesByTab.delete(tabId);
  handle.dispose();
}

// Store dedicado al detalle de subagentes: abrir un subagente no pisa la transcripción principal, así que el usuario
// vuelve a ella al cerrar el overlay sin recargar. Es UNO para toda la app porque el overlay también lo es: solo se
// puede ver un subagente a la vez.
export const useSubagentTranscriptStore = createTranscriptStore().use;
