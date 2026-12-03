// Frontera IPC del dictado: valida lo que manda el renderer y delega en el servicio, siempre con el id de la ventana que
// manda (nunca el que diga el renderer). Un trozo de audio no tiene respuesta, así que uno inválido se descarta con un
// aviso en el log (sin audio ni texto) en vez de lanzar; empezar y parar sí lanzan, con el valor recibido.
import type { IpcMainEvent } from 'electron';
import { z } from 'zod';
import { IpcChannel } from '@shared/ipc';
import { MAX_VOICE_CHUNK_BYTES, MAX_VOICE_PATH_CHARS, type VoiceStartResult } from '@shared/voice';
import type { IpcRegister } from '../coordination/sessionIpc';
import type { VoiceService } from './voiceService';
import type { VoiceLog } from './voiceSession';

export type IpcListen = (channel: string, listener: (event: IpcMainEvent, arg: unknown) => void) => void;

export interface VoiceIpcDeps {
  readonly handle: IpcRegister;
  readonly listen: IpcListen;
  readonly service: Pick<VoiceService, 'start' | 'chunk' | 'stop' | 'owns'>;
  readonly log: VoiceLog;
}

const MAX_PREVIEW_CHARS = 200;
const MAX_STREAM_ID_CHARS = 128;

const startSchema = z
  .object({ accountDir: z.string().min(1).max(MAX_VOICE_PATH_CHARS), cwd: z.string().max(MAX_VOICE_PATH_CHARS) })
  .strict();
const stopSchema = z.object({ streamId: z.string().min(1).max(MAX_STREAM_ID_CHARS), discard: z.boolean() }).strict();
const chunkSchema = z
  .object({ streamId: z.string().min(1).max(MAX_STREAM_ID_CHARS), pcm: z.union([z.instanceof(ArrayBuffer), z.instanceof(Uint8Array)]) })
  .strict();

function parseWith<T>(channel: string, schema: z.ZodType<T>, raw: unknown): T {
  const result = schema.safeParse(raw);
  if (result.success) return result.data;
  const preview = (JSON.stringify(raw) ?? String(raw)).slice(0, MAX_PREVIEW_CHARS);
  throw new Error(`${channel}: petición inválida (${result.error.issues.map((issue) => issue.message).join('; ')}): ${preview}`);
}

// Copia los bytes de la vista (o del buffer) a un `Uint8Array` propio: así no se arrastra el resto del buffer del IPC.
function bytesOf(pcm: ArrayBuffer | Uint8Array): Uint8Array {
  return pcm instanceof Uint8Array ? new Uint8Array(pcm) : new Uint8Array(pcm.slice(0));
}

export function startVoice(deps: VoiceIpcDeps, senderId: number, raw: unknown): Promise<VoiceStartResult> {
  return Promise.resolve().then(() => {
    const { accountDir, cwd } = parseWith(IpcChannel.VoiceStart, startSchema, raw);
    return deps.service.start({ senderId, accountDir, cwd });
  });
}

// Descarta, avisando, un trozo que no tiene la forma pactada o que no es de esta ventana. No lleva audio ni texto al log.
export function receiveVoiceChunk(deps: VoiceIpcDeps, senderId: number, raw: unknown): void {
  const parsed = chunkSchema.safeParse(raw);
  if (!parsed.success) return deps.log('warn', 'voz: trozo de audio con forma inválida, descartado', { channel: IpcChannel.VoiceChunk });
  const { streamId, pcm } = parsed.data;
  const bytes = pcm.byteLength;
  if (bytes === 0 || bytes % 2 !== 0 || bytes > MAX_VOICE_CHUNK_BYTES) {
    return deps.log('warn', 'voz: trozo de audio con longitud inválida, descartado', { bytes, max: MAX_VOICE_CHUNK_BYTES });
  }
  if (!deps.service.owns(senderId, streamId)) return deps.log('warn', 'voz: trozo de un flujo ajeno o desconocido, descartado', { bytes });
  deps.service.chunk(senderId, streamId, bytesOf(pcm));
}

export function stopVoice(deps: VoiceIpcDeps, senderId: number, raw: unknown): Promise<void> {
  return Promise.resolve().then(() => {
    const { streamId, discard } = parseWith(IpcChannel.VoiceStop, stopSchema, raw);
    if (!deps.service.owns(senderId, streamId)) {
      throw new Error(`${IpcChannel.VoiceStop}: flujo desconocido o de otra ventana (${JSON.stringify(streamId)})`);
    }
    deps.service.stop(senderId, streamId, discard);
  });
}

export function registerVoiceIpc(deps: VoiceIpcDeps): void {
  deps.handle(IpcChannel.VoiceStart, (event, arg) => startVoice(deps, event.sender.id, arg));
  deps.handle(IpcChannel.VoiceStop, (event, arg) => stopVoice(deps, event.sender.id, arg));
  deps.listen(IpcChannel.VoiceChunk, (event, arg) => receiveVoiceChunk(deps, event.sender.id, arg));
}
