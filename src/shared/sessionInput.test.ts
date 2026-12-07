import { describe, expect, it } from 'vitest';
import {
  ANSWER_PERMISSION_SCHEMA,
  MAX_ID_CHARS,
  PERMISSION_DECISION_SCHEMA,
  parseSessionInput,
  isUuid,
  RENDERER_SEND_MESSAGE_SCHEMA,
  SEND_MESSAGE_SCHEMA,
  SET_MODEL_SCHEMA,
  UPDATE_QUEUED_SCHEMA,
  SESSION_ID_SCHEMA,
} from './sessionInput';

describe('SET_MODEL_SCHEMA', () => {
  it.each(['kev', 'jev'])('parse_modeloDeDecisiones_%s_seAcepta', (model) => {
    expect(SET_MODEL_SCHEMA.parse({ sessionId: 's1', model })).toEqual({ sessionId: 's1', model });
  });

  it.each(['', 'kev\njev', 'kev\u0000'])('parse_idSinSentido_%j_seRechaza', (model) => {
    expect(SET_MODEL_SCHEMA.safeParse({ sessionId: 's1', model }).success).toBe(false);
  });
});

describe('PERMISSION_DECISION_SCHEMA', () => {
  it('parse_allowConUpdatedInput_loConserva', () => {
    expect(PERMISSION_DECISION_SCHEMA.parse({ behavior: 'allow', updatedInput: { command: 'ls' } })).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } });
  });

  it('parse_denyConMensaje_valido', () => {
    expect(PERMISSION_DECISION_SCHEMA.parse({ behavior: 'deny', message: 'no' })).toEqual({ behavior: 'deny', message: 'no' });
  });

  it.each([
    ['behaviorDesconocido', { behavior: 'maybe' }],
    ['denySinMensaje', { behavior: 'deny' }],
    ['allowConCampoDeMas', { behavior: 'allow', extra: 1 }],
    ['updatedInputQueNoEsObjeto', { behavior: 'allow', updatedInput: 'rm -rf' }],
    ['updatedInputArray', { behavior: 'allow', updatedInput: ['x'] }],
    ['null', null],
  ])('parse_%s_rechaza', (_name, value) => {
    expect(PERMISSION_DECISION_SCHEMA.safeParse(value).success).toBe(false);
  });
});

describe('SEND_MESSAGE_SCHEMA', () => {
  it('parse_mensajeMinimo_valido', () => {
    expect(SEND_MESSAGE_SCHEMA.parse({ sessionId: 's1', text: 'hola' })).toEqual({ sessionId: 's1', text: 'hola' });
  });

  it('parse_textoVacio_valido', () => {
    expect(SEND_MESSAGE_SCHEMA.safeParse({ sessionId: 's1', text: '', attachments: [{ mediaType: 'image/png', data: 'AAAA' }] }).success).toBe(true);
  });

  it.each([
    ['sinSessionId', { text: 'x' }],
    ['sessionIdVacio', { sessionId: '', text: 'x' }],
    ['sessionIdDemasiadoLargo', { sessionId: 'a'.repeat(MAX_ID_CHARS + 1), text: 'x' }],
    ['textoNoCadena', { sessionId: 's', text: 5 }],
    ['adjuntoConTipoRaro', { sessionId: 's', text: 'x', attachments: [{ mediaType: 'image/svg+xml', data: 'x' }] }],
    ['campoDeMas', { sessionId: 's', text: 'x', cwd: '/' }],
  ])('parse_%s_rechaza', (_name, value) => {
    expect(SEND_MESSAGE_SCHEMA.safeParse(value).success).toBe(false);
  });
});

describe('parseSessionInput', () => {
  it('parseSessionInput_valido_devuelveElDato', () => {
    expect(parseSessionInput(SESSION_ID_SCHEMA, 'abc', 'session:stop')).toBe('abc');
  });

  it('parseSessionInput_invalido_lanzaConElCanalYElCampoSinElValor', () => {
    const attempt = () => parseSessionInput(ANSWER_PERMISSION_SCHEMA, { sessionId: 's', requestId: 'r', decision: { behavior: 'deny', message: 7, secreto: 'X-SECRETO' } }, 'session:answerPermission');

    expect(attempt).toThrow(/session:answerPermission/);
    expect(attempt).toThrow(/decision/);
    expect(attempt).not.toThrow(/X-SECRETO/);
  });
});

const UUID = '11111111-1111-4111-8111-111111111111';

describe('isUuid', () => {
  it('isUuid_uuidV4_true', () => {
    expect(isUuid(UUID)).toBe(true);
    expect(isUuid(UUID.toUpperCase())).toBe(true);
  });

  it('isUuid_noUuid_false', () => {
    expect(isUuid('')).toBe(false);
    expect(isUuid('abc')).toBe(false);
    expect(isUuid(UUID.replace('-', ''))).toBe(false);
    expect(isUuid(`${UUID}0`)).toBe(false);
  });
});

