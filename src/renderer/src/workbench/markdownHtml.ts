// Subconjunto SEGURO de HTML -> Markdown, PURO (sin React ni DOM). Lo usa el parser cuando se le pide
// `html: true` (el cuerpo de una PR trae notas de version con <details>, <a>, <img>, listas...). No
// produce HTML: reescribe las etiquetas admitidas a su equivalente Markdown (o a una linea <details> /
// <summary> que consume el parser de bloques) y deja LITERAL cualquier otra. Las imagenes nunca se
// cargan: salen como enlace (la CSP lo impide y seria una baliza de seguimiento al abrir una PR).
// Los bloques cercados y el codigo en linea no se tocan: se apartan en `stash` y se devuelven al final.

// Apertura de un bloque cercado (``` o ~~~). Lo comparte el parser de bloques.
export const FENCE_RE = /^(\s*)(`{3,}|~{3,})\s*([^`~]*)$/;

// Indice de la linea SIGUIENTE al bloque cercado que abre `lines[start]`. Tolerante: sin cierre, hasta el final.
export function fenceEnd(lines: readonly string[], start: number): number {
  const fence = FENCE_RE.exec(lines[start] ?? '')?.[2] ?? '```';
  const closeRe = new RegExp(`^\\s*${fence.charAt(0)}{${fence.length},}\\s*$`);
  let i = start + 1;
  while (i < lines.length && !closeRe.test(lines[i] ?? '')) i += 1;
  return Math.min(i + 1, lines.length);
}

// Marcadores del stash: caracteres de uso privado (U+E000/U+E001), que un cuerpo de PR no trae.
const STASH_OPEN = '\uE000';
const STASH_CLOSE = '\uE001';
const STASH_RE = /\uE000(\d+)\uE001/g;
// Codigo en linea: racha de N backticks hasta otra de exactamente N, sin cruzar una linea en blanco.
const CODE_SPAN_RE = /(?<!`)(`+)(?!`)(?:(?!\n[ \t]*\n)[\s\S])*?(?<!`)\1(?!`)/g;
const SAFE_URL_RE = /^(?:https?:|mailto:)/i;
const ANCHOR_RE = /<a(\s[^>]*)?>([\s\S]*?)<\/a\s*>/gi;
const IMG_RE = /<img(\s[^>]*)?\/?>/gi;
const CODE_TAG_RE = /<code(?:\s[^>]*)?>([\s\S]*?)<\/code\s*>/gi;
const LIST_TAG_RE = /<(\/?)(ul|ol|li)(?:\s[^>]*)?>(\s*)/gi;
const SUMMARY_TAG_RE = /<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary\s*>/gi;
const DETAILS_OPEN_TAG_RE = /<details(?:\s[^>]*)?>/gi;
const DETAILS_CLOSE_TAG_RE = /<\/details\s*>/gi;
const LIST_INDENT = '  ';
const ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

// Punto de entrada: reescribe el subconjunto admitido y deja el resto como esta.
export function rewriteHtmlSubset(source: string): string {
  const stash: string[] = [];
  const withoutFences = stashFences(source, stash);
  const withoutCode = withoutFences.replace(CODE_SPAN_RE, (span) => keep(stash, span));
  const rewritten = rewriteTags(withoutCode, stash);
  return restore(decodeEntities(rewritten), stash);
}

function keep(stash: string[], text: string): string {
  stash.push(text);
  return `${STASH_OPEN}${stash.length - 1}${STASH_CLOSE}`;
}

function restore(text: string, stash: readonly string[]): string {
  return text.replace(STASH_RE, (_m, index: string) => stash[Number(index)] ?? '');
}

// Aparta cada bloque cercado entero (linea de apertura a cierre) y deja en su sitio un marcador.
function stashFences(source: string, stash: string[]): string {
  const lines = source.split('\n');
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    if (!FENCE_RE.test(lines[i] ?? '')) {
      out.push(lines[i] ?? '');
      i += 1;
      continue;
    }
    const end = fenceEnd(lines, i);
    out.push(keep(stash, lines.slice(i, end).join('\n')));
    i = end;
  }
  return out.join('\n');
}

// El orden importa: <code> primero (su contenido queda intacto), los enlaces antes que las imagenes
// (una imagen dentro de un enlace no puede anidar otro enlace) y los <details> los ultimos.
function rewriteTags(text: string, stash: string[]): string {
  const noComments = text.replace(/<!--[\s\S]*?-->/g, '');
  const noCodeTags = noComments.replace(CODE_TAG_RE, (tag, inner: string) => rewriteCodeTag(tag, inner, stash));
  const noAnchors = noCodeTags.replace(ANCHOR_RE, (_m, attrs: string | undefined, inner: string) => rewriteAnchor(attrs, inner));
  const noImages = noAnchors.replace(IMG_RE, (_m, attrs: string | undefined) => rewriteImage(attrs));
  return rewriteDetails(rewriteLists(rewriteInlineTags(noImages)));
}

// `<code>x</code>` -> `x`; si el contenido lleva un backtick no cabe en un tramo simple: se deja la etiqueta.
function rewriteCodeTag(tag: string, inner: string, stash: string[]): string {
  const content = restore(inner, stash);
  if (content.includes('`')) return tag;
  return keep(stash, `\`${content}\``);
}

