import { describe, expect, it, vi } from 'vitest';
import { USER_FACING_MARK, UserFacingError } from '@shared/i18n/localizedText';
import { createMicCapture, micErrorKeyOf, type MicCaptureDeps } from './micCapture';

interface Rig {
  readonly deps: MicCaptureDeps;
  readonly track: { stop: ReturnType<typeof vi.fn> };
  readonly context: { close: ReturnType<typeof vi.fn>; resume: ReturnType<typeof vi.fn>; state: string };
  readonly source: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn> };
  readonly processor: { connect: ReturnType<typeof vi.fn>; disconnect: ReturnType<typeof vi.fn>; onaudioprocess: ((event: unknown) => void) | null };
  readonly getUserMedia: ReturnType<typeof vi.fn>;
}

function buildRig(sampleRate = 16_000, contextState = 'running'): Rig {
  const track = { stop: vi.fn() };
  const source = { connect: vi.fn(), disconnect: vi.fn() };
  const processor = { connect: vi.fn(), disconnect: vi.fn(), onaudioprocess: null as ((event: unknown) => void) | null };
  const context = { close: vi.fn().mockResolvedValue(undefined), resume: vi.fn().mockResolvedValue(undefined), state: contextState };
  const getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [track] });
  const audioContext = { ...context, sampleRate, destination: {}, createMediaStreamSource: () => source, createScriptProcessor: () => processor };
  Object.defineProperty(audioContext, 'state', { get: () => context.state });
  const deps = { getUserMedia, createAudioContext: () => audioContext } as unknown as MicCaptureDeps;
  return { deps, track, context, source, processor, getUserMedia };
}

const frame = (samples: Float32Array): unknown => ({ inputBuffer: { getChannelData: () => samples } });

