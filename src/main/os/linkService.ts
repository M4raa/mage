import { existsSync, lstatSync, mkdirSync, realpathSync, rmdirSync, symlinkSync, unlinkSync } from 'node:fs';
import { platform as osPlatform } from 'node:os';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { pathEquals } from './pathUtils';

// Clasificacion de una carpeta compartida: enlace (symlink/junction), dir privado real, o ausente.
export type LinkKind = 'link' | 'private' | 'missing';

// Info minima de lstat que necesita el servicio (facilita el mock en tests).
export interface LinkStat {
  isSymbolicLink(): boolean;
  isDirectory(): boolean;
}

// Log inyectado: una divergencia de enlaces nunca debe ser silenciosa (ver createDirLink).
export type LinkLogFn = (level: 'warn' | 'error', message: string) => void;

// Dependencias inyectables -> testable sin tocar el FS/SO real.
export interface LinkDeps {
  readonly platform: NodeJS.Platform;
  readonly symlink: (target: string, link: string, type: 'junction' | 'dir') => void;
  readonly lstat: (path: string) => LinkStat;
  readonly realpath: (path: string) => string;
  readonly exists: (path: string) => boolean;
  readonly mkdir: (path: string) => void;
  readonly unlink: (path: string) => void; // borra un symlink (POSIX)
  readonly rmdir: (path: string) => void; // borra un junction/dir vacio (Windows) SIN recursar al target
  readonly log: LinkLogFn;
}

// Enlaces de directorio: junction en Windows (sin admin), symlink 'dir' en POSIX. Ningun otro modulo conoce la diferencia.
export class LinkService {
  constructor(private readonly deps: LinkDeps) {}

  // Crea un enlace de directorio link -> target (crea `target` si falta; idempotente) y devuelve en que
  // estado queda `link`. Clasifica con classifyLink y no con `exists`: `existsSync` sigue el enlace y no
  // distingue un junction vivo del directorio real que lo reemplazo (lo hace una sesion del CLI en marcha).
  // Ante un dir real no converge: mover contenido bajo una sesion viva es peor; lo registra con las dos rutas.
  createDirLink(target: string, link: string): LinkKind {
    if (target.length === 0 || link.length === 0) {
      throw new Error(`Enlace invalido: target="${target}" link="${link}"`);
    }
    if (!this.deps.exists(target)) this.deps.mkdir(target);

    const kind = this.classifyLink(link);
    if (kind === 'link') {
      this.warnIfWrongTarget(target, link);
      return 'link';
    }
    if (kind === 'private') {
      this.deps.log(
        'warn',
        `Carpeta compartida divergida: "${link}" es un directorio real, no un enlace a "${target}". ` +
          'Deja de compartirse hasta que se converja (posible causa: una sesion del CLI la recreo).',
      );
      return 'private';
    }
    // 'missing' tambien cubre un fichero donde deberia ir la carpeta: estado corrupto, se lanza con la ruta.
    if (this.deps.exists(link)) {
      throw new UserFacingError(localized('errors.os.linkNotDirectory', { link, target }));
    }
    const type = this.deps.platform === 'win32' ? 'junction' : 'dir';
    this.deps.symlink(target, link, type);
    return 'link';
  }

  // Borra un enlace de directorio sin seguir al target (symlink -> unlink; junction -> rmdir). Idempotente.
  // Si la carpeta es un directorio privado real no la toca: el borrado recursivo de la cuenta la elimina.
  removeDirLink(link: string): void {
    if (this.classifyLink(link) !== 'link') return; // 'missing' o 'private': no es un enlace, no tocar
    let stat: LinkStat;
    try {
      stat = this.deps.lstat(link);
    } catch {
      return; // desaparecio entre la clasificacion y ahora: nada que borrar
    }
    if (stat.isSymbolicLink()) {
      this.deps.unlink(link); // symlink POSIX
      return;
    }
    // Junction de Windows: rmdir quita el reparse-point sin recursar al target compartido.
    this.deps.rmdir(link);
  }

  // Un enlace vivo puede apuntar al sitio equivocado y classifyLink lo daria por bueno: se reporta con las dos rutas, sin re-enlazar.
  private warnIfWrongTarget(target: string, link: string): void {
    let resolvedLink: string;
    let resolvedTarget: string;
    try {
      resolvedLink = this.deps.realpath(link);
      resolvedTarget = this.deps.realpath(target);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      this.deps.log('warn', `No se pudo verificar el destino del enlace "${link}" -> "${target}": ${detail}`);
      return;
    }
    if (pathEquals(resolvedLink, resolvedTarget)) return;
    this.deps.log(
      'warn',
      `Enlace compartido apuntando al sitio equivocado: "${link}" resuelve a "${resolvedLink}" ` +
        `en vez de "${resolvedTarget}".`,
    );
  }

  // Clasifica una ruta: symlink/junction -> 'link'; dir real -> 'private'; ausente -> 'missing'.
  classifyLink(path: string): LinkKind {
    let stat: LinkStat;
    try {
      stat = this.deps.lstat(path);
    } catch {
      return 'missing';
    }
    if (stat.isSymbolicLink()) return 'link';
    if (!stat.isDirectory()) return 'missing';
    // Un junction de Windows aparece como directorio; se detecta por realpath distinto de la ruta.
    try {
      return pathEquals(this.deps.realpath(path), path) ? 'private' : 'link';
    } catch {
      return 'private';
    }
  }
}

// Deps con el FS/SO real. El log se inyecta: no hay valor por defecto silencioso.
export function defaultLinkDeps(log: LinkLogFn): LinkDeps {
  return {
    log,
    platform: osPlatform(),
    symlink: (target, link, type) => symlinkSync(target, link, type),
    lstat: (path) => lstatSync(path),
    realpath: (path) => realpathSync(path),
    exists: existsSync,
    mkdir: (path) => mkdirSync(path, { recursive: true }),
    unlink: (path) => unlinkSync(path),
    rmdir: (path) => rmdirSync(path),
  };
}
