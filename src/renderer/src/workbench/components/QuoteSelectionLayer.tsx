import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { SendMode } from '@shared/coordination';
import { useT } from '../../i18n/uiLanguage';
import { providerLabel } from '../accountView';
import { isMacPlatform } from '../keybindings/platform';
import { shortcutText } from '../keybindings/resolver';
import { reportActionError } from '../notificationStore';
import { addQuote, composeQuotedMessage } from '../quotedMessage';
import { onQuoteSelectionRequest } from '../quoteRequest';
import { decideQuote, placeFloating, quoteKeyAction, type QuotableRef, type QuoteCandidate } from '../quoteSelection';
import { sendNowAvailability, sendNowMode } from '../sendNow';
import type { DraftQuote, PromptDraft } from '../types';
import { useWorkbenchStore } from '../workbenchStore';
import { Icon } from './Icon';
import { MENU_PANEL_CLASS } from './menuSkin';

// «Citar» sobre el hilo de un panel: al seleccionar texto de UN mensaje sale el botón junto a la selección, y pulsarlo
// (o el atajo) abre una ventana pequeña para responder a la cita. Vive en el panel y no en la fila: el hilo es virtual
// y la fila puede desmontarse, así que el texto y la posición se capturan al aparecer el botón.
// Ver docs/arquitectura/interfaz-chat.md#citar.

// Final de la selección relativo al panel (ver `placeFloating`).
interface QuoteAnchor {
  readonly x: number;
  readonly top: number;
  readonly bottom: number;
}

interface CapturedQuote extends QuoteCandidate {
  readonly anchor: QuoteAnchor;
}

interface ReplyState {
  readonly quote: CapturedQuote;
  // Dónde estaba el foco al abrir: Escape lo devuelve ahí.
  readonly returnFocus: Element | null;
}

const EMPTY_DRAFT: PromptDraft = { text: '', attachments: [], mentions: [], documents: [], quotes: [] };
const THREAD_SELECTOR = '[data-chat-rows]';
const REPLY_ROWS = 3;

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

// Extremos de una selección, para reconocerla sin comparar su texto.
type SelectionEnds = readonly [Node | null, number, Node | null, number];

function selectionEndsOf(selection: Selection | null): SelectionEnds | null {
  if (selection === null || selection.isCollapsed) return null;
  return [selection.anchorNode, selection.anchorOffset, selection.focusNode, selection.focusOffset];
}

function sameEnds(a: SelectionEnds, b: SelectionEnds): boolean {
  return a.every((value, index) => value === b[index]);
}

function draftOf(tabId: string): PromptDraft {
  return useWorkbenchStore.getState().draftByChat[tabId] ?? EMPTY_DRAFT;
}

function draftQuoteOf(quote: CapturedQuote, reply: string): DraftQuote {
  return { id: crypto.randomUUID(), text: quote.text, reply: reply.trim(), from: quote.from };
}

// El mismo camino que «Enviar ahora» del prompt de esa pestaña.
function sendNowModeOf(tabId: string): SendMode {
  const state = useWorkbenchStore.getState();
  const provider = state.tabs.find((tab) => tab.id === tabId)?.provider ?? '';
  const status = state.statusByChat[tabId] ?? 'idle';
  const availability = sendNowAvailability({ provider, providerLabel: providerLabel(provider), notSteerable: state.notSteerableByChat[tabId] ?? null });
  return sendNowMode(status === 'streaming' || status === 'needs_permission', availability);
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

interface QuoteCandidateState {
  readonly candidate: CapturedQuote | null;
  readonly hide: () => void;
  // Lee la selección AHORA (el atajo no espera al siguiente fotograma).
  readonly capture: () => CapturedQuote | null;
}

// Sigue la selección del documento: mientras se arrastra no enseña nada; al soltar, con el teclado o al cambiar, la
// vuelve a leer. Un scroll del hilo o Escape quitan el botón; la siguiente selección lo vuelve a enseñar.
function useQuoteCandidate(tabId: string, paneRef: React.RefObject<HTMLElement | null>): QuoteCandidateState {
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
  const capture = useCallback(() => (paneRef.current === null ? null : captureSelection(paneRef.current, readOnlyRef.current)), [paneRef]);
  useEffect(() => {
    const pane = paneRef.current;
    if (pane === null) return;
    let dragging = false;
    let frame = 0;
    // La selección que el usuario apartó (scroll o Escape): un aviso de selección que llegue tarde no la vuelve a
    // enseñar; una selección distinta, sí.
    let dismissed: SelectionEnds | null = null;
    const refresh = (): void => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (dragging) return;
        const ends = selectionEndsOf(document.getSelection());
        if (dismissed !== null && ends !== null && sameEnds(dismissed, ends)) return;
        dismissed = null;
        setCandidate(captureSelection(pane, readOnlyRef.current));
      });
    };
    const dismiss = (): void => {
      cancelAnimationFrame(frame);
      dismissed = selectionEndsOf(document.getSelection());
      setCandidate(null);
    };
    const onMouseDown = (): void => {
      dragging = true;
    };
    const onMouseUp = (): void => {
      dragging = false;
      refresh();
    };
    const onScroll = (e: Event): void => {
      if (e.target instanceof Element && e.target.closest(THREAD_SELECTOR) !== null) dismiss();
    };
    const onEscape = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || !visibleRef.current) return;
      // Solo quita el botón: que no llegue al Escape global (interrumpir el turno).
      e.preventDefault();
      e.stopPropagation();
      dismiss();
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
  return { candidate, hide, capture };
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

