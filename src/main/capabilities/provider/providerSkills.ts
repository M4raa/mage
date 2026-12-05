import { join } from 'node:path';
import type { ProviderSkillView } from '@shared/providerCapabilities';
import { parseFrontmatter } from '@shared/frontmatter';

// Las skills de UNA cuenta de Codex tal como están en el disco: `<CODEX_HOME>/skills/<carpeta>/SKILL.md`, la misma forma que
// las de Claude, y las que trae el propio CLI en `skills/.system/<carpeta>/SKILL.md` (medido con Codex 0.164.0). El nombre es
// el `name` del frontmatter o, sin él, la carpeta. Solo lectura; el FS se inyecta.

export interface ProviderSkillsFs {
  // Nombres de las carpetas (o enlaces a carpetas) directas de `dir`; [] si no existe.
  readonly listDirs: (dir: string) => readonly string[];
  // El contenido del fichero, o null si no existe.
  readonly readFile: (path: string) => string | null;
}

const SKILL_FILE = 'SKILL.md';
const SYSTEM_DIR = '.system';

function readSkill(fs: ProviderSkillsFs, dir: string, folder: string, system: boolean): ProviderSkillView | null {
  const text = fs.readFile(join(dir, folder, SKILL_FILE));
  if (text === null) return null;
  const { attributes } = parseFrontmatter(text);
  return { name: attributes.name ?? folder, folder, description: attributes.description ?? '', system };
}

function readFolders(fs: ProviderSkillsFs, dir: string, system: boolean): readonly ProviderSkillView[] {
  return fs
    .listDirs(dir)
    .filter((folder) => !folder.startsWith('.'))
    .flatMap((folder) => readSkill(fs, dir, folder, system) ?? []);
}

// Con dos skills del mismo nombre gana la propia: se lee antes que la del sistema.
export function readCodexSkills(fs: ProviderSkillsFs, skillsDir: string): readonly ProviderSkillView[] {
  const byName = new Map<string, ProviderSkillView>();
  for (const skill of [...readFolders(fs, skillsDir, false), ...readFolders(fs, join(skillsDir, SYSTEM_DIR), true)]) {
    if (!byName.has(skill.name)) byName.set(skill.name, skill);
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
