import { describe, expect, it, vi } from 'vitest';
import { IpcChannel } from '@shared/ipc';
import { MAX_VOICE_CHUNK_BYTES } from '@shared/voice';
import { receiveVoiceChunk, registerVoiceIpc, startVoice, stopVoice, type VoiceIpcDeps } from './voiceIpc';

const SENDER = 1;

function setup() {
  const service = {
    start: vi.fn(async () => ({ streamId: 's1' })),
    chunk: vi.fn(),
    stop: vi.fn(),
    owns: vi.fn((senderId: number, streamId: string) => senderId === SENDER && streamId === 's1'),
  };
  const log = vi.fn();
  const deps: VoiceIpcDeps = { handle: vi.fn(), listen: vi.fn(), service, log, isWorkbench: () => true };
  return { deps, service, log };
}

describe('startVoice', () => {
  it('voiceIpc_start_valido_delegaConElEmisor', async () => {
    const { deps, service } = setup();

    const result = await startVoice(deps, SENDER, { accountDir: '/acc/sub', cwd: '/home/u/p' });

    expect(result).toEqual({ streamId: 's1' });
    expect(service.start).toHaveBeenCalledWith({ senderId: SENDER, accountDir: '/acc/sub', cwd: '/home/u/p' });
  });

  it('voiceIpc_start_accountDirNoString_lanzaConValor', async () => {
    const { deps, service } = setup();

    await expect(startVoice(deps, SENDER, { accountDir: 42, cwd: '/p' })).rejects.toThrow('42');
    expect(service.start).not.toHaveBeenCalled();
  });

  it('voiceIpc_start_sinObjeto_lanzaConValor', async () => {
    const { deps } = setup();

    await expect(startVoice(deps, SENDER, 'hola')).rejects.toThrow('"hola"');
  });

  it('voiceIpc_start_accountDirVacioOMuyLargo_lanza', async () => {
    const { deps } = setup();

    await expect(startVoice(deps, SENDER, { accountDir: '', cwd: '/p' })).rejects.toThrow('voice:start');
    await expect(startVoice(deps, SENDER, { accountDir: 'a'.repeat(4097), cwd: '/p' })).rejects.toThrow('voice:start');
  });
});

describe('receiveVoiceChunk', () => {
  it('voiceIpc_chunk_valido_llegaAlServicioComoUint8Array', () => {
    const { deps, service } = setup();
    const pcm = new Uint8Array([1, 2, 3, 4]);

    receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm });
    receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm: pcm.buffer });

    expect(service.chunk).toHaveBeenCalledTimes(2);
    for (const call of service.chunk.mock.calls) expect(call).toEqual([SENDER, 's1', pcm]);
  });

  it('voiceIpc_chunk_vistaConDesplazamiento_copiaSoloSusBytes', () => {
    const { deps, service } = setup();
    const whole = new Uint8Array([9, 9, 1, 2, 9, 9]);

    receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm: new Uint8Array(whole.buffer, 2, 2) });

    expect(service.chunk).toHaveBeenCalledWith(SENDER, 's1', new Uint8Array([1, 2]));
  });

  it('voiceIpc_chunk_longitudImpar_seDescarta', () => {
    const { deps, service, log } = setup();

    receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm: new Uint8Array(3) });

    expect(service.chunk).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), expect.objectContaining({ bytes: 3 }));
  });

  it('voiceIpc_chunk_vacio_seDescarta', () => {
    const { deps, service } = setup();

    receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm: new Uint8Array(0) });

    expect(service.chunk).not.toHaveBeenCalled();
  });

  it('voiceIpc_chunk_mayorDe32000_seDescarta', () => {
    const { deps, service, log } = setup();

    receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm: new Uint8Array(MAX_VOICE_CHUNK_BYTES + 2) });
    receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm: new Uint8Array(MAX_VOICE_CHUNK_BYTES) });

    expect(service.chunk).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledTimes(1);
  });

  it('voiceIpc_chunk_streamDeOtroEmisor_seDescarta', () => {
    const { deps, service, log } = setup();

    receiveVoiceChunk(deps, 2, { streamId: 's1', pcm: new Uint8Array(4) });
    receiveVoiceChunk(deps, SENDER, { streamId: 'desconocido', pcm: new Uint8Array(4) });

    expect(service.chunk).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(2);
  });

  it('voiceIpc_chunk_formaInvalida_seDescartaSinLanzar', () => {
    const { deps, service, log } = setup();

    expect(() => receiveVoiceChunk(deps, SENDER, null)).not.toThrow();
    expect(() => receiveVoiceChunk(deps, SENDER, { streamId: 's1', pcm: 'no es audio' })).not.toThrow();

    expect(service.chunk).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledTimes(2);
  });
});

