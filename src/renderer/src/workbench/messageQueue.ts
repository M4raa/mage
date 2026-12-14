import { base64ByteLength } from '@shared/attachments';
import { shiftImageTokens } from '@shared/imageRefs';
import { draftPartsOf } from './quotedMessage';
import type { DraftQuote, PromptDraft } from './types';
import type { QueuedMessage } from '@shared/coordination';

export type { QueuedMessage };

// Cola de mensajes de Mage. Su dueño es main (src/shared/messageQueue.ts y la coordinación de sesiones): el renderer
// solo la PINTA y devuelve sus mensajes al input (Stop o editar).

// Separador entre mensajes al devolverlos al input: el mismo parrafo en blanco que usa el resto del prompt.
const JOIN = '\n\n';

// Devuelve mensajes al input, en orden y DELANTE de lo que ya hubiera escrito (lo encolado es anterior). Cada
// `[Imagen N]` se desplaza por las imágenes que van delante, para que siga apuntando a la suya. No se re-valida el
// tope de imágenes del conjunto: si se pasa, el envío lo rechaza en main.
export function mergeIntoDraft(messages: readonly QueuedMessage[], draft: PromptDraft): PromptDraft {
  if (messages.length === 0) return draft;
  const texts: string[] = [];
  const quotes: DraftQuote[] = [];
  const attachments: PromptDraft['attachments'][number][] = [];
  for (const message of messages) {
    // Las citas de un mensaje encolado vuelven como fichas, no como etiquetas en el texto.
    const parts = draftPartsOf(message.text);
    pushText(texts, shiftImageTokens(parts.text, attachments.length));
    quotes.push(...parts.quotes);
    for (const attachment of message.attachments) attachments.push({ attachment, byteLength: base64ByteLength(attachment.data), sourcePath: null });
  }
  pushText(texts, shiftImageTokens(draft.text, attachments.length));
  return { text: texts.join(JOIN), attachments: [...attachments, ...draft.attachments], mentions: draft.mentions, documents: draft.documents, quotes: [...quotes, ...draft.quotes] };
}

function pushText(texts: string[], text: string): void {
  if (text.trim().length > 0) texts.push(text.trim());
}

// Tecla en el campo de edición de un mensaje de la cola: Enter guarda (o sale sin guardar si no
// cambió), Escape cancela, y un texto vacío sin imágenes no se guarda (se queda editando). null = no es nuestra
// (Shift+Enter hace un salto de línea en el campo).
export type QueueEditAction = 'save' | 'cancel' | 'keep';

export interface QueueEditKey {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly value: string;
  readonly original: string;
  readonly images: number;
}

export function queueEditAction(input: QueueEditKey): QueueEditAction | null {
  if (input.key === 'Escape') return 'cancel';
  if (input.key !== 'Enter' || input.shiftKey) return null;
  if (input.value.trim().length === 0 && input.images === 0) return 'keep';
  return input.value === input.original ? 'cancel' : 'save';
}
