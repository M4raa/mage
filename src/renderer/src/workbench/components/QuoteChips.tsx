import { useT } from '../../i18n/uiLanguage';
import type { SentQuote } from '../quotedMessage';

// Las citas de un mensaje: como tarjetas en la burbuja una vez enviado (`SentQuoteCards`).

// Lo que se corta de un texto citado para el tooltip.
const TOOLTIP_MAX_CHARS = 600;

function clip(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

// Las citas de un mensaje enviado, encima de su texto: se lee primero lo citado y luego la pregunta.
export function SentQuoteCards({ quotes }: { readonly quotes: readonly SentQuote[] }): React.JSX.Element {
  const t = useT();
  return (
    <div role="list" aria-label={t('chat.quotes.listLabel')} className="flex flex-col gap-[6px]">
      {quotes.map((quote, index) => (
        <div key={index} role="listitem" data-sent-quote={index} data-quote-from={quote.from} className="min-w-0 border-l-2 border-mg-border pl-[8px]">
          <div data-tip={clip(quote.text, TOOLTIP_MAX_CHARS)} className="line-clamp-3 whitespace-pre-line break-words text-mg-sec">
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
