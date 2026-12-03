import { viewerKindOf } from './filesPanelView';
import { citedMediaPaths } from './planReferences';

// Modelo de vista de las miniaturas del chat: qué imágenes y PDF cita un mensaje del agente. Sin React ni disco; que el
// fichero exista lo confirma main al emitir su URL.

export interface MediaRef {
  readonly path: string;
  readonly kind: 'image' | 'pdf';
}

// Más de ocho tiles bajo un mismo mensaje son ruido: el resto sigue en la lista de Ficheros.
export const MAX_MEDIA_PER_MESSAGE = 8;

// Imágenes y PDF citados en el texto, resueltos dentro de `cwd` (absolutas con `/`), sin duplicados y con tope.
export function mediaRefsOf(text: string, cwd: string): readonly MediaRef[] {
  return citedMediaPaths(text, cwd)
    .slice(0, MAX_MEDIA_PER_MESSAGE)
    .map((path): MediaRef => ({ path, kind: viewerKindOf(path) === 'pdf' ? 'pdf' : 'image' }));
}
