// La ventana principal en modo bienvenida: 760 × 480, fija y centrada. Al salir vuelve exactamente a como estaba
// (bounds, maximizada, maximizable, mínimo y máximo). Se fija con mínimo = máximo y no con `setResizable(false)`: en
// Windows, sin marco nativo, quitar el redimensionado mete el borde invisible en el contenido y la ventana crece 16 × 8 px
// (medido), también al volver. Lo que se guarda al cerrar en modo bienvenida son los bounds de
// antes: el próximo arranque no abre a 760 × 480.

export const WELCOME_WINDOW_SIZE = { width: 760, height: 480 } as const;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

// Lo mínimo que se usa de una ventana de Electron: así se prueba con un doble.
export interface WelcomeModeWindow {
  getBounds(): Rect;
  getNormalBounds(): Rect;
  isMaximized(): boolean;
  isMaximizable(): boolean;
  getMinimumSize(): number[];
  setMinimumSize(width: number, height: number): void;
  getMaximumSize(): number[];
  setMaximumSize(width: number, height: number): void;
  setBounds(bounds: Rect): void;
  setMaximizable(maximizable: boolean): void;
  maximize(): void;
  unmaximize(): void;
}

interface PreviousState {
  readonly bounds: Rect;
  readonly maximized: boolean;
  readonly maximizable: boolean;
  readonly minimum: readonly [number, number];
  readonly maximum: readonly [number, number]; // [0, 0] = sin máximo
}

export interface WelcomePlacement {
  readonly workArea: Rect; // el área de trabajo de la pantalla principal
  readonly current: Rect | null; // la ventana ya visible, o null si se está creando
  readonly maximized: boolean; // si estaba (o se iba a abrir) maximizada
}

const previousByWindow = new WeakMap<WelcomeModeWindow, PreviousState>();

// Centrada en el centro de la ventana actual: la del harness, que vive fuera de las pantallas, no salta a una visible.
// Sin ventana visible, en el área de trabajo.
export function welcomeBounds(current: Rect | null, workArea: Rect): Rect {
  const around = current ?? workArea;
  return {
    x: Math.round(around.x + (around.width - WELCOME_WINDOW_SIZE.width) / 2),
    y: Math.round(around.y + (around.height - WELCOME_WINDOW_SIZE.height) / 2),
    width: WELCOME_WINDOW_SIZE.width,
    height: WELCOME_WINDOW_SIZE.height,
  };
}

export function isInWelcomeMode(window: WelcomeModeWindow): boolean {
  return previousByWindow.has(window);
}

// Entrar dos veces no pisa el estado guardado la primera.
export function enterWelcomeMode(window: WelcomeModeWindow, placement: WelcomePlacement): void {
  if (previousByWindow.has(window)) return;
  const [minWidth = 0, minHeight = 0] = window.getMinimumSize();
  const [maxWidth = 0, maxHeight = 0] = window.getMaximumSize();
  previousByWindow.set(window, {
    bounds: window.getNormalBounds(),
    maximized: placement.maximized,
    maximizable: window.isMaximizable(),
    minimum: [minWidth, minHeight],
    maximum: [maxWidth, maxHeight],
  });
  if (window.isMaximized()) window.unmaximize();
  window.setMaximizable(false);
  window.setMinimumSize(WELCOME_WINDOW_SIZE.width, WELCOME_WINDOW_SIZE.height);
  window.setMaximumSize(WELCOME_WINDOW_SIZE.width, WELCOME_WINDOW_SIZE.height);
  window.setBounds(welcomeBounds(placement.current, placement.workArea));
}

// Fuera del modo bienvenida no toca nada: el renderer lo pide también al arrancar sin bienvenida.
export function exitWelcomeMode(window: WelcomeModeWindow): void {
  const previous = previousByWindow.get(window);
  if (previous === undefined) return;
  previousByWindow.delete(window);
  window.setMaximumSize(previous.maximum[0], previous.maximum[1]);
  window.setMinimumSize(previous.minimum[0], previous.minimum[1]);
  window.setMaximizable(previous.maximizable);
  window.setBounds(previous.bounds);
  if (previous.maximized) window.maximize();
}

export function boundsToPersist(window: WelcomeModeWindow): { readonly bounds: Rect; readonly maximized: boolean } {
  const previous = previousByWindow.get(window);
  if (previous !== undefined) return { bounds: previous.bounds, maximized: previous.maximized };
  return { bounds: window.getNormalBounds(), maximized: window.isMaximized() };
}
