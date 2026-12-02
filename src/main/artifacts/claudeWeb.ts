// Endurecimiento de la vista de claude.ai: la sesión web que el usuario inicia para UNA cuenta vive en una partición
// persistente propia (`partitionForAccount`) y la usan el visor de artifacts y la ventana de la tarjeta del chat.
// Políticas PURAS (testables sin Electron) y las funciones que las aplican a Electron; solo tipos de Electron.
//
// Mage no lee el valor de ninguna cookie, no las usa para llamar a la API y no rellena el inicio de sesión: lo hace el
// usuario en la propia página. La CSP de Mage no cubre esta partición (no es `defaultSession`); se compensa con lo de aquí.
import { join } from 'node:path';
import type { BrowserWindow, BrowserWindowConstructorOptions, Cookie, Session, WebContents, WindowOpenHandlerResponse } from 'electron';
import type { ExternalLinkHandler } from '../browser/browserHardening';
import { CLAUDE_WEB_PARTITION_PREFIX } from '../browser/isolationConfig';

// Nombre de la cookie de sesión de claude.ai. SIN MEDIR: solo se mira que exista (nunca su valor). Si no casa, el
// visor sigue funcionando (claude.ai enseña su propio «inicia sesión»); solo fallaría la continuación automática.
export const CLAUDE_WEB_SESSION_COOKIE = 'sessionKey';
const CLAUDE_WEB_ORIGIN = 'https://claude.ai';
const CLAUDE_DOMAIN = 'claude.ai';
// Dominios (exactos o subdominios) que pueden abrir una ventana hija: la web y los proveedores de inicio de sesión que
// usan emergente con `window.opener`. Suposición razonable, no medida.
const CHILD_WINDOW_DOMAINS: readonly string[] = [CLAUDE_DOMAIN, 'anthropic.com', 'accounts.google.com', 'appleid.apple.com'];
const CLIPBOARD_WRITE_PERMISSION = 'clipboard-sanitized-write';
const HTTPS_PROTOCOL = 'https:';
const PERSIST_SCHEME = 'persist:';
const PARTITIONS_DIR = 'Partitions';
// Lo que `partitionForAccount` genera: prefijo + huella en hexadecimal. Nada de rutas por el nombre.
const ARTIFACT_PARTITION_PATTERN = new RegExp(`^${CLAUDE_WEB_PARTITION_PREFIX}[0-9a-f]{1,64}$`);

export type ClaudeWebPopupAction = 'child' | 'external' | 'deny';

// Ventana hija del inicio de sesión: misma partición, sin preload ni Node, sin menú.
const CHILD_WINDOW_OPTIONS: BrowserWindowConstructorOptions = {
  width: 520,
  height: 680,
  autoHideMenuBar: true,
  webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, webviewTag: false },
};

// Nombre de host de una URL https, o null si no lo es o no se puede parsear.
function httpsHostnameOrNull(url: string): string | null {
  if (!URL.canParse(url)) return null;
  const parsed = new URL(url);
  return parsed.protocol === HTTPS_PROTOCOL ? parsed.hostname : null;
}

// Host exacto o subdominio, nunca por prefijo: `claude.ai.evil.com` no es `claude.ai`.
function isHostOrSubdomain(hostname: string, domain: string): boolean {
  return hostname === domain || hostname.endsWith(`.${domain}`);
}

function isClaudeHost(hostname: string | null): boolean {
  return hostname !== null && isHostOrSubdomain(hostname, CLAUDE_DOMAIN);
}

// Navegación de la página (y redirecciones): solo https, cualquier host. El inicio de sesión por SSO de empresa salta a
// un proveedor de host desconocido y vuelve.
export function claudeWebNavigationAllowed(url: string): boolean {
  return httpsHostnameOrNull(url) !== null;
}

// Qué hacer con una ventana emergente: hija (inicio de sesión), navegador del sistema (otro https) o nada.
export function claudeWebPopupAction(url: string): ClaudeWebPopupAction {
  const hostname = httpsHostnameOrNull(url);
  if (hostname === null) return 'deny';
  return CHILD_WINDOW_DOMAINS.some((domain) => isHostOrSubdomain(hostname, domain)) ? 'child' : 'external';
}

// El único permiso que se concede: escribir en el portapapeles desde claude.ai («Copiar enlace»).
export function claudeWebPermissionAllowed(permission: string, origin: string): boolean {
  return permission === CLIPBOARD_WRITE_PERMISSION && isClaudeHost(httpsHostnameOrNull(origin));
}

// Descargas (Docs como pptx o PDF): solo las que inicia una página de claude.ai.
export function claudeWebDownloadAllowed(pageUrl: string): boolean {
  return isClaudeHost(httpsHostnameOrNull(pageUrl));
}

const hardenedSessions = new WeakSet<Session>();

