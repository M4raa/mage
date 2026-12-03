// Servicio de dictado de main: decide quién puede dictar, prepara el token, abre una `VoiceSession` por ventana y le lleva
// a la ventana dueña lo que transcribe. Todas las dependencias vienen inyectadas, así que se prueba sin red ni Electron.
//
// SEGURIDAD: el token de la cuenta solo vive en las cabeceras del socket y de la petición de diagnóstico; no se guarda
// aparte ni va a un log, y el texto transcrito tampoco se loguea nunca (solo tipos y longitudes).
import { basename } from 'node:path';
import { localized, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import type { VoiceEvent, VoiceStartResult } from '@shared/voice';
import { sanitizeKeyterms, voiceHeaders, voiceStreamUrl } from './voiceProtocol';
import type { VoiceEndpoint } from './voiceEndpoint';
import {
  MAX_PENDING_AUDIO_BYTES,
  VoiceSession,
  type CreateVoiceSocket,
  type VoiceLog,
  type VoiceSessionEvent,
  type VoiceTimers,
} from './voiceSession';

// Si el token caduca en menos de esto, se renueva antes de abrir.
const EXPIRY_MARGIN_MS = 60_000;
const DIAGNOSTIC_TIMEOUT_MS = 10_000;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
const UNKNOWN_STATUS = '—';

export type VoiceLanguage = 'es' | 'en';

export interface VoiceServiceDeps {
  // Las cuentas con voz en este momento (las de Claude por suscripción con sesión; cambian mientras Mage corre).
  readonly accountDirs: () => readonly string[];
  // Relee el token de la cuenta en cada llamada; lanza si no hay.
  readonly readAccessToken: (configDir: string) => string;
  readonly readOauthExpiry: (configDir: string) => number | null;
  // El token nuevo o null. Sin él (desarrollo) no se renueva nunca: no se añade otro renovador a los tokens compartidos.
  readonly refreshSession?: (configDir: string) => Promise<string | null>;
  readonly cliVersion: () => string;
  readonly uiLanguage: () => VoiceLanguage;
  readonly ensureMicrophoneAccess: () => Promise<boolean>;
  readonly endpoint: VoiceEndpoint;
  readonly fetch: typeof fetch;
  readonly createSocket: CreateVoiceSocket;
  readonly timers: VoiceTimers;
  readonly now: () => number;
  readonly newStreamId: () => string;
  // Entrega un evento a UNA ventana (la dueña del flujo).
  readonly emit: (senderId: number, event: VoiceEvent) => void;
  // Avisa cuando la ventana se destruye o se recarga: sus flujos se cancelan.
  readonly watchSender: (senderId: number, release: () => void) => void;
  readonly log: VoiceLog;
}

export interface VoiceStartRequest {
  readonly senderId: number;
  readonly accountDir: string;
  readonly cwd: string;
}

type Attempt = { readonly url: string; readonly headers: Record<string, string> };
type Diagnosis = { readonly retryWith: string } | { readonly failWith: LocalizedText };

interface ActiveStream {
  readonly streamId: string;
  readonly accountDir: string;
  readonly language: VoiceLanguage;
  readonly keyterms: string;
  session: VoiceSession;
  attempt: Attempt;
  // El audio de antes de abrir, por si hay que reabrir con un token renovado (la sesión fallida ya lo descartó).
  held: Uint8Array[];
  heldBytes: number;
  stopRequested: boolean;
  retried: boolean;
}

function unavailable(): UserFacingError {
  return new UserFacingError(localized('voice.errors.notAvailable'));
}

// El texto localizado de un error de sesión (clave y valores ya son de catálogo).
function errorText(event: Extract<VoiceSessionEvent, { kind: 'error' }>): LocalizedText {
  return Object.keys(event.params).length === 0 ? { key: event.key } : { key: event.key, values: event.params };
}

export class VoiceService {
  private readonly streams = new Map<number, ActiveStream>();
  // Un número por ventana, sube en cada `start`: un inicio que esperaba al micrófono o a la renovación y fue sustituido sobra.
  private readonly generations = new Map<number, number>();
  private readonly watched = new Set<number>();
  // Base del socket; null con el endpoint cerrado (HOME de prueba sin servidor falso), donde nunca se llega a abrir uno.
  private readonly baseUrl: string | null;

  constructor(private readonly deps: VoiceServiceDeps) {
    this.baseUrl = deps.endpoint.kind === 'closed' ? null : deps.endpoint.url;
  }

  owns(senderId: number, streamId: string): boolean {
    return this.streams.get(senderId)?.streamId === streamId;
  }

  async start(request: VoiceStartRequest): Promise<VoiceStartResult> {
    const { senderId, accountDir, cwd } = request;
    const generation = (this.generations.get(senderId) ?? 0) + 1;
    this.generations.set(senderId, generation);
    // Antes de cualquier espera: una recarga o un cierre durante el permiso del micrófono o la renovación tiene que llegar
    // a este inicio (su generación desaparece) en vez de dejar un socket para una página que ya no lo conoce.
    this.watch(senderId);
    this.cancelFor(senderId);
    if (!this.deps.accountDirs().includes(accountDir) || this.baseUrl === null) throw unavailable();
    if (!(await this.deps.ensureMicrophoneAccess())) throw new UserFacingError(localized('voice.errors.micDenied'));
    const token = await this.freshToken(accountDir);
    if (this.generations.get(senderId) !== generation) {
      throw new Error(`VoiceService.start: inicio sustituido por otro de la ventana ${senderId} antes de abrir`);
    }
    return { streamId: this.openAndStart(senderId, accountDir, cwd, token).streamId };
  }

  // El flujo solo queda registrado si su socket arrancó. Lo que lance al montar la cabecera o al abrir el socket puede
  // llevar el token en su mensaje (undici lo cita): al log va solo el nombre y al renderer el error de conexión.
  private openAndStart(senderId: number, accountDir: string, cwd: string, token: string): ActiveStream {
    try {
      const stream = this.openStream(senderId, accountDir, cwd, token);
      stream.session.start();
      this.streams.set(senderId, stream);
      return stream;
    } catch (error) {
      this.deps.log('warn', 'voz: no se pudo abrir el socket del dictado', { error: error instanceof Error ? error.name : 'desconocido' });
      throw new UserFacingError(localized('voice.errors.connectFailed', { status: UNKNOWN_STATUS }));
    }
  }

  // Un trozo de audio de la ventana. Quien llama ya validó la forma y que el flujo es suyo.
  chunk(senderId: number, streamId: string, pcm: Uint8Array): void {
    const stream = this.streamOf(senderId, streamId);
    if (stream === undefined) return;
    this.hold(stream, pcm);
    stream.session.sendAudio(pcm);
  }

  stop(senderId: number, streamId: string, discard: boolean): void {
    const stream = this.streamOf(senderId, streamId);
    if (stream === undefined) return;
    if (discard) {
      this.end(senderId, stream);
      stream.session.cancel();
      return;
    }
    stream.stopRequested = true;
    stream.session.stop();
  }

  cancelFor(senderId: number): void {
    const stream = this.streams.get(senderId);
    if (stream === undefined) return;
    this.end(senderId, stream);
    stream.session.cancel();
  }

  private streamOf(senderId: number, streamId: string): ActiveStream | undefined {
    const stream = this.streams.get(senderId);
    return stream?.streamId === streamId ? stream : undefined;
  }

  private async freshToken(accountDir: string): Promise<string> {
    const token = this.deps.readAccessToken(accountDir);
    const expiresAt = this.deps.readOauthExpiry(accountDir);
    const expiring = expiresAt !== null && expiresAt - this.deps.now() <= EXPIRY_MARGIN_MS;
    if (!expiring || this.deps.refreshSession === undefined) return token;
    return (await this.deps.refreshSession(accountDir)) ?? token;
  }

  // Una sola vigilancia por ventana (como las de gh): al destruirse o recargarse, su flujo se cancela y se olvida.
  private watch(senderId: number): void {
    if (this.watched.has(senderId)) return;
    this.watched.add(senderId);
    this.deps.watchSender(senderId, () => {
      this.watched.delete(senderId);
      this.generations.delete(senderId);
      this.cancelFor(senderId);
    });
  }

  private openStream(senderId: number, accountDir: string, cwd: string, token: string): ActiveStream {
    const language = this.deps.uiLanguage();
    const keyterms = sanitizeKeyterms([basename(cwd)]);
    const streamId = this.deps.newStreamId();
    const attempt = this.attemptWith(token, language, keyterms);
    const session = this.sessionFor(senderId, streamId, attempt);
    return { streamId, accountDir, language, keyterms, session, attempt, held: [], heldBytes: 0, stopRequested: false, retried: false };
  }

  private attemptWith(token: string, language: VoiceLanguage, keyterms: string): Attempt {
    if (this.baseUrl === null) throw new Error('VoiceService: el endpoint de dictado está cerrado y no se puede abrir un socket');
    return {
      url: voiceStreamUrl(this.baseUrl, language),
      headers: voiceHeaders({ token, cliVersion: this.deps.cliVersion(), keyterms }),
    };
  }

  // Los eventos de la sesión se atienden por id de flujo: uno cancelado, terminado o sustituido ya no está y se ignora.
  private sessionFor(senderId: number, streamId: string, attempt: Attempt): VoiceSession {
    const { createSocket, timers, log } = this.deps;
    return new VoiceSession({ createSocket, timers, log, emit: (event) => this.onSessionEvent(senderId, streamId, event) }, attempt);
  }

  // Guarda el audio mientras el socket no ha abierto, con el mismo tope que la sesión; en cuanto abre, ya no hace falta.
  private hold(stream: ActiveStream, pcm: Uint8Array): void {
    if (stream.session.state === 'open') {
      stream.held = [];
      stream.heldBytes = 0;
      return;
    }
    if (stream.heldBytes + pcm.byteLength > MAX_PENDING_AUDIO_BYTES) return;
    stream.held.push(pcm);
    stream.heldBytes += pcm.byteLength;
  }

  private onSessionEvent(senderId: number, streamId: string, event: VoiceSessionEvent): void {
    const stream = this.streamOf(senderId, streamId);
    if (stream === undefined) return;
    switch (event.kind) {
      case 'transcript':
        return this.deps.emit(senderId, { streamId: stream.streamId, kind: 'transcript', text: event.text, interim: event.interim });
      case 'done': {
        this.end(senderId, stream);
        const warning = event.warning === undefined ? {} : { localized: localized(event.warning) };
        return this.deps.emit(senderId, { streamId: stream.streamId, kind: 'done', text: event.text, ...warning });
      }
      case 'error':
        return this.onSessionError(senderId, stream, event);
    }
  }

  // Un corte antes de abrir puede ser auth, política o red: se pregunta al servidor por qué. El resto se cuenta tal cual.
  private onSessionError(senderId: number, stream: ActiveStream, event: Extract<VoiceSessionEvent, { kind: 'error' }>): void {
    if (!event.beforeOpen || event.key !== 'voice.errors.dropped') return this.fail(senderId, stream, errorText(event));
    this.diagnoseAndReport(senderId, stream).catch((error: unknown) => {
      this.deps.log('warn', 'voz: falló el diagnóstico de la apertura', { error: error instanceof Error ? error.name : 'desconocido' });
      this.fail(senderId, stream, localized('voice.errors.connectFailed', { status: UNKNOWN_STATUS }));
    });
  }

  private async diagnoseAndReport(senderId: number, stream: ActiveStream): Promise<void> {
    const diagnosis = await this.diagnose(stream);
    if (this.streams.get(senderId) !== stream) return;
    if ('failWith' in diagnosis) return this.fail(senderId, stream, diagnosis.failWith);
    this.reopen(senderId, stream, diagnosis.retryWith);
  }

  private async diagnose(stream: ActiveStream): Promise<Diagnosis> {
    const status = await this.probe(stream.attempt);
    if (status === HTTP_FORBIDDEN) return { failWith: localized('voice.errors.policyDisabled') };
    if (status === HTTP_UNAUTHORIZED) return this.renewOnce(stream);
    return { failWith: localized('voice.errors.connectFailed', { status: status ?? UNKNOWN_STATUS }) };
  }

  // Un 401 se arregla renovando la sesión UNA vez; si no se puede o vuelve a fallar, hay que iniciar sesión de nuevo.
  private async renewOnce(stream: ActiveStream): Promise<Diagnosis> {
    const expired: Diagnosis = { failWith: localized('voice.errors.sessionExpired') };
    const refresh = this.deps.refreshSession;
    if (stream.retried || refresh === undefined) return expired;
    stream.retried = true;
    const token = await refresh(stream.accountDir);
    return token === null ? expired : { retryWith: token };
  }

  // El mismo GET sin upgrade y las mismas cabeceras: devuelve el estado HTTP, o null si no hubo respuesta.
  private async probe(attempt: Attempt): Promise<number | null> {
    try {
      const response = await this.deps.fetch(attempt.url.replace(/^ws/, 'http'), {
        headers: attempt.headers,
        redirect: 'manual',
        signal: AbortSignal.timeout(DIAGNOSTIC_TIMEOUT_MS),
      });
      return response.status;
    } catch (error) {
      this.deps.log('warn', 'voz: el diagnóstico de la apertura no obtuvo respuesta', { error: error instanceof Error ? error.name : 'desconocido' });
      return null;
    }
  }

  // Reabre con el token renovado, devolviéndole el audio que ya se había dicho; si el usuario ya paró, para al abrir.
  private reopen(senderId: number, stream: ActiveStream, token: string): void {
    stream.attempt = this.attemptWith(token, stream.language, stream.keyterms);
    stream.session = this.sessionFor(senderId, stream.streamId, stream.attempt);
    stream.session.start();
    for (const chunk of stream.held) stream.session.sendAudio(chunk);
    if (stream.stopRequested) stream.session.stop();
  }

  private fail(senderId: number, stream: ActiveStream, text: LocalizedText): void {
    this.end(senderId, stream);
    this.deps.emit(senderId, { streamId: stream.streamId, kind: 'error', localized: text });
  }

  private end(senderId: number, stream: ActiveStream): void {
    if (this.streams.get(senderId) === stream) this.streams.delete(senderId);
  }
}
