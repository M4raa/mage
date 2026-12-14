import type { Session, WebContents, WebContentsView } from 'electron';
import type { CaptureImage, RawCapture } from './annotatedCapture';
import { hardenContents, hardenSession, type ServeFile } from './browserHardening';
import { deriveDeviceScale } from './deviceScale';
import { buildDomReadScript } from './domReadScript';
import { parseDomSnapshot, resolveReadDomOptions, type ReadDomOptions } from './domSnapshot';
import { ElementRegistry, type DomElement } from './elementRegistry';
import { createFileAccess, type FileAccess, type FileAccessDeps } from './fileAccess';
import { claudeWebNavigationAllowed } from '../artifacts/claudeWeb';
import { CLAUDE_WEB_PARTITION_PREFIX, partitionNameFor } from './isolationConfig';
import { normalizeNavigationUrl } from './navigationPolicy';
import { zoomStepForKey } from '@shared/browser';
import { nextZoom, type ZoomStep } from './zoomSteps';

const PERCENT = 100;

export interface BrowserDeps extends FileAccessDeps {
  createSession(partition: string): Session;
  createView(session: Session): WebContentsView;
  now(): Date;
  readonly serveFile: ServeFile;
  /** `nativeImage.createFromBuffer`: la imagen de la captura por CDP. */
  imageFromPng(png: Buffer): CaptureImage;
}

export interface BrowserScreenshot {
  mime: 'image/png';
  base64: string;
  widthPx: number;
  heightPx: number;
  widthDip: number;
  heightDip: number;
  deviceScale: number;
  url: string;
  capturedAt: string;
}

export type ClickTarget = { elementId: number } | { x: number; y: number };

export interface TypeRequest {
  elementId: number;
  text: string;
}

export interface BrowserPageState {
  readonly url: string;
  readonly title: string;
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  readonly loading: boolean;
  readonly zoomPercent: number;
}

// La medida.
const CDP_PROTOCOL_VERSION = '1.3';

// Un screencast mínimo mantiene pintando la vista con Mage minimizado o tapado (medido, Z): sin ack ni espera.
const KEEP_PAINTING_SCREENCAST = { format: 'jpeg', quality: 1, maxWidth: 64, maxHeight: 64 } as const;

// La captura va por CDP: `capturePage` falla con la ventana anfitriona tapada aunque el screencast la tenga pintando, y
// `Page.captureScreenshot` no (ver docs/arquitectura/artifacts-y-navegador.md#captura). Sin fotogramas no contesta nunca.
const CAPTURE_TIMEOUT_MS = 5000;
const CAPTURE_PARAMS = { format: 'png' } as const;

// Eventos del webContents tras los que cambia el estado que enseña la barra del panel.
const STATE_EVENTS = ['did-navigate', 'did-navigate-in-page', 'page-title-updated', 'did-start-loading', 'did-stop-loading'];

// Sesión web de claude.ai de una cuenta (el visor de artifacts): partición PERSISTENTE ya endurecida por quien la pasa.
export interface ClaudeWebOptions {
  readonly partition: string;
  readonly harden: (session: Session, contents: WebContents) => void;
}

export interface IsolatedBrowserOptions {
  /** Carpeta de trabajo de la conversación; sus .html se pueden abrir. null: ningún fichero. Con `claudeWeb` no se usa. */
  readonly fileRoot: string | null;
  /**
   * Perfil `claudeWeb`: partición persistente `persist:mage-artifact-…`, sin `file:`, solo https y sin vaciar al cerrar.
   * Sin él, todo igual que siempre: partición en memoria, única por instancia.
   */
  readonly claudeWeb?: ClaudeWebOptions;
}

function assertClaudeWebPartition(partition: string): void {
  if (partition.startsWith(CLAUDE_WEB_PARTITION_PREFIX)) return;
  throw new Error(`La partición de la sesión web de claude.ai debe empezar por «${CLAUDE_WEB_PARTITION_PREFIX}»: ${partition}`);
}

// En memoria para el navegador normal; persistente para la sesión web (si no, habría que iniciar sesión cada vez).
function assertSessionKind(session: Session, partition: string, claudeWeb: boolean): void {
  if (session.isPersistent() === claudeWeb) return;
  const problem = claudeWeb ? 'está en memoria y debe ser persistente' : 'es persistente y debe ser en memoria';
  throw new Error(`La partición del navegador ${problem}: ${partition}`);
}

/**
 * Navegador aislado de una sesión: lo usan `BrowserRegistry`, `browserAgent`, el panel y el visor de artifacts.
 * Colocar `view` en una ventana es cosa del consumidor.
 */
export class IsolatedBrowser {
  readonly view: WebContentsView;
  private readonly session: Session;
  private readonly files: FileAccess | null;
  private readonly elements = new ElementRegistry();
  private readonly stateListeners = new Set<() => void>();
  private closed = false;
  // Arranque del screencast del CDP adjunto ahora; null si no hay o falló.
  private keepPainting: Promise<void> | null = null;

