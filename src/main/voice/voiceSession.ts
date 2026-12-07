// Una conversación de dictado con el endpoint de voz: abre el socket, manda el audio (guardando el que llega antes de que
// abra), mantiene viva la conexión, y al parar pide el cierre del flujo y espera la transcripción final. Todas las
// dependencias vienen inyectadas (socket, reloj, salida y log), así que se prueba sin red.
import { CLOSE_STREAM_MESSAGE, KEEPALIVE_MESSAGE, KEEPALIVE_MS, parseVoiceMessage, type VoiceMessage } from './voiceProtocol';
import { emptyTranscript, finalTextOf, mergeTranscript, textOf, type TranscriptState } from './voiceTranscript';

// Audio que se guarda hasta que abre el socket: 10 s de PCM de 16 kHz (32 000 B por segundo).
export const MAX_PENDING_AUDIO_BYTES = 320_000;
export const CONNECT_TIMEOUT_MS = 10_000;
// El servidor cierra a los 5,2–5,4 s del `CloseStream` (medido) pero la transcripción final llega a los ~0,3 s.
export const STOP_TIMEOUT_MS = 8_000;
export const MAX_DICTATION_MS = 600_000;
const NORMAL_CLOSE_CODES: readonly number[] = [1000, 1005];
const CLIENT_CLOSE_CODE = 1000;
const UNKNOWN_CODE = '—';
const INCOMPLETE_WARNING: VoiceWarningKey = 'voice.warnings.incomplete';

export interface VoiceSocketListeners {
  onOpen(): void;
  // Los mensajes binarios no existen en este protocolo: quien adapta el socket los descarta antes de llegar aquí.
  onMessage(raw: string): void;
  onClose(code: number): void;
  onError(description: string): void;
}

export interface VoiceSocket {
  send(data: string | Uint8Array): void;
  close(code: number): void;
}

export type CreateVoiceSocket = (url: string, headers: Record<string, string>, listeners: VoiceSocketListeners) => VoiceSocket;

export interface VoiceTimers {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export type VoiceLog = (level: 'debug' | 'warn', message: string, data?: Record<string, unknown>) => void;

export type VoiceErrorKey = 'voice.errors.connectTimeout' | 'voice.errors.dropped' | 'voice.errors.server';
// Aviso NO fatal que acompaña a un `done`: el texto se entrega, pero puede faltarle el final.
export type VoiceWarningKey = 'voice.warnings.incomplete';

export type VoiceSessionEvent =
  | { readonly kind: 'transcript'; readonly text: string; readonly interim: string }
  | { readonly kind: 'done'; readonly text: string; readonly warning?: VoiceWarningKey }
  // `beforeOpen`: falló antes de abrir; el servicio puede diagnosticar el motivo antes de enseñárselo al usuario.
  | { readonly kind: 'error'; readonly key: VoiceErrorKey; readonly params: Record<string, string | number>; readonly beforeOpen: boolean };

export interface VoiceSessionDeps {
  readonly createSocket: CreateVoiceSocket;
  readonly timers: VoiceTimers;
  readonly emit: (event: VoiceSessionEvent) => void;
  readonly log: VoiceLog;
}

export interface VoiceSessionParams {
  readonly url: string;
  readonly headers: Record<string, string>;
}

export type VoiceSessionState = 'idle' | 'connecting' | 'open' | 'stopping' | 'closed' | 'failed';

export class VoiceSession {
  private current: VoiceSessionState = 'idle';
  private socket: VoiceSocket | null = null;
  private transcript: TranscriptState = emptyTranscript();
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;
  private stopAfterOpen = false;
  private connectTimer: unknown = null;
  private keepAliveTimer: unknown = null;
  private stopTimer: unknown = null;
  private maxTimer: unknown = null;

  constructor(
    private readonly deps: VoiceSessionDeps,
    private readonly params: VoiceSessionParams,
  ) {}

  get state(): VoiceSessionState {
    return this.current;
  }

  start(): void {
    if (this.current !== 'idle') throw new Error(`VoiceSession.start: solo se puede empezar una vez (estado ${this.current})`);
    this.current = 'connecting';
    this.socket = this.deps.createSocket(this.params.url, this.params.headers, {
      onOpen: () => this.handleOpen(),
      onMessage: (raw) => this.handleMessage(raw),
      onClose: (code) => this.handleClose(code),
      onError: (description) => this.deps.log('warn', 'voz: error del socket', { description }),
    });
    this.connectTimer = this.deps.timers.setTimeout(() => this.fail('voice.errors.connectTimeout', {}), CONNECT_TIMEOUT_MS);
    this.maxTimer = this.deps.timers.setTimeout(() => this.stop(), MAX_DICTATION_MS);
  }

  sendAudio(pcm: Uint8Array): void {
    if (pcm.byteLength === 0 || pcm.byteLength % 2 !== 0) {
      throw new Error(`VoiceSession.sendAudio: el audio PCM de 16 bits tiene que traer una longitud par y mayor que 0 (recibido ${pcm.byteLength} bytes)`);
    }
    if (this.current === 'open') this.socket?.send(pcm);
    else if (this.current === 'connecting') this.buffer(pcm);
    // En el resto de estados el audio llega tarde (el usuario ya paró): se descarta sin más.
  }

