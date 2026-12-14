// El único fichero del módulo que carga Electron; no tiene test unitario (lo cubre el spike).
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { app, BaseWindow, nativeImage, net, screen, session, WebContentsView } from 'electron';
import { isUnderCliScratchpad } from '../files/cliScratchpad';
import type { ImageDeps } from './annotatedCapture';
import { ISOLATED_WEB_PREFERENCES } from './isolationConfig';
import type { BrowserDeps } from './isolatedBrowser';
import { HIDDEN_DEFAULT_BOUNDS, type PlacementWindow } from './viewPlacement';

export const electronBrowserDeps: BrowserDeps = {
  createSession: (partition) => session.fromPartition(partition),
  createView: (browserSession) =>
    new WebContentsView({ webPreferences: { ...ISOLATED_WEB_PREFERENCES, session: browserSession } }),
  now: () => new Date(),
  realpath: (target) => realpathSync.native(target),
  // El scratchpad del CLI, la misma segunda raíz que acepta el visor de ficheros. La ruta llega ya real; el temp se resuelve igual.
  isAllowedOutsideRoot: (realPath) => isUnderCliScratchpad(realpathSync.native(app.getPath('temp')), realPath),
  // Sin `bypassCustomProtocolHandlers` volvería al manejador `file` de la partición (bucle).
  serveFile: (realPath) => net.fetch(pathToFileURL(realPath).href, { bypassCustomProtocolHandlers: true }),
  imageFromPng: (png) => nativeImage.createFromBuffer(png),
};

export const electronImageDeps: ImageDeps = {
  fromBitmap: (data, size) => nativeImage.createFromBitmap(data, size),
};

// Ventana de aparcamiento (medido en Windows con Electron 44.4.5): EN pantalla para que Chromium pinte la vista,
// invisible (opacidad 0), sin ratón, sin barra de tareas, no enfocable y mostrada sin activar. En Linux `setOpacity`
// no hace nada, así que va fuera de pantalla (sin medir).
const PARKING_SIZE = { width: HIDDEN_DEFAULT_BOUNDS.width, height: HIDDEN_DEFAULT_BOUNDS.height };
const LINUX_OFFSCREEN = -32000;
export function createParkingWindow(): PlacementWindow {
  const { x, y } = screen.getPrimaryDisplay().workArea;
  const offscreen = process.platform === 'linux';
  const window = new BaseWindow({
    show: false, frame: false, skipTaskbar: true, focusable: false,
    x: offscreen ? LINUX_OFFSCREEN : x, y: offscreen ? LINUX_OFFSCREEN : y, ...PARKING_SIZE,
  });
  window.setOpacity(0);
  window.setIgnoreMouseEvents(true);
  window.showInactive();
  return window;
}
