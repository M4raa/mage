import { withoutImageTokens } from '@shared/imageRefs';
import { splitSentAttachments } from './sentAttachments';
import type { DraftQuote, PromptDraft } from './types';

// Las citas de un mensaje viajan DENTRO del texto, detrás de lo que escribió el usuario, así llegan igual a los cuatro
// motores y al reabrir la conversación. Cada una es un bloque `<quote from="…">` y, si lleva respuesta, un `<reply>`
// pegado debajo. Este módulo es la única fuente del formato. Ver docs/arquitectura/interfaz-chat.md#citar.

// Una cita ya enviada, tal como la separa `splitQuotes` del texto.
export interface SentQuote {
  readonly text: string;
  readonly reply: string;
  readonly from: DraftQuote['from'];
}

export interface QuotedMessage {
  readonly body: string;
  readonly quotes: readonly SentQuote[];
}

const BLOCK_BREAK = '\n\n';
// Contenido de una etiqueta: todo hasta la siguiente de cierre SIN escapar. Así una cita no se come a la anterior.
const INNER = (closing: string): string => `((?:(?!<\\/${closing}>)[\\s\\S])*)`;
const QUOTE_TAIL_RE = new RegExp(`(?:^|\\n\\n)<quote from="(assistant|user)">\\n${INNER('quote')}\\n<\\/quote>(?:\\n<reply>\\n${INNER('reply')}\\n<\\/reply>)?\\s*$`);
// `</quote>` y `</reply>` (con barras ya escapadas delante, para que el escape sea reversible) dentro del contenido.
const CLOSING_TAG_RE = /<(\\*)\/(quote|reply)>/g;
const ESCAPED_CLOSING_TAG_RE = /<(\\+)\/(quote|reply)>/g;

const normalizeBreaks = (text: string): string => text.replace(/\r\n/g, '\n');
const escapeClosingTags = (text: string): string => text.replace(CLOSING_TAG_RE, (_m, slashes: string, tag: string) => `<${slashes}\\/${tag}>`);
const unescapeClosingTags = (text: string): string => text.replace(ESCAPED_CLOSING_TAG_RE, (_m, slashes: string, tag: string) => `<${slashes.slice(1)}/${tag}>`);

function composeQuote(quote: DraftQuote): string {
  const cited = escapeClosingTags(withoutImageTokens(normalizeBreaks(quote.text)).trim());
  const reply = escapeClosingTags(normalizeBreaks(quote.reply).trim());
  const block = `<quote from="${quote.from}">\n${cited}\n</quote>`;
  return reply.length === 0 ? block : `${block}\n<reply>\n${reply}\n</reply>`;
}

// El mensaje con sus citas detrás. Sin citas devuelve `text` tal cual: un mensaje normal no cambia ni un byte.
export function composeQuotedMessage(text: string, quotes: readonly DraftQuote[]): string {
  if (quotes.length === 0) return text;
  const blocks = quotes.map(composeQuote).join(BLOCK_BREAK);
  const body = text.trim();
  return body.length === 0 ? blocks : `${body}${BLOCK_BREAK}${blocks}`;
}

// Separa las citas del FINAL del texto, de atrás adelante: lo que no casa se queda en `body` (como `splitSentAttachments`).
// Las colas de fichero de las menciones van detrás de las citas: se quitan antes con `splitSentAttachments`.
export function splitQuotes(text: string): QuotedMessage {
  const source = normalizeBreaks(text);
  const quotes: SentQuote[] = [];
  let body = source;
  for (let match = QUOTE_TAIL_RE.exec(body); match !== null; match = QUOTE_TAIL_RE.exec(body)) {
    quotes.unshift({ from: match[1] === 'user' ? 'user' : 'assistant', text: unescapeClosingTags(match[2] ?? ''), reply: unescapeClosingTags(match[3] ?? '') });
    body = body.slice(0, match.index);
  }
  return quotes.length === 0 ? { body: text, quotes } : { body, quotes };
}

// Las citas de un mensaje enviado, con sus colas de fichero ya quitadas: lo que usan la burbuja, el título y el historial.
export function splitSentQuotes(text: string): QuotedMessage {
  return splitQuotes(splitSentAttachments(text).body);
}

// Lo que da título a una conversación cuyo primer mensaje lleva citas: su texto; sin él, la respuesta a la primera cita
// y, si no la tiene, la propia cita. Sin citas, el texto entero.
export function quoteTitleSource(text: string): string {
  const { body, quotes } = splitSentQuotes(text);
  const first = quotes[0];
  if (first === undefined) return text;
  if (body.trim().length > 0) return body;
  return first.reply.trim().length > 0 ? first.reply : first.text;
}

export function addQuote(draft: PromptDraft, quote: DraftQuote): PromptDraft {
  return { ...draft, quotes: [...draft.quotes, quote] };
}

export function removeQuote(draft: PromptDraft, id: string): PromptDraft {
  return { ...draft, quotes: draft.quotes.filter((quote) => quote.id !== id) };
}

// El texto de un mensaje que vuelve a la caja (envío fallido, cola, rebobinar): las citas, como fichas, y el resto como
// texto, para no dejar las etiquetas crudas en el editor. Las colas de fichero que main añadió detrás se quedan en el texto.
export function draftPartsOf(text: string): { readonly text: string; readonly quotes: readonly DraftQuote[] } {
  const sent = splitSentAttachments(text);
  const { body, quotes } = splitQuotes(sent.body);
  if (quotes.length === 0) return { text, quotes: [] };
  const fileTails = text.slice(sent.body.length);
  return { text: body.length === 0 ? fileTails.trimStart() : `${body}${fileTails}`, quotes: quotes.map((quote) => ({ ...quote, id: crypto.randomUUID() })) };
}
