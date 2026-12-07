import type { SkillOrigin, SkillView } from '@shared/capabilities';

export type SkillOriginKind = SkillOrigin;
export type SkillEntry = SkillView;
export const SKILL_GROUP_ORDER: readonly SkillOriginKind[] = ['user', 'organization', 'plugin', 'project'];

const REMOVABLE_ORIGINS: readonly SkillOriginKind[] = ['user', 'project'];

// Solo se desinstalan las que el usuario tiene a mano: las suyas y las de su proyecto. Las de la organización se
// sincronizan desde claude.ai y las de un plugin se van con él. Main lo vuelve a comprobar.
export function canUninstall(origin: SkillOriginKind): boolean {
  return REMOVABLE_ORIGINS.includes(origin);
}

export function sortByName(entries: readonly SkillEntry[]): readonly SkillEntry[] {
  return [...entries].sort((a, b) => a.name.localeCompare(b.name, 'en'));
}
