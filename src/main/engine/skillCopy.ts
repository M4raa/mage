import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync, type Stats } from 'node:fs';
import { copyFile, mkdir, readdir, readFile, realpath, rm, stat } from 'node:fs/promises';
import { dirname, join, sep } from 'node:path';

// Copiar una skill con todos sus ficheros y reconocer si ha cambiado. Los enlaces de dentro (los del usuario a su
// repositorio, o a otra carpeta) se siguen: lo que se lista y se copia es el contenido de su destino, que es lo que agy
// necesita (no sigue enlaces dentro de `.agents/skills`). Un enlace roto no es contenido y se salta; uno que vuelve a una
// carpeta de la que ya se ha bajado (un bucle) no se sigue.
// E/S asincrona a proposito: corre en el hilo de main y, con una skill de 2 000 ficheros y 50 MB, la version sincrona
// lo bloqueaba 1,3 s al copiarla y 190 ms en cada lanzamiento solo por la huella (medido).

// Rutas relativas de todos los ficheros de la skill (con `/` o `\` segun el SO), ordenadas.
export async function listSkillFiles(dir: string): Promise<string[]> {
  const files: string[] = [];
  await collectFiles(dir, '', [await realpath(dir)], files);
  return files.sort();
}

async function collectFiles(root: string, relDir: string, ancestors: readonly string[], files: string[]): Promise<void> {
  for (const entry of await readdir(join(root, relDir))) {
    const rel = join(relDir, entry);
    const info = await statOrNull(join(root, rel));
    if (info === null) continue;
    if (info.isFile()) files.push(rel);
    else if (info.isDirectory()) await collectDirectory(root, rel, ancestors, files);
  }
}

// Como `statSync(…, { throwIfNoEntry: false })`: un enlace roto no existe; cualquier otro error se propaga.
async function statOrNull(path: string): Promise<Stats | null> {
  try {
    return await stat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw error;
  }
}

async function collectDirectory(root: string, rel: string, ancestors: readonly string[], files: string[]): Promise<void> {
  const real = await realpath(join(root, rel));
  if (ancestors.includes(real)) return;
  await collectFiles(root, rel, [...ancestors, real], files);
}

// Huella del contenido (rutas y bytes de todos los ficheros): igual contenido, igual huella, en cualquier carpeta.
export async function fingerprintSkill(dir: string): Promise<string> {
  const hash = createHash('sha256');
  for (const rel of await listSkillFiles(dir)) {
    const bytes = await readFile(join(dir, rel));
    hash.update(`${rel.split(sep).join('/')}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

// Deja en `dest` una copia exacta de `src`: lo que `dest` tuviera de antes se borra (un fichero que ya no esta en el origen
// no sobrevive). `dest` tiene que ser una carpeta real de quien llama, nunca un enlace.
export async function copySkill(src: string, dest: string): Promise<void> {
  if (!existsSync(src)) throw new Error(`Skill de origen inexistente: ${src}`);
  const files = await listSkillFiles(src);
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  for (const rel of files) {
    await mkdir(dirname(join(dest, rel)), { recursive: true });
    await copyFile(join(src, rel), join(dest, rel));
  }
}

// El disco real para `syncAgySkillCopies`. La lista se escribe a un temporal y se renombra: un corte a medias no la deja
// ilegible (sin ella las copias dejarian de reconocerse como de Mage).
export const nodeSkillCopiesFs = {
  exists: existsSync,
  mkdir: (path: string): void => {
    mkdirSync(path, { recursive: true });
  },
  realpath: (path: string): string => realpathSync(path),
  listSkillNames: (dir: string): string[] => readdirSync(dir).filter((name) => existsSync(join(dir, name, 'SKILL.md'))),
  fingerprint: fingerprintSkill,
  copySkill,
  removeCopy: (dir: string): void => {
    rmSync(dir, { recursive: true, force: true });
  },
  readFile: (path: string): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null),
  writeFile: (path: string, text: string): void => {
    writeFileSync(`${path}.tmp`, text, 'utf8');
    renameSync(`${path}.tmp`, path);
  },
};
