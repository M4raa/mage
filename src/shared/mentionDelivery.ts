import { MAX_OFFICE_FILE_BYTES, MAX_PDF_BYTES } from './attachments';
import { AGY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID } from './providers';
import { fileExtension, officeKindOf, SNIFF_BYTES, type MentionKind } from './mentions';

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

// Clase de un fichero que va como FICHA de documento (fuera de la carpeta): solo para pintar la ficha y decidir la
// politica; main vuelve a decidirla por los bytes al enviar.
export type DocumentKind = 'pdf' | 'office' | 'text';

// La clase que dice la extension del nombre, o null si no es un PDF ni un Office (`.doc`, `.xls` y OpenDocument no lo son).
export function documentKindOf(fileName: string): DocumentKind | null {
  if (fileExtension(fileName) === 'pdf') return 'pdf';
  return officeKindOf(fileName) === null ? null : 'office';
}

// La clase de un fichero de fuera de la carpeta con su cabecera a la vista: PDF y Office mandan por la extension (main
// comprueba sus bytes al enviar) y el resto es texto si no tiene bytes 0 en los primeros `SNIFF_BYTES`, como decide main.
// null = no se puede adjuntar (un ejecutable, un zip, un `.bin`…).
export function documentKindOfBytes(fileName: string, head: Uint8Array): DocumentKind | null {
  const byName = documentKindOf(fileName);
  if (byName !== null) return byName;
  return head.subarray(0, SNIFF_BYTES).includes(0) ? null : 'text';
}

// Tope de tamaño de cada clase, el mismo con el que main rechaza el documento al enviar.
export function documentMaxBytes(kind: DocumentKind): number {
  if (kind === 'pdf') return MAX_PDF_BYTES;
  return kind === 'office' ? MAX_OFFICE_FILE_BYTES : MENTION_INLINE_MAX_BYTES;
}

export type FileAttachPlan = 'document' | 'path';

// Un fichero de FUERA de la carpeta: ficha de documento o su ruta. PDF como ficha solo en Claude (Codex y agy lo leen por
// ruta, el runtime propio no lo admite); Office y texto, en todos, porque main manda su texto; el resto, la ruta. Un texto
// que pasa del tope en línea tampoco es un error: cae a su ruta (el aviso de «no se puede adjuntar» lo pone quien llama).
// `bytes` 0 = tamaño desconocido, no se le cuenta. El tope de PDF y Office no cambia: ese sí se rechaza con su nombre.
export function planFileAttach(kind: DocumentKind | null, provider: string, bytes = 0): FileAttachPlan {
  if (kind === null) return 'path';
  if (kind === 'pdf') return provider === CLAUDE_PROVIDER_ID ? 'document' : 'path';
  if (kind === 'text' && bytes > MENTION_INLINE_MAX_BYTES) return 'path';
  return 'document';
}
