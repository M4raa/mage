import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, sep } from 'node:path';

// Copiar una skill con todos sus ficheros y reconocer si ha cambiado. Los enlaces de dentro (los del usuario a su
// repositorio, o a otra carpeta) se siguen: lo que se lista y se copia es el contenido de su destino, que es lo que agy
// necesita (no sigue enlaces dentro de `.agents/skills`). Un enlace roto no es contenido y se salta; uno que vuelve a una
// carpeta de la que ya se ha bajado (un bucle) no se sigue.

// Rutas relativas de todos los ficheros de la skill (con `/` o `\` segun el SO), ordenadas.
export function listSkillFiles(dir: string): string[] {
  const files: string[] = [];
  collectFiles(dir, '', [realpathSync(dir)], files);
  return files.sort();
}

function collectFiles(root: string, relDir: string, ancestors: readonly string[], files: string[]): void {
  for (const entry of readdirSync(join(root, relDir))) {
    const rel = join(relDir, entry);
    const stat = statSync(join(root, rel), { throwIfNoEntry: false });
    if (stat === undefined) continue;
    if (stat.isFile()) files.push(rel);
    else if (stat.isDirectory()) collectDirectory(root, rel, ancestors, files);
  }
}

function collectDirectory(root: string, rel: string, ancestors: readonly string[], files: string[]): void {
  const real = realpathSync(join(root, rel));
  if (ancestors.includes(real)) return;
  collectFiles(root, rel, [...ancestors, real], files);
}

// Huella del contenido (rutas y bytes de todos los ficheros): igual contenido, igual huella, en cualquier carpeta.
export function fingerprintSkill(dir: string): string {
  const hash = createHash('sha256');
  for (const rel of listSkillFiles(dir)) {
    const bytes = readFileSync(join(dir, rel));
    hash.update(`${rel.split(sep).join('/')}\0${bytes.length}\0`);
    hash.update(bytes);
  }
  return hash.digest('hex');
}

// Deja en `dest` una copia exacta de `src`: lo que `dest` tuviera de antes se borra (un fichero que ya no esta en el origen
// no sobrevive). `dest` tiene que ser una carpeta real de quien llama, nunca un enlace.
export function copySkill(src: string, dest: string): void {
  if (!existsSync(src)) throw new Error(`Skill de origen inexistente: ${src}`);
  const files = listSkillFiles(src);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dest, { recursive: true });
  for (const rel of files) {
    mkdirSync(dirname(join(dest, rel)), { recursive: true });
    copyFileSync(join(src, rel), join(dest, rel));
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
