// Skills añadidas o quitadas desde Mage en una cuenta, y lo que eso cambia en el menú «/» de una pestaña con sesión viva.
// Medido con Claude Code 2.1.319 (spike/claude-skills-reload-spike.mjs): el CLI NO relee sus skills a mitad de sesión, ni
// con otro `initialize` ni tras un turno; una nueva no se reconoce y una borrada se sigue ofreciendo. Así que en esa pestaña
// la skill nueva sale igualmente, marcada «se carga al reiniciar la conversación», y la quitada deja de salir. Puro.
import type { CommandCatalogChange } from '@shared/ipc';
import type { SlashCommandInfo } from '@shared/events';

export interface SkillChanges {
  readonly added: readonly string[];
  readonly removed: readonly string[];
}

// Un comando del menú «/» que el CLI de esta sesión todavía no tiene: se carga al reiniciar la conversación.
export type StaleAwareCommand = SlashCommandInfo & { readonly pendingRestart?: boolean };

const NO_CHANGES: SkillChanges = { added: [], removed: [] };

export function applySkillChange(previous: SkillChanges | undefined, change: CommandCatalogChange): SkillChanges {
  const { added, removed } = previous ?? NO_CHANGES;
  const others = (names: readonly string[]): readonly string[] => names.filter((name) => name !== change.skill);
  if (change.change === 'added') return { added: [...others(added), change.skill], removed: others(removed) };
  return { added: others(added), removed: [...others(removed), change.skill] };
}

// El catálogo de la sesión sin las skills quitadas, más las añadidas que trae la caché y la sesión no conoce (con la nota).
// Sin cambios, o sin catálogo de sesión (entonces manda la caché, que ya está al día), devuelve el de la sesión tal cual.
export function mergeStaleSkills(
  session: readonly SlashCommandInfo[],
  cached: readonly SlashCommandInfo[],
  changes: SkillChanges | undefined,
): readonly StaleAwareCommand[] {
  if (changes === undefined || session.length === 0) return session;
  const removed = new Set(changes.removed);
  const kept = session.filter((command) => !removed.has(command.name) && !command.aliases.some((alias) => removed.has(alias)));
  const known = new Set(kept.map((command) => command.name));
  const added = new Set(changes.added);
  const pending = cached.filter((command) => added.has(command.name) && !known.has(command.name)).map((command) => ({ ...command, pendingRestart: true }));
  return [...kept, ...pending];
}
