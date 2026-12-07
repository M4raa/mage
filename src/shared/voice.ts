// Contrato del dictado entre el renderer y main: tres peticiones (empezar, trozo de audio, parar) y un evento de vuelta.
// El audio viaja como PCM de 16 bits little-endian, 16 kHz, un canal; el token de la cuenta no sale nunca de main.
import type { LocalizedText } from './i18n/localizedText';

// Tope de una ruta (carpeta de la cuenta o de la conversación).
export const MAX_VOICE_PATH_CHARS = 4096;
// Un trozo de audio: 1 s de PCM de 16 kHz (32 000 B por segundo). El renderer manda trozos de ~100 ms.
export const MAX_VOICE_CHUNK_BYTES = 32_000;

export interface VoiceStartParams {
  // Carpeta de la cuenta de la pestaña: tiene que ser una cuenta de Claude por suscripción con sesión.
  readonly accountDir: string;
  // Carpeta de la conversación: su nombre va como término de ayuda al servidor de dictado.
  readonly cwd: string;
}

export interface VoiceStartResult {
  readonly streamId: string;
}

export interface VoiceChunkParams {
  readonly streamId: string;
  readonly pcm: ArrayBuffer | Uint8Array;
}

export interface VoiceStopParams {
  readonly streamId: string;
  // true: cierra sin entregar nada. false: espera la transcripción final y la entrega en un evento `done`.
  readonly discard: boolean;
}

// main -> la ventana dueña del flujo, y solo a ella.
export type VoiceEvent =
  // El texto confirmado hasta ahora y, aparte, el parcial que aún puede cambiar.
  | { readonly streamId: string; readonly kind: 'transcript'; readonly text: string; readonly interim: string }
  // `localized`: aviso no fatal (el texto puede estar incompleto); se enseña además de insertar el texto.
  | { readonly streamId: string; readonly kind: 'done'; readonly text: string; readonly localized?: LocalizedText }
  | { readonly streamId: string; readonly kind: 'error'; readonly localized: LocalizedText };