function useReplyHint(): string {
  const t = useT();
  const overrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  const isMac = isMacPlatform();
  const addKeys = shortcutText('prompt.send', overrides, isMac);
  const sendNowKeys = shortcutText('prompt.sendNow', overrides, isMac);
  const parts = [
    addKeys === null ? null : t('chat.quote.hintAdd', { keys: addKeys }),
    sendNowKeys === null ? null : t('chat.quote.hintSendNow', { keys: sendNowKeys }),
    t('chat.quote.hintCancel'),
  ];
  return parts.filter((part): part is string => part !== null).join(' · ');
}

interface QuoteReplyDialogProps {
  readonly quote: CapturedQuote;
  readonly paneRef: React.RefObject<HTMLElement | null>;
  readonly onAdd: (reply: string) => void;
  readonly onSendNow: (reply: string) => void;
  readonly onCancel: (restoreFocus: boolean) => void;
}

// Sin trampa de foco: es pequeña y se cierra con Escape o al pulsar fuera.
function QuoteReplyDialog({ quote, paneRef, onAdd, onSendNow, onCancel }: QuoteReplyDialogProps): React.JSX.Element {
  const t = useT();
  const [reply, setReply] = useState('');
  const overrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  const hint = useReplyHint();
  const hintId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const onCancelRef = useRef(onCancel);
  onCancelRef.current = onCancel;
  usePlacement(dialogRef, paneRef, quote.anchor);
  useEffect(() => textareaRef.current?.focus(), []);
  useEffect(() => {
    const onOutside = (e: MouseEvent): void => {
      if (e.target instanceof Node && dialogRef.current?.contains(e.target) === true) return;
      onCancelRef.current(false);
    };
    document.addEventListener('mousedown', onOutside, true);
    return () => document.removeEventListener('mousedown', onOutside, true);
  }, []);
  // Las teclas resueltas no siguen: ni a la ventana, ni al Escape global (interrumpir el turno).
  const onReplyKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return;
    const action = quoteKeyAction(e, overrides, isMacPlatform(), reply.trim().length === 0);
    if (action === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (action === 'cancel') onCancel(true);
    else if (action === 'add') onAdd(reply);
    else onSendNow(reply);
  };
  const onDialogKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    onCancel(true);
  };
  return (
    <div
      ref={dialogRef}
      role="dialog"
      aria-label={t('chat.quote.replyDialog')}
      data-quote-reply="true"
      onKeyDown={onDialogKeyDown}
      className={`absolute z-20 flex w-[340px] max-w-[calc(100%-16px)] flex-col gap-[6px] ${MENU_PANEL_CLASS}`}
    >
      <div data-quote-preview="true" className="line-clamp-3 whitespace-pre-line break-words border-l-2 border-mg-border pl-[8px] text-mg-sec">
        {quote.text}
      </div>
      <textarea
        ref={textareaRef}
        rows={REPLY_ROWS}
        value={reply}
        onChange={(e) => setReply(e.target.value)}
        onKeyDown={onReplyKeyDown}
        aria-label={t('chat.quote.replyLabel')}
        aria-describedby={hintId}
        placeholder={t('chat.quote.replyLabel')}
        className="w-full resize-none rounded-mg-ctl border border-mg-border-ctrl bg-mg-panel px-[8px] py-[6px] text-ui-md text-mg-text outline-none focus:border-mg-focus"
      />
      <p id={hintId} className="text-ui-2xs text-mg-muted">
        {hint}
      </p>
      <div className="flex justify-end gap-[4px]">
        <button type="button" data-quote-add="true" onClick={() => onAdd(reply)} className="rounded-mg-ctl border border-mg-border-ctrl px-[8px] py-[2px] text-ui-md text-mg-body2 hover:bg-mg-hover">
          {t('chat.quote.add')}
        </button>
        <button type="button" data-quote-send-now="true" onClick={() => onSendNow(reply)} className="rounded-mg-ctl border border-mg-border-ctrl px-[8px] py-[2px] text-ui-md text-mg-body2 hover:bg-mg-hover">
          {t('chat.quote.sendNow')}
        </button>
      </div>
    </div>
  );
}

