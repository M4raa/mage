import { formatBytes } from '@shared/attachments';
import { localized, type LocalizedText } from '@shared/i18n/localizedText';
import type { DocumentRef } from '@shared/ipc';
import { documentKindOf, documentMaxBytes } from '@shared/mentionDelivery';
import type { BlockDocument, DraftDocument } from './types';

// Documentos del borrador (fichas de PDF, Office y texto de fuera de la carpeta). Puro: el store y la barra lo usan.

// Sin duplicar: el mismo fichero soltado dos veces es una sola ficha.
export function addDocument(documents: readonly DraftDocument[], added: DraftDocument): readonly DraftDocument[] {
  return documents.some((document) => document.path === added.path) ? documents : [...documents, added];
}

export function removeDocument(documents: readonly DraftDocument[], path: string): readonly DraftDocument[] {
  return documents.filter((document) => document.path !== path);
}

// Lo que viaja a main: solo ruta y nombre (la clase y el tamaño los decide main leyendo el disco).
export function documentRefsOf(documents: readonly DocumentRef[]): readonly DocumentRef[] {
  return documents.map(({ path, name }) => ({ path, name }));
}

// Fichas a partir de rutas ya enviadas (un envio fallido o un mensaje rebobinado vuelven al borrador): la clase sale del
// nombre y el tamaño no se conoce (0). Un nombre sin clase conocida va como texto, que es lo que main haria con el.
export function draftDocumentsOf(refs: readonly DocumentRef[]): readonly DraftDocument[] {
  return refs.map(({ path, name }) => ({ path, name, bytes: 0, kind: documentKindOf(name) ?? 'text' }));
}

export function blockDocumentsOf(refs: readonly DocumentRef[]): readonly BlockDocument[] {
  return refs.map(({ name }) => ({ name, kind: documentKindOf(name) ?? 'text' }));
}

// Lo que la burbuja propia guarda de los documentos de un envio: nombres para pintarlos y rutas para Reintentar.
export interface SentDocuments {
  readonly documents?: readonly BlockDocument[];
  readonly documentRefs?: readonly DocumentRef[];
}

export function sentDocumentsOf(refs: readonly DocumentRef[]): SentDocuments {
  return refs.length === 0 ? {} : { documents: blockDocumentsOf(refs), documentRefs: documentRefsOf(refs) };
}

// El aviso de un documento que pasa del tope de su clase (el mismo texto que da main al enviar), o null si cabe o si no
// se conoce su tamaño. Es una cortesia: el rechazo de verdad lo hace main.
export function documentSizeProblem(document: DraftDocument, formatLocale: string): LocalizedText | null {
  const max = documentMaxBytes(document.kind);
  if (document.bytes <= max) return null;
  const { name, bytes, kind } = document;
  if (kind === 'office') return localized('errors.documents.officeTooLarge', { name, bytes: String(bytes), max: String(max) });
  const sizes = { name, size: formatBytes(bytes, formatLocale), max: formatBytes(max, formatLocale) };
  return kind === 'pdf' ? localized('errors.documents.pdfTooLarge', sizes) : localized('errors.documents.textTooLarge', sizes);
}
