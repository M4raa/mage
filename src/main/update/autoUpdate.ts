// Cableado del auto-update: lo que toca Electron, red y timers. La decision de comprobar, el texto de cada log y
// el estado que ve el usuario estan en updatePolicy.ts. main difunde el estado a todas las ventanas y pide el
// dialogo a la enfocada (o espera a que alguna recupere el foco). El updater no se instancia sin empaquetar:
// sin app-update.yml electron-updater lanza al primer acceso. ver docs/arquitectura/sistema.md#auto-update

import { app } from 'electron';
import type { AppUpdater } from 'electron-updater';
import { localized, renderForLog, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import { IDLE_UPDATE_STATE, type UpdateState } from '@shared/update';
import type { LogFn } from '../debug/logBus';
import {
  assertInstallable,
  decideCheck,
  describeEvent,
  FIRST_CHECK_DELAY_MS,
  MIN_CHECK_INTERVAL_MS,
  nextUpdateState,
  normalizeReleaseNotes,
  summarizeUpdaterMessage,
  type UpdateEvent,
} from './updatePolicy';

// Lo que el updater necesita de las ventanas.
export interface UpdateUi {
  // A todas las ventanas: el estado cambio.
  readonly broadcast: (state: UpdateState) => void;
  // A la ventana enfocada: enseña el dialogo de esa version. false = no hay ninguna enfocada.
  readonly promptFocused: (version: string) => boolean;
}

// Estado del updater del proceso, a nivel de modulo porque `autoUpdater` ya es un singleton. Si una descarga
// se cuelga sin emitir nada, `checkInFlight` queda en true hasta reiniciar (techo asumido, ver docs).
// `electron-updater` se carga en diferido, detras de la guarda de politica: el import estatico sumaba el 60 % del
// bundle de main (945 kB → 373 kB medidos).
let updaterPromise: Promise<AppUpdater> | null = null;

function updater(): Promise<AppUpdater> {
  updaterPromise ??= import('electron-updater').then((mod) => mod.autoUpdater);
  return updaterPromise;
}

// Cableado de listeners (asincrono por el import diferido): una comprobacion manual lo espera.
let wiring: Promise<void> | null = null;
let checkInFlight = false;
let lastCheckAtMs: number | null = null;
let updateState: UpdateState = IDLE_UPDATE_STATE;
// Version lista cuyo dialogo aun no ha visto ninguna ventana (se pide una sola vez por version).
let pendingPromptVersion: string | null = null;
let ui: UpdateUi | null = null;
let log: LogFn = () => undefined;

// Arranca el auto-update; se invoca una vez desde whenReady.
export function startAutoUpdate(baseLog: LogFn, updateUi: UpdateUi): void {
  log = mirrorToConsole(baseLog);
  ui = updateUi;
  const decision = decideCheck({ isPackaged: app.isPackaged, checkInFlight, lastCheckAtMs, nowMs: Date.now() });
  if (!decision.check) {
    log('debug', `Auto-update desactivado: ${decision.reason}`);
    return;
  }
  wiring = wireUpdater();
}

// «Buscar actualizaciones» del usuario: ignora el intervalo de 6 h pero no duplica una comprobacion en vuelo.
// Sin empaquetar no hay updater: se dice en el estado en vez de no hacer nada.
export async function checkForUpdatesNow(): Promise<void> {
  if (!app.isPackaged) {
    report({ kind: 'error', message: renderForLog(DEV_UPDATE_TEXT), text: DEV_UPDATE_TEXT });
    return;
  }
  if (wiring === null) throw new UserFacingError(localized('errors.update.notStarted'));
  await wiring;
  await runCheck(true);
}

const DEV_UPDATE_TEXT: LocalizedText = localized('app.update.devNoCheck');

// Estado actual, para una ventana que carga tarde o se recarga.
export function getUpdateState(): UpdateState {
  return updateState;
}

// Una ventana recupero el foco: si hay un dialogo pendiente, es su momento.
export function flushPendingUpdatePrompt(): void {
  if (pendingPromptVersion === null || ui === null) return;
  if (ui.promptFocused(pendingPromptVersion)) pendingPromptVersion = null;
}

// «Reiniciar ahora»: solo con una actualizacion descargada; si no, lanza con el estado recibido. isSilent=true (el
// instalador de un clic corre con /S, sin ninguna ventana) e isForceRunAfter=true (relanza Mage). Pasa por `before-quit`.
export function installUpdate(): void {
  assertInstallable(updateState);
  log('info', 'El usuario acepto reiniciar para actualizar');
  void updater().then((u) => u.quitAndInstall(true, true));
}

async function wireUpdater(): Promise<void> {
  const autoUpdater = await updater();

  // Los logs de electron-updater bajan a 'debug' pero no se tiran: si un update no llega, son lo unico que lo
  // explica. Pasan por summarizeUpdaterMessage porque los de error traen la respuesta HTTP entera (medido).
  autoUpdater.logger = {
    debug: (message: string) => log('debug', `[updater] ${summarizeUpdaterMessage(message)}`),
    info: (message: string) => log('debug', `[updater] ${summarizeUpdaterMessage(message)}`),
    warn: (message: string) => log('warn', `[updater] ${summarizeUpdaterMessage(message)}`),
    error: (message: string) => log('warn', `[updater] ${summarizeUpdaterMessage(message)}`),
  };

  autoUpdater.on('checking-for-update', () => report({ kind: 'checking' }));
  autoUpdater.on('update-available', (info) => report({ kind: 'available', version: info.version }));
  autoUpdater.on('update-not-available', (info) => {
    checkInFlight = false;
    report({ kind: 'notAvailable', version: info.version });
  });
  autoUpdater.on('update-downloaded', (event) => {
    checkInFlight = false;
    report({ kind: 'downloaded', version: event.version, releaseNotes: normalizeReleaseNotes(event.releaseNotes) });
  });
  autoUpdater.on('error', (error: Error) => {
    checkInFlight = false;
    report({ kind: 'error', message: error.message });
  });

  // Margen para no competir con el arranque; despues, re-comprobacion periodica (Mage es residente en el tray).
  // unref: un timer pendiente no debe retrasar la salida del proceso.
  setTimeout(() => void runCheck(), FIRST_CHECK_DELAY_MS).unref();
  setInterval(() => void runCheck(), MIN_CHECK_INTERVAL_MS).unref();
}

// El LogBus solo tiene suscriptor en desarrollo y el updater solo corre empaquetado: se refleja tambien en la
// consola de main (visible al arrancar desde una terminal). Nada sensible: versiones, URLs publicas y errores de red.
function mirrorToConsole(baseLog: LogFn): LogFn {
  return (level, message, data) => {
    baseLog(level, message, data);
    console.log(`[update:${level}] ${message}`, data ?? '');
  };
}

// Lanza una comprobacion si la politica lo permite. Se recoge el rechazo de la promesa (duplica el evento
// 'error', ya reportado) para que no sea un unhandledRejection.
async function runCheck(manual = false): Promise<void> {
  const decision = decideCheck({ isPackaged: app.isPackaged, checkInFlight, lastCheckAtMs, nowMs: Date.now(), manual });
  if (!decision.check) {
    log('debug', `Comprobacion de update omitida: ${decision.reason}`);
    return;
  }
  checkInFlight = true;
  lastCheckAtMs = Date.now();
  (await updater()).checkForUpdates().catch((err: unknown) => {
    checkInFlight = false;
    log('debug', 'La comprobacion de update termino en error (reportado por el evento "error")', {
      error: summarizeUpdaterMessage(err instanceof Error ? err.message : String(err)),
    });
  });
}

// Traduce un evento del updater a log y estado; difunde el cambio y, si queda lista una version, pide su dialogo.
function report(event: UpdateEvent): void {
  const notice = describeEvent(event);
  log(notice.level, notice.message);
  // Un evento ilegible (version vacia) no puede tumbar main desde un listener: se registra y el estado no cambia.
  try {
    applyEvent(event);
  } catch (err) {
    log('warn', `Evento de actualizacion ignorado: ${err instanceof Error ? err.message : String(err)}`);
  }
}

function applyEvent(event: UpdateEvent): void {
  const previous = updateState;
  updateState = nextUpdateState(previous, event);
  if (updateState === previous) return;
  ui?.broadcast(updateState);
  if (updateState.kind !== 'ready') return;
  if (previous.kind === 'ready' && previous.version === updateState.version) return;
  pendingPromptVersion = updateState.version;
  flushPendingUpdatePrompt();
}