// Permisos y descargas de la partición. Idempotente: el visor y la ventana de la tarjeta comparten partición.
export function hardenClaudeWebSession(session: Session): void {
  if (hardenedSessions.has(session)) return;
  hardenedSessions.add(session);
  session.setPermissionRequestHandler((_contents, permission, callback, details) => {
    callback(claudeWebPermissionAllowed(permission, details.requestingUrl));
  });
  session.setPermissionCheckHandler((_contents, permission, requestingOrigin) => claudeWebPermissionAllowed(permission, requestingOrigin));
  session.on('will-download', (event, item, contents) => {
    if (!claudeWebDownloadAllowed(contents.getURL())) {
      event.preventDefault();
      return;
    }
    // Sin ruta fijada, Electron enseña el diálogo de guardar: el usuario elige dónde.
    item.setSaveDialogOptions({ properties: ['createDirectory', 'showOverwriteConfirmation'] });
  });
}

function blockNonHttps(contents: WebContents): void {
  const block = (details: { url: string; preventDefault: () => void }): void => {
    if (!claudeWebNavigationAllowed(details.url)) details.preventDefault();
  };
  // `loadURL` no dispara `will-navigate`: `IsolatedBrowser.navigate` valida antes.
  contents.on('will-navigate', block);
  contents.on('will-redirect', block);
}

function popupResponse(url: string, onExternal: ExternalLinkHandler): WindowOpenHandlerResponse {
  const action = claudeWebPopupAction(url);
  if (action === 'child') return { action: 'allow', overrideBrowserWindowOptions: CHILD_WINDOW_OPTIONS };
  if (action === 'external') onExternal(url);
  return { action: 'deny' };
}

// Una ventana hija no abre más ventanas y solo navega por https.
function hardenChildWindow(child: BrowserWindow): void {
  child.removeMenu();
  child.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  blockNonHttps(child.webContents);
}

// Emergentes y navegación de una página de claude.ai. `onExternal` recibe los enlaces https que salen al navegador del sistema.
export function hardenClaudeWebContents(contents: WebContents, onExternal: ExternalLinkHandler): void {
  contents.setWindowOpenHandler(({ url }) => popupResponse(url, onExternal));
  blockNonHttps(contents);
  contents.on('did-create-window', hardenChildWindow);
}

// ¿Hay cookie de sesión de claude.ai en la partición? Solo existencia: el valor ni se lee.
export async function hasClaudeWebSession(session: Pick<Session, 'cookies'>): Promise<boolean> {
  const cookies = await session.cookies.get({ url: CLAUDE_WEB_ORIGIN, name: CLAUDE_WEB_SESSION_COOKIE });
  return cookies.length > 0;
}

// Avisa cuando la cookie de sesión de claude.ai aparece (`true`) o desaparece (`false`) en la partición. Devuelve la
// función que quita el aviso. Solo se mira el nombre y el dominio de la cookie, nunca su valor.
export function onClaudeWebSessionChange(session: Pick<Session, 'cookies'>, callback: (present: boolean) => void): () => void {
  const listener = (_event: unknown, cookie: Cookie, _cause: string, removed: boolean): void => {
    if (cookie.name !== CLAUDE_WEB_SESSION_COOKIE) return;
    if (!isClaudeHost((cookie.domain ?? '').replace(/^\./, ''))) return;
    callback(!removed);
  };
  session.cookies.on('changed', listener);
  return () => {
    session.cookies.off('changed', listener);
  };
}

// Olvida todo lo de la partición: cookies y demás almacenamiento, caché y credenciales HTTP.
export async function forgetClaudeWebSession(session: Pick<Session, 'clearStorageData' | 'clearCache' | 'clearAuthCache'>): Promise<void> {
  await session.clearStorageData();
  await session.clearCache();
  await session.clearAuthCache();
}

// Carpeta donde Electron guarda una partición persistente.
export function claudeWebPartitionDir(userDataDir: string, partition: string): string {
  if (!ARTIFACT_PARTITION_PATTERN.test(partition)) {
    throw new Error(`Partición de la sesión web de claude.ai no válida: ${JSON.stringify(partition)}`);
  }
  return join(userDataDir, PARTITIONS_DIR, partition.slice(PERSIST_SCHEME.length));
}

export interface ForgetPartitionDeps {
  readonly userDataDir: string;
  readonly exists: (path: string) => boolean;
  readonly sessionFor: (partition: string) => Pick<Session, 'clearStorageData' | 'clearCache' | 'clearAuthCache'>;
}

// Olvida la sesión web de una cuenta (p. ej. al borrarla). Si su carpeta no existe no hace nada: así no se crea una
// partición vacía para una cuenta que nunca abrió la web. Devuelve si había algo que olvidar.
export async function forgetClaudeWebPartition(partition: string, deps: ForgetPartitionDeps): Promise<boolean> {
  if (!deps.exists(claudeWebPartitionDir(deps.userDataDir, partition))) return false;
  await forgetClaudeWebSession(deps.sessionFor(partition));
  return true;
}
