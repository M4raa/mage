import { closeSync, constants, createReadStream, fstatSync, lstatSync, openSync, type BigIntStats, type ReadStream } from 'node:fs';
import { Readable } from 'node:stream';
import type { MediaBody, OpenedMedia } from './mediaProtocol';
import { resolvedPath } from '../os/resolvedPath';

// Abrir un fichero para servirlo, en un solo paso y sin carrera de comprobación y uso (la lectura la hace el descriptor
// abierto, no la ruta):
//
//  1. Se abre el descriptor sin bloquear (`O_NONBLOCK`: un FIFO sin escritor no cuelga main) y sin seguir un enlace en el
//     último componente (`O_NOFOLLOW`, donde existe).
//  2. `fstat` sobre ese descriptor: tiene que ser un fichero regular. Un FIFO, un socket, un dispositivo o una carpeta dan
//     null, igual que un fichero inexistente.
//  3. Se comprueba que la ruta sigue siendo ESE fichero: misma ruta real y mismos `dev` e `ino` que el descriptor. Si
//     entre aprobar la ruta y abrirla el fichero pasó a ser un enlace a otro, lo que se abrió no es lo aprobado y no se
//     sirve.
//
// Límite: la comprobación de la ruta y la apertura siguen siendo dos llamadas; cambiar un componente intermedio de la ruta
// a un enlace y devolverlo en el intervalo de microsegundos que hay entre ellas exige dos cambios exactos seguidos (antes
// bastaba uno, en la ventana de milisegundos de una lectura aparte). Cerrar del todo ese hueco pide una API de apertura
// relativa a un directorio que Node no expone.

const READ_FLAGS = constants.O_RDONLY | (constants.O_NONBLOCK ?? 0) | (constants.O_NOFOLLOW ?? 0);

// Errores de «no hay tal fichero» al abrir: son un null, no un fallo. El resto (permisos, demasiados ficheros abiertos…)
// se propaga con su causa.
const MISSING_CODES: ReadonlySet<string> = new Set(['ENOENT', 'ENOTDIR', 'ELOOP']);

// Las llamadas al sistema que usa, inyectables para probar la carrera sin disputarla de verdad.
export interface RegularFileOps {
  readonly open: (path: string, flags: number) => number;
  readonly close: (descriptor: number) => void;
  readonly fstat: (descriptor: number) => BigIntStats;
  readonly lstat: (path: string) => BigIntStats | undefined;
  readonly realPathOf: (path: string) => string;
  readonly createStream: (descriptor: number) => ReadStream;
}

const SYSTEM_OPS: RegularFileOps = {
  open: (path, flags) => openSync(path, flags),
  close: closeSync,
  fstat: (descriptor) => fstatSync(descriptor, { bigint: true }),
  lstat: (path) => lstatSync(path, { bigint: true, throwIfNoEntry: false }),
  realPathOf: resolvedPath,
  createStream: (descriptor) => createReadStream('', { fd: descriptor, autoClose: true }),
};

function isSameFile(opened: BigIntStats, onDisk: BigIntStats | undefined): boolean {
  return onDisk !== undefined && onDisk.isFile() && onDisk.dev === opened.dev && onDisk.ino === opened.ino;
}

function openDescriptor(realPath: string, ops: RegularFileOps): number | null {
  try {
    return ops.open(realPath, READ_FLAGS);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== undefined && MISSING_CODES.has(code)) return null;
    throw error;
  }
}

// `realPath` es la ruta REAL ya aprobada. Devuelve null si no existe, no es un fichero regular o ya no es ese fichero.
export function openRegularFile(realPath: string, ops: RegularFileOps = SYSTEM_OPS): OpenedMedia | null {
  if (realPath.trim().length === 0) throw new Error(`Ruta vacía al abrir un fichero para servir: ${JSON.stringify(realPath)}`);
  const descriptor = openDescriptor(realPath, ops);
  if (descriptor === null) return null;
  const opened = ops.fstat(descriptor);
  if (!opened.isFile() || ops.realPathOf(realPath) !== realPath || !isSameFile(opened, ops.lstat(realPath))) {
    ops.close(descriptor);
    return null;
  }
  return servableFile(descriptor, Number(opened.size), ops);
}

function servableFile(descriptor: number, size: number, ops: RegularFileOps): OpenedMedia {
  let consumed = false;
  return {
    size,
    // El flujo es dueño del descriptor y lo cierra al acabar o al cancelarse: después `close()` no vuelve a cerrarlo (un
    // descriptor cerrado se reutiliza, y cerrarlo dos veces podría cerrar el de otro fichero).
    body: () => {
      consumed = true;
      return Readable.toWeb(ops.createStream(descriptor)) as unknown as MediaBody;
    },
    close: () => {
      if (!consumed) ops.close(descriptor);
      consumed = true;
    },
  };
}
