import { z } from 'zod';
import type { AccountInfo } from '@shared/accounts';
import type { AccountArtifacts, ArtifactKind, ArtifactPage, ArtifactPageResult, ArtifactRel, ArtifactSummary, ArtifactVisibility } from '@shared/artifactLibrary';
import { foreignText, UserFacingError } from '@shared/i18n/localizedText';
import type { FrameClient } from './frameClient';

// Lista de artifacts de cada cuenta de Claude por suscripcion: «Creados» (`rel=mine`) y «Compartidos conmigo»
// (`rel=shared`), pedidos aparte, de `GET /api/frame/artifacts` (medido contra el CLI 2.1.319). Cache de 60 s por
// cuenta y `rel` para la PRIMERA pagina; «Actualizar» la salta y «Cargar más» nunca la usa.
//
// Lo que cruza al renderer lo decide `toArtifactSummary`: ni `owner_account` ni ningun otro campo de la fila.

export const ARTIFACT_LIST_LIMIT = 30;
export const ARTIFACT_LIST_TTL_MS = 60_000;
const LIST_KINDS = 'page,document';
const LIST_SORT = 'last_viewed';
const KNOWN_KINDS: ReadonlySet<string> = new Set<ArtifactKind>(['page', 'document']);
// El id es el «slug»: va en la ruta de la API y como subdominio del host del contenido. Nada fuera de esto.
export const ARTIFACT_ID_PATTERN = /^[A-Za-z0-9-]{1,64}$/;
const OPEN_URL_HOST = 'claude.ai';
const MAX_TYPE_TITLE_CHARS = 40;
// Las miniaturas salen de `https://<id>.frame.claudeusercontent.com/_f/<version>/_thumb.img` (medido): ni otro host
// ni otra ruta.
const THUMBNAIL_HOST_SUFFIX = '.frame.claudeusercontent.com';
const THUMBNAIL_PATH_PREFIX = '/_f/';

// Solo los campos que se usan; el resto de la fila pasa sin validar y no sale de aqui. Validacion laxa: el
// protocolo no es un contrato estable (`.catch()` en lo opcional).
const RowSchema = z
  .object({
    id: z.string(),
    kind: z.string(),
    rel: z.string().nullish().catch(null),
    title: z.string().nullish().catch(null),
    open_url: z.string().nullish().catch(null),
    audience: z.string().nullish().catch(null),
    sort_time: z.string().nullish().catch(null),
    updated_at: z.string().nullish().catch(null),
    owner_account: z.string().nullish().catch(null),
    soft_deleted: z.boolean().nullish().catch(null),
    outside_organization: z.boolean().nullish().catch(null),
    type_title: z.string().max(MAX_TYPE_TITLE_CHARS).nullish().catch(null),
    view_count: z.number().int().nonnegative().nullish().catch(null),
    thumbnail_url: z.string().nullish().catch(null),
    thumbnail_dark_url: z.string().nullish().catch(null),
    thumbnail_version: z.string().nullish().catch(null),
  })
  .passthrough();

// Referencia a la miniatura de una fila: lleva el token de lectura de ese artifact, asi que se queda en main (como
// el `assetToken`) y nunca entra en un resumen, un log ni un mensaje de error.
export interface ThumbnailRef {
  readonly url: string;
  readonly darkUrl: string | null;
  readonly version: string | null;
}

// Una fila de la lista ya saneada: lo que cruza al renderer y lo que se queda en main.
interface ListedArtifact {
  readonly summary: ArtifactSummary;
  readonly thumbnail: ThumbnailRef | null;
}

const ListSchema = z
  .object({
    artifacts: z.array(z.unknown()).nullish(),
    next_page_token: z.string().nullish().catch(null),
  })
  .passthrough();

// Ruta de una pagina de la lista.
export function listPath(rel: ArtifactRel, pageToken: string | null): string {
  const query = new URLSearchParams({ rel, kind: LIST_KINDS, sort: LIST_SORT, limit: String(ARTIFACT_LIST_LIMIT) });
  if (pageToken !== null) query.set('page_token', pageToken);
  return `/api/frame/artifacts?${query.toString()}`;
}

// Cuentas que tienen lista: las de Claude por suscripcion con sesion. Las de clave de API no tienen OAuth de
// claude.ai: no salen (sin error).
export function artifactAccountIds(accounts: readonly AccountInfo[]): readonly string[] {
  return accounts
    .filter((account) => account.providerId === 'claude' && account.authKind === 'subscription' && account.loginStatus !== 'logged_out')
    .map((account) => account.configDir);
}

