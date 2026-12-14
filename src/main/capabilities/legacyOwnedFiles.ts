// Quitar las skills que la biblioteca copió en versiones anteriores (las que traía su catálogo como ficheros propios).
// El catálogo ya no copia nada, pero esas copias siguen en las cuentas de quien las instaló, con su registro de propiedad:
// - quitar borra solo lo propio con el hash intacto: si el usuario lo tocó, no se borra NADA;
// - lo que el usuario añadió en la carpeta no es propio y se queda.
import { createHash } from 'node:crypto';
import { resolve, sep } from 'node:path';
import type { CapabilityFs } from './capabilityFs';
import type { CapabilityEngine } from './capabilityPackage';
import {
  loadOwnershipRegistry,
  saveOwnershipRegistry,
  type OwnershipEntry,
  type OwnershipScope,
} from './ownershipRegistry';

export interface OwnedFilesContext {
  readonly fs: CapabilityFs;
  readonly registryPath: string;
  // true en Windows y macOS: «A.md» y «a.md» son el mismo fichero.
  readonly caseInsensitivePaths: boolean;
}

export interface OwnedFilesRef {
  readonly packageId: string;
  readonly engine: CapabilityEngine;
  readonly scope: OwnershipScope;
  readonly targetRoot: string;
}

export type UninstallOwnedResult =
  | { readonly status: 'uninstalled'; readonly removed: readonly string[] }
  | { readonly status: 'notInstalled' }
  | { readonly status: 'modifiedByUser'; readonly paths: readonly string[] };

export function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

function pathKey(ctx: OwnedFilesContext, p: string): string {
  const resolved = resolve(p);
  return ctx.caseInsensitivePaths ? resolved.toLowerCase() : resolved;
}

// Una entrada es de esta instalación solo si su fichero cuelga de la raíz de ESTA cuenta: la misma
// skill instalada en dos cuentas comparte packageId, engine y scope.
function isInsideRoot(ctx: OwnedFilesContext, root: string, absPath: string): boolean {
  const rootKey = pathKey(ctx, root);
  const prefix = rootKey.endsWith(sep) ? rootKey : `${rootKey}${sep}`;
  return pathKey(ctx, absPath).startsWith(prefix);
}

function isOwnEntry(ctx: OwnedFilesContext, entry: OwnershipEntry, ref: OwnedFilesRef): boolean {
  return (
    entry.packageId === ref.packageId &&
    entry.engine === ref.engine &&
    entry.scope === ref.scope &&
    isInsideRoot(ctx, ref.targetRoot, entry.absPath)
  );
}

// Rutas de las entradas cuyo fichero existe y ya no tiene el hash registrado. Un fichero propio ya ausente no cuenta:
// el usuario lo borró y no hay nada suyo que proteger.
function findModified(ctx: OwnedFilesContext, entries: readonly OwnershipEntry[]): string[] {
  return entries
    .filter((entry) => ctx.fs.exists(entry.absPath) && sha256Hex(ctx.fs.readFile(entry.absPath)) !== entry.sha256)
    .map((entry) => entry.absPath);
}

// `discardChanges`: quitar también los ficheros propios que el usuario cambió (solo tras su confirmación explícita).
export function uninstallOwnedFiles(ctx: OwnedFilesContext, ref: OwnedFilesRef, discardChanges = false): UninstallOwnedResult {
  const registry = loadOwnershipRegistry(ctx.fs, ctx.registryPath);
  const own = registry.entries.filter((e) => isOwnEntry(ctx, e, ref));
  if (own.length === 0) return { status: 'notInstalled' };
  const modified = discardChanges ? [] : findModified(ctx, own);
  if (modified.length > 0) return { status: 'modifiedByUser', paths: modified };

  // Los directorios que queden vacíos no se borran: lo propio son los ficheros.
  const removed = own.map((e) => e.absPath).filter((p) => ctx.fs.exists(p));
  for (const path of removed) ctx.fs.removeFile(path);
  saveOwnershipRegistry(ctx.fs, ctx.registryPath, { ...registry, entries: registry.entries.filter((e) => !isOwnEntry(ctx, e, ref)) });
  return { status: 'uninstalled', removed };
}
