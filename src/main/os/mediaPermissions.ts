// Permisos de la sesión por defecto de Electron (la de las ventanas de Mage). Sin handler, Electron concede casi todo;
// aquí se invierte: lo que no está en la lista corta se deniega y se deja una línea en el log (una por tipo) para que
// una rotura no pase inadvertida. Política PURA (`decidePermission`, testable sin Electron) y su enganche a la sesión.
import type { WebContents } from 'electron';

const MEDIA_PERMISSION = 'media';
const AUDIO_MEDIA_TYPE = 'audio';
// Lo usan los botones de copiar (`navigator.clipboard.writeText`); denegarlo los rompería.
const CLIPBOARD_WRITE_PERMISSION = 'clipboard-sanitized-write';

// Quién pide el permiso: el marco principal de una ventana del workbench con la página del renderer de Mage (todas llevan
// prompt), ese mismo marco con una página que no es la del renderer, un subframe de esa ventana, otra ventana de Mage
// (widget, depuración, ventana propia del navegador) o nadie (Electron puede consultar un permiso sin `webContents`).
export type PermissionRequester = 'workbench' | 'workbench-foreign-origin' | 'workbench-subframe' | 'other' | 'none';

export interface PermissionQuery {
  readonly permission: string;
  // Solo para `media`: lo que se pide (`audio`, `video`). Vacío o con algo desconocido = se deniega.
  readonly mediaTypes: readonly string[];
  readonly requester: PermissionRequester;
}

// Concede: el micrófono (solo audio) al marco principal de una ventana del workbench con la página del renderer, y escribir
// en el portapapeles. Todo lo demás, no: la cámara, el audio pedido por otra ventana, por un subframe o por una página
// ajena al renderer, las notificaciones, la geolocalización…
export function decidePermission(query: PermissionQuery): boolean {
  if (query.requester === 'none') return false;
  if (query.permission === CLIPBOARD_WRITE_PERMISSION) return true;
  if (query.permission !== MEDIA_PERMISSION) return false;
  return query.requester === 'workbench' && query.mediaTypes.length > 0 && query.mediaTypes.every((type) => type === AUDIO_MEDIA_TYPE);
}

export type PermissionLog = (level: 'warn', message: string, data?: Record<string, unknown>) => void;

// Lo mínimo que se usa de `Session` (los métodos van con sintaxis de método a propósito: así Electron, cuyos handlers
// tienen la unión cerrada de permisos, sigue siendo asignable).
export interface PermissionSession {
  setPermissionRequestHandler(handler: (contents: WebContents, permission: string, callback: (granted: boolean) => void, details: object) => void): void;
  setPermissionCheckHandler(handler: (contents: WebContents | null, permission: string, origin: string, details: object) => boolean): void;
}

// Los `details` de Electron son una unión según el permiso: solo los de `media` traen los tipos pedidos. Se leen a la
// defensiva (un valor que no sea lo esperado cuenta como «no se sabe» y se acaba denegando).
function mediaTypesOfRequest(details: object): readonly string[] {
  const types = (details as { mediaTypes?: unknown }).mediaTypes;
  return Array.isArray(types) ? types.filter((type): type is string => typeof type === 'string') : [];
}

function mediaTypesOfCheck(details: object): readonly string[] {
  const type = (details as { mediaType?: unknown }).mediaType;
  return typeof type === 'string' ? [type] : [];
}

// De qué marco viene la petición. Tanto la petición como la consulta traen `isMainFrame` (si falta, no se sabe de qué marco
// viene y cuenta como subframe) y `requestingUrl`, la última URL que cargó ese marco (si falta, `''`, que no es del renderer).
interface FrameOfRequest {
  readonly isMainFrame: boolean;
  readonly url: string;
}

function frameOf(details: object): FrameOfRequest {
  const { isMainFrame, requestingUrl } = details as { isMainFrame?: unknown; requestingUrl?: unknown };
  return { isMainFrame: isMainFrame === true, url: typeof requestingUrl === 'string' ? requestingUrl : '' };
}

// Una clave por permiso y, en `media`, por lo que se pidió: «media:video» y «media:audio» son roturas distintas.
function denialKeyOf(permission: string, mediaTypes: readonly string[]): string {
  return permission === MEDIA_PERMISSION ? `${permission}:${[...mediaTypes].sort().join('+')}` : permission;
}

// Instala los dos handlers (petición y consulta) en la sesión. `isWorkbench` dice si un `webContents` es de una ventana del
// workbench. En el log va solo el tipo del permiso: ni origen ni rutas.
export function installMediaPermissionHandlers(
  session: PermissionSession,
  isWorkbench: (contents: WebContents) => boolean,
  isRendererUrl: (url: string) => boolean,
  log: PermissionLog,
): void {
  const warned = new Set<string>();
  const requesterOf = (contents: WebContents | null, frame: FrameOfRequest): PermissionRequester => {
    if (contents === null) return 'none';
    if (!isWorkbench(contents)) return 'other';
    if (!frame.isMainFrame) return 'workbench-subframe';
    return isRendererUrl(frame.url) ? 'workbench' : 'workbench-foreign-origin';
  };
  const decide = (contents: WebContents | null, permission: string, mediaTypes: readonly string[], frame: FrameOfRequest): boolean => {
    const granted = decidePermission({ permission, mediaTypes, requester: requesterOf(contents, frame) });
    const key = denialKeyOf(permission, mediaTypes);
    if (!granted && !warned.has(key)) {
      warned.add(key);
      log('warn', 'Permiso denegado a una ventana de Mage', { permission: key });
    }
    return granted;
  };
  session.setPermissionRequestHandler((contents, permission, callback, details) =>
    callback(decide(contents, permission, mediaTypesOfRequest(details), frameOf(details))),
  );
  // En la consulta, `media` trae UN tipo (`audio`, `video` o `unknown`) en vez de una lista.
  session.setPermissionCheckHandler((contents, permission, _origin, details) =>
    decide(contents, permission, mediaTypesOfCheck(details), frameOf(details)),
  );
}
