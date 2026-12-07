import { describe, expect, it } from 'vitest';
import {
  CONNECT_TIMEOUT_MS,
  MAX_DICTATION_MS,
  MAX_PENDING_AUDIO_BYTES,
  STOP_TIMEOUT_MS,
  VoiceSession,
  type VoiceSessionEvent,
} from './voiceSession';
import { CLOSE_STREAM_MESSAGE, KEEPALIVE_MESSAGE, KEEPALIVE_MS } from './voiceProtocol';
import { FakeSocket, FakeTimers } from './voiceTestKit';

const pcm =(bytes: number): Uint8Array => new Uint8Array(bytes);

function setup(): { session: VoiceSession; timers: FakeTimers; events: VoiceSessionEvent[]; socket: () => FakeSocket; logs: string[] } {
  const timers = new FakeTimers();
  const events: VoiceSessionEvent[] = [];
  const logs: string[] = [];
  let created: FakeSocket | null = null;
  const session = new VoiceSession(
    {
      createSocket: (url, headers, listeners) => (created = new FakeSocket(url, headers, listeners)),
      timers,
      emit: (event) => events.push(event),
      log: (_level, message) => logs.push(message),
    },
    { url: 'wss://voz.test/stream', headers: { Authorization: 'Bearer x' } },
  );
  return {
    session,
    timers,
    events,
    logs,
    socket: () => {
      if (created === null) throw new Error('el socket aún no se ha creado');
      return created;
    },
  };
}

function opened(): ReturnType<typeof setup> {
  const ctx = setup();
  ctx.session.start();
  ctx.socket().listeners.onOpen();
  return ctx;
}

const message = (ctx: ReturnType<typeof setup>, body: object): void => ctx.socket().listeners.onMessage(JSON.stringify(body));