  private readonly claudeWeb: boolean;

  constructor(
    instanceId: string,
    private readonly deps: BrowserDeps,
    options: IsolatedBrowserOptions = { fileRoot: null },
  ) {
    const web = options.claudeWeb;
    this.claudeWeb = web !== undefined;
    const partition = web?.partition ?? partitionNameFor(instanceId);
    if (web !== undefined) assertClaudeWebPartition(partition);
    this.files = web === undefined ? createFileAccess(options.fileRoot, deps) : null;
    this.session = deps.createSession(partition);
    assertSessionKind(this.session, partition, web !== undefined);
    if (web === undefined) hardenSession(this.session, this.files, deps.serveFile);
    this.view = deps.createView(this.session);
    if (web === undefined) hardenContents(this.view.webContents, this.files);
    else web.harden(this.session, this.view.webContents);
    for (const event of STATE_EVENTS) {
      this.view.webContents.on(event as 'did-navigate', () => this.notifyStateChange());
    }
    // Ctrl/Cmd + `+`, `-`, `0` con el foco en la página: el zoom de ESTE navegador, no el de Mage.
    this.view.webContents.on('before-input-event', (event, input) => {
      const step = input.type === 'keyDown' ? zoomStepForKey(input) : null;
      if (step === null) return;
      event.preventDefault();
      this.zoom(step);
    });
  }

  private notifyStateChange(): void {
    for (const listener of this.stateListeners) listener();
  }

  private get contents(): WebContents {
    return this.view.webContents;
  }

  private assertOpen(): void {
    if (this.closed) throw new Error('El navegador aislado ya está cerrado');
  }

  async navigate(url: string): Promise<string> {
    this.assertOpen();
    const target = this.resolveTarget(url);
    this.elements.clear();
    try {
      await this.contents.loadURL(target);
    } catch (error) {
      throw new Error(`No se pudo cargar ${target}: ${error instanceof Error ? error.message : String(error)}`, {
        cause: error,
      });
    }
    return this.contents.getURL();
  }

  // La sesión web de claude.ai solo navega por https (el resto lo permite `normalizeNavigationUrl`).
  private resolveTarget(url: string): string {
    const target = normalizeNavigationUrl(url, this.files);
    if (this.claudeWeb && !claudeWebNavigationAllowed(target)) {
      throw new Error(`El visor de claude.ai solo navega por https: «${url}»`);
    }
    return target;
  }

  /** Captura cruda (imagen de Electron + tamaño en DIP), sin reducir ni anotar: `composeCapture` lo hace. */
  async captureRaw(): Promise<RawCapture> {
    this.assertOpen();
    await this.ensureKeepPainting();
    const image = this.deps.imageFromPng(Buffer.from(await this.captureScreenshotData(), 'base64'));
    if (image.isEmpty()) {
      throw new Error(`La captura salió vacía (${this.contents.getURL()}): ¿la vista está colocada en una ventana?`);
    }
    const { width: widthDip, height: heightDip } = this.view.getBounds();
    return { image, widthDip, heightDip, url: this.contents.getURL(), capturedAt: this.deps.now().toISOString() };
  }

