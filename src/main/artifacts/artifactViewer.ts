import { ARTIFACT_VIEWER_SESSION_ID, type ArtifactOpenResult } from '@shared/artifactLibrary';
import type { BrowserHandle, BrowserRegistry } from '../browser/browserRegistry';

// Visor de artifacts: la MISMA maquina del navegador integrado (`IsolatedBrowser`), con el perfil de la sesion web de
// claude.ai de UNA cuenta (particion persistente propia, solo https), registrada en el `BrowserRegistry` con un id
// reservado en vez del de una sesion viva. Asi la barra, la colocacion de la vista y la IPC del navegador valen tal
// cual, y no hace falta ninguna conversacion abierta.
//
// Carga la URL REAL del artifact. Si la cuenta no tiene sesion web no navega (devuelve `webSession: false` y la
// pantalla explica como iniciarla); el inicio de sesion lo hace el usuario en la pagina de claude.ai: Mage solo
// espera a que aparezca la cookie de sesion y entonces lleva la vista al artifact pendiente.
//
// Un visor a la vez: abrir un artifact de otra cuenta cierra la entrada y la reabre con la particion de esa cuenta.

export const CLAUDE_LOGIN_URL = 'https://claude.ai/login';

// Lo que el visor necesita saber de la sesion web de una cuenta (la implementa `claudeWeb.ts` sobre su particion).
export interface WebSession {
  readonly hasSession: () => Promise<boolean>;
  // Avisa de que la cookie de sesion aparecio (`true`) o desaparecio (`false`); devuelve la funcion que quita el aviso.
  readonly onSessionChange: (callback: (present: boolean) => void) => () => void;
  // Olvida la sesion (cookies, almacenamiento y cache de la particion).
  readonly forget: () => Promise<void>;
}

export interface ArtifactViewerDeps {
  // Perezoso: el registro tambien depende del visor (para saber si su entrada sigue viva).
  readonly registry: () => Pick<BrowserRegistry, 'open' | 'close'>;
  readonly createBrowser: (instanceId: string, accountDir: string) => BrowserHandle;
  readonly sessionOf: (accountDir: string) => WebSession;
  // Cierra las ventanas de la tarjeta del chat abiertas con esa cuenta; devuelve cuantas cerro.
  readonly closeWindowsOf: (accountDir: string) => number;
  readonly log: (message: string, detail: string) => void;
}

export class ArtifactViewer {
  // Cuenta de la entrada abierta del visor; null si no hay.
  private accountDir: string | null = null;
  // Cada apertura saca un numero; si mientras se comprueba la sesion llega otra, la vieja no toca el visor (gana la ultima).
  private latest = 0;
  // Aviso de la cookie de sesion mientras el usuario inicia sesion: de un solo uso.
  private stopWatching: (() => void) | null = null;

  constructor(private readonly deps: ArtifactViewerDeps) {}

  // ¿Sigue vivo el visor? El registro lo pregunta como pregunta si una sesion sigue viva.
  isOpen(): boolean {
    return this.accountDir !== null;
  }

  // La entrada del registro para el visor, con la sesion web de la cuenta abierta.
  createBrowser(instanceId: string): BrowserHandle {
    if (this.accountDir === null) throw new Error(`El visor de artifacts no tiene ninguna cuenta con la que abrirse (${instanceId})`);
    return this.deps.createBrowser(instanceId, this.accountDir);
  }

  // Abre la URL del artifact con la sesion web de la cuenta. Sin sesion (y sin `skipSessionCheck`) no navega: el
  // renderer ofrece iniciarla. `skipSessionCheck` es el «Ya he iniciado sesion: abrir» (la cookie puede llamarse distinto
  // de lo medido). Devuelve si habia sesion.
  async open(accountDir: string, url: string, skipSessionCheck: boolean): Promise<ArtifactOpenResult> {
    const ticket = this.begin();
    const webSession = await this.deps.sessionOf(accountDir).hasSession();
    if (ticket !== this.latest) return { webSession };
    if (!webSession && !skipSessionCheck) {
      await this.closeEntry();
      return { webSession };
    }
    const handle = await this.openEntryFor(accountDir, ticket);
    if (handle !== null) await handle.navigate(url);
    return { webSession };
  }

  // Lleva la vista a la pagina de inicio de sesion de claude.ai y, cuando aparece la cookie de sesion, al artifact.
  async login(accountDir: string, url: string): Promise<void> {
    const ticket = this.begin();
    const handle = await this.openEntryFor(accountDir, ticket);
    if (handle === null) return;
    this.continueWhenSessionAppears(accountDir, handle, url);
    try {
      await handle.navigate(CLAUDE_LOGIN_URL);
    } catch (error) {
      this.stopWatchingSession();
      throw error;
    }
  }

  // Cierra la sesion web de la cuenta: la vista (si es de esa cuenta), sus ventanas de tarjeta y la particion entera.
  async logout(accountDir: string): Promise<void> {
    if (this.accountDir === accountDir) {
      this.latest++;
      await this.closeEntry();
    }
    this.deps.closeWindowsOf(accountDir);
    await this.deps.sessionOf(accountDir).forget();
  }

  // El registro cerro la entrada del visor (boton cerrar, pantalla cerrada o barrido).
  forget(): void {
    this.accountDir = null;
    this.stopWatchingSession();
  }

  private begin(): number {
    this.stopWatchingSession();
    return ++this.latest;
  }

  private async closeEntry(): Promise<void> {
    await this.deps.registry().close(ARTIFACT_VIEWER_SESSION_ID);
  }

  // La entrada de la cuenta (cerrando la de otra antes); null si mientras tanto llego otra apertura.
  private async openEntryFor(accountDir: string, ticket: number): Promise<BrowserHandle | null> {
    if (this.accountDir !== null && this.accountDir !== accountDir) await this.closeEntry();
    if (ticket !== this.latest) return null;
    this.accountDir = accountDir;
    return this.deps.registry().open(ARTIFACT_VIEWER_SESSION_ID);
  }

  private continueWhenSessionAppears(accountDir: string, handle: BrowserHandle, url: string): void {
    this.stopWatching = this.deps.sessionOf(accountDir).onSessionChange((present) => {
      if (!present) return;
      this.stopWatchingSession();
      handle.navigate(url).catch((error: unknown) => {
        this.deps.log('No se pudo abrir el artifact tras iniciar sesion en claude.ai', error instanceof Error ? error.message : String(error));
      });
    });
  }

  private stopWatchingSession(): void {
    this.stopWatching?.();
    this.stopWatching = null;
  }
}