describe('RENDERER_SEND_MESSAGE_SCHEMA', () => {
  it('rendererSendMessage_modoSteer_loAcepta', () => {
    const parsed = parseSessionInput(RENDERER_SEND_MESSAGE_SCHEMA, { sessionId: 's', text: 'x', mode: 'steer' }, 'canal');

    expect(parsed.mode).toBe('steer');
  });

  it('rendererSendMessage_modoDesconocido_lanzaNombrandoMode', () => {
    expect(() => parseSessionInput(RENDERER_SEND_MESSAGE_SCHEMA, { sessionId: 's', text: 'x', mode: 'ahora' }, 'canal')).toThrow(/mode/);
  });

  it('rendererSendMessage_campoDesconocido_lanza', () => {
    expect(() => parseSessionInput(RENDERER_SEND_MESSAGE_SCHEMA, { sessionId: 's', text: 'x', x: 1 }, 'canal')).toThrow();
  });

  it('sendMessage_esquemaDelHost_noAceptaMode', () => {
    expect(() => parseSessionInput(SEND_MESSAGE_SCHEMA, { sessionId: 's', text: 'x', mode: 'steer' }, 'canal')).toThrow();
  });

  it('sendMessageSchemaHost_documents_rechazado', () => {
    const withDocuments = { sessionId: 's', text: 'x', documents: [{ path: '/etc/passwd', name: 'passwd' }] };

    expect(() => parseSessionInput(SEND_MESSAGE_SCHEMA, withDocuments, 'canal')).toThrow(/documents/);
  });

  it('rendererSendMessage_documents_loAcepta', () => {
    const documents = [{ path: '/docs/informe.pdf', name: 'informe.pdf' }];

    expect(parseSessionInput(RENDERER_SEND_MESSAGE_SCHEMA, { sessionId: 's', text: 'x', documents }, 'canal').documents).toEqual(documents);
  });

  it.each([
    ['rutaVacia', { path: '', name: 'a.pdf' }],
    ['nombreVacio', { path: '/docs/a.pdf', name: '' }],
    ['rutaDeMasDe4096', { path: `/${'a'.repeat(4096)}`, name: 'a.pdf' }],
    ['campoDeMas', { path: '/docs/a.pdf', name: 'a.pdf', kind: 'pdf' }],
  ])('rendererSendMessage_documento_%s_lanza', (_name, document) => {
    expect(() => parseSessionInput(RENDERER_SEND_MESSAGE_SCHEMA, { sessionId: 's', text: 'x', documents: [document] }, 'canal')).toThrow(/documents/);
  });

  it('rendererSendMessage_veintiunDocumentos_lanza', () => {
    const documents = Array.from({ length: 21 }, (_unused, index) => ({ path: `/docs/${index}.pdf`, name: `${index}.pdf` }));

    expect(() => parseSessionInput(RENDERER_SEND_MESSAGE_SCHEMA, { sessionId: 's', text: 'x', documents }, 'canal')).toThrow(/documents/);
  });
});

describe('UPDATE_QUEUED_SCHEMA', () => {
  it('updateQueued_sinTexto_lanza', () => {
    expect(() => parseSessionInput(UPDATE_QUEUED_SCHEMA, { sessionId: 's', messageId: 'm' }, 'canal')).toThrow();
  });

  it('updateQueued_completo_loAcepta', () => {
    expect(parseSessionInput(UPDATE_QUEUED_SCHEMA, { sessionId: 's', messageId: 'm', text: 'nuevo' }, 'canal').text).toBe('nuevo');
  });
});

describe('adjuntos', () => {
  const base = { sessionId: 's', text: 't' };

  it('SEND_MESSAGE_SCHEMA_adjuntoPdf_loAcepta', () => {
    const parsed = parseSessionInput(SEND_MESSAGE_SCHEMA, { ...base, attachments: [{ mediaType: 'application/pdf', data: 'JVBERg==' }] }, 'session:sendMessage');

    expect(parsed.attachments?.[0]?.mediaType).toBe('application/pdf');
  });

  it('RENDERER_SEND_MESSAGE_SCHEMA_adjuntoPdf_loAcepta', () => {
    const parsed = parseSessionInput(
      RENDERER_SEND_MESSAGE_SCHEMA,
      { ...base, mode: 'queue', attachments: [{ mediaType: 'application/pdf', data: 'JVBERg==' }] },
      'session:sendMessage',
    );

    expect(parsed.attachments?.[0]?.mediaType).toBe('application/pdf');
  });

  it('SEND_MESSAGE_SCHEMA_adjuntoZip_lanzaConElCampo', () => {
    const call = () => parseSessionInput(SEND_MESSAGE_SCHEMA, { ...base, attachments: [{ mediaType: 'application/zip', data: 'x' }] }, 'session:sendMessage');

    expect(call).toThrow(/attachments\.0\.mediaType/);
  });
});
