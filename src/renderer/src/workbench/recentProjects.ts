import type { ConversationSummary } from '@shared/conversations';
import type { ChatProject } from '@shared/settings';
import { isInside, lastPathSegment } from './chatInfoView';

// Proyectos recientes: las carpetas en las que se ha trabajado ultimamente, para
// ofrecerlas como tarjetas en el estado vacio de una conversacion nueva y como «último proyecto» del
// ajuste `newConversationFolder`. PURO: sale del historial que el store ya tiene cargado (incluye lo
// abierto desde la terminal), sin un registro nuevo que mantener.

export interface RecentProject {
  readonly cwd: string;
  readonly name: string;
  readonly updatedAtMs: number;
}

// Cuantas tarjetas se ofrecen (sin buscador: con mas, el estado vacio deja de ser un vistazo).
export const RECENT_PROJECTS_LIMIT = 6;

// Clave de agrupacion: en Windows la misma carpeta llega con distintas mayusculas y separadores segun
// quien la imprima; en POSIX las mayusculas SI distinguen carpetas.
function projectKey(cwd: string, caseInsensitive: boolean): string {
  const normalized = cwd.replace(/[\\/]+$/, '').replace(/\\/g, '/');
  return caseInsensitive ? normalized.toLowerCase() : normalized;
}

export interface RecentProjectsInput {
  readonly history: readonly ConversationSummary[];
  // Raiz de las carpetas temporales de Mage: lo que cuelga de ella no es un proyecto.
  readonly scratchRoot: string | null;
  readonly scratchRoots?: readonly string[];
  readonly limit: number;
  readonly caseInsensitive: boolean;
}

// Una entrada por carpeta (la conversacion mas reciente manda), de la mas reciente a la mas antigua.
// O(n) en el historial mas el orden de las carpetas distintas.
export function recentProjects(input: RecentProjectsInput): readonly RecentProject[] {
  return recentPlaces({ ...input, projects: [] }).flatMap((place) => (place.kind === 'folder' ? [place.folder] : []));
}

// Un lugar en el que se ha trabajado: un proyecto creado a mano o una carpeta suelta.
export type RecentPlace =
  | { readonly kind: 'project'; readonly project: ChatProject; readonly updatedAtMs: number }
  | { readonly kind: 'folder'; readonly folder: RecentProject; readonly updatedAtMs: number };

export interface RecentPlacesInput extends RecentProjectsInput {
  readonly projects: readonly ChatProject[];
}

// Los lugares usados, del más reciente al más antiguo: una conversación de un proyecto cuenta para el proyecto (no para
// su carpeta) y una sin proyecto, para su carpeta. Un proyecto sin conversaciones no se ha usado. O(n) en el historial.
export function recentPlaces(input: RecentPlacesInput): readonly RecentPlace[] {
  if (input.limit <= 0) return [];
  const projectBySession = new Map(input.projects.flatMap((project) => project.sessionIds.map((id) => [id, project] as const)));
  const scratchRoots = [...(input.scratchRoots ?? []), ...(input.scratchRoot === null ? [] : [input.scratchRoot])];
  const byKey = new Map<string, RecentPlace>();
  for (const item of input.history) {
    const project = projectBySession.get(item.sessionId);
    const place = project === undefined ? folderPlace(item, scratchRoots) : { kind: 'project' as const, project, updatedAtMs: item.updatedAtMs };
    if (place === null) continue;
    const key = place.kind === 'project' ? `p:${place.project.id}` : `d:${projectKey(place.folder.cwd, input.caseInsensitive)}`;
    const known = byKey.get(key);
    if (known === undefined || known.updatedAtMs < place.updatedAtMs) byKey.set(key, place);
  }
  return [...byKey.values()].sort((a, b) => b.updatedAtMs - a.updatedAtMs).slice(0, input.limit);
}

function folderPlace(item: ConversationSummary, scratchRoots: readonly string[]): RecentPlace | null {
  if (item.cwd.trim().length === 0 || scratchRoots.some((root) => isInside(item.cwd, root))) return null;
  const folder = { cwd: item.cwd, name: lastPathSegment(item.cwd) || item.cwd, updatedAtMs: item.updatedAtMs };
  return { kind: 'folder', folder, updatedAtMs: item.updatedAtMs };
}

export interface NewChatPlaces {
  // Las tarjetas «Recientes», en orden.
  readonly cards: readonly RecentPlace[];
  // Lo que queda para las columnas: nada de lo que ya está en las tarjetas.
  readonly projects: readonly ChatProject[];
  readonly folders: readonly RecentProject[];
}

// Reparte la pantalla de nuevo chat: los `cardsLimit` lugares más recientes van a las tarjetas y las columnas se quedan
// con el resto (todos los proyectos y las carpetas de `places` que no salen arriba).
export function splitNewChatPlaces(places: readonly RecentPlace[], projects: readonly ChatProject[], cardsLimit: number): NewChatPlaces {
  if (!Number.isInteger(cardsLimit) || cardsLimit < 0) throw new Error(`Número de tarjetas no válido: ${cardsLimit}`);
  const cards = places.slice(0, cardsLimit);
  const projectsInCards = new Set(cards.flatMap((place) => (place.kind === 'project' ? [place.project.id] : [])));
  const folders = places.slice(cardsLimit).flatMap((place) => (place.kind === 'folder' ? [place.folder] : []));
  return { cards, projects: projects.filter((project) => !projectsInCards.has(project.id)), folders };
}

// Las carpetas que se sabe que existen (`exists` dice que sí), en su orden, hasta `limit`. Una sin respuesta se quita:
// una sugerencia no se enseña si no se ha comprobado.
export function keepExistingFolders<T>(items: readonly T[], cwdOf: (item: T) => string, exists: ReadonlyMap<string, boolean>, limit: number): T[] {
  if (!Number.isInteger(limit) || limit < 0) throw new Error(`Límite de carpetas no válido: ${limit}`);
  const kept: T[] = [];
  for (const item of items) {
    if (kept.length >= limit) break;
    if (exists.get(cwdOf(item)) === true) kept.push(item);
  }
  return kept;
}