// Respuesta de la API -> pagina saneada. Filas `soft_deleted`, de otra clase o sin id valido se descartan, como el CLI.
export function toArtifactPage(accountId: string, rel: ArtifactRel, raw: unknown): ArtifactPage {
  return toListedPage(accountId, rel, raw).page;
}

// La pagina y, aparte, las referencias de miniatura de sus filas (por id).
function toListedPage(accountId: string, rel: ArtifactRel, raw: unknown): { readonly page: ArtifactPage; readonly listed: readonly ListedArtifact[] } {
  const parsed = ListSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(`Lista de artifacts con forma inesperada (${accountId}, ${rel}): ${parsed.error.issues.map((i) => i.message).join('; ')}`);
  }
  const listed = (parsed.data.artifacts ?? []).flatMap((row) => {
    const entry = toListedArtifact(accountId, rel, row);
    return entry === null ? [] : [entry];
  });
  const token = parsed.data.next_page_token;
  const nextPageToken = typeof token === 'string' && token.length > 0 ? token : null;
  return { page: { accountId, rel, items: listed.map((entry) => entry.summary), nextPageToken }, listed };
}

export function toArtifactSummary(accountId: string, rel: ArtifactRel, raw: unknown): ArtifactSummary | null {
  return toListedArtifact(accountId, rel, raw)?.summary ?? null;
}

function toListedArtifact(accountId: string, rel: ArtifactRel, raw: unknown): ListedArtifact | null {
  const parsed = RowSchema.safeParse(raw);
  if (!parsed.success) return null;
  const row = parsed.data;
  if (row.soft_deleted === true || !KNOWN_KINDS.has(row.kind) || !ARTIFACT_ID_PATTERN.test(row.id)) return null;
  const thumbnail = toThumbnailRef(row.id, row);
  const summary: ArtifactSummary = {
    accountId,
    id: row.id,
    kind: row.kind as ArtifactKind,
    rel,
    title: row.title ?? '',
    openUrl: claudeUrlOrEmpty(row.open_url),
    audience: row.audience ?? '',
    sortTime: epochMsOrNull(row.sort_time),
    external: row.outside_organization === true,
    typeTitle: row.type_title ?? null,
    viewCount: row.view_count ?? null,
    hasThumbnail: thumbnail !== null,
  };
  return { summary, thumbnail };
}

interface ThumbnailFields {
  readonly thumbnail_url?: string | null;
  readonly thumbnail_dark_url?: string | null;
  readonly thumbnail_version?: string | null;
}

// Referencia de miniatura de una fila, o null si la clara no es una URL del host del contenido de ESE artifact. La
// oscura que no lo sea se descarta sola (se usara la clara).
export function toThumbnailRef(id: string, row: ThumbnailFields): ThumbnailRef | null {
  const url = thumbnailUrlOrNull(id, row.thumbnail_url);
  if (url === null) return null;
  return { url, darkUrl: thumbnailUrlOrNull(id, row.thumbnail_dark_url), version: row.thumbnail_version ?? null };
}

function thumbnailUrlOrNull(id: string, value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !URL.canParse(value)) return null;
  const url = new URL(value);
  const validHost = url.hostname === `${id.toLowerCase()}${THUMBNAIL_HOST_SUFFIX}`;
  const validOrigin = url.protocol === 'https:' && url.port === '' && validHost;
  return validOrigin && url.pathname.startsWith(THUMBNAIL_PATH_PREFIX) ? url.href : null;
}

// Solo https://claude.ai/…: la abre el navegador del sistema y no se enlaza nada de otro host.
function claudeUrlOrEmpty(value: string | null | undefined): string {
  if (typeof value !== 'string' || !URL.canParse(value)) return '';
  const url = new URL(value);
  return url.protocol === 'https:' && url.host === OPEN_URL_HOST ? url.href : '';
}

