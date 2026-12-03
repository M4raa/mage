import { findImageTokens, removeImageToken } from '@shared/imageRefs';
import type { MentionCandidate } from '@shared/mentions';
import { insertAtCursor, pathNoteText } from './fileAttach';
import { mentionTokenSpan } from './mentionDraft';
import type { TextState } from './promptEditing';
import type { PromptDraft } from './types';

// «Usar la ruta»: quita un adjunto del borrador y deja en su sitio la ruta del fichero entre comillas invertidas, para
// que el agente lo lea con su permiso. Puro: la barra solo aplica el resultado.

export type UsePathTarget =
  | { readonly kind: 'image'; readonly index: number }
  | { readonly kind: 'mention'; readonly mention: MentionCandidate }
  | { readonly kind: 'document'; readonly path: string };

export interface UsePathResult {
  readonly draft: PromptDraft;
  // El texto nuevo con el cursor detrás de la ruta: lo que se aplica al editor.
  readonly state: TextState;
}

interface Span {
  readonly from: number;
  readonly to: number;
}

const STARTS_WITH_SPACE = /^\s/;
const ENDS_WITH_SPACE = /\s$/;

// La ruta con un espacio delante solo si lo de antes no acaba en uno, y sin el de detrás si lo que sigue ya empieza por uno.
function spacedNote(head: string, tail: string, path: string): string {
  const lead = head.length > 0 && !ENDS_WITH_SPACE.test(head) ? ' ' : '';
  const note = pathNoteText(path);
  return `${lead}${STARTS_WITH_SPACE.test(tail) ? note.trimEnd() : note}`;
}

// Sustituye el token por la ruta. `tidy` limpia cada trozo de lo que el adjunto dejaba (el renumerado de las imágenes).
function replaceSpan(text: string, span: Span, path: string, tidy: (piece: string) => string): TextState {
  const head = tidy(text.slice(0, span.from));
  const tail = tidy(text.slice(span.to));
  const note = spacedNote(head, tail, path);
  const caret = head.length + note.length;
  return { value: `${head}${note}${tail}`, selectionStart: caret, selectionEnd: caret };
}

// Sin token que sustituir (el usuario lo borró a mano), la ruta va en el cursor.
function insertPath(text: string, path: string, cursor: TextState): TextState {
  const clamp = (position: number): number => Math.min(position, text.length);
  return insertAtCursor({ value: text, selectionStart: clamp(cursor.selectionStart), selectionEnd: clamp(cursor.selectionEnd) }, pathNoteText(path));
}

function swapImage(draft: PromptDraft, index: number, cursor: TextState): UsePathResult {
  const attachment = draft.attachments[index];
  if (attachment === undefined) throw new Error(`No hay imagen ${index} en el borrador (hay ${draft.attachments.length})`);
  if (attachment.sourcePath === null) throw new Error(`La imagen ${index} no tiene ruta en el disco`);
  const path = attachment.sourcePath;
  const n = index + 1;
  const span = findImageTokens(draft.text).find((token) => token.n === n);
  const tidy = (piece: string): string => removeImageToken(piece, n);
  const state = span === undefined ? insertPath(tidy(draft.text), path, cursor) : replaceSpan(draft.text, span, path, tidy);
  return { draft: { ...draft, text: state.value, attachments: draft.attachments.filter((_, i) => i !== index) }, state };
}

function swapMention(draft: PromptDraft, mention: MentionCandidate, cursor: TextState): UsePathResult {
  const span = mentionTokenSpan(draft.text, mention.relPath);
  const state = span === null ? insertPath(draft.text, mention.absPath, cursor) : replaceSpan(draft.text, span, mention.absPath, (piece) => piece);
  return { draft: { ...draft, text: state.value, mentions: draft.mentions.filter((m) => m.absPath !== mention.absPath) }, state };
}

function swapDocument(draft: PromptDraft, path: string, cursor: TextState): UsePathResult {
  if (!draft.documents.some((document) => document.path === path)) throw new Error(`El documento no está en el borrador: ${JSON.stringify(path)}`);
  const state = insertPath(draft.text, path, cursor);
  return { draft: { ...draft, text: state.value, documents: draft.documents.filter((document) => document.path !== path) }, state };
}

// `cursor` solo cuenta cuando el adjunto no tiene token en el texto (documentos, o un token borrado a mano).
export function replaceByPath(draft: PromptDraft, target: UsePathTarget, cursor: TextState): UsePathResult {
  switch (target.kind) {
    case 'image': return swapImage(draft, target.index, cursor);
    case 'mention': return swapMention(draft, target.mention, cursor);
    case 'document': return swapDocument(draft, target.path, cursor);
  }
}
