import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { localized } from '@shared/i18n/localizedText';
import { esText, thrownText } from '@testing/localizedText';
import { decodeXmlEntities, extractOfficeText, type OfficeKind, type OfficeLimits } from './officeText';

const LIMITS: OfficeLimits = { maxArchiveBytes: 100_000, maxEntries: 20, maxUnpackedBytes: 10_000, maxTextChars: 1_000 };

const zipOf = (files: Record<string, string>): Uint8Array => zipSync(Object.fromEntries(Object.entries(files).map(([name, xml]) => [name, strToU8(xml)])));
const extract = (files: Record<string, string>, kind: OfficeKind, limits: OfficeLimits = LIMITS): string =>
  extractOfficeText(zipOf(files), { name: `prueba.${kind}`, kind }, limits);

const paragraph = (runs: string): string => `<w:p><w:r>${runs}</w:r></w:p>`;
const docx = (body: string): Record<string, string> => ({ 'word/document.xml': `<w:document><w:body>${body}</w:body></w:document>` });
const slide = (...paragraphs: string[]): string => `<p:sld>${paragraphs.map((text) => `<a:p><a:r><a:t>${text}</a:t></a:r></a:p>`).join('')}</p:sld>`;

describe('extractOfficeText', () => {
  it('extractOfficeText_docx_parrafosTabsYSaltos', () => {
    const files = docx(
      paragraph('<w:t>Hola</w:t><w:tab/><w:t xml:space="preserve"> mundo</w:t>') +
        paragraph('<w:t>Uno</w:t><w:br/><w:t>Dos</w:t><w:cr/><w:t>Tres</w:t>') +
        '<w:p><w:pPr><w:pStyle w:val="x"/></w:pPr><w:r><w:t/></w:r></w:p>' +
        paragraph('<w:t>Fin</w:t>'),
    );

    expect(extract(files, 'docx')).toBe('Hola\t mundo\nUno\nDos\nTres\n\nFin');
  });

  it('extractOfficeText_docx_entidadesXml', () => {
    const files = docx(paragraph('<w:t>a &lt;b&gt; &amp;amp; &quot;c&quot; &apos;d&apos; &#65;&#x42; &#x1F600;</w:t>'));

    expect(extract(files, 'docx')).toBe('a <b> &amp; "c" \'d\' AB \u{1F600}');
  });

  it('decodeXmlEntities_referenciaInvalida_dejaElCaracterDeReemplazo', () => {
    expect(decodeXmlEntities('x&#x110000;y&#99999999;z')).toBe('x�y�z');
  });

  it('extractOfficeText_pptx_diapositivasEnOrdenNumerico', () => {
    const files = {
      'ppt/slides/slide2.xml': slide('Segunda'),
      'ppt/slides/slide10.xml': slide('Décima', 'con dos párrafos'),
      'ppt/slides/slide1.xml': slide('Primera'),
      'ppt/slides/_rels/slide1.xml.rels': '<Relationships/>',
      'ppt/slideLayouts/slideLayout1.xml': slide('Plantilla'),
    };

    expect(extract(files, 'pptx')).toBe('## Diapositiva 1\nPrimera\n\n## Diapositiva 2\nSegunda\n\n## Diapositiva 10\nDécima\ncon dos párrafos');
  });

  it('extractOfficeText_pptx_diapositivaSinTexto_noAportaCabecera', () => {
    const files = { 'ppt/slides/slide1.xml': '<p:sld><p:pic/></p:sld>', 'ppt/slides/slide2.xml': slide('Solo esta') };

    expect(extract(files, 'pptx')).toBe('## Diapositiva 2\nSolo esta');
  });

  it('extractOfficeText_xlsx_compartidasInlineYValores', () => {
    const sheet =
      '<worksheet><sheetData>' +
      '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1"><v>42.5</v></c></row>' +
      '<row r="2"><c r="A2" t="inlineStr"><is><t>en línea</t></is></c><c r="B2" s="3"/><c r="C2" t="str"><v>x &amp; y</v></c></row>' +
      '<row r="3"/><row r="4"><c r="A4"/></row>' +
      '</sheetData></worksheet>';
    const files = {
      'xl/sharedStrings.xml': '<sst><si><t>Nombre</t></si><si><r><t>Ri</t></r><r><t>ch</t></r><rPh><t>ふりがな</t></rPh></si></sst>',
      'xl/workbook.xml': '<workbook><sheets><sheet name="Datos" sheetId="1"/></sheets></workbook>',
      'xl/worksheets/sheet1.xml': sheet,
    };

    expect(extract(files, 'xlsx')).toBe('## Hoja: Datos\nNombre\tRich\t42.5\nen línea\t\tx & y');
  });

  it('extractOfficeText_xlsx_cadenaCompartidaVaciaNoDesplazaLosIndices', () => {
    const files = {
      'xl/sharedStrings.xml': '<sst><si/><si><t>Segunda</t></si></sst>',
      'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="s"><v>1</v></c></row></sheetData></worksheet>',
    };

    expect(extract(files, 'xlsx')).toBe('## Hoja: Hoja1\nSegunda');
  });

  it('extractOfficeText_xlsx_nombresDeHoja', () => {
    const cell = (text: string): string => `<worksheet><sheetData><row><c t="inlineStr"><is><t>${text}</t></is></c></row></sheetData></worksheet>`;
    const files = {
      'xl/workbook.xml': '<workbook><sheets><sheet name="Ventas &amp; Gastos" sheetId="1"/><sheet name="Resumen" sheetId="2"/></sheets></workbook>',
      'xl/worksheets/sheet10.xml': cell('décima'),
      'xl/worksheets/sheet2.xml': cell('segunda'),
      'xl/worksheets/sheet1.xml': cell('primera'),
    };

    expect(extract(files, 'xlsx')).toBe('## Hoja: Ventas & Gastos\nprimera\n\n## Hoja: Resumen\nsegunda\n\n## Hoja: Hoja3\ndécima');
  });

  it('extractOfficeText_noEsZip_lanzaConNombre', () => {
    const thrown = thrownText(() => extractOfficeText(strToU8('no soy un zip'), { name: 'roto.docx', kind: 'docx' }, LIMITS));

    expect(thrown.key).toBe('errors.documents.officeReadFailed');
    expect(thrown.values).toEqual({ name: 'roto.docx' });
    expect(esText(thrown)).toMatch(/«roto\.docx»/);
  });

  it('extractOfficeText_archivoMasGrandeQueElTope_lanzaSinDescomprimir', () => {
    const bytes = new Uint8Array(LIMITS.maxArchiveBytes + 1);

    expect(thrownText(() => extractOfficeText(bytes, { name: 'a.docx', kind: 'docx' }, LIMITS))).toEqual(
      localized('errors.documents.officeTooLarge', { name: 'a.docx', bytes: '100001', max: '100000' }),
    );
  });

  it('extractOfficeText_masEntradasQueElTope_lanza', () => {
    const files = { ...docx(paragraph('<w:t>x</w:t>')), ...Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`word/media/image${i}.png`, 'x'])) };

    expect(thrownText(() => extract(files, 'docx', { ...LIMITS, maxEntries: 5 }))).toEqual(localized('errors.documents.officeTooManyEntries', { name: 'prueba.docx', max: '5' }));
  });

  it('extractOfficeText_tamanoDeclaradoSuperaTope_lanza', () => {
    const files = docx(paragraph(`<w:t>${'a'.repeat(2_000)}</w:t>`));

    expect(thrownText(() => extract(files, 'docx', { ...LIMITS, maxUnpackedBytes: 1_000 }))).toEqual(localized('errors.documents.officeUnpackedTooLarge', { name: 'prueba.docx', max: '1000' }));
  });

  it('extractOfficeText_imagenesIncrustadas_noSeDescomprimen', () => {
    const files = { ...docx(paragraph('<w:t>Texto</w:t>')), 'word/media/image1.png': 'x'.repeat(50_000) };
    const limits = { ...LIMITS, maxUnpackedBytes: 1_000 };

    expect(extract(files, 'docx', limits)).toBe('Texto');
  });

  it('extractOfficeText_textoMasLargoQueElTope_lanzaSinTruncar', () => {
    const files = docx(paragraph(`<w:t>${'a'.repeat(1_001)}</w:t>`));

    expect(thrownText(() => extract(files, 'docx', { ...LIMITS, maxUnpackedBytes: 100_000 }))).toEqual(
      localized('errors.documents.officeTooLong', { name: 'prueba.docx', chars: '1001', max: '1000' }),
    );
  });

  it('extractOfficeText_sinTexto_devuelveVacio', () => {
    expect(extract(docx('<w:p/><w:p><w:r><w:drawing/></w:r></w:p>'), 'docx')).toBe('');
    expect(extract({ 'ppt/slides/slide1.xml': '<p:sld/>' }, 'pptx')).toBe('');
    expect(extract({ 'xl/worksheets/sheet1.xml': '<worksheet><sheetData/></worksheet>' }, 'xlsx')).toBe('');
    expect(extract({ 'otra/cosa.xml': '<x/>' }, 'docx')).toBe('');
  });

  it('extractOfficeText_ficheroDeOtroTipo_noSeLeeComoDelTipoPedido', () => {
    const files = { 'xl/worksheets/sheet1.xml': '<worksheet><sheetData><row><c t="inlineStr"><is><t>x</t></is></c></row></sheetData></worksheet>' };

    expect(extract(files, 'docx')).toBe('');
  });
});
