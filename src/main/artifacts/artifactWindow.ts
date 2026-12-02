import { createHash } from 'node:crypto';
import { BrowserWindow, screen } from 'electron';
import { isArtifactUrl } from '@shared/artifacts';
import type { ExternalLinkHandler } from '../browser/browserHardening';
import { CLAUDE_WEB_PARTITION_PREFIX } from '../browser/isolationConfig';
import { placeOffscreenInactive } from '../windows/backgroundTestWindow';
import { hardenClaudeWebContents, hardenClaudeWebSession } from './claudeWeb';

// Ventana de artifact (2.4), con la plantilla de `oauthWindow.ts` y dos guardas mas que aquella no
// necesita. Lo que resuelve: un artifact publicado con la cuenta A tiene que abrirse CON LA CUENTA A,
// aunque la conversacion se este mirando desde la cuenta B — y en un navegador normal eso no se puede,
// porque las dos cuentas comparten cookies de claude.ai.
//
// De ahi la `partition` PROPIA POR CUENTA: cada una recuerda su sesion de claude.ai por separado. Es
// persistente a proposito (si no, habria que iniciar sesion en cada apertura).
//
// AVISO DE SEGURIDAD, el mismo que la ventana OAuth: la CSP de Mage se inyecta SOLO en
// `session.defaultSession`, asi que una partition propia queda FUERA de ella. Es inevitable (hay que
// cargar claude.ai) y se compensa con: sin preload, `sandbox: true`, `contextIsolation: true` y el
// endurecimiento de `claudeWeb.ts` (solo https, emergentes de inicio de sesion como ventana hija,
// permisos y descargas acotados). Si algun dia la CSP se aplica globalmente, hay que exceptuar ESTA
// partition tambien.

const ARTIFACT_WINDOW = { width: 1100, height: 820 } as const;

// Ventana abierta y la cuenta con cuya sesion se abrio, para cerrar las de una cuenta al borrarla o cerrar su sesion.
interface OpenWindow {
  readonly window: Pick<BrowserWindow, 'isDestroyed' | 'close'>;
  readonly accountDir: string;
}

// Ventanas abiertas por cuenta + URL: reabrir el mismo artifact con la misma cuenta ENFOCA la que ya hay en vez de
// acumular veinte; la misma URL con OTRA cuenta abre la suya, que usa la partición (la sesión web) de esa cuenta.
const openWindows = new Map<string, { readonly window: BrowserWindow; readonly accountDir: string }>();

// El salto de línea no aparece en una ruta de cuenta ni en una URL: la clave no es ambigua.
function windowKey(accountDir: string, url: string): string {
  return `${accountDir}\n${url}`;
}

// Nombre de partition para una cuenta. El config dir es una ruta (`C:\Users\…\.claude-p`), con
// separadores y dos puntos: no vale como nombre de partition. Se deriva de un hash ESTABLE: si el hash
// cambiara, el usuario tendria que volver a iniciar sesion en todas sus cuentas.
export function partitionForAccount(accountDir: string): string {
  if (accountDir.trim().length === 0) {
    throw new Error(`Config dir vacio al resolver la partition del artifact: ${JSON.stringify(accountDir)}`);
  }
  const hash = createHash('sha256').update(accountDir).digest('hex').slice(0, 16);
  return `${CLAUDE_WEB_PARTITION_PREFIX}${hash}`;
}

// Cierra las ventanas abiertas con la sesion de `accountDir` y devuelve cuantas cerro.
export function closeWindowsOf(windows: ReadonlyMap<string, OpenWindow>, accountDir: string): number {
  const mine = [...windows.values()].filter((entry) => entry.accountDir === accountDir && !entry.window.isDestroyed());
  for (const entry of mine) entry.window.close();
  return mine.length;
}

export function closeArtifactWindowsOf(accountDir: string): number {
  return closeWindowsOf(openWindows, accountDir);
}

// Abre (o enfoca) la ventana de un artifact con la sesion de `accountDir`. La URL se valida ANTES de
// abrir nada: una que no case el patron es un error de programacion o un dato corrupto, y lanza con el
// valor recibido en vez de abrir una ventana con la sesion de la cuenta en un sitio ajeno.
// `onExternal` recibe los enlaces https de la pagina que salen al navegador del sistema.
// `backgroundTest`: ejecución de pruebas en segundo plano; la ventana queda fuera de las pantallas y sin foco.
export interface OpenArtifactWindowOptions {
  readonly onExternal: ExternalLinkHandler;
  readonly backgroundTest: boolean;
}

export function openArtifactWindow(url: string, accountDir: string, options: OpenArtifactWindowOptions): void {
  const { onExternal, backgroundTest } = options;
  if (!isArtifactUrl(url)) {
    throw new Error(`URL de artifact invalida: ${JSON.stringify(url)}`);
  }
  const key = windowKey(accountDir, url);
  const existing = openWindows.get(key)?.window;
  if (existing !== undefined && !existing.isDestroyed()) {
    if (backgroundTest) return;
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return;
  }

  const window = new BrowserWindow({
    width: ARTIFACT_WINDOW.width,
    height: ARTIFACT_WINDOW.height,
    title: 'Artifact — Mage',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      partition: partitionForAccount(accountDir),
    },
  });
  window.setMenuBarVisibility(false);
  hardenClaudeWebSession(window.webContents.session);
  hardenClaudeWebContents(window.webContents, onExternal);
  window.on('ready-to-show', () => {
    if (backgroundTest) placeOffscreenInactive(window, screen.getAllDisplays().map((display) => display.bounds));
    else window.show();
  });
  window.on('closed', () => {
    // Una ventana que se cierra tarde (al cerrar la sesión) no se lleva por delante la que se abrió después con la misma clave.
    if (openWindows.get(key)?.window === window) openWindows.delete(key);
  });
  openWindows.set(key, { window, accountDir });
  void window.loadURL(url);
}