describe('stopVoice', () => {
  it('voiceIpc_stop_streamDesconocido_lanza', async () => {
    const { deps, service } = setup();

    await expect(stopVoice(deps, SENDER, { streamId: 'nope', discard: false })).rejects.toThrow('"nope"');
    await expect(stopVoice(deps, 2, { streamId: 's1', discard: false })).rejects.toThrow('"s1"');
    expect(service.stop).not.toHaveBeenCalled();
  });

  it('voiceIpc_stop_discardNoBooleano_lanzaConValor', async () => {
    const { deps } = setup();

    await expect(stopVoice(deps, SENDER, { streamId: 's1', discard: 'si' })).rejects.toThrow('"si"');
  });

  it('voiceIpc_stop_valido_delegaConElEmisor', async () => {
    const { deps, service } = setup();

    await stopVoice(deps, SENDER, { streamId: 's1', discard: true });

    expect(service.stop).toHaveBeenCalledWith(SENDER, 's1', true);
  });
});

describe('registerVoiceIpc', () => {
  const MAIN_FRAME = { name: 'marco principal' };
  const SUBFRAME = { name: 'subframe' };
  const sender = (id: number) => ({ id, mainFrame: MAIN_FRAME });
  const WORKBENCH = sender(SENDER);
  const WIDGET = sender(999);
  const eventOf = (from: { id: number; mainFrame: object }, frame: object = MAIN_FRAME) => ({ sender: from, senderFrame: frame });

  function registered() {
    const ctx = setup();
    registerVoiceIpc({ ...ctx.deps, isWorkbench: (candidate) => (candidate as unknown) === WORKBENCH });
    const handlers = new Map((ctx.deps.handle as ReturnType<typeof vi.fn>).mock.calls.map(([channel, listener]) => [channel, listener]));
    const listeners = new Map((ctx.deps.listen as ReturnType<typeof vi.fn>).mock.calls.map(([channel, listener]) => [channel, listener]));
    return { ...ctx, handlers, listeners };
  }

  it('voiceIpc_registro_marcoPrincipalDelWorkbench_usaElIdDelEmisorDelEvento', async () => {
    const { service, handlers, listeners } = registered();
    const event = eventOf(WORKBENCH);

    await handlers.get(IpcChannel.VoiceStart)(event, { accountDir: '/a', cwd: '/b' });
    listeners.get(IpcChannel.VoiceChunk)(event, { streamId: 's1', pcm: new Uint8Array(4) });
    await handlers.get(IpcChannel.VoiceStop)(event, { streamId: 's1', discard: false });

    expect(service.start).toHaveBeenCalledWith({ senderId: SENDER, accountDir: '/a', cwd: '/b' });
    expect(service.chunk).toHaveBeenCalledTimes(1);
    expect(service.stop).toHaveBeenCalledWith(SENDER, 's1', false);
  });

  it.each([
    ['widget, depuración o ventana del navegador', eventOf(WIDGET)],
    ['subframe del workbench', eventOf(WORKBENCH, SUBFRAME)],
    ['marco desconocido', eventOf(WORKBENCH, null as never)],
  ])('voiceIpc_registro_emisorNoPermitido_rechazaSinLlamarAlServicio (%s)', async (_name, event) => {
    const { service, log, handlers, listeners } = registered();

    await expect(handlers.get(IpcChannel.VoiceStart)(event, { accountDir: '/a', cwd: '/b' })).rejects.toThrow(IpcChannel.VoiceStart);
    await expect(handlers.get(IpcChannel.VoiceStop)(event, { streamId: 's1', discard: false })).rejects.toThrow(IpcChannel.VoiceStop);
    expect(() => listeners.get(IpcChannel.VoiceChunk)(event, { streamId: 's1', pcm: new Uint8Array(4) })).not.toThrow();

    expect(service.start).not.toHaveBeenCalled();
    expect(service.stop).not.toHaveBeenCalled();
    expect(service.chunk).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith('warn', expect.any(String), { channel: IpcChannel.VoiceChunk });
  });

  it('voiceIpc_registro_emisorNoPermitido_elErrorNoLlevaDatos', async () => {
    const { handlers } = registered();

    const error = await handlers.get(IpcChannel.VoiceStart)(eventOf(WIDGET), { accountDir: '/cuenta-FAKE', cwd: '/b' }).catch((caught: Error) => caught);

    expect((error as Error).message).not.toContain('cuenta-FAKE');
  });
});
