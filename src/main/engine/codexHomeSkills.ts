import { join } from 'node:path';
import { z } from 'zod';
import { ensureDirLink, requireAbsolutePath, type EnsureLinkDeps } from '../os/ensureDirLink';

// Las skills comunes (las de las cuentas de Claude) llegan a una cuenta de Codex de Mage con UN enlace por skill dentro de
// `<CODEX_HOME>/skills`, nunca con la carpeta entera: medido en Codex 0.164, un enlace en `skills` hacia otra carpeta funciona
// pero Codex escribe en el destino su carpeta `.system`, y eso ensuciaria la de Claude. Cada enlace es de una skill (Codex
// los sigue, `scope: user`). Se hace en cada lanzamiento; solo se tocan los enlaces propios, que apunta una lista en la
// carpeta de la cuenta: una skill con el mismo nombre que ya es una carpeta real (la que instalo el usuario) se deja, y el
// enlace de una skill que ya no esta en la comun se quita sin seguirlo.

export const CODEX_SKILL_LINKS_MANIFEST = '.mage-skill-links.json';

export interface CodexSkillLinksDeps extends EnsureLinkDeps {
  readonly exists: (path: string) => boolean;
  readonly mkdir: (path: string) => void;
  // Nombres de las carpetas de la comun que son una skill (llevan SKILL.md), siguiendo los enlaces.
  readonly listSkillNames: (commonSkillsDir: string) => readonly string[];
  readonly readFile: (path: string) => string | null; // null = no existe
  readonly writeFile: (path: string, text: string) => void;
}

export interface CodexSkillLinksResult {
  readonly linked: readonly string[]; // enlaces propios que quedan (creados, rehechos o ya correctos)
  readonly removed: readonly string[]; // enlaces quitados porque su skill ya no esta
  readonly skipped: readonly string[]; // el nombre lo ocupa una carpeta real: no se toca
}

const SKILLS_DIR = 'skills';
// Un nombre de carpeta suelto: la lista se lee de disco y cada nombre acaba en una ruta bajo `skills`.
const OWNED_NAMES_SCHEMA = z.array(z.string().regex(/^(?!\.\.?$)[^/\\]+$/));
const NOTHING_LINKED: CodexSkillLinksResult = { linked: [], removed: [], skipped: [] };

export function linkCommonSkillsIntoCodex(deps: CodexSkillLinksDeps, codexHome: string, commonSkillsDir: string): CodexSkillLinksResult {
  requireAbsolutePath('CODEX_HOME de la cuenta', codexHome);
  requireAbsolutePath('Carpeta comun de skills', commonSkillsDir);
  if (!deps.exists(commonSkillsDir)) return NOTHING_LINKED;
  const skillsDir = join(codexHome, SKILLS_DIR);
  deps.mkdir(skillsDir);
  const manifestPath = join(codexHome, CODEX_SKILL_LINKS_MANIFEST);
  const previous = readOwnedNames(deps, manifestPath);
  const names = deps.listSkillNames(commonSkillsDir).filter((name) => !name.startsWith('.')).sort();
  const linked: string[] = [];
  const skipped: string[] = [];
  for (const name of names) {
    const outcome = ensureDirLink(deps, join(skillsDir, name), join(commonSkillsDir, name));
    (outcome === 'private' ? skipped : linked).push(name);
  }
  const removed = previous.filter((name) => !names.includes(name));
  for (const name of removed) deps.links.removeDirLink(join(skillsDir, name));
  if (!sameNames(previous, linked)) deps.writeFile(manifestPath, `${JSON.stringify(linked)}\n`);
  return { linked, removed, skipped };
}

// Los enlaces que puso Mage la vez anterior. Una lista ilegible no deja quitar nada: se avisa y se vuelve a escribir.
function readOwnedNames(deps: CodexSkillLinksDeps, path: string): readonly string[] {
  const text = deps.readFile(path);
  if (text === null) return [];
  const parsed = parseJson(text);
  const result = parsed.ok ? OWNED_NAMES_SCHEMA.safeParse(parsed.value) : null;
  if (result?.success === true) return result.data;
  deps.log('warn', 'La lista de enlaces de skills de Codex es ilegible o tiene una forma inesperada: no se quita ningun enlace', { path });
  return [];
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

// La lista solo se escribe si cambia: en un lanzamiento normal no hay ninguna escritura.
function sameNames(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((name, index) => name === b[index]);
}