  stop(): void {
    if (this.current === 'connecting') this.stopAfterOpen = true;
    else if (this.current === 'open') this.beginStopping();
  }

  cancel(): void {
    if (this.current === 'idle' || this.current === 'closed' || this.current === 'failed') return;
    this.shutdown('closed');
  }

  private buffer(pcm: Uint8Array): void {
    this.pending.push(pcm);
    this.pendingBytes += pcm.byteLength;
    if (this.pendingBytes > MAX_PENDING_AUDIO_BYTES) this.fail('voice.errors.connectTimeout', {});
  }

  private handleOpen(): void {
    if (this.current !== 'connecting') return;
    this.current = 'open';
    this.clear(this.connectTimer);
    this.socket?.send(KEEPALIVE_MESSAGE);
    for (const chunk of this.pending) this.socket?.send(chunk);
    this.pending = [];
    this.pendingBytes = 0;
    this.scheduleKeepAlive();
    if (this.stopAfterOpen) this.beginStopping();
  }

  private scheduleKeepAlive(): void {
    this.keepAliveTimer = this.deps.timers.setTimeout(() => {
      this.socket?.send(KEEPALIVE_MESSAGE);
      this.scheduleKeepAlive();
    }, KEEPALIVE_MS);
  }

  private beginStopping(): void {
    this.current = 'stopping';
    this.clear(this.keepAliveTimer);
    this.clear(this.maxTimer);
    this.socket?.send(CLOSE_STREAM_MESSAGE);
    this.stopTimer = this.deps.timers.setTimeout(() => this.finishDone(this.warningIfDictated()), STOP_TIMEOUT_MS);
  }

  // Sin la confirmación del servidor, lo dictado puede estar incompleto: con texto se entrega avisando de ello.
  private warningIfDictated(): VoiceWarningKey | undefined {
    return finalTextOf(this.transcript) === '' ? undefined : INCOMPLETE_WARNING;
  }

  // Lo dictado nunca se tira: con texto se entrega con el aviso; sin texto no hay nada que entregar y es un fallo.
  private finishIncompleteOrFail(key: VoiceErrorKey, params: Record<string, string | number>): void {
    if (this.warningIfDictated() === undefined) return this.fail(key, params);
    this.finishDone(INCOMPLETE_WARNING);
  }

  private handleMessage(raw: string): void {
    if (this.current !== 'open' && this.current !== 'stopping') return;
    const message = parseVoiceMessage(raw);
    if (message.type === 'TranscriptError') return this.onServerError(message.errorCode ?? UNKNOWN_CODE);
    if (message.type === 'unknown') return this.deps.log('debug', 'voz: mensaje desconocido', { type: message.rawType, chars: raw.length });
    this.transcript = mergeTranscript(this.transcript, message);
    this.report(message);
  }

  // `TranscriptText` e `Interim` cambian lo que se ve; el `Endpoint` solo cierra la frase, y tras `CloseStream` cierra la sesión.
  private report(message: VoiceMessage): void {
    if (message.type === 'TranscriptEndpoint') {
      if (this.current === 'stopping') this.finishDone();
      return;
    }
    this.deps.emit({ kind: 'transcript', text: textOf(this.transcript), interim: this.transcript.interim });
  }

  private onServerError(code: string): void {
    const params = { code };
    // Tras pedir el cierre, un error del servidor no tira lo ya dictado.
    if (this.current === 'stopping') return this.finishIncompleteOrFail('voice.errors.server', params);
    this.fail('voice.errors.server', params);
  }

  private handleClose(code: number): void {
    if (this.current === 'idle' || this.current === 'closed' || this.current === 'failed') return;
    // Cerrar antes de abrir nunca es normal: no hubo conversación que terminar.
    if (this.current === 'connecting') return this.fail('voice.errors.dropped', { code });
    const normal = NORMAL_CLOSE_CODES.includes(code);
    // Tras `stopping` el cierre normal es el final esperado; el resto (un corte, o un cierre normal con el usuario aún
    // dictando) entrega lo acumulado con el aviso, o falla si no hay nada.
    if (this.current === 'stopping' && normal) return this.finishDone();
    if (this.current === 'stopping' || normal) return this.finishIncompleteOrFail('voice.errors.dropped', { code });
    this.fail('voice.errors.dropped', { code });
  }

  private finishDone(warning?: VoiceWarningKey): void {
    if (this.current !== 'open' && this.current !== 'stopping') return;
    this.deps.emit({ kind: 'done', text: finalTextOf(this.transcript), ...(warning !== undefined && { warning }) });
    this.shutdown('closed');
  }

  private fail(key: VoiceErrorKey, params: Record<string, string | number>): void {
    const beforeOpen = this.current === 'connecting';
    this.shutdown('failed');
    this.deps.emit({ kind: 'error', key, params, beforeOpen });
  }

  private shutdown(next: 'closed' | 'failed'): void {
    this.current = next;
    for (const timer of [this.connectTimer, this.keepAliveTimer, this.stopTimer, this.maxTimer]) this.clear(timer);
    this.pending = [];
    this.pendingBytes = 0;
    this.socket?.close(CLIENT_CLOSE_CODE);
  }

  private clear(handle: unknown): void {
    if (handle !== null) this.deps.timers.clearTimeout(handle);
  }
}
