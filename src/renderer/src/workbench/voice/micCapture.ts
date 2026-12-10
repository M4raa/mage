import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { Chunker, resampleTo16k, toInt16LE } from './pcm';

// Captura del micrófono como PCM de 16 kHz en trozos de 100 ms. Las dependencias del navegador se inyectan para probarla
// sin micrófono.
export interface MicCapture {
  // Abre el micrófono y llama a `onChunk` con cada trozo. Si no se puede abrir, lanza el aviso de `micErrorKeyOf`.
  start(onChunk: (pcm: Uint8Array) => void): Promise<void>;
  // Entrega el resto pendiente (lo último que se dijo), cierra las pistas y el contexto. No hace nada si no hay captura.
  stop(): void;
}

export interface MicCaptureDeps {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  createAudioContext(): AudioContext;
}

const BROWSER_DEPS: MicCaptureDeps = {
  getUserMedia: (constraints) => navigator.mediaDevices.getUserMedia(constraints),
  createAudioContext: () => new AudioContext(),
};

const AUDIO_CONSTRAINTS: MediaStreamConstraints = { audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true }, video: false };
// Muestras por llamada del procesador: ~85 ms a 48 kHz.
const PROCESSOR_BUFFER_SAMPLES = 4096;

interface Capture {
  readonly stream: MediaStream;
  readonly context: AudioContext;
  readonly source: MediaStreamAudioSourceNode;
  readonly processor: ScriptProcessorNode;
  readonly chunker: Chunker;
  readonly onChunk: (pcm: Uint8Array) => void;
}

export type MicErrorKey =
  | 'voice.errors.micNotFound'
  | 'voice.errors.micBusy'
  | 'voice.errors.micDenied'
  | 'voice.errors.micDeniedByApp'
  | 'voice.errors.micUnavailable';

// Nombres de `getUserMedia` (los antiguos de Chromium incluidos) agrupados por lo que el usuario tiene que hacer.
const NOT_FOUND_ERRORS = new Set(['NotFoundError', 'DevicesNotFoundError', 'OverconstrainedError']);
const BUSY_ERRORS = new Set(['NotReadableError', 'TrackStartError', 'AbortError']);
const DENIED_ERRORS = new Set(['NotAllowedError', 'PermissionDeniedError', 'SecurityError']);
// Chromium dice «Permission denied by system» cuando lo bloquea el SO; sin esa palabra, quien deniega es el handler de Mage.
const SYSTEM_DENIAL_PATTERN = /system/i;

// El aviso que corresponde a un fallo de `getUserMedia`, por su `name` y su `message` (textos de Chromium).
export function micErrorKeyOf(name: string, message: string): MicErrorKey {
  if (NOT_FOUND_ERRORS.has(name)) return 'voice.errors.micNotFound';
  if (BUSY_ERRORS.has(name)) return 'voice.errors.micBusy';
  if (!DENIED_ERRORS.has(name)) return 'voice.errors.micUnavailable';
  return SYSTEM_DENIAL_PATTERN.test(message) ? 'voice.errors.micDenied' : 'voice.errors.micDeniedByApp';
}

// Un `DOMException` trae `name` y `message`; cualquier otra cosa cae al último recurso con su texto.
function nameAndMessageOf(err: unknown): { name: string; message: string } {
  if (typeof err !== 'object' || err === null) return { name: '', message: String(err) };
  const { name, message } = err as { name?: unknown; message?: unknown };
  return { name: typeof name === 'string' ? name : '', message: typeof message === 'string' ? message : '' };
}

async function openMicrophone(deps: MicCaptureDeps): Promise<MediaStream> {
  try {
    return await deps.getUserMedia(AUDIO_CONSTRAINTS);
  } catch (err) {
    const { name, message } = nameAndMessageOf(err);
    console.warn('Dictado: no se pudo abrir el micrófono', name, message);
    throw new UserFacingError(localized(micErrorKeyOf(name, message)));
  }
}

function release(capture: Pick<Capture, 'stream' | 'context'> & Partial<Pick<Capture, 'source' | 'processor'>>): void {
  if (capture.processor !== undefined) capture.processor.onaudioprocess = null;
  capture.source?.disconnect();
  capture.processor?.disconnect();
  capture.stream.getTracks().forEach((track) => track.stop());
  capture.context.close().catch((err: unknown) => console.warn('Dictado: no se pudo cerrar el contexto de audio', err));
}

function wire(deps: MicCaptureDeps, stream: MediaStream, onChunk: (pcm: Uint8Array) => void): Capture {
  const context = deps.createAudioContext();
  try {
    const source = context.createMediaStreamSource(stream);
    // `ScriptProcessorNode` y no un `AudioWorklet`: el worklet se carga como módulo desde una URL, y la CSP de la app
    // empaquetada (`script-src 'self'`) y la de desarrollo (con la que corre verify:gui) no se comportan igual. El
    // procesador no carga nada. Está obsoleto en Chromium: si un Electron futuro lo quita, la comprobación de dictado de
    // verify:gui cae y habrá que servir un worklet como recurso propio.
    const processor = context.createScriptProcessor(PROCESSOR_BUFFER_SAMPLES, 1, 1);
    const chunker = new Chunker();
    processor.onaudioprocess = (event) => {
      const mono = event.inputBuffer.getChannelData(0);
      chunker.push(toInt16LE(resampleTo16k(mono, context.sampleRate))).forEach(onChunk);
    };
    source.connect(processor);
    // Sin salida conectada el procesador no dispara; no escribe en su buffer de salida, así que no suena nada.
    processor.connect(context.destination);
    return { stream, context, source, processor, chunker, onChunk };
  } catch (err) {
    release({ stream, context });
    throw err;
  }
}

async function resumeIfSuspended(capture: Capture): Promise<void> {
  if (capture.context.state !== 'suspended') return;
  try {
    await capture.context.resume();
  } catch (err) {
    release(capture);
    throw err;
  }
}

export function createMicCapture(deps: MicCaptureDeps = BROWSER_DEPS): MicCapture {
  let active: Capture | null = null;
  let opening = false;

  return {
    async start(onChunk) {
      if (active !== null || opening) throw new Error('micCapture.start: ya hay una captura en marcha');
      opening = true;
      try {
        const capture = wire(deps, await openMicrophone(deps), onChunk);
        await resumeIfSuspended(capture);
        active = capture;
      } finally {
        opening = false;
      }
    },
    stop() {
      if (active === null) return;
      const capture = active;
      active = null;
      const rest = capture.chunker.flush();
      if (rest !== null) capture.onChunk(rest);
      release(capture);
    },
  };
}
