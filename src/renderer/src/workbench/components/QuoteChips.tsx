import { useT } from '../../i18n/uiLanguage';
import type { SentQuote } from '../quotedMessage';
import type { DraftQuote } from '../types';
import { Icon } from './Icon';

// Las citas de un mensaje: apiladas encima del campo mientras se escribe (`QuoteChips`) y como tarjetas en la burbuja una
// vez enviado (`SentQuoteCards`).

// Filas visibles antes de que la lista haga scroll, y alto de cada una (padding y borde incluidos).
const MAX_VISIBLE_ROWS = 4;
const ROW_HEIGHT_PX = 28;
const ROW_GAP_PX = 4;
const LIST_MAX_HEIGHT_PX = MAX_VISIBLE_ROWS * ROW_HEIGHT_PX + (MAX_VISIBLE_ROWS - 1) * ROW_GAP_PX;
// Lo que se corta de un texto citado para el tooltip y para el nombre accesible de la X.
const TOOLTIP_MAX_CHARS = 600;
const LABEL_MAX_CHARS = 40;

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

interface QuoteChipProps {
  readonly quote: DraftQuote;
  readonly onRemove: () => void;
}

function QuoteChip({ quote, onRemove }: QuoteChipProps): React.JSX.Element {
  const t = useT();
  const line = oneLine(quote.text);
  const reply = quote.reply.trim();
  return (
    <div
      role="listitem"
      data-quote-chip={quote.id}
      data-quote-from={quote.from}
      className="flex items-center gap-[6px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-panel px-[8px] py-[4px] text-ui-md text-mg-body2"
      style={{ minHeight: ROW_HEIGHT_PX }}
    >
      <Icon name="quote" size={12} className="shrink-0 text-mg-sec" />
      <span data-tip={clip(quote.text.trim(), TOOLTIP_MAX_CHARS)} className="min-w-0 flex-1 truncate">
        {t('prompt.quotes.quoted', { text: line })}
      </span>
      {reply.length > 0 && (
        <span
          data-quote-reply-tag="true"
          data-tip={clip(reply, TOOLTIP_MAX_CHARS)}
          tabIndex={0}
          aria-label={t('prompt.quotes.withReplyAria', { reply: clip(oneLine(reply), TOOLTIP_MAX_CHARS) })}
          className="shrink-0 cursor-default rounded-[4px] bg-mg-hover px-[5px] text-ui-2xs text-mg-sec"
        >
          {t('prompt.quotes.withReply')}
        </span>
      )}
      <button
        type="button"
        onClick={onRemove}
        aria-label={t('prompt.quotes.remove', { text: clip(line, LABEL_MAX_CHARS) })}
        className="flex h-[14px] w-[14px] shrink-0 items-center justify-center rounded-full text-mg-sec hover:bg-mg-hover"
      >
        <Icon name="close" size={10} />
      </button>
    </div>
  );
}

export interface QuoteChipsProps {
  readonly quotes: readonly DraftQuote[];
  readonly onRemove: (quote: DraftQuote) => void;
}

// La región se queda montada aunque no haya citas: un `aria-live` que aparece ya con contenido no lo anuncia.
export function QuoteChips({ quotes, onRemove }: QuoteChipsProps): React.JSX.Element {
  const t = useT();
  return (
    <div
      role="list"
      aria-label={t('prompt.quotes.listLabel')}
      aria-live="polite"
      data-quote-list="true"
      className={quotes.length === 0 ? '' : 'mb-[8px] flex flex-col overflow-y-auto'}
      style={quotes.length === 0 ? undefined : { gap: ROW_GAP_PX, maxHeight: LIST_MAX_HEIGHT_PX }}
    >
      {quotes.map((quote) => (
        <QuoteChip key={quote.id} quote={quote} onRemove={() => onRemove(quote)} />
      ))}
    </div>
  );
}

// Las citas de un mensaje enviado, encima de su texto: se lee primero lo citado y luego la pregunta.
export function SentQuoteCards({ quotes }: { readonly quotes: readonly SentQuote[] }): React.JSX.Element {
  const t = useT();
  return (
    <div role="list" aria-label={t('chat.quotes.listLabel')} className="flex flex-col gap-[6px]">
      {quotes.map((quote, index) => (
        <div key={index} role="listitem" data-sent-quote={index} data-quote-from={quote.from} className="min-w-0 border-l-2 border-mg-border pl-[8px]">
          <div data-tip={clip(quote.text, TOOLTIP_MAX_CHARS)} className="line-clamp-3 whitespace-pre-line break-words text-mg-sec">
            <Icon name="quote" size={12} className="mr-[4px] inline-block align-[-1px]" />
            {quote.text}
          </div>
          {quote.reply.trim().length > 0 && (
            <div data-sent-quote-reply="true" className="whitespace-pre-line break-words text-mg-text">
              {quote.reply}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}
