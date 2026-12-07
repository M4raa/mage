import { describe, expect, it } from 'vitest';
import type { VoiceMessage } from './voiceProtocol';
import { emptyTranscript, finalTextOf, mergeTranscript, textOf, type TranscriptState } from './voiceTranscript';

const text = (data: string): VoiceMessage => ({ type: 'TranscriptText', data });
const interim = (data: string): VoiceMessage => ({ type: 'TranscriptInterim', data });
const endpoint: VoiceMessage = { type: 'TranscriptEndpoint' };
const fold = (messages: readonly VoiceMessage[]): TranscriptState => messages.reduce(mergeTranscript, emptyTranscript());

describe('mergeTranscript', () => {
  it('mergeTranscript_interimLuegoText_sustituye', () => {
    const state = fold([interim('Hola Ma'), text('Hola Mage')]);
    expect(state.interim).toBe('');
    expect(textOf(state)).toBe('Hola Mage');
  });

  it('mergeTranscript_textAcumulado_noDuplica', () => {
    expect(textOf(fold([text('Hola'), text('Hola Mage,'), text('Hola Mage, qué tal')]))).toBe('Hola Mage, qué tal');
  });

  it('mergeTranscript_dosFrasesConEndpoint_seJuntan', () => {
    expect(textOf(fold([text('Hola Mage.'), endpoint, text('Qué tal.'), endpoint]))).toBe('Hola Mage. Qué tal.');
  });

  it('mergeTranscript_textAcumuladoTrasEndpoint_noDuplicaLoConfirmado', () => {
    expect(textOf(fold([text('Hola.'), endpoint, text('Hola. Qué tal.')]))).toBe('Hola. Qué tal.');
  });

  it('mergeTranscript_endpointSinTexto_noAnadeVacios', () => {
    const state = fold([endpoint, endpoint]);
    expect(state.committed).toEqual([]);
    expect(textOf(state)).toBe('');
  });

  it('mergeTranscript_errorYDesconocido_noCambianNada', () => {
    const before = fold([text('Hola')]);
    expect(mergeTranscript(before, { type: 'TranscriptError' })).toEqual(before);
    expect(mergeTranscript(before, { type: 'unknown', rawType: 'x' })).toEqual(before);
  });

  it('mergeTranscript_noMutaElEstadoDeEntrada', () => {
    const before = fold([text('Hola'), endpoint]);
    const snapshot = structuredClone(before);
    mergeTranscript(before, text('Otra'));
    expect(before).toEqual(snapshot);
  });
});

describe('finalTextOf', () => {
  it('finalTextOf_paraSinTextFinal_usaInterim', () => {
    expect(finalTextOf(fold([text('Hola.'), endpoint, interim('qué ta')]))).toBe('Hola. qué ta');
  });

  it('finalTextOf_sinNada_cadenaVacia', () => {
    expect(finalTextOf(emptyTranscript())).toBe('');
  });
});
