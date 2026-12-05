import { join } from 'node:path';
import { ensureDirLink, requireAbsolutePath, type EnsureLinkDeps, type EnsureLinkResult } from '../os/ensureDirLink';

// Las skills comunes llegan a agy por un unico enlace de directorio. agy no lee `~/.claude/skills`: con
// `--gemini-dir <carpeta de cuenta>\.gemini` lee, entre otras, `<carpeta de cuenta>\.agents\skills` (medido en 1.5.24), asi que
// ahi se pone UN enlace a la carpeta comun de skills de Mage (la que ya comparten las cuentas de Claude). Se crea y se
// comprueba en cada lanzamiento, y es idempotente: uno correcto no se toca, uno que apunta a otro sitio se rehace
// (solo el enlace, nunca su destino: `removeDirLink` no lo sigue) y un directorio real en ese sitio es del usuario y se deja.
// Sin carpeta comun no hay nada que enlazar: no se crea una `~/.claude/skills` en una maquina sin Claude.

export type AgySkillsLinkResult = EnsureLinkResult | 'no-common'; // no-common: no existe la carpeta comun

export interface AgySkillsLinkDeps extends EnsureLinkDeps {
  readonly exists: (path: string) => boolean;
  readonly mkdir: (path: string) => void;
}

const AGENTS_DIR = '.agents';
const SKILLS_DIR = 'skills';

export function linkAgySkills(deps: AgySkillsLinkDeps, profileDir: string, commonSkillsDir: string): AgySkillsLinkResult {
  requireAbsolutePath('Carpeta de cuenta de agy', profileDir);
  requireAbsolutePath('Carpeta comun de skills', commonSkillsDir);
  if (!deps.exists(commonSkillsDir)) return 'no-common';
  const agentsDir = join(profileDir, AGENTS_DIR);
  deps.mkdir(agentsDir);
  return ensureDirLink(deps, join(agentsDir, SKILLS_DIR), commonSkillsDir);
}
