// Escritura atomica de ficheros de texto (tmp + rename), con y sin compare-and-swap.
// `rename` reemplaza la entrada de directorio y deja desenganchado cualquier hard link ajeno al destino:
// por eso `AccountService.seedSettings` escribe plano a proposito y no debe migrarse a este modulo.
// ver docs/arquitectura/sistema.md#ficheros-y-rutas
import { localized, localizedWithParts, type LocalizedText } from '@shared/i18n/localizedText';
import { renameWithRetry, sleepSync } from './renameRetry';

// Contenido observado de un fichero. `null` es ausente, que no es lo mismo que vacio para el compare-and-swap.
export type FileSnapshot = string | null;

export interface AtomicWriteDeps {
  readonly exists: (path: string) => boolean;
  readonly readFile: (path: string) => string;
  readonly writeFile: (path: string, data: string) => void;
  readonly rename: (from: string, to: string) => void;
  // Sufijo unico por escritura: con un nombre fijo, dos escrituras concurrentes se pisarian el temporal.
  readonly tempSuffix: () => string;
  // Borra el temporal cuando no se llega a publicar (escritura o rename fallidos, CAS rechazado).
  readonly removeFile: (path: string) => void;
  // Espera entre reintentos del rename; sin ella, `sleepSync`.
  readonly sleep?: (ms: number) => void;
}

// Estado actual del fichero: la foto que se le pasa luego a `writeAtomicIfUnchanged`.
export function readSnapshot(deps: AtomicWriteDeps, path: string): FileSnapshot {
  if (!deps.exists(path)) return null;
  return deps.readFile(path);
}

// Escritura atomica de siempre: nunca deja un fichero a medias en la ruta real. NO comprueba si algo
// cambio debajo — usar solo cuando el fichero es propiedad exclusiva de quien escribe.
export function writeAtomic(deps: AtomicWriteDeps, path: string, content: string): void {
  const tmp = tempPathFor(deps, path);
  writeTemp(deps, tmp, content);
  publish(deps, tmp, path);
}

export type AtomicWriteResult =
  | { readonly status: 'written' }
  // El fichero ya no contiene lo que el llamante leyo: no se ha escrito nada. `actual` es lo que hay ahora.
  | { readonly status: 'stale'; readonly actual: FileSnapshot };

// Escritura atomica condicional: solo publica si el fichero sigue conteniendo exactamente `expected`
// (`null` = se observo ausente; si aparecio entre medias, es stale). Comprueba dos veces: antes del
// temporal y justo antes de publicar, que es la que cuenta. Queda una ventana de microsegundos entre
// esa lectura y el `rename` que Node no puede cerrar de forma portable.
export function writeAtomicIfUnchanged(
  deps: AtomicWriteDeps,
  path: string,
  content: string,
  expected: FileSnapshot,
): AtomicWriteResult {
  const before = readSnapshot(deps, path);
  if (before !== expected) return { status: 'stale', actual: before };

  const tmp = tempPathFor(deps, path);
  writeTemp(deps, tmp, content);

  const justBefore = readSnapshot(deps, path);
  if (justBefore !== expected) {
    discard(deps, tmp);
    return { status: 'stale', actual: justBefore };
  }

  publish(deps, tmp, path);
  return { status: 'written' };
}

// Mensaje de conflicto para el usuario y el log. Sin el contenido (largo o sensible): solo ruta y diferencia.
export function describeStaleWrite(path: string, expected: FileSnapshot, actual: FileSnapshot): LocalizedText {
  const was = expected === null ? localized('errors.config.staleWriteWasMissing') : localized('errors.config.staleWriteWasLength', { length: String(expected.length) });
  const now = actual === null ? localized('errors.config.staleWriteNowGone') : localized('errors.config.staleWriteNowLength', { length: String(actual.length) });
  return localizedWithParts('errors.config.staleWrite', { path }, { was, now });
}

function tempPathFor(deps: AtomicWriteDeps, path: string): string {
  return `${path}.${deps.tempSuffix()}.tmp`;
}

// Escribe el temporal; si falla (disco lleno deja un `.tmp` de 0 bytes) lo borra y propaga el error.
function writeTemp(deps: AtomicWriteDeps, tmp: string, content: string): void {
  try {
    deps.writeFile(tmp, content);
  } catch (err) {
    discard(deps, tmp);
    throw err;
  }
}

// Publica el temporal, reintentando el bloqueo transitorio de Windows (otro proceso leyendo el destino).
// Si el rename falla, limpia el temporal antes de propagar el error.
function publish(deps: AtomicWriteDeps, tmp: string, path: string): void {
  try {
    renameWithRetry({ rename: deps.rename, sleep: deps.sleep ?? sleepSync }, tmp, path);
  } catch (err) {
    discard(deps, tmp);
    throw err;
  }
}

// Borra el temporal sin ruido: si la limpieza falla, el error que importa es el que provoco el descarte.
function discard(deps: AtomicWriteDeps, tmp: string): void {
  try {
    deps.removeFile(tmp);
  } catch {
    // Temporal huerfano: molesto, nunca corrupto. No debe tapar el error real.
  }
}
