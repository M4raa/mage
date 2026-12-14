import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '../../i18n/uiLanguage';
import { addQuote } from '../quotedMessage';
import { decideQuote, placeFloating, type QuotableRef, type QuoteCandidate } from '../quoteSelection';
import type { DraftQuote, PromptDraft } from '../types';
import { useWorkbenchStore } from '../workbenchStore';
import { Icon } from './Icon';

// «Citar» sobre el hilo de un panel: al seleccionar texto de UN mensaje sale el botón junto a la selección. Vive en el
// panel y no en la fila: el hilo es virtual y la fila puede desmontarse, así que el texto y la posición se capturan
// al aparecer el botón. Ver docs/arquitectura/interfaz-chat.md#citar.

// Final de la selección relativo al panel (ver `placeFloating`).
interface QuoteAnchor {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

interface CapturedQuote extends QuoteCandidate {
  readonly anchor: QuoteAnchor;
}

const EMPTY_DRAFT: PromptDraft = { text: '', attachments: [], mentions: [], documents: [], quotes: [] };
const THREAD_SELECTOR = '[data-chat-rows]';

function quotableOf(node: Node | null): QuotableRef | null {
  const element = node instanceof Element ? node : (node?.parentElement ?? null);
  const quotable = element?.closest<HTMLElement>('[data-quotable]');
  const from = quotable?.dataset.quotable;
  const key = quotable?.closest<HTMLElement>('[data-row-key]')?.dataset.rowKey;
  if (key === undefined || (from !== 'assistant' && from !== 'user')) return null;
  return { key, from };
}

function anchorOf(range: Range, pane: HTMLElement): QuoteAnchor {
  const rects = range.getClientRects();
  const end = rects.item(rects.length - 1) ?? range.getBoundingClientRect();
  const box = pane.getBoundingClientRect();
  return { x: end.right - box.left, top: end.top - box.top, bottom: end.bottom - box.top };
}

// La selección del documento, si es citable desde ESTE panel.
function captureSelection(pane: HTMLElement, readOnly: boolean): CapturedQuote | null {
  const selection = document.getSelection();
  if (selection === null || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!pane.contains(range.commonAncestorContainer)) return null;
  const decided = decideQuote({
    anchorQuotable: quotableOf(selection.anchorNode),
    focusQuotable: quotableOf(selection.focusNode),
    rawText: selection.toString(),
    readOnly,
  });
  return decided === null ? null : { ...decided, anchor: anchorOf(range, pane) };
}

// Coloca `ref` junto al ancla antes de pintar: su tamaño real solo se sabe ya montado.
function usePlacement(ref: React.RefObject<HTMLElement | null>, pane: React.RefObject<HTMLElement | null>, anchor: QuoteAnchor | null): void {
  useLayoutEffect(() => {
    const element = ref.current;
    const bounds = pane.current;
    if (element === null || bounds === null || anchor === null) return;
    const place = placeFloating({
      anchor,
      size: { width: element.offsetWidth, height: element.offsetHeight },
      bounds: { width: bounds.clientWidth, height: bounds.clientHeight },
    });
    element.style.left = `${place.left}px`;
    element.style.top = `${place.top}px`;
  }, [ref, pane, anchor]);
}

// Sigue la selección del documento: mientras se arrastra no enseña nada; al soltar, con el teclado o al cambiar, la
// vuelve a leer. Un scroll del hilo o Escape quitan el botón; la siguiente selección lo vuelve a enseñar.
function useQuoteCandidate(tabId: string, paneRef: React.RefObject<HTMLElement | null>): readonly [CapturedQuote | null, () => void] {
  const [candidate, setCandidate] = useState<CapturedQuote | null>(null);
  const readOnly = useWorkbenchStore((s) => {
    const lock = s.lockByChat[tabId];
    return lock !== undefined && !lock.owner;
  });
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
  const visibleRef = useRef(false);
  visibleRef.current = candidate !== null;
  const hide = useCallback(() => setCandidate(null), []);
  useEffect(() => {
    const pane = paneRef.current;
    if (pane === null) return;
    let dragging = false;
    let frame = 0;
    const refresh = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (!dragging) setCandidate(captureSelection(pane, readOnlyRef.current));
      });
    };
    const onMouseDown = (): void => {
      dragging = true;
    };
    const onMouseUp = (): void => {
      dragging = false;
      refresh();
    };
    const onScroll = (e: Event): void => {
      if (e.target instanceof Element && e.target.closest(THREAD_SELECTOR) !== null) setCandidate(null);
    };
    const onEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !visibleRef.current) return;
      // Solo quita el botón: que no llegue al Escape global (interrumpir el turno).
      e.preventDefault();
      e.stopPropagation();
      setCandidate(null);
    };
    document.addEventListener('selectionchange', refresh);
    document.addEventListener('mouseup', onMouseUp);
    document.addEventListener('keydown', onEscape, true);
    pane.addEventListener('mousedown', onMouseDown);
    pane.addEventListener('keyup', refresh);
    pane.addEventListener('scroll', onScroll, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('selectionchange', refresh);
      document.removeEventListener('mouseup', onMouseUp);
      document.removeEventListener('keydown', onEscape, true);
      pane.removeEventListener('mousedown', onMouseDown);
      pane.removeEventListener('keyup', refresh);
      pane.removeEventListener('scroll', onScroll, true);
    };
  }, [paneRef]);
  return [candidate, hide] as const;
}

function QuoteActionButton({ onQuote }: { readonly onQuote: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <button
      type="button"
      data-quote-action="true"
      aria-label={t('chat.quote.actionAria')}
      // Pulsarlo no colapsa la selección ni se lleva el foco.
      onMouseDown={(e) => e.preventDefault()}
      onClick={onQuote}
      className="flex items-center gap-[5px] rounded-mg-ctl border border-mg-border-pop bg-mg-popover px-[8px] py-[3px] text-ui-md text-mg-body mg-shadow-pop hover:bg-mg-hover"
    >
      <Icon name="quote" size={12} className="text-mg-sec" />
      <span>{t('chat.quote.action')}</span>
    </button>
  );
}

export function QuoteSelectionLayer({ tabId, paneRef }: { readonly tabId: string; readonly paneRef: React.RefObject<HTMLElement | null> }): React.JSX.Element | null {
  const [candidate, hide] = useQuoteCandidate(tabId, paneRef);
  const setDraft = useWorkbenchStore((s) => s.setDraft);
  const focusPrompt = useWorkbenchStore((s) => s.focusPrompt);
  const floatingRef = useRef<HTMLDivElement>(null);
  usePlacement(floatingRef, paneRef, candidate?.anchor ?? null);
  if (candidate === null) return null;
  const quote = (): void => {
    const draft = useWorkbenchStore.getState().draftByChat[tabId] ?? EMPTY_DRAFT;
    const added: DraftQuote = { id: crypto.randomUUID(), text: candidate.text, reply: '', from: candidate.from };
    setDraft(tabId, addQuote(draft, added));
    document.getSelection()?.removeAllRanges();
    hide();
    focusPrompt();
  };
  return (
    <div ref={floatingRef} data-quote-layer="true" className="absolute z-20">
      <QuoteActionButton onQuote={quote} />
    </div>
  );
}