describe('createMicCapture', () => {
  it('micCapture_stop_cierraPistasYContexto', async () => {
    const rig = buildRig();
    const capture = createMicCapture(rig.deps);
    await capture.start(() => undefined);

    capture.stop();

    expect(rig.track.stop).toHaveBeenCalledTimes(1);
    expect(rig.context.close).toHaveBeenCalledTimes(1);
    expect(rig.source.disconnect).toHaveBeenCalled();
    expect(rig.processor.disconnect).toHaveBeenCalled();
    expect(rig.processor.onaudioprocess).toBeNull();
  });

  it('micCapture_pideSoloAudioMono', async () => {
    const rig = buildRig();

    await createMicCapture(rig.deps).start(() => undefined);

    const constraints = rig.getUserMedia.mock.calls[0]?.[0] as MediaStreamConstraints;
    expect(constraints.video).toBe(false);
    expect(constraints.audio).toMatchObject({ channelCount: 1, echoCancellation: true, noiseSuppression: true });
  });

  it('micCapture_audioProcesado_entregaTrozosDe3200Bytes', async () => {
    const rig = buildRig(48_000);
    const chunks: Uint8Array[] = [];
    await createMicCapture(rig.deps).start((chunk) => chunks.push(chunk));

    rig.processor.onaudioprocess?.(frame(new Float32Array(4800).fill(0.5)));

    expect(chunks.map((chunk) => chunk.length)).toEqual([3200]);
    expect(new DataView(chunks[0]!.buffer).getInt16(0, true)).toBe(16384);
  });

  it('micCapture_stop_entregaElRestoPendiente', async () => {
    const rig = buildRig();
    const chunks: Uint8Array[] = [];
    const capture = createMicCapture(rig.deps);
    await capture.start((chunk) => chunks.push(chunk));
    rig.processor.onaudioprocess?.(frame(new Float32Array(1000)));
    expect(chunks).toHaveLength(0);

    capture.stop();

    expect(chunks.map((chunk) => chunk.length)).toEqual([2000]);
  });

  it('micCapture_contextoSuspendido_loReanuda', async () => {
    const rig = buildRig(16_000, 'suspended');

    await createMicCapture(rig.deps).start(() => undefined);

    expect(rig.context.resume).toHaveBeenCalledTimes(1);
  });

  it('micCapture_getUserMediaDenegadoPorLaApp_lanzaMicDeniedByAppSinAbrirNada', async () => {
    const rig = buildRig();
    rig.getUserMedia.mockRejectedValue(new DOMException('denied', 'NotAllowedError'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const failure = await createMicCapture(rig.deps).start(() => undefined).catch((err: unknown) => err);

    expect(failure).toBeInstanceOf(UserFacingError);
    expect((failure as UserFacingError).localized.key).toBe('voice.errors.micDeniedByApp');
    expect((failure as Error).message).toContain(USER_FACING_MARK);
    expect(rig.context.close).not.toHaveBeenCalled();
  });

  it('micCapture_getUserMediaSinDispositivo_lanzaMicNotFound', async () => {
    const rig = buildRig();
    rig.getUserMedia.mockRejectedValue(new DOMException('Requested device not found', 'NotFoundError'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const failure = await createMicCapture(rig.deps).start(() => undefined).catch((err: unknown) => err);

    expect((failure as UserFacingError).localized.key).toBe('voice.errors.micNotFound');
    expect(rig.context.close).not.toHaveBeenCalled();
  });

  it('micCapture_falloTrasAbrirElMic_liberaLaPista', async () => {
    const rig = buildRig(16_000, 'suspended');
    rig.context.resume.mockRejectedValue(new Error('sin audio'));

    await expect(createMicCapture(rig.deps).start(() => undefined)).rejects.toThrow('sin audio');

    expect(rig.track.stop).toHaveBeenCalledTimes(1);
    expect(rig.context.close).toHaveBeenCalledTimes(1);
  });

  it('micCapture_startDosVeces_lanzaSinAbrirOtroMic', async () => {
    const rig = buildRig();
    const capture = createMicCapture(rig.deps);
    await capture.start(() => undefined);

    await expect(capture.start(() => undefined)).rejects.toThrow('ya hay una captura');

    expect(rig.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('micCapture_stopSinStart_noHaceNada', () => {
    const rig = buildRig();

    expect(() => createMicCapture(rig.deps).stop()).not.toThrow();
  });

  it('micCapture_stopDosVeces_cierraUnaSolaVez', async () => {
    const rig = buildRig();
    const capture = createMicCapture(rig.deps);
    await capture.start(() => undefined);

    capture.stop();
    capture.stop();

    expect(rig.track.stop).toHaveBeenCalledTimes(1);
    expect(rig.context.close).toHaveBeenCalledTimes(1);
  });
});

describe('micErrorKeyOf', () => {
  it('micErrorKeyOf_notFoundError_micNotFound', () => {
    expect(micErrorKeyOf('NotFoundError', 'Requested device not found')).toBe('voice.errors.micNotFound');
  });

  it('micErrorKeyOf_overconstrainedError_micNotFound', () => {
    expect(micErrorKeyOf('OverconstrainedError', '')).toBe('voice.errors.micNotFound');
  });

  it('micErrorKeyOf_notReadableError_micBusy', () => {
    expect(micErrorKeyOf('NotReadableError', 'Could not start audio source')).toBe('voice.errors.micBusy');
  });

  it('micErrorKeyOf_abortError_micBusy', () => {
    expect(micErrorKeyOf('AbortError', '')).toBe('voice.errors.micBusy');
  });

  it('micErrorKeyOf_notAllowedPorElSistema_micDenied', () => {
    expect(micErrorKeyOf('NotAllowedError', 'Permission denied by System')).toBe('voice.errors.micDenied');
  });

  it('micErrorKeyOf_notAllowedSinSistema_micDeniedByApp', () => {
    expect(micErrorKeyOf('NotAllowedError', 'Permission denied')).toBe('voice.errors.micDeniedByApp');
  });

  it('micErrorKeyOf_securityError_micDeniedByApp', () => {
    expect(micErrorKeyOf('SecurityError', '')).toBe('voice.errors.micDeniedByApp');
  });

  it('micErrorKeyOf_nombreDesconocido_micUnavailable', () => {
    expect(micErrorKeyOf('TypeError', 'Permission denied by system')).toBe('voice.errors.micUnavailable');
  });

  it('micErrorKeyOf_nombreVacio_micUnavailable', () => {
    expect(micErrorKeyOf('', '')).toBe('voice.errors.micUnavailable');
  });
});
