import { decorationRangesFor } from './promptDecorations';
import { mentionTokenSpans, type TextSpan } from './mentionDraft';

// Lo que se resalta en el input mientras se escribe: enlaces, comandos «/» y menciones `@`. Función PURA (texto y
// contexto → rangos). No es sintaxis suelta: un `/algo` solo es comando si está en el catálogo de la conversación y un
// `@algo` solo es mención si tiene ficha; si no, una ruta `/usr/bin` o un correo se pintarían como lo que no son.
//
// Las mismas dos invariantes que `promptDecorations.ts` (CodeMirror lanza con cualquiera rota): rangos sin solapar y
// ninguno vacío.

export type PromptTokenKind = 'link' | 'skill' | 'mention';

export interface PromptTokenRange {
  readonly from: number;
  readonly to: number;
  readonly kind: PromptTokenKind;
}

export interface PromptTokenContext {
  readonly slashNames: ReadonlySet<string>; // sin la barra
  readonly mentionPaths: readonly string[]; // `relPath` de las menciones con ficha
}

export const EMPTY_PROMPT_TOKEN_CONTEXT: PromptTokenContext = { slashNames: new Set(), mentionPaths: [] };

const URL_PATTERN = /https?:\/\/\S+/g;
const TRAILING_URL_PUNCTUATION = /[.,;:!?)\]»"']+$/;
// La barra al principio del texto o tras un espacio, como el popover de «/» (`slashQueryAt`).
const SLASH_PATTERN = /(?<!\S)\/(\S+)/g;

function linkRanges(text: string): PromptTokenRange[] {
  const ranges: PromptTokenRange[] = [];
  for (const match of text.matchAll(URL_PATTERN)) {
    const from = match.index;
    const url = match[0].replace(TRAILING_URL_PUNCTUATION, '');
    ranges.push({ from, to: from + url.length, kind: 'link' });
  }
  return ranges;
}

function skillRanges(text: string, slashNames: ReadonlySet<string>): PromptTokenRange[] {
  if (slashNames.size === 0) return [];
  const ranges: PromptTokenRange[] = [];
  for (const match of text.matchAll(SLASH_PATTERN)) {
    if (!slashNames.has(match[1] ?? '')) continue;
    ranges.push({ from: match.index, to: match.index + match[0].length, kind: 'skill' });
  }
  return ranges;
}

function mentionRanges(text: string, mentionPaths: readonly string[]): PromptTokenRange[] {
  return mentionPaths.flatMap((relPath) => mentionTokenSpans(text, relPath).map((span): PromptTokenRange => ({ ...span, kind: 'mention' })));
}

// Tramos de código en línea y de vallas: lo que hay dentro se envía como código y no se resalta.
function codeSpans(text: string): readonly TextSpan[] {
  return decorationRangesFor(text, -1).filter((range) => range.kind === 'code' || range.kind === 'fence');
}

const overlaps = (a: TextSpan, b: TextSpan): boolean => a.from < b.to && b.from < a.to;

export function tokenRangesFor(text: string, context: PromptTokenContext): readonly PromptTokenRange[] {
  if (text.length === 0) return [];
  const code = codeSpans(text);
  // Mención y comando primero: ante un solape (`@https://…` con ficha) gana el token del borrador.
  const candidates = [...mentionRanges(text, context.mentionPaths), ...skillRanges(text, context.slashNames), ...linkRanges(text)]
    .filter((range) => range.to > range.from && !code.some((span) => overlaps(span, range)))
    .sort((a, b) => a.from - b.from);
  const kept: PromptTokenRange[] = [];
  for (const range of candidates) {
    const last = kept.at(-1);
    if (last === undefined || range.from >= last.to) kept.push(range);
  }
  return kept;
}