// Abre la respuesta con el atajo «Citar la selección» cuando lo piden para la pestaña de este panel.
function useQuoteShortcut(tabId: string, capture: () => CapturedQuote | null, open: (quote: CapturedQuote) => void): void {
  const openRef = useRef(open);
  openRef.current = open;
  useEffect(
    () =>
      onQuoteSelectionRequest((requested) => {
        if (requested !== tabId) return;
        const quote = capture();
        if (quote !== null) openRef.current(quote);
      }),
    [tabId, capture],
  );
}

interface ReplyActions {
  readonly add: (reply: string) => void;
  readonly sendNow: (reply: string) => void;
  readonly cancel: (restoreFocus: boolean) => void;
}

// Intro deja la cita encima del prompt y lleva allí el foco; «Enviar ya» la manda sola como mensaje, sin tocar el
// borrador; Escape cierra sin añadir y devuelve el foco a donde estaba.
function useReplyActions(tabId: string, replying: ReplyState | null, close: () => void): ReplyActions {
  const t = useT();
  const setDraft = useWorkbenchStore((s) => s.setDraft);
  const sendMessageToTab = useWorkbenchStore((s) => s.sendMessageToTab);
  const focusPrompt = useWorkbenchStore((s) => s.focusPrompt);
  const add = (reply: string): void => {
    if (replying === null) return;
    setDraft(tabId, addQuote(draftOf(tabId), draftQuoteOf(replying.quote, reply)));
    close();
    focusPrompt();
  };
  const sendNow = (reply: string): void => {
    if (replying === null) return;
    if (reply.trim().length === 0) {
      add(reply);
      return;
    }
    const message = composeQuotedMessage('', [draftQuoteOf(replying.quote, reply)]);
    close();
    focusPrompt();
    sendMessageToTab(tabId, message, [], { mode: sendNowModeOf(tabId) }).catch((err: unknown) => reportActionError(t('chat.quote.sendFailed'), err, 'quote'));
  };
  const cancel = (restoreFocus: boolean): void => {
    close();
    if (!restoreFocus) return;
    const back = replying?.returnFocus;
    if (back instanceof HTMLElement && back.isConnected && back !== document.body) back.focus();
    else focusPrompt();
  };
  return { add, sendNow, cancel };
}

export function QuoteSelectionLayer({ tabId, paneRef }: { readonly tabId: string; readonly paneRef: React.RefObject<HTMLElement | null> }): React.JSX.Element | null {
  const { candidate, hide, capture } = useQuoteCandidate(tabId, paneRef);
  const [replying, setReplying] = useState<ReplyState | null>(null);
  const actions = useReplyActions(tabId, replying, () => setReplying(null));
  const buttonRef = useRef<HTMLDivElement>(null);
  usePlacement(buttonRef, paneRef, replying === null ? (candidate?.anchor ?? null) : null);
  // El texto ya está capturado: la selección se limpia para que no vuelva a sacar el botón debajo de la ventana.
  const openReply = (quote: CapturedQuote): void => {
    const returnFocus = document.activeElement;
    document.getSelection()?.removeAllRanges();
    hide();
    setReplying({ quote, returnFocus });
  };
  useQuoteShortcut(tabId, capture, openReply);
  if (replying !== null) {
    return <QuoteReplyDialog quote={replying.quote} paneRef={paneRef} onAdd={actions.add} onSendNow={actions.sendNow} onCancel={actions.cancel} />;
  }
  if (candidate === null) return null;
  return (
    <div ref={buttonRef} data-quote-layer="true" className="absolute z-20">
      <QuoteActionButton onQuote={() => openReply(candidate)} />
    </div>
  );
}
