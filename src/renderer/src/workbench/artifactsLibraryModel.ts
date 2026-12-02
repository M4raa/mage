import { ARTIFACT_RELS, type AccountArtifacts, type ArtifactPage, type ArtifactPageResult, type ArtifactRel, type ArtifactSummary } from '@shared/artifactLibrary';
import type { LocalizedText } from '@shared/i18n/localizedText';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';

// Lógica pura de la pantalla «Artifacts» y de la tarjeta del chat: sin React ni IPC.

// Clave de un artifact (la misma id puede estar en dos cuentas) y de una lista (cuenta + relación).
export const itemKey = (item: Pick<ArtifactSummary, 'accountId' | 'id'>): string => `${item.accountId}\n${item.id}`;
export const listKey = (accountId: string, rel: ArtifactRel): string => `${accountId}\n${rel}`;

// Añade una página de «Cargar más» a la lista de su cuenta y `rel`. Una lista que ya no es `ok` (o una cuenta que ya
// no está) se deja como estaba: la página llegó tarde y no tiene a quién pegarse.
export function withMorePage(entries: readonly AccountArtifacts[], page: ArtifactPage): readonly AccountArtifacts[] {
  return entries.map((entry) => {
    if (entry.accountId !== page.accountId) return entry;
    const current = entry[page.rel];
    if (!current.ok) return entry;
    const merged: ArtifactPageResult = {
      ok: true,
      page: { ...current.page, items: [...current.page.items, ...page.items], nextPageToken: page.nextPageToken },
    };
    return { ...entry, [page.rel]: merged };
  });
}

const NO_DATE_MS = -1; // un artifact sin fecha cuenta como el más antiguo (las fechas válidas son epoch ms >= 0)

const newestFirst = (a: ArtifactSummary, b: ArtifactSummary): number => (b.sortTime ?? NO_DATE_MS) - (a.sortTime ?? NO_DATE_MS);

// Los `limit` artifacts más recientes de los creados (`mine`) de todas las cuentas, para la lista compacta del panel. Una lista
// que falló se salta; los sin fecha van al final.
export function recentArtifacts(entries: readonly AccountArtifacts[], limit: number): readonly ArtifactSummary[] {
  if (!Number.isInteger(limit) || limit < 1) throw new Error(`recentArtifacts necesita un límite entero positivo, recibió ${limit}`);
  return entries
    .flatMap((entry) => (entry.mine.ok ? entry.mine.page.items : []))
    .sort(newestFirst)
    .slice(0, limit);
}

// Todos los artifacts de todas las cuentas y relaciones en una sola lista, del más reciente al más antiguo (los sin fecha, al
// final). Una lista que falló se salta: su error sale aparte (`listErrors`).
export function flattenArtifacts(entries: readonly AccountArtifacts[]): readonly ArtifactSummary[] {
  return entries
    .flatMap((entry) => ARTIFACT_RELS.flatMap((rel) => (entry[rel].ok ? entry[rel].page.items : [])))
    .sort(newestFirst);
}

// Filtros de la galería; `null` en cuenta y tipo y `'all'` en la relación significan «sin filtrar por eso».
export type RelFilter = 'all' | ArtifactRel;

export interface ArtifactFilters {
  readonly rel: RelFilter;
  readonly accountId: string | null;
  readonly typeTitle: string | null;
}

export const NO_FILTERS: ArtifactFilters = { rel: 'all', accountId: null, typeTitle: null };

export function filterArtifacts(items: readonly ArtifactSummary[], filters: ArtifactFilters): readonly ArtifactSummary[] {
  return items.filter(
    (item) =>
      (filters.rel === 'all' || item.rel === filters.rel) &&
      (filters.accountId === null || item.accountId === filters.accountId) &&
      (filters.typeTitle === null || item.typeTitle === filters.typeTitle),
  );
}

// Los tipos presentes (Design, Docs…), sin repetir y ordenados. Sin ninguno, la galería no enseña el segmento de tipo.
export function typeOptions(items: readonly ArtifactSummary[]): readonly string[] {
  const titles = new Set<string>();
  for (const item of items) if (item.typeTitle !== null) titles.add(item.typeTitle);
  return [...titles].sort((a, b) => a.localeCompare(b));
}

