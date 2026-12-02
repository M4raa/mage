import { describe, expect, it } from 'vitest';
import { attrReader, decodeXml, firstXmlElement, xmlElements } from './xmlScan';

const bodies = (xml: string, name: string): string[] => [...xmlElements(xml, name)].map((element) => element.body);

describe('xmlElements', () => {
  it('xmlElements_openAndSelfClosing_bothInOrder', () => {
    expect(bodies('<r><c a="1">x</c><c b="2"/><c>y</c></r>', 'c')).toEqual(['x', '', 'y']);
  });

  it('xmlElements_prefixedName_notConfused', () => {
    // `<cols>` y `<col>` no son `<c>`; `<sheets>` no es `<sheet>`.
    expect(bodies('<cols><col min="1"/></cols><c>1</c>', 'c')).toEqual(['1']);
    expect(bodies('<sheets><sheet name="a"/></sheets>', 'sheet')).toEqual(['']);
  });

  it('xmlElements_attrsAndPositions_exposed', () => {
    const [element] = [...xmlElements('abc<t xml:space="preserve">hola</t>def', 't')];

    expect(element).toEqual({ attrs: ' xml:space="preserve"', body: 'hola', start: 3, end: 3 + '<t xml:space="preserve">hola</t>'.length });
  });

  it('xmlElements_unclosedElement_stopsWithoutRescanning', () => {
    expect(bodies(`<c>ok</c>${'<c>'.repeat(100_000)}`, 'c')).toEqual(['ok']);
  });

  it('xmlElements_unterminatedTag_stops', () => {
    expect(bodies('<c>1</c><c r="A1', 'c')).toEqual(['1']);
  });

  it('xmlElements_noMatch_empty', () => {
    expect(bodies('<a/>', 'c')).toEqual([]);
    expect(bodies('', 'c')).toEqual([]);
  });
});

describe('firstXmlElement', () => {
  it('firstXmlElement_severalMatches_theFirst', () => {
    expect(firstXmlElement('<v>1</v><v>2</v>', 'v')?.body).toBe('1');
  });

  it('firstXmlElement_noMatch_undefined', () => {
    expect(firstXmlElement('<a/>', 'v')).toBeUndefined();
  });
});

describe('decodeXml', () => {
  it('decodeXml_namedAndNumericEntities_decoded', () => {
    expect(decodeXml('&lt;a&gt; &amp; &quot;b&quot; &apos;c&apos; &#233; &#xE9;')).toBe('<a> & "b" \'c\' é é');
  });

  it('decodeXml_doubleEncoded_decodedOnce', () => {
    expect(decodeXml('&amp;lt;')).toBe('&lt;');
  });

  it('decodeXml_invalidOrUnknownReference_leftAsIs', () => {
    expect(decodeXml('&#1114112; &#99999999999999999999; &nbsp; & suelto')).toBe('&#1114112; &#99999999999999999999; &nbsp; & suelto');
  });

  it('decodeXml_noAmpersand_sameText', () => {
    expect(decodeXml('sin entidades')).toBe('sin entidades');
  });
});

describe('attrReader', () => {
  const nameOf = attrReader('name');

  it('attrReader_doubleAndSingleQuotes_value', () => {
    expect(nameOf(' name="Hoja 1" id="2"')).toBe('Hoja 1');
    expect(nameOf(" id='2' name='Datos'")).toBe('Datos');
  });

  it('attrReader_entitiesInValue_decoded', () => {
    expect(nameOf(' name="R&amp;D"')).toBe('R&D');
  });

  it('attrReader_nameOnlyAsSuffixOfAnother_notMatched', () => {
    expect(nameOf(' sheetname="x" xname="y"')).toBeUndefined();
  });

  it('attrReader_prefixedPattern_matchesAnyPrefixButNotSheetId', () => {
    const idOf = attrReader('(?:[\\w-]+:)?id');

    expect(idOf(' name="a" sheetId="1" r:id="rId7"')).toBe('rId7');
    expect(idOf(' name="a" sheetId="1"')).toBeUndefined();
  });
});
