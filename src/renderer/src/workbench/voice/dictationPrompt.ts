import { insertAtCursor } from '../fileAttach';
import type { TextState } from '../promptEditing';

// Dónde cae lo dictado: en el cursor del editor si el usuario sigue en la pestaña de origen; si no, al final de su borrador.
export interface DictationPlacement {
  readonly draftText: string;
  readonly editor: TextState | null;
  readonly atCursor: boolean;
}

// El editor solo vale si el texto cae en el cursor: fuera de la pestaña de origen su cursor es de otra conversación.
export function insertDictation(placement: DictationPlacement, text: string): TextState {
  const { draftText, editor, atCursor } = placement;
  const end = draftText.length;
  const target = atCursor && editor !== null ? editor : { value: draftText, selectionStart: end, selectionEnd: end };
  return insertAtCursor(target, text);
}
