import type { LocalizedText } from './i18n/localizedText';

// Lista de artifacts de las cuentas de Claude (los creados y los compartidos con cada una), tal como cruza el IPC.
// Es lo UNICO que llega al renderer de la frame API: ni el token, ni `owner_account`, ni nada del «boot» de lectura.

// «Creados» (`mine`) y «Compartidos conmigo» (`shared`): se piden aparte (`rel=all` no los mezcla, medido).
export type ArtifactRel = 'mine' | 'shared';
export const ARTIFACT_RELS: readonly ArtifactRel[] = ['mine', 'shared'];

// Las dos clases que lista el CLI; el resto de filas se descartan.
export type ArtifactKind = 'page' | 'document';

export interface ArtifactSummary {
  readonly accountId: string;
  readonly id: string;
  readonly kind: ArtifactKind;
  readonly rel: ArtifactRel;
  readonly title: string;
  // `https://claude.ai/...`, o '' si la fila no traia una URL de claude.ai valida.
  readonly openUrl: string;
  // Quien puede verlo: `owner`, `users`, `org`, `public` (o lo que mande el servidor, tal cual).
  readonly audience: string;
  // Epoch ms (UTC) de `sort_time`; null si no venia o no era una fecha valida.
  readonly sortTime: number | null;
  // Compartido desde otra organizacion (`outside_organization`).
  readonly external: boolean;
  // Tipo de la pagina que da la lista («Design», «Docs»…); null si no trae.
  readonly typeTitle: string | null;
  // Visitas; null si la lista no lo da (no es lo mismo que cero).
  readonly viewCount: number | null;
  // Hay miniatura que pedir con `artifacts:thumbnail`. Su URL (lleva un token de lectura) nunca cruza.
  readonly hasThumbnail: boolean;
}

export interface ArtifactPage {
  readonly accountId: string;
  readonly rel: ArtifactRel;
  readonly items: readonly ArtifactSummary[];
  // Para «Cargar más»; null si no hay mas.
  readonly nextPageToken: string | null;
}

// Cada lista de cada cuenta falla sola: un error de una no esconde las demas.
export type ArtifactPageResult =
  | { readonly ok: true; readonly page: ArtifactPage }
  | { readonly ok: false; readonly error: LocalizedText };

export interface AccountArtifacts {
  readonly accountId: string;
  readonly mine: ArtifactPageResult;
  readonly shared: ArtifactPageResult;
}

export interface ArtifactsListParams {
  // true = «Actualizar»: salta la cache de main.
  readonly refresh: boolean;
}

export interface ArtifactsMoreParams {
  readonly accountId: string;
  readonly rel: ArtifactRel;
  readonly pageToken: string;
}

// Visibilidad de un artifact publicado, para su tarjeta del chat.
export interface ArtifactVisibility {
  readonly audience: string;
  // Donde se cambia (claude.ai); '' si la fila no traia una URL valida.
  readonly openUrl: string;
}

export interface ArtifactsVisibilityParams {
  // La cuenta que lo publico.
  readonly accountId: string;
  // La URL de la tarjeta.
  readonly url: string;
}

// Miniatura de una tarjeta: se pide por cuenta + id, y `dark` pide la del tema oscuro si existe.
export interface ArtifactsThumbnailParams {
  readonly accountId: string;
  readonly id: string;
  readonly dark: boolean;
}

// La imagen ya descargada por main, como `data:` (la CSP del renderer solo admite `'self' data:`).
export interface ArtifactThumbnail {
  readonly dataUrl: string;
}

export interface ArtifactsOpenParams {
  readonly accountId: string;
  readonly id: string;
}

// Id reservado del visor de artifacts en el registro del navegador de Mage: con el, la barra y la IPC del navegador
// le valen tal cual. Nunca coincide con el de una sesion (esos son UUID).
export const ARTIFACT_VIEWER_SESSION_ID = 'mage-artifact-viewer';
