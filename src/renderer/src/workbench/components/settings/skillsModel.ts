// Origen de cada skill de una cuenta de Claude, medido con Claude Code 2.1.319 en
// command-catalog.json, 6 cuentas. La señal más fiable es el sufijo que el CLI pone a la DESCRIPCIÓN. Regla, en orden:
//  - un nombre que acaba en « (MCP)» es un prompt de un servidor MCP, no una skill: fuera;
//  - «(claude.ai sync)» → organización (ANTES que el prefijo: solo 3 de 26 llevan `anthropic-skills:`);
//  - «(project)» → proyecto; «(user)» → instalada por el usuario;
//  - nombre con «:» → plugin (el texto antes del primer «:»; su marketplace sale de installed_plugins.json);
//  - lo demás son comandos de Claude Code: fuera.
// Límite conocido: «(user)» también lo llevan los comandos personales de `<config>/commands/*.md`, y «(project)» es del
// proyecto de la última sesión de la cuenta.
import type { SlashCommandInfo } from '@shared/events';
import type { InstalledPluginView, SkillOrigin } from '@shared/capabilities';

export type SkillOriginKind = SkillOrigin;
export interface SkillEntry {
  readonly name: string;
  readonly description: string;
  readonly origin: SkillOriginKind;
  readonly plugin: string | null;
  readonly marketplace: string | null;
}
// Los grupos de la lista de Skills, en su orden. Dentro de cada uno, por nombre.
export const SKILL_GROUP_ORDER: readonly SkillOriginKind[] = ['user', 'organization', 'plugin', 'project'];

const ORIGIN_SUFFIX = /\s*\((user|project|claude\.ai sync)\)\s*$/;
const SUFFIX_ORIGIN: ReadonlyMap<string, SkillOriginKind> = new Map([
  ['user', 'user'],
  ['project', 'project'],
  ['claude.ai sync', 'organization'],
]);
const MCP_PROMPT_SUFFIX = ' (MCP)';
const REMOVABLE_ORIGINS: readonly SkillOriginKind[] = ['user', 'project'];

// Un comando del catálogo → su skill con origen, o null si no es una skill.
export function classifySkill(command: SlashCommandInfo, marketplaceOf: ReadonlyMap<string, string>): SkillEntry | null {
  const { name, description } = command;
  if (name.endsWith(MCP_PROMPT_SUFFIX)) return null;
  const match = ORIGIN_SUFFIX.exec(description);
  if (match !== null) {
    const origin = SUFFIX_ORIGIN.get(match[1] ?? '');
    const clean = description.slice(0, match.index);
    if (origin !== undefined) return { name, description: clean, origin, plugin: null, marketplace: null };
  }
  const colon = name.indexOf(':');
  if (colon <= 0) return null;
  const plugin = name.slice(0, colon);
  return { name, description, origin: 'plugin', plugin, marketplace: marketplaceOf.get(plugin) ?? null };
}

// Las skills de una cuenta: sin repetir nombre (se queda la primera).
export function classifySkills(commands: readonly SlashCommandInfo[], plugins: readonly InstalledPluginView[]): readonly SkillEntry[] {
  const marketplaceOf = new Map<string, string>();
  for (const plugin of plugins) if (!marketplaceOf.has(plugin.name)) marketplaceOf.set(plugin.name, plugin.marketplace);
  const byName = new Map<string, SkillEntry>();
  for (const command of commands) {
    const entry = classifySkill(command, marketplaceOf);
    if (entry !== null && !byName.has(entry.name)) byName.set(entry.name, entry);
  }
  return [...byName.values()];
}

// Solo se desinstalan las que el usuario tiene a mano: las suyas y las de su proyecto. Las de la organización se
// sincronizan desde claude.ai y las de un plugin se van con él. Main lo vuelve a comprobar.
export function canUninstall(origin: SkillOriginKind): boolean {
  return REMOVABLE_ORIGINS.includes(origin);
}

// Por nombre, sin tocar la lista que llega.
export function sortByName(entries: readonly SkillEntry[]): readonly SkillEntry[] {
  return [...entries].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
