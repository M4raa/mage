// «Citar» una selección del hilo: qué selección se puede citar y qué texto se lleva, como funciones PURAS. El DOM
// (dónde cae cada extremo, el texto que da el navegador) lo reduce a datos `QuoteSelectionLayer`.
// Ver docs/arquitectura/interfaz-chat.md#citar.

import type { GuardContext } from './keybindings/actionCatalog';
import type { KeyEventLike } from './keybindings/keyParser';
import { resolveKeyEvent, type KeybindingOverride } from './keybindings/resolver';

export type QuoteSource = 'assistant' | 'user';

// El mensaje citable donde cae un extremo de la selección: `key` es la `data-row-key` de su fila.
export interface QuotableRef {
  readonly key: string;
  readonly from: QuoteSource;
}

export interface QuoteDecisionInput {
  readonly anchorQuotable: QuotableRef | null;
  readonly focusQuotable: QuotableRef | null;
  readonly rawText: string;
  readonly readOnly: boolean;
}

export interface QuoteCandidate {
  readonly text: string;
  readonly from: QuoteSource;
}

// Tres o más saltos seguidos (dos o más líneas en blanco) se quedan en una sola línea en blanco.
const EXTRA_BLANK_LINES = /\n{3,}/g;
const TRAILING_LINE_SPACES = /[ \t]+$/gm;

export function normalizeQuoteText(raw: string): string {
  return raw.replace(/\r\n?/g, '\n').replace(TRAILING_LINE_SPACES, '').replace(EXTRA_BLANK_LINES, '\n\n').trim();
}

export interface FloatingPlacementInput {
  // Final de la selección, relativo al panel: `x` es su borde derecho; `top` y `bottom`, los de su última línea.
  readonly anchor: { readonly x: number; readonly top: number; readonly bottom: number };
  readonly size: { readonly width: number; readonly height: number };
  readonly bounds: { readonly width: number; readonly height: number };
}

// Separación entre la selección y lo que flota, y margen mínimo con los bordes del panel.
const FLOATING_GAP_PX = 6;
const FLOATING_MARGIN_PX = 8;

// Encima del final de la selección, centrado en él y recortado a los bordes del panel; debajo si arriba no cabe.
export function placeFloating(input: FloatingPlacementInput): { readonly left: number; readonly top: number } {
  const { anchor, size, bounds } = input;
  const maxLeft = Math.max(FLOATING_MARGIN_PX, bounds.width - size.width - FLOATING_MARGIN_PX);
  const left = Math.min(Math.max(anchor.x - size.width / 2, FLOATING_MARGIN_PX), maxLeft);
  const above = anchor.top - FLOATING_GAP_PX - size.height;
  if (above >= FLOATING_MARGIN_PX) return { left, top: above };
  const maxTop = Math.max(FLOATING_MARGIN_PX, bounds.height - size.height - FLOATING_MARGIN_PX);
  return { left, top: Math.min(anchor.bottom + FLOATING_GAP_PX, maxTop) };
}

export type QuoteKeyAction = 'add' | 'sendNow' | 'cancel';

const NO_GUARDS: GuardContext = {
  promptTextEmpty: false,
  permissionPending: false,
  questionPending: false,
  turnRunning: false,
  dialogOrPopoverOpen: false,
  focusInEditableText: true,
};

// Teclas del campo de respuesta: las de «Enviar» y «Enviar ahora» del prompt, con lo que el usuario haya reasignado.
// «Enviar» añade la cita encima del prompt; «Enviar ahora» la manda ya, salvo sin respuesta: una cita sola no se envía
// por accidente, se añade. Escape cancela. El resto (Shift+Intro incluido) es del campo.
export function quoteKeyAction(event: KeyEventLike, overrides: readonly KeybindingOverride[], isMac: boolean, replyEmpty: boolean): QuoteKeyAction | null {
  if (event.code === 'Escape') return 'cancel';
  const actionId = resolveKeyEvent({ event, activeScopes: ['prompt'], overrides, isMac, focusInEditableText: true, guardContext: NO_GUARDS });
  if (actionId === 'prompt.send') return 'add';
  if (actionId !== 'prompt.sendNow') return null;
  return replyEmpty ? 'add' : 'sendNow';
}

// Solo se cita dentro de UN mensaje: una selección que cruza dos se llevaría la hora, los botones y las tarjetas que
// hay entre ellos. Cada trozo se cita por separado.
export function decideQuote(input: QuoteDecisionInput): QuoteCandidate | null {
  const { anchorQuotable, focusQuotable } = input;
  if (input.readOnly || anchorQuotable === null || focusQuotable === null) return null;
  if (anchorQuotable.key !== focusQuotable.key || anchorQuotable.from !== focusQuotable.from) return null;
  const text = normalizeQuoteText(input.rawText);
  if (text.length === 0) return null;
  return { text, from: anchorQuotable.from };
}
