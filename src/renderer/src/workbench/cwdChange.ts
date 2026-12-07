// ¿Se puede cambiar la carpeta (cwd) de una conversación?
//
// PURO y compartido entre la UI y el store a propósito: la UI lo usa para deshabilitar el botón con un motivo
// visible y el store para no fiarse de que la UI lo haya hecho. Una sola regla en un sitio.
//
// El cwd NO es decoración: el CLI guarda la transcripción bajo `projects/<cwd-codificado>`, así que cambiarlo con la
// sesión ya viva dejaría la conversación partida entre dos carpetas y `--resume` la buscaría donde ya no está
// («No conversation found»).

import { t } from '../i18n/uiLanguage';

export interface CwdChangeContext {
  // Hay un proceso del CLI vivo para esta pestaña.
  readonly hasLiveSession: boolean;
  // La pestaña reanuda una conversación anterior: su transcripción ya existe bajo el cwd viejo.
  readonly hasResumeTarget: boolean;
}

export type CwdChangeVerdict =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly reason: string };

export function canChangeCwd(context: CwdChangeContext): CwdChangeVerdict {
  if (context.hasLiveSession) {
    return { allowed: false, reason: t('history.cwdChange.liveSession') };
  }
  if (context.hasResumeTarget) {
    return { allowed: false, reason: t('history.cwdChange.resumed') };
  }
  return { allowed: true };
}

// Ruta acortada para pintarla en un hueco estrecho conservando lo que identifica al proyecto: el
// principio (la unidad/raiz) y sobre todo el FINAL, que es el nombre de la carpeta. Devuelve la ruta
// intacta si ya cabe.
export function shortenPath(path: string, maxLength = 48): string {
  if (path.length <= maxLength) return path;
  // Separador real de la ruta, sin depender del SO del renderer.
  const separator = path.includes('\\') ? '\\' : '/';
  const segments = path.split(separator).filter((segment) => segment.length > 0);
  if (segments.length <= 2) return `…${path.slice(-(maxLength - 1))}`;

  const first = segments[0] ?? '';
  const last = segments[segments.length - 1] ?? '';
  const candidate = `${first}${separator}…${separator}${last}`;
  // Si ni con elipsis cabe, manda el final: el nombre de la carpeta es lo que identifica el proyecto.
  return candidate.length <= maxLength ? candidate : `…${separator}${last}`;
}
