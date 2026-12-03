import { describe, expect, it } from 'vitest';
import { insertDictation } from './dictationPrompt';

describe('insertDictation', () => {
  it('insertDictation_enElCursorConEditor_insertaSeparadoDeLoAnterior', () => {
    const editor = { value: 'Antes', selectionStart: 5, selectionEnd: 5 };

    const result = insertDictation({ draftText: 'Antes', editor, atCursor: true }, 'Hola');

    expect(result).toEqual({ value: 'Antes Hola', selectionStart: 10, selectionEnd: 10 });
  });

  it('insertDictation_enElCursorTrasUnEspacio_noDuplicaElEspacio', () => {
    const editor = { value: 'Antes ', selectionStart: 6, selectionEnd: 6 };

    const result = insertDictation({ draftText: 'Antes ', editor, atCursor: true }, 'Hola');

    expect(result.value).toBe('Antes Hola');
  });

  it('insertDictation_cursorEnMedio_conservaLoQueHayDetras', () => {
    const editor = { value: 'ab cd', selectionStart: 2, selectionEnd: 2 };

    const result = insertDictation({ draftText: 'ab cd', editor, atCursor: true }, 'X');

    expect(result).toEqual({ value: 'ab X cd', selectionStart: 4, selectionEnd: 4 });
  });

  it('insertDictation_enElCursorSinEditor_alFinalDelBorrador', () => {
    const result = insertDictation({ draftText: 'Antes', editor: null, atCursor: true }, 'Hola');

    expect(result.value).toBe('Antes Hola');
  });

  it('insertDictation_fueraDeLaPestanaDeOrigen_alFinalDelBorradorAunqueHayaEditor', () => {
    const editorOfAnotherTab = { value: 'otra pestaña', selectionStart: 0, selectionEnd: 0 };

    const result = insertDictation({ draftText: 'Antes', editor: editorOfAnotherTab, atCursor: false }, 'Hola');

    expect(result).toEqual({ value: 'Antes Hola', selectionStart: 10, selectionEnd: 10 });
  });

  it('insertDictation_borradorVacio_soloLoDictado', () => {
    const result = insertDictation({ draftText: '', editor: null, atCursor: false }, 'Hola');

    expect(result).toEqual({ value: 'Hola', selectionStart: 4, selectionEnd: 4 });
  });
});
