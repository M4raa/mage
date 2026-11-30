// Lógica pura del panel del navegador (D-S7): qué vista toca, el hueco en coordenadas de la ventana y cuándo revelar el panel.
import type { BrowserBounds, BrowserEntryState } from '@shared/browser';

export type BrowserPanelView =
  | { readonly kind: 'noSession' }
  | { readonly kind: 'closed'; readonly sessionId: string }
  | { readonly kind: 'open'; readonly state: BrowserEntryState };

export type BrowserStates = Readonly<Record<string, BrowserEntryState>>;

export interface ClientRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export function browserPanelViewOf(sessionId: string | undefined, states: BrowserStates): BrowserPanelView {
  if (sessionId === undefined || sessionId === '') return { kind: 'noSession' };
  const state = states[sessionId];
  if (state === undefined) return { kind: 'closed', sessionId };
  return { kind: 'open', state };
}

// Dónde se pinta el navegador: en el panel del dock, en su ventana propia (`?browserWindow=`) o en el visor de la
// pantalla «Artifacts», que no se saca a ninguna ventana.
export type BrowserPlace = 'panel' | 'window' | 'viewer';

// ¿Coloca la vista quien pregunta? El panel, solo si el navegador no está fuera; la ventana propia, solo si lo está.
// Así, mientras está fuera, el hueco del panel no la mueve. El visor, siempre que haya navegador.
export function placesView(state: BrowserEntryState | null, place: BrowserPlace): boolean {
  if (state === null) return false;
  if (place === 'viewer') return true;
  return place === 'window' ? state.poppedOut : !state.poppedOut;
}

export function indexStates(list: readonly BrowserEntryState[]): BrowserStates {
  return Object.fromEntries(list.map((state) => [state.sessionId, state]));
}

const toWindowPx = (value: number, zoomFactor: number): number => Math.max(0, Math.round(value * zoomFactor));

// El hueco se mide en px CSS del renderer; la vista nativa se coloca en DIP de la ventana (D-S3).
export function toWindowBounds(rect: ClientRect, zoomFactor: number): BrowserBounds {
  if (!Number.isFinite(zoomFactor) || zoomFactor <= 0) {
    throw new Error(`Factor de zoom inválido para colocar el navegador: ${zoomFactor}`);
  }
  return {
    x: toWindowPx(rect.left, zoomFactor),
    y: toWindowPx(rect.top, zoomFactor),
    width: toWindowPx(rect.width, zoomFactor),
    height: toWindowPx(rect.height, zoomFactor),
  };
}

export function sameBounds(a: BrowserBounds | null, b: BrowserBounds | null): boolean {
  if (a === null || b === null) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

const COVER_EDGE_MARGIN_PX = 2;

// Los puntos de un eje: desde el margen, uno cada `stepPx`, y siempre el último (el borde interior opuesto).
function axisPoints(start: number, size: number, stepPx: number): number[] {
  const margin = Math.min(COVER_EDGE_MARGIN_PX, size / 2);
  const first = start + margin;
  const last = start + size - margin;
  const points: number[] = [];
  for (let at = first; at < last; at += stepPx) points.push(at);
  points.push(last);
  return points;
}

// ¿Algo de la interfaz tapa el hueco? Prueba una rejilla de puntos del rectángulo (las cuatro esquinas interiores
// entran siempre) y el centro; basta UNO que `hitsHost` diga que no cae en el hueco. Un rectángulo vacío no se tapa.
export function hostIsCovered(rect: ClientRect, stepPx: number, hitsHost: (x: number, y: number) => boolean): boolean {
  if (!Number.isFinite(stepPx) || stepPx <= 0) throw new Error(`Paso de rejilla inválido para medir el hueco del navegador: ${stepPx}`);
  if (rect.width <= 0 || rect.height <= 0) return false;
  if (!hitsHost(rect.left + rect.width / 2, rect.top + rect.height / 2)) return true;
  const xs = axisPoints(rect.left, rect.width, stepPx);
  return axisPoints(rect.top, rect.height, stepPx).some((y) => xs.some((x) => !hitsHost(x, y)));
}

// Se revela cuando el agente EMPIEZA a controlar el navegador de la sesión de la pestaña activa.
export function shouldRevealBrowser(previous: BrowserStates, next: BrowserStates, activeSessionId: string | undefined): boolean {
  if (activeSessionId === undefined) return false;
  if (next[activeSessionId]?.control !== 'agent') return false;
  return previous[activeSessionId]?.control !== 'agent';
}
