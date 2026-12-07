// Adaptador del `WebSocket` global de Node (undici, el mismo del proceso main de Electron) a la interfaz que usa
// `VoiceSession`. Es la única pieza del dictado que toca el socket real.
import type { CreateVoiceSocket } from './voiceSession';

const BINARY_TYPE = 'arraybuffer';

// Un error de undici no trae el estado HTTP de un upgrade rechazado: solo se ve un `error` y un cierre 1006.
function errorDescription(event: unknown): string {
  const message = (event as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message !== '' ? message : 'error';
}

export const createNodeVoiceSocket: CreateVoiceSocket = (url, headers, listeners) => {
  const socket = new WebSocket(url, { headers });
  socket.binaryType = BINARY_TYPE;
  socket.addEventListener('open', () => listeners.onOpen());
  socket.addEventListener('message', (event) => {
    // El protocolo solo habla en texto; un trozo binario del servidor no tiene significado y se descarta.
    if (typeof event.data === 'string') listeners.onMessage(event.data);
  });
  socket.addEventListener('error', (event) => listeners.onError(errorDescription(event)));
  socket.addEventListener('close', (event) => listeners.onClose(event.code));
  return {
    send: (data) => socket.send(data),
    close: (code) => socket.close(code),
  };
};
