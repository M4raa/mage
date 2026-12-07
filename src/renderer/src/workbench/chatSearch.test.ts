import { describe, expect, it } from 'vitest';
import { chatRowSearchText, findMatches, foldedRowSearchText, foldSearchText, nextMatchIndex, searchTexts, wholeConversationLoaded } from './chatSearch';
import type { ChatRow } from './chatVisibility';

describe('wholeConversationLoaded', () => {
  const leida = { isFinal: true, tailOnly: false, reading: true, rows: 10 };

  it('wholeConversationLoaded_lecturaTerminada_si', () => {
    expect(wholeConversationLoaded(leida)).toBe(true);
  });

  it('wholeConversationLoaded_soloLaColaDeUnaConversacionGrande_no', () => {
    expect(wholeConversationLoaded({ ...leida, isFinal: false, tailOnly: true })).toBe(false);
  });

  it('wholeConversationLoaded_lecturaEnCurso_no', () => {
    expect(wholeConversationLoaded({ ...leida, isFinal: false, rows: 0 })).toBe(false);
  });

  it('wholeConversationLoaded_sinLecturaYConFilas_si', () => {
    // Una pestaña viva de Codex o agy no relee su historial: lo que pinta es lo que hay.
    expect(wholeConversationLoaded({ isFinal: false, tailOnly: false, reading: false, rows: 3 })).toBe(true);
  });

  it('wholeConversationLoaded_sinLecturaNiFilas_no', () => {
    // Una pestaña recién creada antes de abrir su lectura.
    expect(wholeConversationLoaded({ isFinal: false, tailOnly: false, reading: false, rows: 0 })).toBe(false);
  });
});

describe('chatSearch', () => {
  it('findMatches_sinMayusculasNiTildes_encuentraConLasPosicionesOriginales', () => {
    const text = 'Canción, CANCION y cancion';

    expect(findMatches(text, 'cancion')).toEqual([{ start: 0, end: 7 }, { start: 9, end: 16 }, { start: 19, end: 26 }]);
  });

  it('findMatches_consultaConTilde_encuentraElTextoSinTilde', () => {
    expect(findMatches('LA CANCION', 'canción')).toEqual([{ start: 3, end: 10 }]);
  });

  it('findMatches_tildeDescompuesta_laCoincidenciaIncluyeLaMarca', () => {
    const text = 'camión';

    expect(findMatches(text, 'camion')).toEqual([{ start: 0, end: text.length }]);
  });

  it('findMatches_consultaVaciaOSoloEspacios_ninguna', () => {
    expect(findMatches('hola', '')).toEqual([]);
    expect(findMatches('ho la', '  ')).toEqual([]);
  });

  it('findMatches_repeticiones_noSeSolapan', () => {
    expect(findMatches('aaaa', 'aa')).toEqual([{ start: 0, end: 2 }, { start: 2, end: 4 }]);
  });

  it('findMatches_espaciosDentroDeLaConsulta_cuentan', () => {
    expect(findMatches('de la casa, dela', 'de la')).toEqual([{ start: 0, end: 5 }]);
  });

  it('searchTexts_variasFilas_enOrdenDeFilaYDeOcurrencia', () => {
    expect(searchTexts(['uno dos uno', 'nada', 'ÚNO'].map(foldSearchText), 'Uno')).toEqual([
      { item: 0, occurrence: 0 },
      { item: 0, occurrence: 1 },
      { item: 2, occurrence: 0 },
    ]);
    expect(searchTexts(['uno'], '')).toEqual([]);
  });

  it('nextMatchIndex_avanzaYRetrocedeDandoLaVuelta', () => {
    expect(nextMatchIndex(0, 3, 1)).toBe(1);
    expect(nextMatchIndex(2, 3, 1)).toBe(0);
    expect(nextMatchIndex(0, 3, -1)).toBe(2);
    expect(nextMatchIndex(-1, 3, 1)).toBe(0);
    expect(nextMatchIndex(-1, 3, -1)).toBe(2);
    expect(nextMatchIndex(0, 0, 1)).toBe(-1);
  });

  it('chatRowSearchText_bloquesConTexto_suTextoYLineasPlegadas_vacio', () => {
    const user: ChatRow = { kind: 'block', block: { kind: 'user', id: 'u', text: 'pregunta', time: '12:00', attachments: [], nativeId: null } };
    const agent: ChatRow = { kind: 'block', block: { kind: 'agent', id: 'a', runs: [{ text: 'res' }, { text: 'puesta' }], streaming: false } as never };
    const error: ChatRow = { kind: 'block', block: { kind: 'error', id: 'e', message: 'falló' } };
    const thinking: ChatRow = { kind: 'thinking', id: 't', turnIndex: 1, blocks: [] };

    expect([user, agent, error, thinking].map(chatRowSearchText)).toEqual(['pregunta', 'respuesta', 'falló', '']);
    expect(foldedRowSearchText(error)).toBe('fallo');
  });

  it('foldedRowSearchText_mismoBloque_loPliegaUnaVez', () => {
    const block = { kind: 'user' as const, id: 'u', text: 'Canción', time: '12:00', attachments: [], nativeId: null };

    const first = foldedRowSearchText({ kind: 'block', block });
    const again = foldedRowSearchText({ kind: 'block', block: { ...block, text: 'otra' } });

    expect([first, foldedRowSearchText({ kind: 'block', block })]).toEqual(['cancion', 'cancion']);
    expect(again).toBe('otra');
  });
});
