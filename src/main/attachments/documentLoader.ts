import { isAbsolute } from 'node:path';
import {
  base64ByteLength,
  ERROR_FORMAT_LOCALE,
  formatBytes,
  MAX_OFFICE_FILE_BYTES,
  MAX_PDF_BYTES,
  validateMessageAttachments,
} from '@shared/attachments';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { DocumentRef, ImageAttachment } from '@shared/ipc';
import { fileExtension, officeKindOf, type OfficeKind } from '@shared/mentions';
import { MENTION_INLINE_MAX_BYTES } from '@shared/mentionDelivery';
import { inlineBlock } from '../mentions/mentionDelivery';
import { SNIFF_BYTES } from '../mentions/mentionKind';
import { extractOfficeText } from './officeText';

// Carga de los documentos que el renderer manda POR RUTA (un PDF, un Office o un fichero de texto de fuera de la
// carpeta, o una mencion). Todo se rehace aqui leyendo el disco: del renderer solo se usan la ruta y el nombre, y la
// clase la deciden los BYTES. Un documento que falla LANZA y el mensaje no se envia (el borrador se queda).

export interface DocumentLoaderDeps {
  readonly realpath: (absPath: string) => string | null;
  // null si no existe o no es un fichero (una carpeta cuenta como inexistente).
  readonly stat: (absPath: string) => Promise<{ readonly bytes: number } | null>;
  readonly readHead: (absPath: string, bytes: number) => Promise<Uint8Array | null>;
  readonly readFile: (absPath: string) => Promise<Buffer>;
}

export interface LoadedDocuments {
  // Los PDF, listos para ir detras de las imagenes del mensaje.
  readonly attachments: readonly ImageAttachment[];
  // Lo que se AÑADE al final del texto del mensaje (Office y texto, cada uno con su cabecera de nombre).
  readonly text: string;
}

export type DocumentClass =
  | { readonly kind: 'pdf' }
  | { readonly kind: 'office'; readonly office: OfficeKind }
  | { readonly kind: 'text' }
  | { readonly kind: 'unsupported' };

const PDF_MAGIC = Buffer.from('%PDF-');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);
const PDF_MEDIA_TYPE = 'application/pdf';

function startsWith(head: Uint8Array, magic: Uint8Array): boolean {
  return head.length >= magic.length && magic.every((byte, index) => head[index] === byte);
}

// Clase por los bytes y la extension: `%PDF-` es PDF; un zip con extension docx/pptx/xlsx es Office; sin bytes 0 en la
// cabecera es texto. Una extension que promete PDF u Office sin su cabecera NO cae a texto: se rechaza.
export function classifyDocument(name: string, head: Uint8Array): DocumentClass {
  if (startsWith(head, PDF_MAGIC)) return { kind: 'pdf' };
  if (fileExtension(name) === 'pdf') return { kind: 'unsupported' };
  const office = officeKindOf(name);
  if (office !== null) return startsWith(head, ZIP_MAGIC) ? { kind: 'office', office } : { kind: 'unsupported' };
  return head.subarray(0, SNIFF_BYTES).includes(0) ? { kind: 'unsupported' } : { kind: 'text' };
}

interface LoadedOne {
  readonly attachment?: ImageAttachment;
  readonly text?: string;
}

// `existing` son las imagenes que ya llegan por IPC: el numero y el peso total son del mensaje entero.
export async function loadDocuments(
  refs: readonly DocumentRef[],
  deps: DocumentLoaderDeps,
  existing: readonly ImageAttachment[] = [],
): Promise<LoadedDocuments> {
  const attachments: ImageAttachment[] = [];
  let text = '';
  // En orden y de uno en uno: el texto y los PDF conservan el orden de los documentos.
  for (const ref of refs) {
    const loaded = await loadOne(ref, deps);
    if (loaded.attachment !== undefined) attachments.push(loaded.attachment);
    text += loaded.text ?? '';
  }
  if (attachments.length > 0) assertMessageFits([...existing, ...attachments]);
  return { attachments, text };
}

function assertMessageFits(all: readonly ImageAttachment[]): void {
  validateMessageAttachments(all.map((attachment) => ({ mediaType: attachment.mediaType, byteLength: base64ByteLength(attachment.data) })), ERROR_FORMAT_LOCALE);
}

function missing(name: string): UserFacingError {
  return new UserFacingError(localized('errors.documents.missing', { name }));
}

async function loadOne(ref: DocumentRef, deps: DocumentLoaderDeps): Promise<LoadedOne> {
  if (!isAbsolute(ref.path)) throw new Error(`La ruta de un documento tiene que ser absoluta: ${JSON.stringify(ref.path)}`);
  const real = deps.realpath(ref.path);
  if (real === null) throw missing(ref.name);
  const stat = await deps.stat(real);
  const head = stat === null ? null : await deps.readHead(real, SNIFF_BYTES);
  if (stat === null || head === null) throw missing(ref.name);
  const documentClass = classifyDocument(ref.name, head);
  switch (documentClass.kind) {
    case 'pdf': return loadPdf(ref.name, { real, bytes: stat.bytes }, deps);
    case 'office': return loadOffice({ name: ref.name, kind: documentClass.office }, { real, bytes: stat.bytes }, deps);
    case 'text': return loadText(ref.name, { real, bytes: stat.bytes }, deps);
    case 'unsupported': throw new UserFacingError(localized('errors.documents.unsupported', { name: ref.name }));
  }
}

interface DiskFile {
  readonly real: string;
  readonly bytes: number;
}

async function loadPdf(name: string, file: DiskFile, deps: DocumentLoaderDeps): Promise<LoadedOne> {
  if (file.bytes > MAX_PDF_BYTES) {
    throw new UserFacingError(localized('errors.documents.pdfTooLarge', { name, size: formatBytes(file.bytes, ERROR_FORMAT_LOCALE), max: formatBytes(MAX_PDF_BYTES, ERROR_FORMAT_LOCALE) }));
  }
  const data = (await deps.readFile(file.real)).toString('base64');
  return { attachment: { mediaType: PDF_MEDIA_TYPE, data } };
}

// El texto de un Office va EN LINEA, con su nombre como cabecera; un Office sin texto (solo imagenes) no se manda vacio.
async function loadOffice(source: { readonly name: string; readonly kind: OfficeKind }, file: DiskFile, deps: DocumentLoaderDeps): Promise<LoadedOne> {
  if (file.bytes > MAX_OFFICE_FILE_BYTES) {
    throw new UserFacingError(localized('errors.documents.officeTooLarge', { name: source.name, bytes: String(file.bytes), max: String(MAX_OFFICE_FILE_BYTES) }));
  }
  const text = extractOfficeText(await deps.readFile(file.real), source);
  if (text.trim() === '') throw new UserFacingError(localized('errors.documents.officeEmpty', { name: source.name }));
  return { text: inlineBlock(source.name, text) };
}

async function loadText(name: string, file: DiskFile, deps: DocumentLoaderDeps): Promise<LoadedOne> {
  if (file.bytes > MENTION_INLINE_MAX_BYTES) {
    throw new UserFacingError(localized('errors.documents.textTooLarge', { name, size: formatBytes(file.bytes, ERROR_FORMAT_LOCALE), max: formatBytes(MENTION_INLINE_MAX_BYTES, ERROR_FORMAT_LOCALE) }));
  }
  return { text: inlineBlock(name, (await deps.readFile(file.real)).toString('utf8')) };
}
