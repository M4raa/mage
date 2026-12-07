import { describe, expect, it, vi } from 'vitest';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { VoiceEvent } from '@shared/voice';
import type { MicCapture } from './micCapture';
import { noticeForTab } from './dictationActions';
import { Dictation, IDLE_VIEW, type DictationDeps, type DictationNotice, type DictationView } from './useDictation';

const TARGET = { tabId: 'tab-a', accountDir: 'C:\\cfg\\.claude', cwd: 'C:\\work\\mage' };
const PCM = new Uint8Array(3200);

interface Rig {
  readonly dictation: Dictation;
  readonly mage: { voiceStart: ReturnType<typeof vi.fn>; voiceChunk: ReturnType<typeof vi.fn>; voiceStop: ReturnType<typeof vi.fn>; onVoiceEvent: ReturnType<typeof vi.fn> };
  readonly capture: { start: ReturnType<typeof vi.fn>; stop: ReturnType<typeof vi.fn> };
  readonly unsubscribe: ReturnType<typeof vi.fn>;
  readonly inserts: { text: string; tabId: string; atCursor: boolean }[];
  readonly notices: (DictationNotice | null)[];
  readonly views: DictationView[];
  emit(event: VoiceEvent): void;
  pushAudio(): void;
}

function buildRig(overrides: { startError?: Error; captureError?: Error } = {}): Rig {
  let listener: (event: VoiceEvent) => void = () => undefined;
  let onChunk: (pcm: Uint8Array) => void = () => undefined;
  const unsubscribe = vi.fn();
  const mage = {
    voiceStart: vi.fn(async () => {
      if (overrides.startError !== undefined) throw overrides.startError;
      return { streamId: 's1' };
    }),
    voiceChunk: vi.fn(),
    voiceStop: vi.fn(async () => undefined),
    onVoiceEvent: vi.fn((fn: (event: VoiceEvent) => void) => {
      listener = fn;
      return unsubscribe;
    }),
  };
  const capture = {
    start: vi.fn(async (fn: (pcm: Uint8Array) => void) => {
      if (overrides.captureError !== undefined) throw overrides.captureError;
      onChunk = fn;
    }),
    stop: vi.fn(),
  };
  const inserts: Rig['inserts'] = [];
  const notices: Rig['notices'] = [];
  const views: DictationView[] = [];
  const deps: DictationDeps = {
    mage: mage as unknown as DictationDeps['mage'],
    capture: capture as unknown as MicCapture,
    current: () => TARGET,
    onView: (view) => views.push(view),
    onInsert: (text, where) => inserts.push({ text, ...where }),
    onNotice: (notice) => notices.push(notice),
  };
  const dictation = new Dictation(deps);
  return { dictation, mage, capture, unsubscribe, inserts, notices, views, emit: (event) => listener(event), pushAudio: () => onChunk(PCM) };
}

const done = (text: string, extra: Partial<Extract<VoiceEvent, { kind: 'done' }>> = {}): VoiceEvent => ({ streamId: 's1', kind: 'done', text, ...extra });
const stateOf = (rig: Rig): string | undefined => rig.views.at(-1)?.state;