describe('VoiceSession', () => {
  it('voiceSession_start_abreConLaUrlYLasCabeceras', () => {
    const ctx = setup();
    ctx.session.start();
    expect(ctx.socket().url).toBe('wss://voz.test/stream');
    expect(ctx.socket().headers).toEqual({ Authorization: 'Bearer x' });
    expect(ctx.session.state).toBe('connecting');
  });

  it('voiceSession_trozosAntesDeAbrir_seEnvianAlAbrir', () => {
    const ctx = setup();
    ctx.session.start();
    const a = pcm(3200);
    const b = pcm(1600);
    ctx.session.sendAudio(a);
    ctx.session.sendAudio(b);
    expect(ctx.socket().sent).toEqual([]);
    ctx.socket().listeners.onOpen();
    expect(ctx.socket().sent).toEqual([KEEPALIVE_MESSAGE, a, b]);
    expect(ctx.session.state).toBe('open');
  });

  it('voiceSession_bufferLleno_errorConnectTimeout', () => {
    const ctx = setup();
    ctx.session.start();
    const chunk = 32_000;
    for (let sent = 0; sent <= MAX_PENDING_AUDIO_BYTES; sent += chunk) ctx.session.sendAudio(pcm(chunk));
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.connectTimeout', params: {}, beforeOpen: true }]);
    expect(ctx.socket().closedWith).toEqual([1000]);
    expect(ctx.session.state).toBe('failed');
  });

  it('voiceSession_sinAbrirEnElPlazo_errorConnectTimeout', () => {
    const ctx = setup();
    ctx.session.start();
    ctx.timers.advance(CONNECT_TIMEOUT_MS - 1);
    expect(ctx.events).toEqual([]);
    ctx.timers.advance(1);
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.connectTimeout', params: {}, beforeOpen: true }]);
    expect(ctx.socket().closedWith).toEqual([1000]);
  });

  it('voiceSession_cierreAntesDeAbrir_droppedAntesDeAbrir', () => {
    const ctx = setup();
    ctx.session.start();
    ctx.socket().listeners.onClose(1006);
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.dropped', params: { code: 1006 }, beforeOpen: true }]);
    ctx.timers.advance(CONNECT_TIMEOUT_MS * 2);
    expect(ctx.events).toHaveLength(1);
  });

  it('voiceSession_keepAliveCada8s', () => {
    const ctx = opened();
    expect(ctx.socket().texts).toEqual([KEEPALIVE_MESSAGE]);
    ctx.timers.advance(KEEPALIVE_MS - 1);
    expect(ctx.socket().texts).toHaveLength(1);
    ctx.timers.advance(1);
    expect(ctx.socket().texts).toHaveLength(2);
    ctx.timers.advance(KEEPALIVE_MS);
    expect(ctx.socket().texts).toHaveLength(3);
  });

  it('voiceSession_audioConElSocketAbierto_seEnviaEnElActo', () => {
    const ctx = opened();
    const chunk = pcm(3200);
    ctx.session.sendAudio(chunk);
    expect(ctx.socket().sent.at(-1)).toBe(chunk);
  });

  it('voiceSession_audioImparOVacio_lanzaConLaLongitud', () => {
    const ctx = opened();
    expect(() => ctx.session.sendAudio(pcm(3))).toThrow('3');
    expect(() => ctx.session.sendAudio(pcm(0))).toThrow('0');
  });

  it('voiceSession_transcriptInterimYText_emiteElTextoAcumulado', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptInterim', data: 'Hola Ma' });
    message(ctx, { type: 'TranscriptText', data: 'Hola Mage' });
    expect(ctx.events).toEqual([
      { kind: 'transcript', text: '', interim: 'Hola Ma' },
      { kind: 'transcript', text: 'Hola Mage', interim: '' },
    ]);
  });

  it('voiceSession_endpointAntesDelStop_noTermina', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'Hola.' });
    message(ctx, { type: 'TranscriptEndpoint' });
    expect(ctx.events.some((e) => e.kind === 'done')).toBe(false);
    expect(ctx.session.state).toBe('open');
  });

  it('voiceSession_stop_mandaCloseStreamYEmiteDoneTrasEndpoint', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptInterim', data: 'Hola' });
    ctx.session.stop();
    expect(ctx.socket().texts.at(-1)).toBe(CLOSE_STREAM_MESSAGE);
    expect(ctx.events.some((e) => e.kind === 'done')).toBe(false);
    message(ctx, { type: 'TranscriptText', data: 'Hola Mage' });
    message(ctx, { type: 'TranscriptEndpoint' });
    expect(ctx.events.at(-1)).toEqual({ kind: 'done', text: 'Hola Mage' });
    expect(ctx.socket().closedWith).toEqual([1000]);
    expect(ctx.session.state).toBe('closed');
  });

  it('voiceSession_stopSinRespuestaConTexto_doneA8sConAvisoDeIncompleto', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptInterim', data: 'Hola pendiente' });
    ctx.session.stop();
    ctx.timers.advance(STOP_TIMEOUT_MS - 1);
    expect(ctx.events.some((e) => e.kind === 'done')).toBe(false);
    ctx.timers.advance(1);
    expect(ctx.events.at(-1)).toEqual({ kind: 'done', text: 'Hola pendiente', warning: 'voice.warnings.incomplete' });
    expect(ctx.socket().closedWith).toEqual([1000]);
  });

  it('voiceSession_stopSinRespuestaSinTexto_doneA8sSinAviso', () => {
    const ctx = opened();
    ctx.session.stop();
    ctx.timers.advance(STOP_TIMEOUT_MS);
    expect(ctx.events).toEqual([{ kind: 'done', text: '' }]);
  });

  it('voiceSession_stopAntesDeAbrir_envíaElAudioYLuegoCloseStream', () => {
    const ctx = setup();
    ctx.session.start();
    const chunk = pcm(3200);
    ctx.session.sendAudio(chunk);
    ctx.session.stop();
    expect(ctx.socket().sent).toEqual([]);
    ctx.socket().listeners.onOpen();
    expect(ctx.socket().sent).toEqual([KEEPALIVE_MESSAGE, chunk, CLOSE_STREAM_MESSAGE]);
    expect(ctx.session.state).toBe('stopping');
  });

  it('voiceSession_stopDosVeces_soloMandaUnCloseStream', () => {
    const ctx = opened();
    ctx.session.stop();
    ctx.session.stop();
    expect(ctx.socket().texts.filter((t) => t === CLOSE_STREAM_MESSAGE)).toHaveLength(1);
  });

  it('voiceSession_cancel_noEmiteDone', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'Hola' });
    const before = ctx.events.length;
    ctx.session.cancel();
    expect(ctx.socket().closedWith).toEqual([1000]);
    ctx.socket().listeners.onClose(1000);
    message(ctx, { type: 'TranscriptEndpoint' });
    ctx.timers.advance(MAX_DICTATION_MS);
    expect(ctx.events).toHaveLength(before);
    expect(ctx.session.state).toBe('closed');
  });

  it('voiceSession_cancelSinStart_noHaceNada', () => {
    const ctx = setup();
    expect(() => ctx.session.cancel()).not.toThrow();
    expect(ctx.session.state).toBe('idle');
  });

  it('voiceSession_cierre1011_errorDropped', () => {
    const ctx = opened();
    ctx.socket().listeners.onClose(1011);
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.dropped', params: { code: 1011 }, beforeOpen: false }]);
    expect(ctx.session.state).toBe('failed');
  });

  it('voiceSession_cierreNormalAbiertaConTexto_doneConAvisoDeIncompleto', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'Hola' });
    ctx.socket().listeners.onClose(1005);
    expect(ctx.events).toEqual([
      { kind: 'transcript', text: 'Hola', interim: '' },
      { kind: 'done', text: 'Hola', warning: 'voice.warnings.incomplete' },
    ]);
    expect(ctx.session.state).toBe('closed');
  });

  it('voiceSession_cierreNormalAbiertaSinTexto_errorDropped', () => {
    const ctx = opened();
    ctx.socket().listeners.onClose(1000);
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.dropped', params: { code: 1000 }, beforeOpen: false }]);
    expect(ctx.session.state).toBe('failed');
  });

  it('voiceSession_cierre1000TrasStop_emiteDoneSinEsperarElPlazo', () => {
    const ctx = opened();
    ctx.session.stop();
    message(ctx, { type: 'TranscriptText', data: 'Hola' });
    ctx.socket().listeners.onClose(1000);
    expect(ctx.events.at(-1)).toEqual({ kind: 'done', text: 'Hola' });
    ctx.timers.advance(STOP_TIMEOUT_MS);
    expect(ctx.events.filter((e) => e.kind === 'done')).toHaveLength(1);
  });

  it('voiceSession_cierreAnormalTrasStop_conTexto_entregaDoneConAvisoDeIncompleto', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'Hola' });
    message(ctx, { type: 'TranscriptEndpoint' });
    ctx.session.stop();
    message(ctx, { type: 'TranscriptInterim', data: 'qué tal' });
    ctx.socket().listeners.onClose(1011);
    expect(ctx.events.at(-1)).toEqual({ kind: 'done', text: 'Hola qué tal', warning: 'voice.warnings.incomplete' });
    expect(ctx.events.filter((e) => e.kind === 'error')).toEqual([]);
    expect(ctx.session.state).toBe('closed');
    ctx.timers.advance(STOP_TIMEOUT_MS);
    expect(ctx.events.filter((e) => e.kind === 'done')).toHaveLength(1);
  });

  it('voiceSession_cierreAnormalTrasStop_sinTexto_errorDroppedComoAntes', () => {
    const ctx = opened();
    ctx.session.stop();
    ctx.socket().listeners.onClose(1011);
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.dropped', params: { code: 1011 }, beforeOpen: false }]);
    expect(ctx.session.state).toBe('failed');
  });

  it('voiceSession_cierreNormalTrasStop_conTexto_noLlevaAviso', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'Hola' });
    ctx.session.stop();
    ctx.socket().listeners.onClose(1005);
    expect(ctx.events.at(-1)).toEqual({ kind: 'done', text: 'Hola' });
  });

  it('voiceSession_transcriptError_errorServer', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptError', description: 'no', error_code: 'rate_limited' });
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.server', params: { code: 'rate_limited' }, beforeOpen: false }]);
    expect(ctx.socket().closedWith).toEqual([1000]);
    expect(ctx.session.state).toBe('failed');
  });

  it('voiceSession_transcriptErrorTrasStopConTexto_doneConAvisoDeIncompleto', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'frase dicha' });
    ctx.session.stop();
    message(ctx, { type: 'TranscriptError', error_code: 'x' });
    expect(ctx.events.at(-1)).toEqual({ kind: 'done', text: 'frase dicha', warning: 'voice.warnings.incomplete' });
    expect(ctx.events.filter((e) => e.kind === 'error')).toEqual([]);
    expect(ctx.session.state).toBe('closed');
  });

  it('voiceSession_transcriptErrorTrasStopSinTexto_errorServer', () => {
    const ctx = opened();
    ctx.session.stop();
    message(ctx, { type: 'TranscriptError', error_code: 'x' });
    expect(ctx.events).toEqual([{ kind: 'error', key: 'voice.errors.server', params: { code: 'x' }, beforeOpen: false }]);
    expect(ctx.session.state).toBe('failed');
  });

  it('voiceSession_transcriptErrorAbiertaConTexto_errorServer', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'frase' });
    message(ctx, { type: 'TranscriptError', error_code: 'x' });
    expect(ctx.events.at(-1)).toEqual({ kind: 'error', key: 'voice.errors.server', params: { code: 'x' }, beforeOpen: false });
  });

  it('voiceSession_10min_paraSola', () => {
    const ctx = opened();
    ctx.timers.advance(MAX_DICTATION_MS - 1);
    expect(ctx.socket().texts).not.toContain(CLOSE_STREAM_MESSAGE);
    ctx.timers.advance(1);
    expect(ctx.socket().texts).toContain(CLOSE_STREAM_MESSAGE);
    expect(ctx.session.state).toBe('stopping');
  });

  it('voiceSession_mensajeDesconocidoOBinario_seLoguea_sinRomper', () => {
    const ctx = opened();
    message(ctx, { type: 'Rara', data: 'texto que no debe ir al log' });
    ctx.socket().listeners.onMessage('{no json');
    expect(ctx.events).toEqual([]);
    expect(ctx.logs.join('|')).not.toContain('texto que no debe ir al log');
  });

  it('voiceSession_logNuncaLlevaElTextoTranscrito', () => {
    const ctx = opened();
    message(ctx, { type: 'TranscriptText', data: 'secreto dictado' });
    ctx.session.stop();
    expect(ctx.logs.join('|')).not.toContain('secreto dictado');
  });

  it('voiceSession_startDosVeces_lanza', () => {
    const ctx = setup();
    ctx.session.start();
    expect(() => ctx.session.start()).toThrow('connecting');
  });
});
