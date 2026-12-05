import { isAbsolute, join, relative } from 'node:path';
import { z } from 'zod';
import type { LinkService } from '../os/linkService';

// Mage enlazaba en la carpeta de cuenta de agy carpetas de la casa del usuario (`.gemini/config`, `.ssh` y las que se
// añadian en Ajustes) y las apuntaba en `.mage-links.json`. Con la casa real (ver agyProfileLaunch) sobran, y el de
// `.gemini/config` hacia que agy guardara en la config REAL del usuario: al arrancar se quitan los que puso Mage.
// Solo el enlace (junction o symlink: `removeDirLink` no lo sigue), nunca su destino; lo que no es un enlace o no esta
// en la lista no se toca. Con todo quitado la lista se borra y la siguiente vez no hay nada que hacer; si algo falla, se
// avisa y la lista se queda para reintentarlo en el proximo arranque.
// Lo que el enlace de `.gemini/config` aportaba (MCP, skills, GEMINI.md global) no llega por aqui: ver
// docs/arquitectura/motor.md#invariantes-y-trampas.

export const AGY_LINKS_MANIFEST = '.mage-links.json';
const MANIFEST_SCHEMA = z.array(z.string().min(1));

export interface AgyLinksCleanupDeps {
  readonly links: Pick<LinkService, 'removeDirLink'>;
  readonly readFile: (path: string) => string | null; // null = no existe
  readonly removeFile: (path: string) => void;
  readonly log: (level: 'info' | 'warn', message: string, data?: Record<string, unknown>) => void;
}

export function removeAgyProfileLinks(deps: AgyLinksCleanupDeps, profileDir: string): void {
  if (profileDir.trim().length === 0) throw new Error(`Carpeta de cuenta de agy vacia: ${JSON.stringify(profileDir)}`);
  const manifestPath = join(profileDir, AGY_LINKS_MANIFEST);
  const entries = readManifest(deps, manifestPath);
  if (entries === null) return;
  const failed = entries.filter((entry) => !removeEntry(deps, profileDir, entry));
  if (failed.length > 0) return;
  deps.removeFile(manifestPath);
  deps.log('info', 'Quitados los enlaces que Mage puso en la carpeta de cuenta de agy', { profileDir, entries });
}

// true = resuelta (quitada, o descartada por salir de la carpeta); false = hay que reintentarla.
function removeEntry(deps: AgyLinksCleanupDeps, profileDir: string, entry: string): boolean {
  const link = join(profileDir, ...entry.split('/'));
  const inside = relative(profileDir, link);
  if (isAbsolute(entry) || inside.length === 0 || inside.startsWith('..') || isAbsolute(inside)) {
    deps.log('warn', 'Entrada de la lista de enlaces de agy fuera de su carpeta: no se sigue', { profileDir, entry });
    return true;
  }
  try {
    deps.links.removeDirLink(link);
    return true;
  } catch (err) {
    deps.log('warn', 'No se pudo quitar un enlace de la carpeta de cuenta de agy: se reintentará al arrancar', { link, error: String(err) });
    return false;
  }
}

// null = no hay lista o no se puede leer (se avisa y no se quita nada).
function readManifest(deps: AgyLinksCleanupDeps, path: string): readonly string[] | null {
  const text = deps.readFile(path);
  if (text === null) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    deps.log('warn', 'Lista de enlaces de agy ilegible: no se quita ningún enlace', { path, error: String(err) });
    return null;
  }
  const result = MANIFEST_SCHEMA.safeParse(parsed);
  if (result.success) return result.data;
  deps.log('warn', 'Lista de enlaces de agy con forma inesperada: no se quita ningún enlace', { path });
  return null;
}
