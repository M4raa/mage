import { extname } from 'node:path';

// Documentos que «Abrir fuera» deja abrir con la aplicación asociada del sistema. Es una lista BLANCA: lo que no está
// aquí (ejecutables, scripts, accesos directos y atajos que lanzan su destino como `.url`, `.webloc` o `.appref-ms`,
// código fuente, ficheros sin extensión y cualquier tipo desconocido) no se abre: se muestra en su carpeta. `html` y
// `svg` quedan fuera a propósito: abiertos con el navegador del sistema ejecutan script.
export const OPENABLE_DOCUMENT_EXTENSIONS: ReadonlySet<string> = new Set([
  // Imágenes
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'ico', 'heic', 'avif',
  // PDF
  'pdf',
  // Texto plano y de datos
  'txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml',
  // Ofimática
  'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf',
  // Multimedia
  'mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4', 'mov', 'webm', 'mkv', 'avi',
]);

// Windows ignora los puntos y los espacios del final: «a.url.» y «a.url » se abren como «a.url». Se quitan antes de
// mirar la extensión para que no sirvan de rodeo.
function withoutTrailingDotsAndSpaces(path: string): string {
  return path.replace(/[. ]+$/, '');
}

// NTFS admite flujos alternativos de datos («b.url:x.pdf» es el flujo «x.pdf» del fichero «b.url», que Windows abre
// como el fichero). Tras quitar la letra de unidad («C:»), un `:` en la ruta no es de un documento: se muestra en su
// carpeta. En macOS y Linux un `:` en un nombre es legal, pero mostrar en la carpeta es el lado seguro.
const DRIVE_LETTER_PREFIX = /^[A-Za-z]:/;

function hasAlternateDataStream(path: string): boolean {
  return path.replace(DRIVE_LETTER_PREFIX, '').includes(':');
}

// Solo cuenta la ÚLTIMA extensión: «informe.pdf.url» es un `.url`.
export function isOpenableDocument(path: string): boolean {
  if (hasAlternateDataStream(path)) return false;
  const extension = extname(withoutTrailingDotsAndSpaces(path)).slice(1).toLowerCase();
  return OPENABLE_DOCUMENT_EXTENSIONS.has(extension);
}
