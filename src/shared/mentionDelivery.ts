import { MAX_OFFICE_FILE_BYTES, MAX_PDF_BYTES } from './attachments';
import { AGY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID } from './providers';
import type { MentionKind } from './mentions';

export const MENTION_INLINE_MAX_BYTES = 100 * 1024;

const IMAGE_PROVIDER_IDS: readonly string[] = [CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID, AGY_PROVIDER_ID];

// `attach`: la imagen va en base64; `document`: main lee el fichero por su ruta al enviar (PDF como adjunto, Office como texto).
export type DeliveryPlan = 'attach' | 'document' | 'inline' | 'pathOnly';

// Politica por motor (B4): imagen adjunta en Claude, Codex y agy (el runtime propio no acepta imagenes);
// PDF como documento solo en Claude y hasta el tope de la API; Office como texto en todos; texto en linea hasta el
// tope; el resto, solo la ruta.
export function planDelivery(kind: MentionKind, bytes: number, provider: string): DeliveryPlan {
  if (kind === 'image') return IMAGE_PROVIDER_IDS.includes(provider) ? 'attach' : 'pathOnly';
  if (kind === 'pdf') return provider === CLAUDE_PROVIDER_ID && bytes <= MAX_PDF_BYTES ? 'document' : 'pathOnly';
  if (kind === 'office') return bytes <= MAX_OFFICE_FILE_BYTES ? 'document' : 'pathOnly';
  if (kind === 'text') return bytes <= MENTION_INLINE_MAX_BYTES ? 'inline' : 'pathOnly';
  return 'pathOnly';
}
