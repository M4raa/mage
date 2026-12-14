import { describe, expect, it } from 'vitest';
import { decideQuote, normalizeQuoteText, placeFloating, type QuotableRef } from './quoteSelection';

const AGENT: QuotableRef = { key: 'row-1', from: 'assistant' };
const USER: QuotableRef = { key: 'row-2', from: 'user' };

describe('decideQuote', () => {
  it('decideQuote_sameAssistantMessage_returnsTextAndFrom', () => {
    const result = decideQuote({ anchorQuotable: AGENT, focusQuotable: AGENT, rawText: '  unas palabras \n', readOnly: false });

    expect(result).toEqual({ text: 'unas palabras', from: 'assistant' });
  });

  it('decideQuote_sameUserMessage_fromUser', () => {
    const result = decideQuote({ anchorQuotable: USER, focusQuotable: USER, rawText: 'lo que pedí', readOnly: false });

    expect(result).toEqual({ text: 'lo que pedí', from: 'user' });
  });

  it('decideQuote_crossesTwoMessages_null', () => {
    const result = decideQuote({ anchorQuotable: AGENT, focusQuotable: USER, rawText: 'final\n10:00\nprincipio', readOnly: false });

    expect(result).toBeNull();
  });

  it('decideQuote_anchorOutsideQuotable_null', () => {
    const result = decideQuote({ anchorQuotable: null, focusQuotable: AGENT, rawText: 'Bash falló', readOnly: false });

    expect(result).toBeNull();
  });

  it('decideQuote_focusOutsideQuotable_null', () => {
    const result = decideQuote({ anchorQuotable: AGENT, focusQuotable: null, rawText: 'texto', readOnly: false });

    expect(result).toBeNull();
  });

  it('decideQuote_onlyWhitespace_null', () => {
    const result = decideQuote({ anchorQuotable: AGENT, focusQuotable: AGENT, rawText: ' \r\n\t\n ', readOnly: false });

    expect(result).toBeNull();
  });

  it('decideQuote_readOnlyTab_null', () => {
    const result = decideQuote({ anchorQuotable: AGENT, focusQuotable: AGENT, rawText: 'texto', readOnly: true });

    expect(result).toBeNull();
  });
});

describe('placeFloating', () => {
  const size = { width: 80, height: 28 };
  const bounds = { width: 600, height: 400 };

  it('placeFloating_roomAbove_centeredAboveTheEnd', () => {
    expect(placeFloating({ anchor: { x: 300, top: 200, bottom: 220 }, size, bounds })).toEqual({ left: 260, top: 166 });
  });

  it('placeFloating_noRoomAbove_below', () => {
    expect(placeFloating({ anchor: { x: 300, top: 10, bottom: 30 }, size, bounds })).toEqual({ left: 260, top: 36 });
  });

  it('placeFloating_nearTheRightEdge_clippedInside', () => {
    expect(placeFloating({ anchor: { x: 598, top: 200, bottom: 220 }, size, bounds }).left).toBe(512);
  });

  it('placeFloating_nearTheLeftEdge_clippedInside', () => {
    expect(placeFloating({ anchor: { x: 0, top: 200, bottom: 220 }, size, bounds }).left).toBe(8);
  });

  it('placeFloating_anchorBelowThePane_keptInside', () => {
    expect(placeFloating({ anchor: { x: 300, top: 2, bottom: 900 }, size, bounds }).top).toBe(364);
  });

  it('placeFloating_paneSmallerThanTheBox_marginNotNegative', () => {
    expect(placeFloating({ anchor: { x: 20, top: 2, bottom: 4 }, size, bounds: { width: 50, height: 20 } })).toEqual({ left: 8, top: 8 });
  });
});

describe('normalizeQuoteText', () => {
  it('normalizeQuoteText_crlf_lf', () => {
    expect(normalizeQuoteText('uno\r\ndos\rtres')).toBe('uno\ndos\ntres');
  });

  it('normalizeQuoteText_manyBlankLines_collapsedToOne', () => {
    expect(normalizeQuoteText('párrafo\n\n\n\nbloque')).toBe('párrafo\n\nbloque');
  });

  it('normalizeQuoteText_trailingSpaces_removed', () => {
    expect(normalizeQuoteText('uno  \t\ndos ')).toBe('uno\ndos');
  });

  it('normalizeQuoteText_leadingIndentInsideKept', () => {
    expect(normalizeQuoteText('const a = 1;\n  return a;')).toBe('const a = 1;\n  return a;');
  });

  it('normalizeQuoteText_empty_empty', () => {
    expect(normalizeQuoteText('')).toBe('');
  });
});