  private async captureScreenshotData(): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error(
        `La captura no llegó en ${CAPTURE_TIMEOUT_MS} ms (${this.contents.getURL()}): la vista no está pintando; suele ser la ventana de Mage minimizada`,
      )), CAPTURE_TIMEOUT_MS);
    });
    try {
      const reply = await Promise.race([this.contents.debugger.sendCommand('Page.captureScreenshot', CAPTURE_PARAMS), timeout]);
      return dataOf(reply, this.contents.getURL());
    } finally {
      clearTimeout(timer);
    }
  }

  async screenshot(): Promise<BrowserScreenshot> {
    const { image, widthDip, heightDip, url, capturedAt } = await this.captureRaw();
    const { width: widthPx, height: heightPx } = image.getSize();
    return {
      mime: 'image/png',
      base64: image.toPNG().toString('base64'),
      widthPx,
      heightPx,
      widthDip,
      heightDip,
      deviceScale: deriveDeviceScale(widthPx, widthDip),
      url,
      capturedAt,
    };
  }

  get isClosed(): boolean {
    return this.closed;
  }

  /** Falso si se cerró o si Electron destruyó el `webContents` por fuera (p. ej. al cerrarse su ventana). */
  get isUsable(): boolean {
    return !this.closed && !this.contents.isDestroyed();
  }

  /** Detener suelta el CDP; el siguiente comando del agente lo vuelve a adjuntar si el control lo permite. */
  releaseControl(): void {
    if (this.closed) return;
    if (this.contents.debugger.isAttached()) this.contents.debugger.detach();
  }

  reload(): void {
    this.assertOpen();
    this.elements.clear();
    this.contents.reload();
  }

  state(): BrowserPageState {
    this.assertOpen();
    return {
      url: this.contents.getURL(),
      title: this.contents.getTitle(),
      canGoBack: this.contents.navigationHistory.canGoBack(),
      canGoForward: this.contents.navigationHistory.canGoForward(),
      loading: this.contents.isLoading(),
      zoomPercent: Math.round(this.contents.getZoomFactor() * PERCENT),
    };
  }

  /** Aplica el siguiente paso de zoom (`nextZoom`) y lo devuelve en %. Chromium lo guarda; aquí no se duplica. */
  zoom(step: ZoomStep): number {
    this.assertOpen();
    const next = nextZoom(Math.round(this.contents.getZoomFactor() * PERCENT), step);
    this.contents.setZoomFactor(next / PERCENT);
    this.notifyStateChange();
    return next;
  }

  /** Solo sin empaquetar: lo decide quien llama (la frontera IPC), no el navegador. */
  openDevTools(): void {
    this.assertOpen();
    this.contents.openDevTools({ mode: 'detach' });
  }

  /** Avisa de cualquier cambio de URL, título o carga; devuelve la función que quita el oyente. */
  onStateChange(listener: () => void): () => void {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  }

  setBounds(bounds: { x: number; y: number; width: number; height: number }): void {
    this.assertOpen();
    this.view.setBounds(bounds);
  }

  setVisible(visible: boolean): void {
    this.assertOpen();
    this.view.setVisible(visible);
  }

  async readDom(options: ReadDomOptions = {}): Promise<DomElement[]> {
    this.assertOpen();
    const resolved = resolveReadDomOptions(options);
    const raw: unknown = await this.contents.executeJavaScript(buildDomReadScript(resolved));
    return this.elements.replace(parseDomSnapshot(raw, resolved.maxNodes));
  }

  async click(target: ClickTarget): Promise<void> {
    this.assertOpen();
    const { x, y } = this.pointFor(target);
    for (const type of ['mousePressed', 'mouseReleased']) {
      await this.sendCdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    }
  }

  async type(request: TypeRequest): Promise<void> {
    this.assertOpen();
    if (request.text.length === 0) {
      throw new Error(`Texto vacío para escribir en el elemento ${request.elementId}`);
    }
    await this.click({ elementId: request.elementId });
    await this.sendCdp('Input.insertText', { text: request.text });
  }

  back(): boolean {
    this.assertOpen();
    const history = this.contents.navigationHistory;
    if (!history.canGoBack()) return false;
    this.elements.clear();
    history.goBack();
    return true;
  }

  forward(): boolean {
    this.assertOpen();
    const history = this.contents.navigationHistory;
    if (!history.canGoForward()) return false;
    this.elements.clear();
    history.goForward();
    return true;
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.elements.clear();
    this.stateListeners.clear();
    if (!this.contents.isDestroyed()) {
      if (this.contents.debugger.isAttached()) this.contents.debugger.detach();
      this.contents.close();
    }
    // Electron 44 no tiene API para destruir una Session: se vacía la partición y su nombre, único por
    // instancia, nunca se reutiliza. La de la sesión web es de la cuenta y persiste: se borra solo al cerrar su sesión.
    if (!this.claudeWeb) await this.session.clearData();
  }

  private pointFor(target: ClickTarget): { x: number; y: number } {
    if ('elementId' in target) {
      const [x, y, width, height] = this.elements.resolve(target.elementId).rectDip;
      return { x: x + width / 2, y: y + height / 2 };
    }
    if (!Number.isFinite(target.x) || !Number.isFinite(target.y) || target.x < 0 || target.y < 0) {
      throw new Error(`Coordenadas no válidas para el clic: (${target.x}, ${target.y})`);
    }
    return { x: target.x, y: target.y };
  }

  private async sendCdp(method: string, params: Record<string, unknown>): Promise<unknown> {
    await this.ensureKeepPainting();
    return this.contents.debugger.sendCommand(method, params);
  }

  // El CDP lo usa SOLO main; ni la página ni el renderer lo ven. Quien llega mientras arranca el screencast espera al
  // mismo arranque: si no, adelantaba a la primera y dos capturas seguidas (la pluma) acababan en orden inverso.
  private ensureKeepPainting(): Promise<void> {
    const debuggerApi = this.contents.debugger;
    if (debuggerApi.isAttached() && this.keepPainting !== null) return this.keepPainting;
    if (!debuggerApi.isAttached()) debuggerApi.attach(CDP_PROTOCOL_VERSION);
    const started = debuggerApi.sendCommand('Page.startScreencast', KEEP_PAINTING_SCREENCAST).then(() => undefined, (error: unknown) => {
      // Sin screencast no se da por adjunto: la siguiente acción lo vuelve a intentar.
      if (this.keepPainting === started) this.keepPainting = null;
      throw error;
    });
    this.keepPainting = started;
    return started;
  }
}

function dataOf(reply: unknown, url: string): string {
  const data: unknown = typeof reply === 'object' && reply !== null ? (reply as { data?: unknown }).data : undefined;
  if (typeof data === 'string' && data.length > 0) return data;
  throw new Error(`La captura por CDP no trajo imagen (${url}): ${JSON.stringify(reply)?.slice(0, 200)}`);
}
