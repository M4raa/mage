import { join } from 'node:path';
import { z } from 'zod';
import { requireAbsolutePath } from '../os/ensureDirLink';
import type { LinkService } from '../os/linkService';
import { pathEquals } from '../os/pathUtils';
import { AGY_SKILLS_PARTS } from './agyProfile';

// Las skills comunes llegan a agy como COPIAS en `<carpeta de cuenta>\.agents\skills`, sincronizadas en cada lanzamiento.
// agy no sigue ningun enlace que sea una entrada de esa carpeta (medido en 1.5.25: con un enlace por skill ve 0 de 58) y los
// del usuario a su repositorio, que son la mayoria, no se pueden enlazar: solo ve carpetas reales. Cada copia lleva todos sus
// ficheros (el modelo lee los auxiliares, medido), con los enlaces del usuario resueltos a su destino real.
//
// Lo que es de Mage lo dice `.mage-skill-copies.json` (nombre -> huella del contenido que se copio) y solo eso se actualiza o
// se borra: una carpeta con el nombre de una skill que no esta en la lista es del usuario y se deja, igual que un enlace.
// La huella evita copiar lo que no ha cambiado. Una copia que falla se anota con huella vacia para rehacerla entera al
// siguiente lanzamiento, en vez de quedar como una carpeta "ajena" a medias.
//
// Migracion: antes `.agents\skills` era un enlace a la carpeta comun. Si sigue siendo ese (y solo ese) se retira antes de
// copiar, porque copiar a traves de el escribiria dentro de la carpeta comun de Claude.

export const AGY_SKILL_COPIES_MANIFEST = '.mage-skill-copies.json';

// Un nombre de carpeta suelto: la lista se lee de disco y cada nombre acaba en una ruta bajo `skills` (y puede borrarse).
const SKILL_NAME = /^(?!\.\.?$)[^/\\]+$/;
const MANIFEST_SCHEMA = z.object({ skills: z.record(z.string().regex(SKILL_NAME), z.string()) });
// Huella de una copia que fallo: nunca coincide con la de una skill real.
const FAILED_FINGERPRINT = '';

export interface AgySkillCopiesDeps {
  readonly links: Pick<LinkService, 'classifyLink' | 'removeDirLink'>;
  readonly exists: (path: string) => boolean;
  readonly mkdir: (path: string) => void;
  readonly realpath: (path: string) => string;
  readonly log: (level: 'warn', message: string, data?: Record<string, unknown>) => void;
  readonly listSkillNames: (commonSkillsDir: string) => readonly string[];
  readonly fingerprint: (skillDir: string) => string;
  readonly copySkill: (src: string, dest: string) => void;
  readonly removeCopy: (dir: string) => void;
  readonly readFile: (path: string) => string | null;
  readonly writeFile: (path: string, text: string) => void;
}

export interface AgySkillCopiesResult {
  readonly copied: readonly string[];
  readonly unchanged: readonly string[];
  readonly removed: readonly string[];
  readonly skipped: readonly string[];
  readonly failed: readonly string[];
  readonly legacyLinkRemoved: boolean;
  readonly foreignLink: boolean;
}

type Fingerprints = Record<string, string>;

interface SyncContext {
  readonly deps: AgySkillCopiesDeps;
  readonly commonSkillsDir: string;
  readonly skillsDir: string;
  readonly owned: Fingerprints;
}

const NOTHING_DONE: AgySkillCopiesResult = { copied: [], unchanged: [], removed: [], skipped: [], failed: [], legacyLinkRemoved: false, foreignLink: false };

export function syncAgySkillCopies(deps: AgySkillCopiesDeps, profileDir: string, commonSkillsDir: string): AgySkillCopiesResult {
  requireAbsolutePath('Carpeta de cuenta de agy', profileDir);
  requireAbsolutePath('Carpeta comun de skills', commonSkillsDir);
  const skillsDir = join(profileDir, ...AGY_SKILLS_PARTS);
  const names = deps.exists(commonSkillsDir) ? visibleSkillNames(deps, commonSkillsDir) : [];
  const legacyLinkRemoved = retireLegacyLink(deps, skillsDir, commonSkillsDir);
  if (deps.links.classifyLink(skillsDir) === 'link') {
    deps.log('warn', 'La carpeta de skills de agy es un enlace a otro sitio: no se copia nada en ella', { skillsDir });
    return { ...NOTHING_DONE, legacyLinkRemoved, foreignLink: true };
  }
  if (names.length === 0 && !deps.exists(skillsDir)) return { ...NOTHING_DONE, legacyLinkRemoved };
  deps.mkdir(skillsDir);
  const manifestPath = join(skillsDir, AGY_SKILL_COPIES_MANIFEST);
  const owned = readOwned(deps, manifestPath);
  const context: SyncContext = { deps, commonSkillsDir, skillsDir, owned };
  const next: Fingerprints = {};
  const result = { copied: [] as string[], unchanged: [] as string[], skipped: [] as string[], failed: [] as string[] };
  for (const name of names) {
    const outcome = syncOne(context, name);
    if (outcome.fingerprint !== null) next[name] = outcome.fingerprint;
    result[outcome.kind].push(name);
  }
  const removed = removeGoneCopies(context, new Set(names));
  if (!sameFingerprints(owned, next)) deps.writeFile(manifestPath, `${JSON.stringify({ skills: next }, null, 2)}\n`);
  return { ...result, removed, legacyLinkRemoved, foreignLink: false };
}