function rewriteAnchor(attrs: string | undefined, inner: string): string {
  const label = collapse(inner.replace(IMG_RE, (_m, imgAttrs: string | undefined) => describeImage(imgAttrs).label));
  const url = safeUrl(attrValue(attrs, 'href'));
  if (url === null) return label;
  return `[${label.length > 0 ? label : url}](${url})`;
}

function rewriteImage(attrs: string | undefined): string {
  const { label, url } = describeImage(attrs);
  return url === null ? label : `[${label.replace(/[[\]]/g, '\\$&')}](${url})`;
}

// Texto de una imagen: su `alt`; sin el, el nombre del fichero de su URL (si es admitida).
function describeImage(attrs: string | undefined): { readonly label: string; readonly url: string | null } {
  const alt = collapse(attrValue(attrs, 'alt') ?? '');
  const url = safeUrl(attrValue(attrs, 'src'));
  if (alt.length > 0 || url === null) return { label: alt, url };
  return { label: lastPathSegment(url), url };
}

function lastPathSegment(url: string): string {
  const path = url.replace(/^[a-z][a-z0-9+.-]*:(?:\/\/[^/?#]*)?/i, '').split(/[?#]/)[0] ?? '';
  return path.split('/').filter((segment) => segment.length > 0).pop() ?? url;
}

// Valor de un atributo entre comillas dobles o simples; sin comillas o ausente -> null.
function attrValue(attrs: string | undefined, name: string): string | null {
  if (attrs === undefined) return null;
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);
  return match === null ? null : (match[1] ?? match[2] ?? '');
}

// Solo http, https y mailto. Parentesis y espacios se codifican: romperian el destino `[t](url)`.
function safeUrl(raw: string | null): string | null {
  const url = (raw ?? '').trim();
  if (!SAFE_URL_RE.test(url)) return null;
  return url.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20');
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

function wrapPair(text: string, tags: string, delimiter: string): string {
  const pair = new RegExp(`<(${tags})(?:\\s[^>]*)?>([\\s\\S]*?)<\\/\\1\\s*>`, 'gi');
  return text.replace(pair, (_m, _tag: string, inner: string) => {
    const content = inner.trim();
    return content.length === 0 ? '' : `${delimiter}${content}${delimiter}`;
  });
}

function rewriteInlineTags(text: string): string {
  const breaks = text.replace(/<br(?:\s[^>]*)?\/?>/gi, '\n').replace(/<\/?p(?:\s[^>]*)?>/gi, '\n\n');
  return wrapPair(wrapPair(breaks, 'strong|b', '**'), 'em|i', '*');
}

// <ul>/<ol>/<li> -> lineas de lista: dos espacios por nivel y `- ` o `1. ` segun la lista que lo contiene.
function rewriteLists(text: string): string {
  const stack: ('ul' | 'ol')[] = [];
  return text.replace(LIST_TAG_RE, (_m, close: string, tag: string, spaces: string) => {
    const name = tag.toLowerCase();
    if (name === 'li') return close === '/' ? `\n${spaces}` : listItemPrefix(stack);
    if (close === '/') stack.pop();
    else stack.push(name === 'ol' ? 'ol' : 'ul');
    return `\n${spaces}`;
  });
}

function listItemPrefix(stack: readonly ('ul' | 'ol')[]): string {
  const indent = LIST_INDENT.repeat(Math.max(stack.length - 1, 0));
  return `\n${indent}${stack[stack.length - 1] === 'ol' ? '1. ' : '- '}`;
}

// Cada etiqueta de <details> en su linea (con una en blanco antes de abrir y despues de cerrar): el parser
// de bloques las consume. El resumen se aplana a una sola linea.
function rewriteDetails(text: string): string {
  return text
    .replace(SUMMARY_TAG_RE, (_m, inner: string) => `\n<summary>${collapse(inner)}</summary>\n`)
    .replace(DETAILS_OPEN_TAG_RE, (tag) => `\n\n${tag}\n`)
    .replace(DETAILS_CLOSE_TAG_RE, (tag) => `\n${tag}\n\n`);
}

// Solo las seis entidades que lleva un cuerpo de PR, en UNA pasada (`&amp;lt;` -> `&lt;`, no `<`).
function decodeEntities(text: string): string {
  return text.replace(/&(?:amp|lt|gt|quot|#39|nbsp);/g, (entity) => ENTITIES[entity] ?? entity);
}
