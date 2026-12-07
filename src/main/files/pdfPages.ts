// Número de páginas de un PDF contando sus objetos `/Type /Page` (sin la `s` de `/Pages`, que es el árbol). Es una
// cuenta barata y sin dependencias, no un lector de PDF: en un PDF con *object streams* los objetos de página van
// comprimidos y no se ven, así que el resultado es `null` («no se sabe») y nunca un 0 que sería mentira.

// Por encima de este tamaño no se lee el fichero entero solo para contar: la ficha enseña el PDF sin número de páginas.
export const MAX_PDF_PAGE_COUNT_BYTES = 16 * 1024 * 1024;

const PAGE_OBJECT_PATTERN = /\/Type\s*\/Page(?![A-Za-z])/g;

export function countPdfPages(bytes: Uint8Array): number | null {
  const found = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1').match(PAGE_OBJECT_PATTERN);
  return found === null ? null : found.length;
}