describe('useDictation', () => {
  it('useDictation_toggleDosVeces_insertaDoneSinEnviar', async () => {
    const rig = buildRig();

    await rig.dictation.toggle();
    rig.pushAudio();
    rig.emit({ streamId: 's1', kind: 'transcript', text: 'Hola', interim: 'mage' });
    await rig.dictation.toggle();
    rig.emit(done('Hola Mage'));

    expect(rig.mage.voiceStart).toHaveBeenCalledWith({ accountDir: TARGET.accountDir, cwd: TARGET.cwd });
    expect(rig.mage.voiceChunk).toHaveBeenCalledWith({ streamId: 's1', pcm: PCM });
    expect(rig.views.map((view) => view.state)).toEqual(['starting', 'listening', 'listening', 'stopping', 'idle']);
    expect(rig.views[2]).toEqual({ state: 'listening', text: 'Hola', interim: 'mage' });
    expect(rig.mage.voiceStop).toHaveBeenCalledWith({ streamId: 's1', discard: false });
    expect(rig.capture.stop).toHaveBeenCalled();
    expect(rig.inserts).toEqual([{ text: 'Hola Mage', tabId: 'tab-a', atCursor: true }]);
    expect(rig.dictation.state).toBe('idle');
  });

  it('useDictation_cancel_noInserta', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();

    await rig.dictation.cancel();
    rig.emit(done('texto tardio'));

    expect(rig.mage.voiceStop).toHaveBeenCalledWith({ streamId: 's1', discard: true });
    expect(rig.capture.stop).toHaveBeenCalled();
    expect(rig.inserts).toEqual([]);
    expect(stateOf(rig)).toBe('idle');
  });

  it('useDictation_fallaCaptura_paraElFlujo', async () => {
    const rig = buildRig({ captureError: new Error('sin microfono') });

    await rig.dictation.toggle();

    expect(rig.mage.voiceStop).toHaveBeenCalledWith({ streamId: 's1', discard: true });
    expect(rig.notices.at(-1)).toMatchObject({ severity: 'error', message: { key: 'events.detailOnly', values: { detail: 'sin microfono' } } });
    expect(stateOf(rig)).toBe('idle');
    expect(rig.inserts).toEqual([]);
  });

  it('useDictation_error_paraCapturaYMuestra', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    const failure = localized('voice.errors.dropped', { code: 1011 });

    rig.emit({ streamId: 's1', kind: 'error', localized: failure });

    expect(rig.capture.stop).toHaveBeenCalled();
    expect(rig.notices.at(-1)).toEqual({ severity: 'error', message: failure, tabId: 'tab-a' });
    expect(stateOf(rig)).toBe('idle');
    expect(rig.mage.voiceStop).not.toHaveBeenCalled();
    expect(rig.inserts).toEqual([]);
  });

  it('useDictation_cambioDePestana_entregaAlBorradorDeSuPestana', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();

    rig.dictation.switchTab('tab-b');
    rig.emit(done('texto dictado'));

    expect(rig.mage.voiceStop).toHaveBeenCalledWith({ streamId: 's1', discard: false });
    expect(rig.inserts).toEqual([{ text: 'texto dictado', tabId: 'tab-a', atCursor: false }]);
    expect(stateOf(rig)).toBe('idle');
  });

  it('useDictation_cambioAlaMismaPestana_noParaNada', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();

    rig.dictation.switchTab('tab-a');

    expect(rig.mage.voiceStop).not.toHaveBeenCalled();
    expect(rig.dictation.state).toBe('listening');
  });

  it('useDictation_desmontar_paraYEntregaAlFinalYSoltaLaSuscripcion', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();

    rig.dictation.dispose();
    expect(rig.unsubscribe).not.toHaveBeenCalled();
    rig.emit(done('lo dictado'));

    expect(rig.mage.voiceStop).toHaveBeenCalledWith({ streamId: 's1', discard: false });
    expect(rig.inserts).toEqual([{ text: 'lo dictado', tabId: 'tab-a', atCursor: false }]);
    expect(rig.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('useDictation_desmontarEnReposo_soltaLaSuscripcion', () => {
    const rig = buildRig();

    rig.dictation.dispose();

    expect(rig.unsubscribe).toHaveBeenCalledTimes(1);
  });

  it('useDictation_doneConAviso_insertaYEnseñaElAviso', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    await rig.dictation.toggle();
    const warning = localized('voice.warnings.incomplete');

    rig.emit(done('texto parcial', { localized: warning }));

    expect(rig.inserts).toEqual([{ text: 'texto parcial', tabId: 'tab-a', atCursor: true }]);
    expect(rig.notices.at(-1)).toEqual({ severity: 'warning', message: warning, tabId: 'tab-a' });
    expect(stateOf(rig)).toBe('idle');
  });

  it('useDictation_avisoTrasCambiarDePestana_quedaEnLaPestanaDeOrigen', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    await rig.dictation.toggle();
    rig.dictation.switchTab('tab-b');
    const warning = localized('voice.warnings.incomplete');

    rig.emit(done('texto parcial', { localized: warning }));
    const notice = rig.notices.at(-1) ?? null;

    expect(notice).toEqual({ severity: 'warning', message: warning, tabId: 'tab-a' });
    expect(noticeForTab(notice, 'tab-b')).toBeNull();
    expect(noticeForTab(notice, 'tab-a')).toBe(notice);
  });

  it('useDictation_errorTrasCambiarDePestana_quedaEnLaPestanaDeOrigen', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    rig.dictation.switchTab('tab-b');
    const failure = localized('voice.errors.dropped', { code: 1011 });

    rig.emit({ streamId: 's1', kind: 'error', localized: failure });

    expect(rig.notices.at(-1)).toEqual({ severity: 'error', message: failure, tabId: 'tab-a' });
  });

  it('noticeForTab_sinAviso_devuelveNull', () => {
    expect(noticeForTab(null, 'tab-a')).toBeNull();
  });

  it('useDictation_doneVacio_noInserta', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    await rig.dictation.toggle();

    rig.emit(done(''));

    expect(rig.inserts).toEqual([]);
    expect(stateOf(rig)).toBe('idle');
  });

  it('useDictation_empezar_limpiaElAvisoAnterior', async () => {
    const rig = buildRig();

    await rig.dictation.toggle();

    expect(rig.notices).toEqual([null]);
  });

  it('useDictation_falloAlEmpezar_avisaConLaClaveDeMainYVuelveAReposo', async () => {
    const rig = buildRig({ startError: new UserFacingError(localized('voice.errors.notAvailable')) });

    await rig.dictation.toggle();

    expect(rig.capture.start).not.toHaveBeenCalled();
    expect(rig.notices.at(-1)).toEqual({ severity: 'error', message: localized('voice.errors.notAvailable'), tabId: 'tab-a' });
    expect(stateOf(rig)).toBe('idle');
  });

  it('useDictation_toggleMientrasArranca_seIgnora', async () => {
    const rig = buildRig();

    const first = rig.dictation.toggle();
    const second = rig.dictation.toggle();
    await Promise.all([first, second]);

    expect(rig.mage.voiceStart).toHaveBeenCalledTimes(1);
    expect(rig.dictation.state).toBe('listening');
  });

  it('useDictation_cancelMientrasArranca_descartaElFlujoYPara', async () => {
    const rig = buildRig();

    const starting = rig.dictation.toggle();
    await rig.dictation.cancel();
    await starting;

    expect(rig.mage.voiceStop).toHaveBeenCalledWith({ streamId: 's1', discard: true });
    expect(rig.capture.start).not.toHaveBeenCalled();
    expect(stateOf(rig)).toBe('idle');
    expect(rig.inserts).toEqual([]);
  });

  it('useDictation_cancelMientrasSeAbreElMic_cierraElMicYDescarta', async () => {
    const rig = buildRig();
    let openMic: () => void = () => undefined;
    rig.capture.start.mockImplementationOnce(() => new Promise<void>((resolve) => (openMic = resolve)));

    const starting = rig.dictation.toggle();
    await vi.waitFor(() => expect(rig.capture.start).toHaveBeenCalled());
    await rig.dictation.cancel();
    expect(rig.dictation.state).toBe('starting');
    openMic();
    await starting;

    expect(rig.capture.stop).toHaveBeenCalled();
    expect(rig.mage.voiceStop).toHaveBeenCalledWith({ streamId: 's1', discard: true });
    expect(stateOf(rig)).toBe('idle');
    expect(rig.inserts).toEqual([]);
  });

  it('useDictation_errorMientrasSeAbreElMic_paraCuandoAbre', async () => {
    const rig = buildRig();
    const failure = localized('voice.errors.server', { code: 'x' });
    rig.capture.start.mockImplementationOnce(async () => {
      rig.emit({ streamId: 's1', kind: 'error', localized: failure });
    });

    await rig.dictation.toggle();

    expect(rig.capture.stop).toHaveBeenCalled();
    expect(rig.notices.at(-1)).toEqual({ severity: 'error', message: failure, tabId: 'tab-a' });
    expect(stateOf(rig)).toBe('idle');
    expect(rig.mage.voiceStop).not.toHaveBeenCalled();
  });

  it('useDictation_eventosDeOtroFlujo_seIgnoran', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();

    rig.emit({ streamId: 'otro', kind: 'done', text: 'ajeno' });
    rig.emit({ streamId: 'otro', kind: 'error', localized: localized('voice.errors.notAvailable') });

    expect(rig.inserts).toEqual([]);
    expect(rig.dictation.state).toBe('listening');
  });

  it('useDictation_audioTrasParar_noSeEnvia', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    await rig.dictation.toggle();
    rig.mage.voiceChunk.mockClear();

    rig.pushAudio();

    expect(rig.mage.voiceChunk).not.toHaveBeenCalled();
  });

  it('useDictation_falloAlParar_avisaYVuelveAReposo', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    rig.mage.voiceStop.mockRejectedValueOnce(new Error('flujo desconocido'));

    await rig.dictation.toggle();

    expect(rig.notices.at(-1)).toMatchObject({ severity: 'error' });
    expect(stateOf(rig)).toBe('idle');
  });

  it('useDictation_falloAlDescartar_noMuestraAvisoYVuelveAReposo', async () => {
    const rig = buildRig();
    await rig.dictation.toggle();
    rig.mage.voiceStop.mockRejectedValueOnce(new Error('flujo desconocido'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    await rig.dictation.cancel();

    expect(rig.notices).toEqual([null]);
    expect(stateOf(rig)).toBe('idle');
  });

  it('useDictation_vistaInicial_esReposoSinTexto', () => {
    expect(IDLE_VIEW).toEqual({ state: 'idle', text: '', interim: '' });
  });
});