// Un «Actualizar» puede quitar una cuenta o un tipo que estaba elegido: ese filtro se suelta (si no, la galería quedaría
// vacía sin botón que lo deshaga). Devuelve la misma referencia si no hay nada que soltar.
export function reconcileFilters(filters: ArtifactFilters, entries: readonly AccountArtifacts[]): ArtifactFilters {
  const accountGone = filters.accountId !== null && !entries.some((entry) => entry.accountId === filters.accountId);
  const typeGone = filters.typeTitle !== null && !typeOptions(flattenArtifacts(entries)).includes(filters.typeTitle);
  if (!accountGone && !typeGone) return filters;
  return { ...filters, accountId: accountGone ? null : filters.accountId, typeTitle: typeGone ? null : filters.typeTitle };
}

// Una lista (cuenta + relación) que no se pudo cargar: la galería enseña una línea por cada una.
export interface ListFailure {
  readonly accountId: string;
  readonly rel: ArtifactRel;
  readonly error: LocalizedText;
}

export function listErrors(entries: readonly AccountArtifacts[]): readonly ListFailure[] {
  return entries.flatMap((entry) =>
    ARTIFACT_RELS.flatMap((rel) => {
      const result = entry[rel];
      return result.ok ? [] : [{ accountId: entry.accountId, rel, error: result.error }];
    }),
  );
}

// La página siguiente que se pide de una lista.
export interface MoreRequest {
  readonly accountId: string;
  readonly rel: ArtifactRel;
  readonly pageToken: string;
}

// Las listas con «Cargar más» pendiente que casan con la relación y la cuenta elegidas (el tipo no se mira: la API no
// filtra por él, así que cualquier página puede traer más de ese tipo).
export function morePages(entries: readonly AccountArtifacts[], filters: ArtifactFilters): readonly MoreRequest[] {
  return entries
    .filter((entry) => filters.accountId === null || entry.accountId === filters.accountId)
    .flatMap((entry) =>
      ARTIFACT_RELS.filter((rel) => filters.rel === 'all' || filters.rel === rel).flatMap((rel) => {
        const result = entry[rel];
        const pageToken = result.ok ? result.page.nextPageToken : null;
        return pageToken === null ? [] : [{ accountId: entry.accountId, rel, pageToken }];
      }),
    );
}

// Dónde está el visor del artifact que se pidió abrir (lo que la pantalla ha hecho, no lo que ve la vista):
// comprobando la sesión, sin sesión, con el inicio de sesión de claude.ai a la vista, abierto o con un error.
export type ViewerStep = 'idle' | 'checking' | 'needs-login' | 'logging-in' | 'opened' | 'error';
export type ViewerPhase = 'idle' | 'checking' | 'needsLogin' | 'loggingIn' | 'open' | 'error';

export interface ViewerPhaseInput {
  readonly step: ViewerStep;
  // La URL del artifact pedido y la que enseña ahora el navegador del visor (null si no hay vista).
  readonly artifactUrl: string;
  readonly browserUrl: string | null;
}

// Mismo origen y misma ruta (sin barra final), sin mirar la query ni el fragmento: tras iniciar sesión claude.ai puede
// añadir parámetros a la URL del artifact.
export function sameArtifactPage(expected: string, actual: string): boolean {
  if (!URL.canParse(expected) || !URL.canParse(actual)) return false;
  const a = new URL(expected);
  const b = new URL(actual);
  const trimmed = (path: string): string => path.replace(/\/+$/, '');
  return a.origin === b.origin && trimmed(a.pathname) === trimmed(b.pathname);
}

// Fase del visor. Con el inicio de sesión a la vista, pasa a `open` cuando el navegador ya está en el artifact.
export function viewerPhase({ step, artifactUrl, browserUrl }: ViewerPhaseInput): ViewerPhase {
  switch (step) {
    case 'needs-login':
      return 'needsLogin';
    case 'opened':
      return 'open';
    case 'logging-in':
      return browserUrl !== null && sameArtifactPage(artifactUrl, browserUrl) ? 'open' : 'loggingIn';
    default:
      return step;
  }
}

// Visibilidades que conoce Mage (las asignables que dio el boot medido). Otra cosa se enseña tal cual.
const AUDIENCE_KEYS: Readonly<Record<string, MessageKey>> = {
  owner: 'chat.artifact.audience.owner',
  users: 'chat.artifact.audience.users',
  org: 'chat.artifact.audience.org',
  public: 'chat.artifact.audience.public',
};

// Texto de la visibilidad: la etiqueta traducida, el valor tal cual si es desconocido, o '' si no hay.
export function audienceLabel(translate: (key: MessageKey) => string, audience: string): string {
  const key = Object.hasOwn(AUDIENCE_KEYS, audience) ? AUDIENCE_KEYS[audience] : undefined;
  return key === undefined ? audience : translate(key);
}
