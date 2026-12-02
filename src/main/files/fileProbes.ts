import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { countPdfPages, MAX_PDF_PAGE_COUNT_BYTES } from './pdfPages';

// Sondeos baratos de un fichero en disco para el panel «Ficheros».

// Cuántos bytes del principio se miran para decidir si un fichero es texto.
export const BINARY_SNIFF_BYTES = 8 * 1024;

// Un NUL en los primeros bytes es lo que separa un binario de un texto (el criterio de git y de grep). Un texto en
// UTF-16 también lleva NULs y se trata como binario: leído como UTF-8 se vería igual de ilegible.
export function hasNulByte(head: Uint8Array): boolean {
  return head.includes(0);
}

// ¿Existe y es un fichero regular? Una carpeta, un FIFO, un socket o un dispositivo con nombre de fichero dan false, igual
// que si no existiera: abrirlos para leer puede lanzar (carpeta) o bloquear main para siempre (FIFO sin escritor).
export function isRegularFile(path: string): boolean {
  return existsSync(path) && statSync(path).isFile();
}

export function isBinaryFile(path: string): boolean {
  const descriptor = openSync(path, 'r');
  try {
    const head = Buffer.alloc(BINARY_SNIFF_BYTES);
    const bytesRead = readSync(descriptor, head, 0, head.length, 0);
    return hasNulByte(head.subarray(0, bytesRead));
  } finally {
    closeSync(descriptor);
  }
}

export function countPdfFilePages(path: string): number | null {
  if (statSync(path).size > MAX_PDF_PAGE_COUNT_BYTES) return null;
  return countPdfPages(readFileSync(path));
}
