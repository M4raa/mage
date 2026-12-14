import { describe, expect, it } from 'vitest';
import { splitSentAttachments } from './sentAttachments';
import { addQuote, composeQuotedMessage, draftPartsOf, quoteTitleSource, removeQuote, splitQuotes } from './quotedMessage';
import type { DraftQuote, PromptDraft } from './types';

const quote = (text: string, reply = '', from: DraftQuote['from'] = 'assistant', id = text): DraftQuote => ({ id, text, reply, from });
const bare = ({ text, reply, from }: DraftQuote) => ({ text, reply, from });
const EMPTY_DRAFT: PromptDraft = { text: '', attachments: [], mentions: [], documents: [], quotes: [] };

describe('composeQuotedMessage', () => {
  it('composeQuotedMessage_noQuotes_returnsTextUnchanged', () => {
    expect(composeQuotedMessage('  hola \n', [])).toBe('  hola \n');
  });

  it('composeQuotedMessage_oneQuoteWithReply_textThenQuoteThenReply', () => {
    const composed = composeQuotedMessage('explícame estas palabras', [quote('unas palabras', 'ok')]);

    expect(composed).toBe('explícame estas palabras\n\n<quote from="assistant">\nunas palabras\n</quote>\n<reply>\nok\n</reply>');
  });

  it('composeQuotedMessage_quoteWithoutReply_noReplyTag', () => {
    const composed = composeQuotedMessage('hola', [quote('lo citado', '', 'user')]);

    expect(composed).toBe('hola\n\n<quote from="user">\nlo citado\n</quote>');
    expect(composed).not.toContain('<reply>');
  });

  it('composeQuotedMessage_emptyText_onlyQuotes', () => {
    expect(composeQuotedMessage('  ', [quote('a')])).toBe('<quote from="assistant">\na\n</quote>');
  });

  it('composeQuotedMessage_threeQuotes_blankLineBetween', () => {
    const composed = composeQuotedMessage('x', [quote('a', 'r1'), quote('b'), quote('c', 'r3', 'user')]);

    expect(composed).toBe(
      'x\n\n<quote from="assistant">\na\n</quote>\n<reply>\nr1\n</reply>\n\n<quote from="assistant">\nb\n</quote>\n\n<quote from="user">\nc\n</quote>\n<reply>\nr3\n</reply>',
    );
  });

  it('composeQuotedMessage_quoteContainsClosingTag_escaped', () => {
    const composed = composeQuotedMessage('x', [quote('cierra </quote> y </reply> aquí', 'y </reply> también')]);

    expect(composed).toContain('cierra <\\/quote> y <\\/reply> aquí');
    expect(composed).toContain('y <\\/reply> también');
    expect(composed.match(/<\/quote>/g)).toHaveLength(1);
    expect(composed.match(/<\/reply>/g)).toHaveLength(1);
  });

  it('composeQuotedMessage_quoteContainsImageToken_tokenRemoved', () => {
    const composed = composeQuotedMessage('mira [Imagen 1]', [quote('en [Imagen 2] se ve esto')]);

    expect(composed).toBe('mira [Imagen 1]\n\n<quote from="assistant">\nen se ve esto\n</quote>');
  });

  it('composeQuotedMessage_crlf_normalized', () => {
    const composed = composeQuotedMessage('x', [quote('una\r\ndos', 'a\r\nb')]);

    expect(composed).not.toContain('\r');
    expect(composed).toContain('una\ndos');
  });

  it('composeQuotedMessage_replyOnlySpaces_noReplyTag', () => {
    expect(composeQuotedMessage('x', [quote('a', ' \n ')])).not.toContain('<reply>');
  });
});

