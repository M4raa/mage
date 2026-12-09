// Las skills de UNA cuenta de Claude tal como están en el DISCO, para Ajustes › Skills. Antes salían de la caché del catálogo
// «/», que solo reescribe una sesión viva: una skill añadida no salía hasta reiniciar Mage. Mismas raíces que `skillFiles.ts`
// (medidas con Claude Code 2.1.319): `<cuenta>/skills/<base>`, `<proyecto>/.claude/skills/<base>`,
// `<cuenta>/skills/synced/<org>_<usuario>/<base>` y `<installPath>/skills/<base>` de cada plugin ACTIVADO bajo `<cuenta>/plugins`.
// Una carpeta cuenta si tiene SKILL.md. El nombre es el `name` del frontmatter (el CLI lo usa como comando y pone la carpeta
// de alias, medido) o, sin él, la carpeta. Solo lectura; el FS se inyecta.
import { join } from 'node:path';
import type { SlashCommandInfo } from '@shared/events';
import type { InstalledPluginView, SkillOrigin, SkillView } from '@shared/capabilities';
import { parseFrontmatter } from '@shared/frontmatter';
import type { OverviewFs } from './capabilitiesOverview';
import { isUnder, SKILL_FILE } from './skillFiles';

export interface SkillDiskFs extends OverviewFs {
  // Nombres de las entradas DIRECTAS de `dir` que son carpetas o enlaces (sin seguirlos); [] si `dir` no existe.
  readonly listDirs: (dir: string) => readonly string[];
}
export interface SkillsOnDiskDeps { readonly fs: SkillDiskFs; readonly projectDir: string | null }
// Un plugin instalado y la carpeta donde está.
export interface PluginRoot { readonly plugin: InstalledPluginView; readonly root: string }

interface SkillRoot { readonly dir: string; readonly origin: SkillOrigin; readonly plugin: InstalledPluginView | null }

// Sufijo que el CLI pone a la descripción de una skill propia en su catálogo (medido con 2.1.319).
const USER_SUFFIX = ' (user)';

function readSkill(fs: OverviewFs, root: SkillRoot, folder: string): SkillView | null {
  const file = join(root.dir, folder, SKILL_FILE);
  if (!fs.exists(file)) return null;
  const { attributes } = parseFrontmatter(fs.readFile(file).toString('utf8'));
  const base = attributes.name ?? folder;
  const { plugin } = root;
  return {
    name: plugin === null ? base : `${plugin.name}:${base}`,
    folder,
    description: attributes.description ?? '',
    origin: root.origin,
    plugin: plugin?.name ?? null,
    marketplace: plugin?.marketplace ?? null,
  };
}

// Las raíces en orden de precedencia: con dos skills del mismo nombre gana la primera.
function skillRoots(deps: SkillsOnDiskDeps, accountDir: string, plugins: readonly PluginRoot[]): readonly SkillRoot[] {
  const own = join(accountDir, 'skills');
  const synced = join(own, 'synced');
  const pluginsDir = join(accountDir, 'plugins');
  const project: SkillRoot[] = deps.projectDir === null ? [] : [{ dir: join(deps.projectDir, '.claude', 'skills'), origin: 'project', plugin: null }];
  const organization = deps.fs.listDirs(synced).map((org): SkillRoot => ({ dir: join(synced, org), origin: 'organization', plugin: null }));
  const fromPlugins = plugins
    .filter(({ plugin, root }) => plugin.enabled && isUnder(pluginsDir, root))
    .map(({ plugin, root }): SkillRoot => ({ dir: join(root, 'skills'), origin: 'plugin', plugin }));
  return [{ dir: own, origin: 'user', plugin: null }, ...project, ...organization, ...fromPlugins];
}

export function skillsOnDisk(deps: SkillsOnDiskDeps, accountDir: string, plugins: readonly PluginRoot[]): readonly SkillView[] {
  const byName = new Map<string, SkillView>();
  for (const root of skillRoots(deps, accountDir, plugins)) {
    for (const folder of deps.fs.listDirs(root.dir)) {
      const skill = readSkill(deps.fs, root, folder);
      if (skill !== null && !byName.has(skill.name)) byName.set(skill.name, skill);
    }
  }
  return [...byName.values()];
}

// La skill propia de la carpeta `<cuenta>/skills/<folder>`, o null si no hay SKILL.md.
export function userSkillInFolder(fs: OverviewFs, accountDir: string, folder: string): SkillView | null {
  return readSkill(fs, { dir: join(accountDir, 'skills'), origin: 'user', plugin: null }, folder);
}

// Una skill propia como la anuncia el CLI en su catálogo «/»: descripción con « (user)» y la carpeta de alias si el nombre difiere.
export function userSkillCommand(skill: SkillView): SlashCommandInfo {
  const aliases = skill.folder === skill.name ? [] : [skill.folder];
  return { name: skill.name, description: `${skill.description}${USER_SUFFIX}`, argumentHint: null, aliases };
}

export interface UserSkillReconciliation {
  readonly add: readonly SlashCommandInfo[];
  readonly remove: readonly string[]; // nombres de comando
}

const NO_CHANGES: UserSkillReconciliation = { add: [], remove: [] };

// Qué cambiar en el catálogo cacheado de una cuenta para que sus skills PROPIAS coincidan con el disco (una skill copiada o
// borrada a mano en `<cuenta>/skills/`). Añade las propias que faltan y quita los comandos « (user)» sin ninguna skill del
// mismo nombre en disco; el resto (comandos del CLI, de proyecto, de plugins) no se toca. Sin caché no se añade nada: un
// catálogo con solo esa skill taparía los comandos curados.
export function reconcileUserSkills(cached: readonly SlashCommandInfo[], onDisk: readonly SkillView[]): UserSkillReconciliation {
  if (cached.length === 0) return NO_CHANGES;
  const cachedNames = new Set(cached.map((command) => command.name));
  const diskNames = new Set(onDisk.map((skill) => skill.name));
  return {
    add: onDisk.filter((skill) => skill.origin === 'user' && !cachedNames.has(skill.name)).map(userSkillCommand),
    remove: cached.filter((command) => command.description.endsWith(USER_SUFFIX) && !diskNames.has(command.name)).map((command) => command.name),
  };
}
