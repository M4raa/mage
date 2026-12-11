import { resolve, sep } from 'node:path';
import { MageValidationError } from './errors';

// En qué proyecto queda una sesión creada por el MCP. PURO: los proyectos, la carpeta y el de la creadora llegan dados.

export interface ProjectRef {
  readonly id: string;
  readonly name: string;
  readonly cwd: string | null;
}

export interface CreationProjectInput {
  // `project` de mage_create_session: el id o el nombre exacto (sin distinguir mayúsculas).
  readonly requested?: string;
  readonly detached: boolean;
  readonly cwd: string;
  readonly projects: readonly ProjectRef[];
  // El de la creadora (`creatorProjectId` del puerto); null = ninguno.
  readonly creatorProjectId: string | null;
  // Windows no distingue mayúsculas en las rutas.
  readonly caseInsensitivePaths: boolean;
}

// 1) el pedido; 2) solo en una `detached`, el proyecto cuya carpeta contiene `cwd` (el de carpeta más profunda);
// 3) el de la creadora; 4) ninguno. Una subsesión normal es del proyecto de su creadora aunque trabaje en otra carpeta.
export function resolveCreationProject(input: CreationProjectInput): ProjectRef | null {
  const { requested, projects } = input;
  if (requested !== undefined) return requestedProject(projects, requested);
  const byFolder = input.detached ? deepestContaining(projects, input.cwd, input.caseInsensitivePaths) : null;
  if (byFolder !== null) return byFolder;
  return projects.find((project) => project.id === input.creatorProjectId) ?? null;
}

// Un nombre que casa con varios es tan inútil como uno que no casa con ninguno: los dos se rechazan con el valor.
function requestedProject(projects: readonly ProjectRef[], requested: string): ProjectRef {
  const byId = projects.find((project) => project.id === requested);
  if (byId !== undefined) return byId;
  const wanted = requested.toLowerCase();
  const byName = projects.filter((project) => project.name.toLowerCase() === wanted);
  if (byName.length !== 1) throw new MageValidationError(`unknown_project: ${requested}`);
  return byName[0] as ProjectRef;
}

function deepestContaining(projects: readonly ProjectRef[], cwd: string, caseInsensitive: boolean): ProjectRef | null {
  const target = withTrailingSep(normalized(cwd, caseInsensitive));
  let best: { readonly project: ProjectRef; readonly length: number } | null = null;
  for (const project of projects) {
    if (project.cwd === null) continue;
    const folder = withTrailingSep(normalized(project.cwd, caseInsensitive));
    if (!target.startsWith(folder)) continue;
    if (best === null || folder.length > best.length) best = { project, length: folder.length };
  }
  return best?.project ?? null;
}

const normalized = (path: string, caseInsensitive: boolean): string => (caseInsensitive ? resolve(path).toLowerCase() : resolve(path));
// Comparar con el separador al final compara por segmentos: `C:\a\bc` no está dentro de `C:\a\b`.
const withTrailingSep = (path: string): string => (path.endsWith(sep) ? path : `${path}${sep}`);