describe('splitQuotes', () => {
  it('splitQuotes_composedMessage_roundTrip', () => {
    const quotes = [quote('primera\n\nconpárrafos', 'ok'), quote('segunda </quote> con cierre', 'ya </reply> con otro', 'user'), quote('<\\/quote> ya escapado')];

    const split = splitQuotes(composeQuotedMessage('explícame esto\n\ny esto otro', quotes));

    expect(split.body).toBe('explícame esto\n\ny esto otro');
    expect(split.quotes).toEqual(quotes.map(bare));
  });

  it('splitQuotes_onlyQuotes_emptyBody', () => {
    const split = splitQuotes(composeQuotedMessage('', [quote('a', 'b')]));

    expect(split.body).toBe('');
    expect(split.quotes).toEqual([{ text: 'a', reply: 'b', from: 'assistant' }]);
  });

  it('splitQuotes_plainText_bodyUnchanged', () => {
    const split = splitQuotes('hola\n\nmundo');

    expect(split).toEqual({ body: 'hola\n\nmundo', quotes: [] });
  });

  it('splitQuotes_trailingNewlineAfterReopen_stillSplits', () => {
    const composed = composeQuotedMessage('hola', [quote('a', 'b')]);

    expect(splitQuotes(`${composed}\n`).quotes).toHaveLength(1);
    expect(splitQuotes(`${composed}  \r\n`).quotes).toHaveLength(1);
    expect(splitQuotes(composed.replace(/\n/g, '\r\n')).quotes).toEqual([{ text: 'a', reply: 'b', from: 'assistant' }]);
  });

  it('splitQuotes_quoteTagInMiddleOfText_notSplit', () => {
    const text = 'antes\n\n<quote from="user">\nx\n</quote>\n\ny después sigo escribiendo';

    expect(splitQuotes(text)).toEqual({ body: text, quotes: [] });
  });

  it('splitQuotes_malformedTail_keptAsBody', () => {
    const noClose = 'hola\n\n<quote from="user">\nsin cierre';
    const badFrom = 'hola\n\n<quote from="robot">\nx\n</quote>';
    const noBlankLine = 'hola\n<quote from="user">\nx\n</quote>';

    expect(splitQuotes(noClose).quotes).toEqual([]);
    expect(splitQuotes(badFrom).body).toBe(badFrom);
    expect(splitQuotes(noBlankLine).body).toBe(noBlankLine);
  });

  it('splitQuotes_withMentionTailAfterSplitSentAttachments_splits', () => {
    const composed = composeQuotedMessage('mira @a.ts', [quote('citada', 'ok')]);
    const sent = `${composed}\n\n[Fichero mencionado: /p/a.ts. Léelo con tus herramientas si lo necesitas.]`;

    const files = splitSentAttachments(sent);
    const split = splitQuotes(files.body);

    expect(files.files).toHaveLength(1);
    expect(split.body).toBe('mira @a.ts');
    expect(split.quotes).toEqual([{ text: 'citada', reply: 'ok', from: 'assistant' }]);
    expect(splitQuotes(sent).quotes).toEqual([]);
  });
});

describe('addQuote y removeQuote', () => {
  it('addQuote_appendsInOrder', () => {
    const draft = addQuote(addQuote(EMPTY_DRAFT, quote('a')), quote('b'));

    expect(draft.quotes.map((q) => q.text)).toEqual(['a', 'b']);
    expect(EMPTY_DRAFT.quotes).toEqual([]);
  });

  it('removeQuote_byId_removesOnlyThat', () => {
    const draft = { ...EMPTY_DRAFT, quotes: [quote('a', '', 'user', '1'), quote('b', '', 'user', '2'), quote('c', '', 'user', '3')] };

    expect(removeQuote(draft, '2').quotes.map((q) => q.id)).toEqual(['1', '3']);
    expect(removeQuote(draft, 'zz').quotes).toHaveLength(3);
  });
});

describe('quoteTitleSource y draftPartsOf', () => {
  it('quoteTitleSource_noQuotes_textUnchanged', () => {
    expect(quoteTitleSource('hola\nmundo')).toBe('hola\nmundo');
  });

  it('quoteTitleSource_textWithMentionTail_bodyOfTheQuoteMessage', () => {
    const sent = `${composeQuotedMessage('pregunta', [quote('c')])}\n\n[Fichero mencionado: /p/a.ts. Léelo con tus herramientas si lo necesitas.]`;

    expect(quoteTitleSource(sent)).toBe('pregunta');
  });

  it('draftPartsOf_messageWithQuotesAndFileTail_quotesAsChipsTailKept', () => {
    const tail = '\n\n[Fichero mencionado: /p/a.ts. Léelo con tus herramientas si lo necesitas.]';

    const parts = draftPartsOf(composeQuotedMessage('hola', [quote('c', 'r')]) + tail);

    expect(parts.text).toBe(`hola${tail}`);
    expect(parts.quotes.map(bare)).toEqual([{ text: 'c', reply: 'r', from: 'assistant' }]);
    expect(parts.quotes[0]?.id.length).toBeGreaterThan(0);
  });

  it('draftPartsOf_plainText_returnsItAsIs', () => {
    expect(draftPartsOf('hola')).toEqual({ text: 'hola', quotes: [] });
  });
});
