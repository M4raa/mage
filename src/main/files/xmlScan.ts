// Lectura mínima de XML para los libros XLSX: recorrer elementos y leer atributos, sin parser ni dependencias. Solo
// sirve para el XML tan regular que escribe Excel (sin CDATA, sin comentarios ni elementos del mismo nombre anidados).
//
// El recorrido es LINEAL a propósito: usa `indexOf` y se detiene en la primera etiqueta sin cierre. Una expresión regular
// perezosa (`<c …>[\s\S]*?</c>`) recorrería el resto del texto por CADA apertura sin cierre, y un libro malicioso con
// decenas de miles de ellas congelaría el proceso principal.

export interface XmlElement {
  // Lo que hay entre el nombre y el `>` de la etiqueta de apertura (empieza por un espacio si hay atributos).
  readonly attrs: string;
  readonly body: string;
  // Posición de `<` de la apertura y la que sigue al cierre, para quien quiera recortar el elemento del texto.
  readonly start: number;
  readonly end: number;
}

const NAME_END = /[\s/>]/;

// Los elementos `<name …>…</name>` y `<name …/>`, en orden. No confunde `<c` con `<cols` ni `<sheet` con `<sheets`.
export function* xmlElements(xml: string, name: string): Generator<XmlElement> {
  const open = `<${name}`;
  const close = `</${name}>`;
  let from = 0;
  while (from < xml.length) {
    const start = xml.indexOf(open, from);
    if (start < 0) return;
    const nameEnd = start + open.length;
    from = nameEnd;
    if (!NAME_END.test(xml.charAt(nameEnd))) continue;
    const tagEnd = xml.indexOf('>', nameEnd);
    if (tagEnd < 0) return;
    if (xml.charAt(tagEnd - 1) === '/') {
      from = tagEnd + 1;
      yield { attrs: xml.slice(nameEnd, tagEnd - 1), body: '', start, end: from };
      continue;
    }
    const closeAt = xml.indexOf(close, tagEnd + 1);
    if (closeAt < 0) return;
    from = closeAt + close.length;
    yield { attrs: xml.slice(nameEnd, tagEnd), body: xml.slice(tagEnd + 1, closeAt), start, end: from };
  }
}

export function firstXmlElement(xml: string, name: string): XmlElement | undefined {
  const first = xmlElements(xml, name).next();
  return first.done === true ? undefined : first.value;
}

const ENTITY = /&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-fA-F]+));/g;
const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const MAX_CODE_POINT = 0x10ffff;

// Deshace las entidades de XML en UNA pasada (`&amp;amp;` es `&amp;`, no `&`). Una referencia numérica que no es un
// carácter válido se deja como estaba.
export function decodeXml(text: string): string {
  if (!text.includes('&')) return text;
  return text.replace(ENTITY, (whole: string, named?: string, decimal?: string, hex?: string) => {
    if (named !== undefined) return NAMED_ENTITIES[named] ?? whole;
    const code = decimal !== undefined ? Number.parseInt(decimal, 10) : Number.parseInt(hex ?? '', 16);
    return Number.isInteger(code) && code <= MAX_CODE_POINT ? String.fromCodePoint(code) : whole;
  });
}

// Lector del atributo `namePattern` (un trozo de expresión regular escrito por quien llama, nunca texto del fichero) de
// una cadena de atributos. Compila una vez: se llama por cada celda.
export function attrReader(namePattern: string): (attrs: string) => string | undefined {
  const pattern = new RegExp(`(?:^|\\s)${namePattern}=(?:"([^"]*)"|'([^']*)')`);
  return (attrs) => {
    const match = pattern.exec(attrs);
    return match === null ? undefined : decodeXml(match[1] ?? match[2] ?? '');
  };
}