// Las carpetas de la comun que son una skill (llevan SKILL.md, siguiendo los enlaces) y no estan ocultas (`.trash`).
function visibleSkillNames(deps: AgySkillCopiesDeps, commonSkillsDir: string): string[] {
  return deps.listSkillNames(commonSkillsDir).filter((name) => !name.startsWith('.')).sort();
}

// El enlace unico de antes (`.agents\skills` -> la comun) se quita, solo el enlace. Uno a otro sitio es del usuario.
function retireLegacyLink(deps: AgySkillCopiesDeps, skillsDir: string, commonSkillsDir: string): boolean {
  if (deps.links.classifyLink(skillsDir) !== 'link' || !deps.exists(commonSkillsDir)) return false;
  const resolvesTo = resolveOrNull(deps, skillsDir);
  if (resolvesTo === null || !pathEquals(resolvesTo, deps.realpath(commonSkillsDir))) return false;
  deps.links.removeDirLink(skillsDir);
  return true;
}

function resolveOrNull(deps: AgySkillCopiesDeps, path: string): string | null {
  try {
    return deps.realpath(path);
  } catch {
    return null; // un enlace colgante: no es el de la comun
  }
}

// Lo que Mage copio la vez anterior. Una lista ilegible no deja tocar nada: se avisa y todo cuenta como del usuario.
function readOwned(deps: AgySkillCopiesDeps, path: string): Fingerprints {
  const text = deps.readFile(path);
  if (text === null) return {};
  const parsed = parseJson(text);
  const result = parsed.ok ? MANIFEST_SCHEMA.safeParse(parsed.value) : null;
  if (result?.success === true) return result.data.skills;
  deps.log('warn', 'La lista de copias de skills de agy es ilegible o tiene una forma inesperada: no se actualiza ni se borra ninguna copia', { path });
  return {};
}

function parseJson(text: string): { ok: true; value: unknown } | { ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

type Outcome = { readonly kind: 'copied' | 'unchanged' | 'skipped' | 'failed'; readonly fingerprint: string | null };

// Una skill de la comun frente a lo que hay en su sitio del perfil: copiar, dejar o respetar lo ajeno.
function syncOne(context: SyncContext, name: string): Outcome {
  const { deps, commonSkillsDir, skillsDir, owned } = context;
  const source = join(commonSkillsDir, name);
  const dest = join(skillsDir, name);
  const kind = deps.links.classifyLink(dest);
  const ownedFingerprint = owned[name];
  const isForeign = kind === 'link' || (kind === 'private' && ownedFingerprint === undefined) || (kind === 'missing' && deps.exists(dest));
  if (isForeign) {
    deps.log('warn', 'Algo que no es una copia de Mage ocupa el sitio de una skill comun en agy: no se toca', { name, dest });
    return { kind: 'skipped', fingerprint: null };
  }
  const fingerprint = deps.fingerprint(source);
  if (kind === 'private' && ownedFingerprint === fingerprint) return { kind: 'unchanged', fingerprint };
  try {
    deps.copySkill(source, dest);
    return { kind: 'copied', fingerprint };
  } catch (err) {
    deps.log('warn', 'No se pudo copiar una skill comun a agy: se reintenta al lanzar de nuevo', { name, error: err instanceof Error ? err.message : String(err) });
    return { kind: 'failed', fingerprint: FAILED_FINGERPRINT };
  }
}

// Las copias de Mage cuya skill ya no esta en la comun. Solo se borra una carpeta real: si el usuario la cambio por un
// enlace, ya no es de Mage.
function removeGoneCopies(context: SyncContext, current: ReadonlySet<string>): string[] {
  const { deps, skillsDir, owned } = context;
  const gone = Object.keys(owned).filter((name) => !current.has(name));
  for (const name of gone) {
    const dest = join(skillsDir, name);
    if (deps.links.classifyLink(dest) === 'private') deps.removeCopy(dest);
  }
  return gone;
}

function sameFingerprints(a: Fingerprints, b: Fingerprints): boolean {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
}