// URL de un artifact sin query, fragmento ni barra final, para compararla.
export function normalizeArtifactUrl(url: string): string {
  if (!URL.canParse(url)) return url.trim();
  const parsed = new URL(url);
  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, '')}`;
}

// La fila de una tarjeta del chat: por `open_url` normalizada (la forma que publica el CLI 2.1.319,
// `claude.ai/artifact/<id corto>`) o, para la forma vieja `claude.ai/code/artifact/<uuid>`, por el id de la fila
// (ese uuid ES el id, medido).
export function findArtifactByUrl(items: readonly ArtifactSummary[], url: string): ArtifactSummary | null {
  const target = normalizeArtifactUrl(url);
  const lastSegment = target.slice(target.lastIndexOf('/') + 1);
  const matches = (item: ArtifactSummary): boolean =>
    (item.openUrl.length > 0 && normalizeArtifactUrl(item.openUrl) === target) || (lastSegment.length > 0 && item.id === lastSegment);
  return items.find(matches) ?? null;
}

function epochMsOrNull(value: string | null | undefined): number | null {
  if (typeof value !== 'string') return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export interface ArtifactsServiceDeps {
  readonly client: Pick<FrameClient, 'getJson'>;
  readonly now: () => number;
}

interface CacheEntry {
  readonly at: number;
  readonly page: ArtifactPage;
}

export interface PageRequest {
  readonly pageToken: string | null;
  readonly refresh: boolean;
}

export class ArtifactsService {
  private readonly cache = new Map<string, CacheEntry>();
  // ponytail: sin tope ni limpieza; son las filas de las paginas pedidas (decenas). Si la lista crece a miles, acotar.
  private readonly thumbnailRefs = new Map<string, ThumbnailRef>();

  constructor(private readonly deps: ArtifactsServiceDeps) {}

  // Una pagina. La primera (sin token) sale de la cache si tiene menos de 60 s y no se pide «Actualizar».
  async page(accountId: string, rel: ArtifactRel, request: PageRequest): Promise<ArtifactPage> {
    if (accountId.trim().length === 0) throw new Error(`Cuenta vacia al listar artifacts: ${JSON.stringify(accountId)}`);
    if (request.pageToken !== null) return this.fetchPage(accountId, rel, request.pageToken);
    const key = `${accountId}\n${rel}`;
    const cached = this.cache.get(key);
    const nowMs = this.deps.now();
    if (!request.refresh && cached !== undefined && nowMs - cached.at < ARTIFACT_LIST_TTL_MS) return cached.page;
    const page = await this.fetchPage(accountId, rel, null);
    this.cache.set(key, { at: nowMs, page });
    return page;
  }

  // Visibilidad de un artifact publicado por esta cuenta, de su lista `mine` (la primera pagina, con su cache).
  // null si no esta en ella: la tarjeta sale entonces como siempre, sin visibilidad.
  // ponytail: solo la primera pagina y sin saltar la cache; un artifact recien publicado dentro de los 60 s de una
  // lista ya pedida no sale hasta que caduca. Pedir de nuevo al no encontrarlo lo arreglaria a costa de una peticion
  // por cada tarjeta vieja.
  async visibilityOf(accountId: string, url: string): Promise<ArtifactVisibility | null> {
    const page = await this.page(accountId, 'mine', { pageToken: null, refresh: false });
    const found = findArtifactByUrl(page.items, url);
    return found === null ? null : { audience: found.audience, openUrl: found.openUrl };
  }

  // Las dos listas de todas las cuentas. Cada lista de cada cuenta falla sola.
  listAll(accountIds: readonly string[], refresh: boolean): Promise<readonly AccountArtifacts[]> {
    return Promise.all(accountIds.map(async (accountId) => {
      const [mine, shared] = await Promise.all([
        this.settle(accountId, 'mine', refresh),
        this.settle(accountId, 'shared', refresh),
      ]);
      return { accountId, mine, shared };
    }));
  }

  private async settle(accountId: string, rel: ArtifactRel, refresh: boolean): Promise<ArtifactPageResult> {
    try {
      return { ok: true, page: await this.page(accountId, rel, { pageToken: null, refresh }) };
    } catch (error) {
      // No se silencia: el error de ESA lista viaja al renderer, que lo enseña junto a la cuenta.
      return { ok: false, error: errorText(error) };
    }
  }

  // Referencia de miniatura de un artifact de una pagina ya pedida de esa cuenta; null si no la hay o no se ha pedido.
  thumbnailRef(accountId: string, id: string): ThumbnailRef | null {
    return this.thumbnailRefs.get(thumbnailKey(accountId, id)) ?? null;
  }

  private async fetchPage(accountId: string, rel: ArtifactRel, pageToken: string | null): Promise<ArtifactPage> {
    const raw = await this.deps.client.getJson(accountId, listPath(rel, pageToken));
    const { page, listed } = toListedPage(accountId, rel, raw);
    for (const { summary, thumbnail } of listed) this.rememberThumbnail(accountId, summary.id, thumbnail);
    return page;
  }

  // Una fila que ya no trae miniatura olvida la anterior: su token puede haber caducado.
  private rememberThumbnail(accountId: string, id: string, thumbnail: ThumbnailRef | null): void {
    const key = thumbnailKey(accountId, id);
    if (thumbnail === null) this.thumbnailRefs.delete(key);
    else this.thumbnailRefs.set(key, thumbnail);
  }
}

function thumbnailKey(accountId: string, id: string): string {
  return `${accountId}\n${id}`;
}

function errorText(error: unknown): UserFacingError['localized'] {
  if (error instanceof UserFacingError) return error.localized;
  return foreignText(error instanceof Error ? error.message : String(error));
}
