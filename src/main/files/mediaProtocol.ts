import { randomUUID } from 'node:crypto';
import { extname } from 'node:path';

// Servicio de imágenes y PDF a la interfaz por un esquema propio de solo lectura (`mage-file:`), en vez de mandar los
// bytes por IPC al renderer. Las dos piezas de seguridad:
//
//  1. CAPACIDAD, no ruta. La URL lleva un token opaco que solo emite main (`MediaTokenRegistry.issue`), y solo después de
//     que `ProjectFileService` haya decidido que ese fichero se puede leer. Quien pida otra cosa recibe 403: el renderer
//     no puede construir una URL hacia un fichero que main no le haya entregado.
//  2. SOLO MEDIOS. El esquema sirve únicamente los tipos de `MEDIA_MIME_BY_EXTENSION`; nunca HTML ni JS, así que lo que
//     se cargue por él no puede acabar siendo una página con scripts. El SVG va siempre en `<img>` (sin scripts ni
//     recursos externos), nunca inline ni en `<iframe>`. Cada respuesta lleva además su propia política restrictiva.
//
// Se registra solo en la sesión por defecto: el navegador integrado y las ventanas de artifacts tienen sus propias
// particiones, así que una página web de allí no puede pedir `mage-file:`.
//
// PDF (medido con Electron 44.11.6, Chromium 152, ventana con `sandbox` y `contextIsolation`): el visor de PDF de
// Chromium carga en un `<iframe>` desde este esquema SIN `webPreferences.plugins`, con estas mismas cabeceras
// (incluida `default-src 'none'`). Lo único que lo rompe es que la política de contenido de la app se ponga también
// sobre las respuestas del esquema y de la extensión del visor (`chrome-extension:`): sus scripts y estilos quedan
// bloqueados y el visor no se monta. Por eso `appliesContentSecurityPolicy` las deja fuera.
// Reproducible con `node spike/pdf-iframe-spike.cjs`.

export const MEDIA_SCHEME = 'mage-file';
// Una sola «máquina» ficticia: el host de la URL no se usa para nada, pero un esquema `standard` exige uno.
const MEDIA_HOST = 'v';
// Tope de lo que se sirve (imagen o PDF). Se sirve en streaming desde main, nunca se carga en el renderer.
export const MAX_MEDIA_BYTES = 64 * 1024 * 1024;

const MEDIA_MIME_BY_EXTENSION: ReadonlyMap<string, string> = new Map([
  ['png', 'image/png'],
  ['jpg', 'image/jpeg'],
  ['jpeg', 'image/jpeg'],
  ['webp', 'image/webp'],
  ['gif', 'image/gif'],
  ['svg', 'image/svg+xml'],
  ['pdf', 'application/pdf'],
]);

const MEDIA_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'",
};

export function mediaMimeOf(path: string): string | null {
  return MEDIA_MIME_BY_EXTENSION.get(extname(path).slice(1).toLowerCase()) ?? null;
}

// Un token por fichero (el mismo fichero da siempre el mismo token, así que no se acumulan) y de ida y vuelta: la
// ruta real que se aprobó al emitirlo. Crece con los ficheros distintos que se abren en la ejecución (decenas); si
// algún día no basta, se vacía por conversación.
export class MediaTokenRegistry {
  private readonly tokenByPath = new Map<string, string>();
  private readonly pathByToken = new Map<string, string>();

  constructor(private readonly newToken: () => string = randomUUID) {}

  // `mtimeMs` va como parámetro de la URL solo para que la interfaz vuelva a pedir el fichero cuando cambia.
  issue(realPath: string, mtimeMs: number): string {
    if (realPath.trim().length === 0) throw new Error(`Ruta vacía al emitir una URL de medio: ${JSON.stringify(realPath)}`);
    let token = this.tokenByPath.get(realPath);
    if (token === undefined) {
      token = this.newToken();
      this.tokenByPath.set(realPath, token);
      this.pathByToken.set(token, realPath);
    }
    return `${MEDIA_SCHEME}://${MEDIA_HOST}/${token}?v=${mtimeMs}`;
  }

  // La ruta real que se aprobó para esa URL, o null si no es de este esquema o su token no lo emitió main.
  resolve(url: string): string | null {
    const parsed = parseMediaUrl(url);
    if (parsed === null) return null;
    return this.pathByToken.get(parsed.pathname.slice(1)) ?? null;
  }
}

// Una URL que no se puede leer no es un error de programa: es una petición que no pertenece a este esquema.
function parseMediaUrl(url: string): URL | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === `${MEDIA_SCHEME}:` && parsed.hostname === MEDIA_HOST ? parsed : null;
  } catch {
    return null;
  }
}

export interface MediaHandlerDeps {
  readonly registry: Pick<MediaTokenRegistry, 'resolve'>;
  // Ruta real de una ruta (enlaces resueltos). Si ya no es la que se aprobó, el fichero cambió por un enlace.
  readonly realPathOf: (path: string) => string;
  // Abre el fichero YA resuelto y lo deja listo para servir, o null si no existe, no es un fichero regular o ya no es el
  // que se aprobó. Tamaño y bytes salen del MISMO descriptor (ver `openRegularFile`): lo que se compruebe y lo que se sirva
  // no puede ser dos ficheros distintos aunque el enlace cambie entre una cosa y otra.
  readonly open: (realPath: string) => OpenedMedia | null;
}

// Lo que acepta `new Response(...)` como cuerpo (el entorno de main no trae el tipo `BodyInit`).
export type MediaBody = ConstructorParameters<typeof Response>[0];

// Un fichero abierto. Quien lo abre lo cierra: o consume `body()` (que lo cierra al terminar) o llama a `close()`.
export interface OpenedMedia {
  readonly size: number;
  readonly body: () => MediaBody;
  readonly close: () => void;
}

function statusResponse(status: number, headers: Readonly<Record<string, string>> = {}): Response {
  return new Response(null, { status, headers });
}

export function createMediaHandler(deps: MediaHandlerDeps): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method !== 'GET') return statusResponse(405, { Allow: 'GET' });
    const realPath = deps.registry.resolve(request.url);
    const mime = realPath === null ? null : mediaMimeOf(realPath);
    if (realPath === null || mime === null) return statusResponse(403);
    // Entre emitir el token y servir, el fichero pudo pasar a ser un enlace a otra parte.
    if (deps.realPathOf(realPath) !== realPath) return statusResponse(403);
    const file = deps.open(realPath);
    if (file === null) return statusResponse(404);
    if (file.size > MAX_MEDIA_BYTES) {
      file.close();
      return statusResponse(413);
    }
    return new Response(file.body(), { status: 200, headers: { ...MEDIA_RESPONSE_HEADERS, 'Content-Type': mime } });
  };
}
