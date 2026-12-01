import { describe, expect, it } from 'vitest';
import { rewriteHtmlSubset } from './markdownHtml';

describe('rewriteHtmlSubset', () => {
  it('rewriteHtmlSubset_comentario_seQuita', () => {
    expect(rewriteHtmlSubset('a<!-- oculto\nen dos líneas -->b')).toBe('ab');
  });

  it('rewriteHtmlSubset_enlaceHttps_pasaAMarkdown', () => {
    expect(rewriteHtmlSubset('<a href="https://x.y/z">t</a>')).toBe('[t](https://x.y/z)');
    expect(rewriteHtmlSubset("<A HREF='mailto:a@b.c'>t</A>")).toBe('[t](mailto:a@b.c)');
  });

  it('rewriteHtmlSubset_enlaceJavascript_soloTexto', () => {
    expect(rewriteHtmlSubset('<a href="javascript:alert(1)">t</a>')).toBe('t');
    expect(rewriteHtmlSubset('<a href="data:text/html,x">t</a>')).toBe('t');
    expect(rewriteHtmlSubset('<a href="/relativo">t</a>')).toBe('t');
    expect(rewriteHtmlSubset('<a>t</a>')).toBe('t');
  });

  it('rewriteHtmlSubset_enlaceConParentesisEnLaUrl_laCodifica', () => {
    expect(rewriteHtmlSubset('<a href="https://x.y/a(b)">t</a>')).toBe('[t](https://x.y/a%28b%29)');
  });

  it('rewriteHtmlSubset_img_esEnlaceYNoImagen', () => {
    expect(rewriteHtmlSubset('<img src="https://x.y/a.png" alt="cap">')).toBe('[cap](https://x.y/a.png)');
    expect(rewriteHtmlSubset('<img alt="cap" src=\'https://x.y/a.png\' />')).toBe('[cap](https://x.y/a.png)');
  });

  it('rewriteHtmlSubset_imgSinAlt_usaElNombreDelFichero', () => {
    expect(rewriteHtmlSubset('<img src="https://x.y/dir/a.png?v=1">')).toBe('[a.png](https://x.y/dir/a.png?v=1)');
    expect(rewriteHtmlSubset('<img src="https://x.y/">')).toBe('[https://x.y/](https://x.y/)');
  });

  it('rewriteHtmlSubset_imgConEsquemaNoAdmitido_soloElTexto', () => {
    expect(rewriteHtmlSubset('<img src="file:///c:/a.png" alt="cap">')).toBe('cap');
  });

  it('rewriteHtmlSubset_imgDentroDeEnlace_noAnidaEnlaces', () => {
    const out = rewriteHtmlSubset('<a href="https://x.y"><img src="https://x.y/b.svg" alt="badge"></a>');
    expect(out).toBe('[badge](https://x.y)');
  });

  it('rewriteHtmlSubset_scriptQuedaLiteral', () => {
    expect(rewriteHtmlSubset('<script>x</script>')).toBe('<script>x</script>');
    expect(rewriteHtmlSubset('<iframe src="https://x.y"></iframe>')).toBe('<iframe src="https://x.y"></iframe>');
  });

  it('rewriteHtmlSubset_dentroDeUnFence_noToca', () => {
    const src = '```html\n<b>x</b> <a href="https://x.y">t</a> &amp;\n```';
    expect(rewriteHtmlSubset(src)).toBe(src);
  });

  it('rewriteHtmlSubset_fenceSinCerrar_llegaAlFinalSinTocar', () => {
    const src = '<b>a</b>\n~~~\n<b>x</b>';
    expect(rewriteHtmlSubset(src)).toBe('**a**\n~~~\n<b>x</b>');
  });

  it('rewriteHtmlSubset_dentroDeCodigoEnLinea_noToca', () => {
    expect(rewriteHtmlSubset('usa `<b>x</b>` y <b>y</b>')).toBe('usa `<b>x</b>` y **y**');
  });

  it('rewriteHtmlSubset_etiquetaCode_pasaACodigoEnLinea', () => {
    expect(rewriteHtmlSubset('<code>a <b>c</b></code>')).toBe('`a <b>c</b>`');
    expect(rewriteHtmlSubset('<code>con ` dentro</code>')).toBe('<code>con ` dentro</code>');
  });

  it('rewriteHtmlSubset_enfasis_pasaAMarkdown', () => {
    expect(rewriteHtmlSubset('<strong>a</strong> <B>b</B> <em>c</em> <i>d</i>')).toBe('**a** **b** *c* *d*');
  });

  it('rewriteHtmlSubset_etiquetasQueSeParecen_noSeConfunden', () => {
    expect(rewriteHtmlSubset('<br2> <pre>x</pre> <body> <ins>y</ins>')).toBe('<br2> <pre>x</pre> <body> <ins>y</ins>');
  });

  it('rewriteHtmlSubset_listaAnidada_sangraDosEspacios', () => {
    const lines = rewriteHtmlSubset('<ul><li>a<ul><li>b</li></ul></li></ul>')
      .split('\n')
      .map((line) => line.trimEnd())
      .filter((line) => line.length > 0);
    expect(lines).toEqual(['- a', '  - b']);
  });

  it('rewriteHtmlSubset_listaOrdenada_usaNumeracion', () => {
    const lines = rewriteHtmlSubset('<ol>\n  <li>\n    uno\n  </li>\n  <li>dos</li>\n</ol>')
      .split('\n')
      .filter((line) => line.trim().length > 0);
    expect(lines).toEqual(['1. uno', '1. dos']);
  });

  it('rewriteHtmlSubset_entidades_seDecodifican', () => {
    expect(rewriteHtmlSubset('a &lt;b&gt; &amp; c &quot;d&quot; &#39;e&#39;')).toBe('a <b> & c "d" \'e\'');
    expect(rewriteHtmlSubset('&amp;lt;')).toBe('&lt;');
    expect(rewriteHtmlSubset('`&amp;`')).toBe('`&amp;`');
  });

  it('rewriteHtmlSubset_brYP_sonSaltos', () => {
    expect(rewriteHtmlSubset('a<br>b<br/>c<br />d')).toBe('a\nb\nc\nd');
    expect(rewriteHtmlSubset('<p align="center">x</p>y')).toBe('\n\nx\n\ny');
  });

  it('rewriteHtmlSubset_details_cadaEtiquetaEnSuLinea', () => {
    const lines = rewriteHtmlSubset('<details><summary>Notas</summary>hola</details>')
      .split('\n')
      .filter((line) => line.trim().length > 0);
    expect(lines).toEqual(['<details>', '<summary>Notas</summary>', 'hola', '</details>']);
  });

  it('rewriteHtmlSubset_vacio_devuelveVacio', () => {
    expect(rewriteHtmlSubset('')).toBe('');
  });
});
