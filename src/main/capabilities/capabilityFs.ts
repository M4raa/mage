// Sistema de ficheros que necesita el registro de propiedad, síncrono a propósito: así una instalación entera corre
// sin ceder el bucle de eventos y dos operaciones de main no se intercalan. Inyectado para probarlo en memoria.
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sleepSync } from '../os/renameRetry';
import type { SkillRemoveFs } from './overview/skillFiles';
import type { SkillDiskFs } from './overview/skillsOnDisk';

export interface CapabilityFs {
  readonly exists: (path: string) => boolean;
  readonly readFile: (path: string) => Buffer;
  // Crea los directorios intermedios que falten.
  readonly writeFile: (path: string, data: Buffer) => void;
  // Rutas absolutas de todos los FICHEROS bajo `dir`, recursivo; [] si `dir` no existe.
  readonly listFiles: (dir: string) => readonly string[];
  // Renombra un fichero o un directorio entero.
  readonly rename: (from: string, to: string) => void;
  readonly removeFile: (path: string) => void;
  // Borra un fichero o un directorio con todo su contenido; no falla si no existe.
  readonly removeTree: (path: string) => void;
  // Sufijo único para los temporales de `writeAtomic`.
  readonly tempSuffix: () => string;
  readonly sleep: (ms: number) => void;
}

export function nodeCapabilityFs(): CapabilityFs {
  return {
    exists: existsSync,
    readFile: (path) => readFileSync(path),
    writeFile: (path, data) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, data);
    },
    listFiles: (dir) => {
      if (!existsSync(dir)) return [];
      return readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => join(entry.parentPath, entry.name));
    },
    rename: renameSync,
    removeFile: unlinkSync,
    removeTree: (path) => rmSync(path, { recursive: true, force: true }),
    tempSuffix: () => `.${process.pid}.${randomUUID()}.tmp`,
    sleep: sleepSync,
  };
}

// Lo que la lista de skills del disco necesita: `listFiles` no entra en los enlaces, y las skills propias son a menudo
// enlaces del usuario a un repositorio suyo; `listDirs` los devuelve y `exists` los sigue.
export function nodeSkillDiskFs(): SkillDiskFs {
  const base = nodeCapabilityFs();
  return {
    exists: base.exists,
    readFile: base.readFile,
    listFiles: base.listFiles,
    listDirs: (dir) => {
      if (!existsSync(dir)) return [];
      return readdirSync(dir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory() || entry.isSymbolicLink())
        .map((entry) => entry.name);
    },
  };
}

// Lo que desinstalar una skill necesita del disco. `lstat` no sigue el enlace; `unlink` quita un symlink o una junction de
// Windows sin tocar lo que hay en su destino.
export function nodeSkillRemoveFs(): SkillRemoveFs {
  const base = nodeCapabilityFs();
  return {
    exists: base.exists,
    readFile: base.readFile,
    listFiles: base.listFiles,
    realpath: realpathSync,
    isLink: (path) => lstatSync(path).isSymbolicLink(),
    removeLink: unlinkSync,
    removeTree: base.removeTree,
  };
}
