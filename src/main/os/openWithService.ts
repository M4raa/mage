import { basename } from 'node:path';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { parseLoopbackHttpUrl } from './agentEnv';
import type { OpenOutsideResult } from '@shared/ipc';
import { isOpenableDocument } from './openableExtensions';
import { buildPrivateBrowserCommand, privateBrowserCandidates } from './openTargets';

// Dependencias inyectables (SO/FS) -> testable sin tocar electron ni el disco.
export interface OpenWithDeps {
  readonly reveal: (path: string) => void; // revelar en el gestor de archivos (shell.showItemInFolder)
  readonly showSaveDialog: (defaultName: string) => Promise<string | null>; // ruta elegida o null si cancela
  readonly copyFile: (src: string, dest: string) => void;
  readonly fileExists: (path: string) => boolean;
  // Abre una ruta con la app por defecto del SO. Devuelve "" si OK o el mensaje de error (contrato de shell.openPath).
  readonly openPath: (path: string) => Promise<string>;
  // Abre una URL en el navegador del usuario (shell.openExternal); openPath resuelve rutas del disco.
  readonly openExternal: (url: string) => Promise<void>;
  // SO actual (para elegir los navegadores privados) y lanzador detached de un proceso con su cwd.
  readonly platform: NodeJS.Platform;
  readonly spawnDetached: (command: string, args: readonly string[], cwd: string) => void;
  // Disponibilidad de un comando en el PATH (where/which). Para detectar navegadores en Linux.
  readonly isCommandAvailable: (bin: string) => boolean;
  // Variables del SO (rutas de instalacion de navegadores), inyectadas para probar los tres SO.
  readonly env: Readonly<Record<string, string | undefined>>;
}

// Capa de SO para "abrir con": revelar un archivo, guardarlo en otra ubicacion y abrirlo. La diferencia por SO queda aqui.
export class OpenWithService {
  constructor(private readonly deps: OpenWithDeps) {}

  // Revela el archivo en el explorador/Finder/gestor. Precondicion: el archivo existe.
  reveal(path: string): void {
    this.ensureExists(path);
    this.deps.reveal(path);
  }

  // Abre un dialogo "Guardar como" y copia el archivo al destino. Devuelve false si se cancela.
  async saveAs(path: string): Promise<boolean> {
    this.ensureExists(path);
    const dest = await this.deps.showSaveDialog(basename(path));
    if (dest === null) return false; // cancelado por el usuario
    this.deps.copyFile(path, dest);
    return true;
  }

  // Abre una carpeta o archivo con la app por defecto del SO. Lanza si el SO devuelve error.
  async openPath(path: string): Promise<void> {
    if (path.trim().length === 0) throw new Error(`Ruta vacia para abrir: ${JSON.stringify(path)}`);
    const error = await this.deps.openPath(path);
    if (error.length > 0) throw new Error(`No se pudo abrir la ruta "${path}": ${error}`);
  }

  // Abre un fichero que escribió un agente. Solo los documentos de la lista blanca van a la aplicación del SO; el
  // resto (programas, accesos directos, código) no se abre porque podría ejecutarse: se muestra en su carpeta.
  async openOutside(path: string): Promise<OpenOutsideResult> {
    if (!isOpenableDocument(path)) {
      this.reveal(path);
      return 'revealed';
    }
    await this.openPath(path);
    return 'opened';
  }

  // Abre una URL en el navegador del usuario. Solo https: es una frontera que cruza desde el renderer y
  // `shell.openExternal` ejecuta el manejador de protocolo del SO (`file://`, `ms-msdt:`…).
  async openExternal(url: string): Promise<void> {
    if (!isHttpsUrl(url)) throw new UserFacingError(localized('errors.os.httpsOnly', { url: JSON.stringify(url) }));
    await this.deps.openExternal(url);
  }

  // Página de autorización OAuth de un servidor MCP: https, o http solo a esta máquina. Otro esquema o máquina: no se abre.
  async openAuthorizationUrl(url: string): Promise<void> {
    if (!isHttpsUrl(url) && parseLoopbackHttpUrl(url) === null) throw new UserFacingError(localized('errors.os.httpsOnly', { url: JSON.stringify(url) }));
    await this.deps.openExternal(url);
  }

  // Abre `url` en una ventana privada del navegador. 'normal' significa que no hubo navegador con bandera de
  // sesion limpia y se uso el de por defecto, donde una sesion ya iniciada autorizaria la cuenta equivocada:
  // se abre igual y la UI avisa. El catalogo y las banderas por SO viven en `openTargets`.
  async openPrivate(url: string): Promise<'private' | 'normal'> {
    if (!isHttpsUrl(url)) throw new Error(`Solo se pueden abrir URLs https: ${JSON.stringify(url)}`);
    const candidate = privateBrowserCandidates(this.deps.platform, this.deps.env).find((entry) =>
      this.isInstalled(entry.path),
    );
    if (candidate === undefined) {
      await this.deps.openExternal(url);
      return 'normal';
    }
    const plan = buildPrivateBrowserCommand(candidate, url);
    try {
      this.deps.spawnDetached(plan.command, plan.args, process.cwd());
      return 'private';
    } catch {
      // El binario existia pero no arranco: mejor el navegador por defecto con aviso que dejar sin poder dar de alta la cuenta.
      await this.deps.openExternal(url);
      return 'normal';
    }
  }

  // ¿Esta instalado el candidato? En Windows y macOS es una ruta absoluta (no estan en el PATH); en Linux, un comando.
  private isInstalled(pathOrBin: string): boolean {
    const isPath = pathOrBin.includes('/') || pathOrBin.includes('\\');
    return isPath ? this.deps.fileExists(pathOrBin) : this.deps.isCommandAvailable(pathOrBin);
  }

  private ensureExists(path: string): void {
    if (!this.deps.fileExists(path)) throw new Error(`El archivo no existe: ${path}`);
  }
}

// ¿Es una URL https bien formada? Una cadena que no parsea es `false`, no un error.
export function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}
