import { base64ByteLength, ERROR_FORMAT_LOCALE, MAX_ATTACHMENT_BYTES, validateAttachment, validateAttachmentSet } from '@shared/attachments';
import type { ImageAttachment } from '@shared/ipc';

// Valida los adjuntos que llegan por IPC (frontera de verdad; el renderer valida por cortesia). Lanza con el motivo:
// un adjunto que se cae en silencio es peor que un error, porque el usuario cree que mando algo que no mando.
//
// Por IPC viaja base64: 5 MiB por adjunto y 15 MiB en total, tambien para un PDF (que solo puede llegar asi al reabrir una
// conversacion; recien enviado viaja por su ruta y no pasa por aqui, con su tope de 20 MiB en `loadDocuments`).
export function validateAttachments(attachments: readonly ImageAttachment[] | undefined): readonly ImageAttachment[] {
  if (attachments === undefined || attachments.length === 0) return [];
  const candidates = attachments.map((attachment) => ({ mediaType: attachment.mediaType, byteLength: base64ByteLength(attachment.data) }));
  candidates.forEach((candidate) => validateAttachment(candidate, ERROR_FORMAT_LOCALE, MAX_ATTACHMENT_BYTES));
  validateAttachmentSet([], candidates, ERROR_FORMAT_LOCALE);
  return attachments;
}
