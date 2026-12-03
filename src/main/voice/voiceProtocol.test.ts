import { describe, expect, it } from 'vitest';
import { MAX_KEYTERMS_CHARS, parseVoiceMessage, sanitizeKeyterms, voiceHeaders, voiceStreamUrl } from './voiceProtocol';

describe('sanitizeKeyterms', () => {
  it('sanitizeKeyterms_comasYNoAscii_comoElCli', () => {
    expect(sanitizeKeyterms(['Ma,ge', 'Añadir'])).toBe('Ma ge,Aadir');
  });

  it('sanitizeKeyterms_masDe1024_corta', () => {
    expect(sanitizeKeyterms(['a'.repeat(2000)])).toHaveLength(MAX_KEYTERMS_CHARS);
  });

  it('sanitizeKeyterms_vacio_cadenaVacia', () => {
    expect(sanitizeKeyterms([])).toBe('');
    expect(sanitizeKeyterms(['', '   ', 'ñ'])).toBe('');
  });

  it('sanitizeKeyterms_espaciosYDuplicados_losColapsaYQuita', () => {
    expect(sanitizeKeyterms(['  mi   proyecto ', 'mi proyecto', 'Mage'])).toBe('mi proyecto,Mage');
  });
});

describe('voiceStreamUrl', () => {
  it('voiceStreamUrl_ordenDelCli_conForwardInterims', () => {
    expect(voiceStreamUrl('wss://api.anthropic.com', 'es')).toBe(
      'wss://api.anthropic.com/api/ws/speech_to_text/voice_stream?encoding=linear16&sample_rate=16000&channels=1&endpointing_ms=300&utterance_end_ms=1000&language=es&use_conversation_engine=true&forward_interims=typed',
    );
  });

  it('voiceStreamUrl_baseDePruebaConPuerto_laRespeta', () => {
    expect(voiceStreamUrl('ws://127.0.0.1:4321', 'en')).toMatch(/^ws:\/\/127\.0\.0\.1:4321\/api\/ws\/speech_to_text\/voice_stream\?.*&language=en&/);
  });

  it('voiceStreamUrl_baseNoWebSocket_lanzaConElValor', () => {
    expect(() => voiceStreamUrl('https://api.anthropic.com', 'es')).toThrow('https://api.anthropic.com');
  });

  it('voiceStreamUrl_idiomaVacio_lanzaConElValor', () => {
    expect(() => voiceStreamUrl('wss://api.anthropic.com', '')).toThrow('""');
  });
});

describe('voiceHeaders', () => {
  it('voiceHeaders_sinXAppNiPlatform_conUaDelCli', () => {
    const headers = voiceHeaders({ token: 't0k3n', cliVersion: '2.1.333', keyterms: '' });
    expect(headers).toEqual({ Authorization: 'Bearer t0k3n', 'User-Agent': 'claude-code/2.1.333' });
    expect(Object.keys(headers).map((name) => name.toLowerCase())).not.toContain('x-app');
    expect(Object.keys(headers).map((name) => name.toLowerCase())).not.toContain('anthropic-client-platform');
  });

  it('voiceHeaders_conKeyterms_losAnade', () => {
    expect(voiceHeaders({ token: 't', cliVersion: '1.0.0', keyterms: 'Mage' })['x-config-keyterms']).toBe('Mage');
  });

  it('voiceHeaders_tokenVacio_lanzaSinElToken', () => {
    expect(() => voiceHeaders({ token: '', cliVersion: '1.0.0', keyterms: '' })).toThrow(/token/);
  });

  it.each(['tok-FAKE\nX', 'tok-FAKE\rX', 'tok-FAKE\0X', 'tok-FAKE X', 'tok-FAKE\x7fX', 'tok-FAKEñ'])(
    'voiceHeaders_tokenConCaracterNoVisible_lanzaSinElValor (%j)',
    (token) => {
      const error = (() => {
        try {
          return voiceHeaders({ token, cliVersion: '1.0.0', keyterms: '' });
        } catch (caught) {
          return caught;
        }
      })();

      expect(error).toBeInstanceOf(Error);
      expect((error as Error).message).toMatch(/token/);
      expect((error as Error).message).not.toContain('tok-FAKE');
    },
  );
});

describe('parseVoiceMessage', () => {
  it('parseVoiceMessage_tipoDesconocido_noLanza', () => {
    expect(parseVoiceMessage('{"type":"Algo","x":1}')).toEqual({ type: 'unknown', rawType: 'Algo' });
  });

  it('parseVoiceMessage_noEsJson_esDesconocido', () => {
    expect(parseVoiceMessage('no soy json')).toEqual({ type: 'unknown', rawType: '(no-json)' });
  });

  it('parseVoiceMessage_textYInterim_traenElTexto', () => {
    expect(parseVoiceMessage('{"type":"TranscriptText","data":"Hola"}')).toEqual({ type: 'TranscriptText', data: 'Hola' });
    expect(parseVoiceMessage('{"type":"TranscriptInterim","data":"Ho"}')).toEqual({ type: 'TranscriptInterim', data: 'Ho' });
  });

  it('parseVoiceMessage_textSinData_dataVacia', () => {
    expect(parseVoiceMessage('{"type":"TranscriptText"}')).toEqual({ type: 'TranscriptText', data: '' });
  });

  it('parseVoiceMessage_endpoint_sinCampos', () => {
    expect(parseVoiceMessage('{"type":"TranscriptEndpoint"}')).toEqual({ type: 'TranscriptEndpoint' });
  });

  it('parseVoiceMessage_error_codigoNumericoOTexto', () => {
    expect(parseVoiceMessage('{"type":"TranscriptError","description":"mal","error_code":429}')).toEqual({ type: 'TranscriptError', description: 'mal', errorCode: '429' });
    expect(parseVoiceMessage('{"type":"TranscriptError"}')).toEqual({ type: 'TranscriptError' });
  });

  it('parseVoiceMessage_jsonSinTipo_esDesconocido', () => {
    expect(parseVoiceMessage('[1,2]')).toEqual({ type: 'unknown', rawType: '(sin-tipo)' });
  });
});
