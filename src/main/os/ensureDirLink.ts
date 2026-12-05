import { isAbsolute } from 'node:path';
import type { LinkService } from './linkService';
import { pathEquals } from './pathUtils';

// Deja `link` como un enlace de directorio a `target`, y solo eso: crea el que falta, deja el que ya esta bien y rehace el
// que apunta a otro sitio o no resuelve (quita solo el enlace, nunca su destino: `removeDirLink` no lo sigue). Un
// directorio real o un fichero en ese sitio es de otro y no se toca. `target` tiene que existir y el padre de `link`
// tambien: lo comprueba quien llama.

export type EnsureLinkResult =
  | 'linked' // no habia enlace: creado
  | 'relinked' // apuntaba a otro sitio: rehecho
  | 'kept' // ya estaba bien
  | 'private'; // hay un directorio real: no se toca

export interface EnsureLinkDeps {
  readonly links: Pick<LinkService, 'classifyLink' | 'createDirLink' | 'removeDirLink'>;
  readonly realpath: (path: string) => string;
  readonly log: (level: 'warn', message: string, data?: Record<string, unknown>) => void;
}

export function ensureDirLink(deps: EnsureLinkDeps, link: string, target: string): EnsureLinkResult {
  const kind = deps.links.classifyLink(link);
  if (kind === 'private') {
    deps.log('warn', 'Un directorio real ocupa el sitio de un enlace compartido: no se toca', { link, target });
    return 'private';
  }
  if (kind === 'missing') {
    deps.links.createDirLink(target, link);
    return 'linked';
  }
  const resolvesTo = resolveOrNull(deps, link);
  if (resolvesTo !== null && pathEquals(resolvesTo, deps.realpath(target))) return 'kept';
  deps.log('warn', 'Un enlace compartido apuntaba a otra carpeta: se rehace', { link, resolvesTo, target });
  deps.links.removeDirLink(link);
  deps.links.createDirLink(target, link);
  return 'relinked';
}

// Una ruta de enlace relativa dependeria del cwd de main: se rechaza con el valor recibido.
export function requireAbsolutePath(what: string, path: string): void {
  if (path.trim().length === 0 || !isAbsolute(path)) throw new Error(`${what} no absoluta: ${JSON.stringify(path)}`);
}

// null = el enlace no resuelve (su destino ya no existe): se rehace igual que uno que apunta a otro sitio.
function resolveOrNull(deps: EnsureLinkDeps, link: string): string | null {
  try {
    return deps.realpath(link);
  } catch {
    return null;
  }
}
