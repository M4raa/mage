// Protocolo del endpoint de dictado del CLI de Claude (`voice_stream`), medido contra el binario real: ruta, query,
// cabeceras, mensajes de control y mensajes del servidor. Módulo PURO: no abre nada ni lee ficheros.
import { z } from 'zod';

export const VOICE_STREAM_PATH = '/api/ws/speech_to_text/voice_stream';
export const KEEPALIVE_MESSAGE = '{"type":"KeepAlive"}';
export const CLOSE_STREAM_MESSAGE = '{"type":"CloseStream"}';
export const KEEPALIVE_MS = 8000;
// Tope de `x-config-keyterms` en el CLI.
export const MAX_KEYTERMS_CHARS = 1024;

const PRINTABLE_ASCII_ONLY = /[^\x20-\x7E]/g;
const WHITESPACE_RUN = /\s+/g;
// Un token válido es ASCII visible (0x21–0x7E): lo demás (saltos de línea, NUL, espacios) rompería la cabecera.
const VISIBLE_ASCII_TOKEN = /^[\x21-\x7E]+$/;
const WEBSOCKET_PROTOCOLS: readonly string[] = ['ws:', 'wss:'];

// Query en el orden del CLI. `forward_interims=typed` hace que los parciales lleguen como `TranscriptInterim` y que
// `TranscriptText` sea solo el texto confirmado.
function streamQuery(language: string): string {
  return new URLSearchParams({
    encoding: 'linear16',
    sample_rate: '16000',
    channels: '1',
    endpointing_ms: '300',
    utterance_end_ms: '1000',
    language,
    use_conversation_engine: 'true',
    forward_interims: 'typed',
  }).toString();
}

// `base` es `wss://api.anthropic.com` o, en pruebas, un `ws://` de loopback.
export function voiceStreamUrl(base: string, language: string): string {
  if (language.trim() === '') throw new Error(`voiceStreamUrl: idioma vacío (recibido ${JSON.stringify(language)})`);
  const parsed = URL.canParse(base) ? new URL(base) : null;
  if (parsed === null || !WEBSOCKET_PROTOCOLS.includes(parsed.protocol)) {
    throw new Error(`voiceStreamUrl: la base tiene que ser una URL ws:// o wss:// (recibido ${JSON.stringify(base)})`);
  }
  return `${parsed.origin}${VOICE_STREAM_PATH}?${streamQuery(language)}`;
}

export interface VoiceHeadersInput {
  readonly token: string;
  readonly cliVersion: string;
  // Ya saneados con `sanitizeKeyterms`; vacío = sin cabecera.
  readonly keyterms: string;
}

// Solo `Authorization` y el `User-Agent` con el mismo esquema que el resto de llamadas de Mage a la API. `x-app` y
// `anthropic-client-platform` sobran (medido). El token nunca se registra: lo manda quien llama y va solo en la cabecera.
export function voiceHeaders(input: VoiceHeadersInput): Record<string, string> {
  // Mensaje fijo sin el valor (excepción a la norma de incluirlo): es un secreto y el error acaba en el IPC o en el log.
  if (!VISIBLE_ASCII_TOKEN.test(input.token)) throw new Error('voiceHeaders: el token está vacío o lleva caracteres que no son ASCII visible');
  const headers: Record<string, string> = {
    Authorization: `Bearer ${input.token}`,
    'User-Agent': `claude-code/${input.cliVersion}`,
  };
  if (input.keyterms !== '') headers['x-config-keyterms'] = input.keyterms;
  return headers;
}

// Réplica de la función del CLI: por término, las comas pasan a espacio, se quita lo que no es ASCII imprimible, se
// colapsan los espacios y se hace `trim`; sin vacíos ni duplicados; unidos con coma y cortados a 1024.
export function sanitizeKeyterms(terms: readonly string[]): string {
  const clean = terms
    .map((term) => term.replaceAll(',', ' ').replace(PRINTABLE_ASCII_ONLY, '').replace(WHITESPACE_RUN, ' ').trim())
    .filter((term) => term !== '');
  return [...new Set(clean)].join(',').slice(0, MAX_KEYTERMS_CHARS);
}

export type VoiceMessage =
  | { readonly type: 'TranscriptText'; readonly data: string }
  | { readonly type: 'TranscriptInterim'; readonly data: string }
  | { readonly type: 'TranscriptEndpoint' }
  | { readonly type: 'TranscriptError'; readonly description?: string; readonly errorCode?: string }
  // Un tipo que el protocolo no documenta (o un mensaje que no es JSON): no rompe nada, la sesión lo deja en el log.
  | { readonly type: 'unknown'; readonly rawType: string };

// Zod tolerante: un campo con otra forma cuenta como ausente en vez de tirar el mensaje entero.
const ENVELOPE = z.object({ type: z.string() }).passthrough();
const TEXT = z.object({ data: z.string().catch('') }).passthrough();
const ERROR = z
  .object({
    description: z.string().optional().catch(undefined),
    error_code: z.union([z.string(), z.number()]).optional().catch(undefined),
  })
  .passthrough();

function unknownMessage(rawType: string): VoiceMessage {
  return { type: 'unknown', rawType };
}

function parseJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    // No es un fallo tragado: el mensaje se devuelve como `unknown` y la sesión lo anota en el log.
    return undefined;
  }
}

function parseError(body: unknown): VoiceMessage {
  const parsed = ERROR.parse(body);
  return {
    type: 'TranscriptError',
    ...(parsed.description !== undefined && { description: parsed.description }),
    ...(parsed.error_code !== undefined && { errorCode: String(parsed.error_code) }),
  };
}

export function parseVoiceMessage(raw: string): VoiceMessage {
  const body = parseJson(raw);
  if (body === undefined) return unknownMessage('(no-json)');
  const envelope = ENVELOPE.safeParse(body);
  if (!envelope.success) return unknownMessage('(sin-tipo)');
  switch (envelope.data.type) {
    case 'TranscriptText':
    case 'TranscriptInterim':
      return { type: envelope.data.type, data: TEXT.parse(body).data };
    case 'TranscriptEndpoint':
      return { type: 'TranscriptEndpoint' };
    case 'TranscriptError':
      return parseError(body);
    default:
      return unknownMessage(envelope.data.type);
  }
}
