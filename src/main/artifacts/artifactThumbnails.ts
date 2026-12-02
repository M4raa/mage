import type { ArtifactThumbnail } from '@shared/artifactLibrary';
import type { FrameClient } from './frameClient';
import type { ArtifactsService, ThumbnailRef } from './artifactsService';

// Miniaturas de las tarjetas de artifacts. La URL de cada una lleva un token de lectura de ese artifact (~50 min) y
// no cruza al renderer: este modulo la descarga en main, sin OAuth ni cookies, y entrega la imagen como `data:` (la
// CSP del renderer solo admite `'self' data:`). Solo memoria: el contenido del usuario no se escribe en un sitio nuevo.
// ponytail: sin cache de disco; añadirla si se mide que reabrir la pantalla tarda por las descargas.

export const MAX_THUMBNAIL_BYTES = 1024 * 1024;
export const THUMBNAIL_CACHE_LIMIT = 120;
export const THUMBNAIL_MAX_IN_FLIGHT = 4;
const THUMBNAIL_LABEL = 'miniatura';
const MAGIC_PREVIEW_BYTES = 4;

export interface ArtifactThumbnailsDeps {
  readonly service: Pick<ArtifactsService, 'thumbnailRef'>;
  readonly client: Pick<FrameClient, 'getAsset'>;
}

const startsWith = (bytes: Uint8Array, magic: readonly number[], offset = 0): boolean =>
  magic.every((value, index) => bytes[offset + index] === value);

// Formato por los bytes magicos (no por la cabecera `Content-Type`, que no se lee). null si no es una imagen conocida.
export function imageMimeOf(bytes: Uint8Array): string | null {
  if (startsWith(bytes, [0xff, 0xd8])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image/png';
  const isWebp = startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8);
  return isWebp ? 'image/webp' : null;
}

function toDataUrl(bytes: Uint8Array): string {
  const mime = imageMimeOf(bytes);
  if (mime === null) {
    const head = Buffer.from(bytes.subarray(0, MAGIC_PREVIEW_BYTES)).toString('hex');
    throw new Error(`Miniatura con formato desconocido (primeros bytes: ${head.length > 0 ? head : 'ninguno'})`);
  }
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`;
}

export class ArtifactThumbnails {
  // El orden de insercion de un `Map` es el de expulsion: sale la mas antigua.
  private readonly done = new Map<string, string>();
  private readonly inFlight = new Map<string, Promise<string>>();
  private readonly waiting: (() => void)[] = [];
  private active = 0;

  constructor(private readonly deps: ArtifactThumbnailsDeps) {}

  // La miniatura de un artifact de una pagina ya pedida de la cuenta, o null si no tiene. Lanza si la descarga falla
  // (un 403 es el token caducado: «Actualizar» trae URLs nuevas).
  async get(accountId: string, id: string, dark: boolean): Promise<ArtifactThumbnail | null> {
    const ref = this.deps.service.thumbnailRef(accountId, id);
    if (ref === null) return null;
    const url = dark && ref.darkUrl !== null ? ref.darkUrl : ref.url;
    const key = cacheKey(accountId, id, ref, url === ref.url ? 'light' : 'dark');
    const cached = this.done.get(key);
    if (cached !== undefined) return { dataUrl: cached };
    return { dataUrl: await this.download(key, url) };
  }

  // Peticiones iguales en vuelo comparten la descarga.
  private download(key: string, url: string): Promise<string> {
    const pending = this.inFlight.get(key);
    if (pending !== undefined) return pending;
    const started = this.fetchLimited(url).then((dataUrl) => {
      this.store(key, dataUrl);
      return dataUrl;
    }).finally(() => this.inFlight.delete(key));
    this.inFlight.set(key, started);
    return started;
  }

  private store(key: string, dataUrl: string): void {
    this.done.set(key, dataUrl);
    if (this.done.size > THUMBNAIL_CACHE_LIMIT) this.done.delete(this.done.keys().next().value as string);
  }

  private async fetchLimited(url: string): Promise<string> {
    await this.acquire();
    try {
      return toDataUrl(await this.deps.client.getAsset(url, MAX_THUMBNAIL_BYTES, THUMBNAIL_LABEL));
    } finally {
      this.release();
    }
  }

  private acquire(): Promise<void> {
    if (this.active < THUMBNAIL_MAX_IN_FLIGHT) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.waiting.push(resolve));
  }

  // El hueco pasa directo al siguiente en espera (`active` no baja), o se libera.
  private release(): void {
    const next = this.waiting.shift();
    if (next === undefined) this.active -= 1;
    else next();
  }
}

// La clave no lleva la URL (caduca y lleva el token): cuenta, id, version y tema.
function cacheKey(accountId: string, id: string, ref: ThumbnailRef, theme: 'light' | 'dark'): string {
  return `${accountId}\n${id}\n${ref.version ?? ''}\n${theme}`;
}
