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

// Solo cuenta la ÚLTIMA extensión: «informe.pdf.url» es un `.url`.
export function isOpenableDocument(path: string): boolean {
  const extension = extname(withoutTrailingDotsAndSpaces(path)).slice(1).toLowerCase();
  return OPENABLE_DOCUMENT_EXTENSIONS.has(extension);
}
