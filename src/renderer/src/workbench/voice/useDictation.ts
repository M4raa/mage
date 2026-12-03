import { useCallback, useEffect, useRef, useState } from 'react';
import { localizedFromError, type LocalizedText } from '@shared/i18n/localizedText';
import type { MageApi } from '@shared/ipc';
import type { VoiceEvent } from '@shared/voice';
import type { MicCapture } from './micCapture';

export type DictationState = 'idle' | 'starting' | 'listening' | 'stopping';

// Lo que se pinta mientras se dicta: el texto confirmado y, aparte, el parcial que aún puede cambiar.
export interface DictationView {
  readonly state: DictationState;
  readonly text: string;
  readonly interim: string;
}

export const IDLE_VIEW: DictationView = { state: 'idle', text: '', interim: '' };

// La pestaña desde la que se dicta y su cuenta y carpeta (main las valida; el renderer no decide nada de eso).
export interface DictationTarget {
  readonly tabId: string;
  readonly accountDir: string;
  readonly cwd: string;
}

// Dónde va el texto: en el cursor si sigue en la pestaña de origen; al final de su borrador si el usuario ya se fue.
export interface DictationInsertTarget {
  readonly tabId: string;
  readonly atCursor: boolean;
}

// Un solo hueco de aviso para errores y avisos no fatales: se enseñan con el mismo componente. `tabId` es la pestaña de
// ORIGEN del dictado (donde se pidió, no donde esté el usuario cuando llega el aviso): el aviso se pinta solo en ella.
export interface DictationNotice {
  readonly severity: 'error' | 'warning';
  readonly message: LocalizedText;
  readonly tabId: string;
}

export interface DictationDeps {
  readonly mage: Pick<MageApi, 'voiceStart' | 'voiceChunk' | 'voiceStop' | 'onVoiceEvent'>;
  readonly capture: MicCapture;
  readonly current: () => DictationTarget;
  readonly onView: (view: DictationView) => void;
  readonly onInsert: (text: string, where: DictationInsertTarget) => void;
  readonly onNotice: (notice: DictationNotice | null) => void;
}

// Un dictado en curso. `cancelled`: hay que decirle a main que lo descarte; `dead`: main ya lo dio por terminado (error).
interface Run {
  streamId: string | null;
  readonly tabId: string;
  cancelled: boolean;
  dead: boolean;
  deliverAtEnd: boolean;
}

// Núcleo del dictado (sin React, para probarlo con un micrófono y un `mage` falsos). Un dictado a la vez: pulsar durante
// el arranque o la parada no hace nada. NUNCA envía el mensaje: solo entrega el texto a `onInsert`.
export class Dictation {
  private run: Run | null = null;
  private view: DictationView = IDLE_VIEW;
  private disposed = false;
  private readonly unsubscribe: () => void;

  constructor(private readonly deps: DictationDeps) {
    this.unsubscribe = deps.mage.onVoiceEvent((event) => this.onEvent(event));
  }

  get state(): DictationState {
    return this.view.state;
  }

  async toggle(): Promise<void> {
    if (this.view.state === 'idle') await this.begin();
    else if (this.view.state === 'listening') await this.finish();
  }

  async cancel(): Promise<void> {
    const run = this.run;
    if (run === null) return;
    if (this.view.state === 'starting') {
      run.cancelled = true;
      return;
    }
    this.deps.capture.stop();
    this.end(run);
    if (run.streamId !== null) await this.discard(run.streamId);
  }

  // El usuario cambió de pestaña: lo dictado se entrega al borrador de la pestaña de origen.
  switchTab(tabId: string): void {
    if (this.run === null || this.run.tabId === tabId) return;
    this.leave(this.run);
  }

  // La vista se desmonta: igual que cambiar de pestaña; la suscripción se suelta al terminar el dictado.
  dispose(): void {
    this.disposed = true;
    if (this.run === null) this.unsubscribe();
    else this.leave(this.run);
  }

  private async begin(): Promise<void> {
    const target = this.deps.current();
    const run: Run = { streamId: null, tabId: target.tabId, cancelled: false, dead: false, deliverAtEnd: false };
    this.run = run;
    this.deps.onNotice(null);
    this.setView({ state: 'starting', text: '', interim: '' });
    try {
      run.streamId = (await this.deps.mage.voiceStart({ accountDir: target.accountDir, cwd: target.cwd })).streamId;
    } catch (err) {
      this.fail(run, err);
      return;
    }
    if (run.cancelled) {
      this.end(run);
      await this.discard(run.streamId);
      return;
    }
    await this.openMicrophone(run, run.streamId);
  }

  private async openMicrophone(run: Run, streamId: string): Promise<void> {
    try {
      await this.deps.capture.start((pcm) => this.sendChunk(run, pcm));
    } catch (err) {
      this.end(run);
      await this.discard(streamId);
      this.notify(run, 'error', localizedFromError(err));
      return;
    }
    if (run.dead || run.cancelled) {
      this.deps.capture.stop();
      this.end(run);
      if (run.cancelled) await this.discard(streamId);
      return;
    }
    this.setView({ ...this.view, state: 'listening' });
  }

  private async finish(): Promise<void> {
    const run = this.run;
    if (run === null || run.streamId === null) return;
    this.deps.capture.stop();
    this.setView({ ...this.view, state: 'stopping' });
    try {
      await this.deps.mage.voiceStop({ streamId: run.streamId, discard: false });
    } catch (err) {
      this.fail(run, err);
    }
  }

  private leave(run: Run): void {
    if (this.view.state === 'starting') run.cancelled = true;
    else if (this.view.state === 'listening') {
      run.deliverAtEnd = true;
      void this.finish();
    } else run.deliverAtEnd = true;
  }

  private sendChunk(run: Run, pcm: Uint8Array): void {
    if (this.run !== run || run.streamId === null || run.cancelled || run.dead || this.view.state === 'stopping') return;
    this.deps.mage.voiceChunk({ streamId: run.streamId, pcm });
  }

  private onEvent(event: VoiceEvent): void {
    const run = this.run;
    if (run === null || run.streamId !== event.streamId) return;
    if (event.kind === 'transcript') this.setView({ ...this.view, text: event.text, interim: event.interim });
    else if (event.kind === 'done') this.complete(run, event);
    else this.onStreamError(run, event.localized);
  }

  private complete(run: Run, event: Extract<VoiceEvent, { kind: 'done' }>): void {
    this.deps.capture.stop();
    if (event.text.length > 0) this.deps.onInsert(event.text, { tabId: run.tabId, atCursor: !run.deliverAtEnd });
    if (event.localized !== undefined) this.notify(run, 'warning', event.localized);
    this.end(run);
  }

  // Main dio el flujo por perdido: no hay nada que descartar. Si el micrófono aún se está abriendo, lo cierra `openMicrophone`.
  private onStreamError(run: Run, message: LocalizedText): void {
    run.dead = true;
    this.notify(run, 'error', message);
    if (this.view.state === 'starting') return;
    this.deps.capture.stop();
    this.end(run);
  }

  private fail(run: Run, err: unknown): void {
    this.deps.capture.stop();
    this.end(run);
    this.notify(run, 'error', localizedFromError(err));
  }

  // Descartar es lo mejor que se puede hacer ante un fallo: si main ya no conoce el flujo, no hay nada que perder.
  private async discard(streamId: string): Promise<void> {
    try {
      await this.deps.mage.voiceStop({ streamId, discard: true });
    } catch (err) {
      console.warn('Dictado: no se pudo descartar el flujo', err instanceof Error ? err.message : String(err));
    }
  }

  private notify(run: Run, severity: DictationNotice['severity'], message: LocalizedText): void {
    this.deps.onNotice({ severity, message, tabId: run.tabId });
  }

  private end(run: Run): void {
    if (this.run === run) {
      this.run = null;
      this.setView(IDLE_VIEW);
    }
    if (this.disposed && this.run === null) this.unsubscribe();
  }

  private setView(view: DictationView): void {
    this.view = view;
    this.deps.onView(view);
  }
}

export interface UseDictationOptions {
  readonly mage: DictationDeps['mage'];
  readonly capture: MicCapture;
  readonly target: DictationTarget;
  readonly onInsert: DictationDeps['onInsert'];
}

export interface DictationControls {
  readonly view: DictationView;
  readonly notice: DictationNotice | null;
  readonly toggle: () => void;
  readonly cancel: () => void;
  readonly dismissNotice: () => void;
}

// Hook fino sobre `Dictation`: la lógica está en la clase. `target` y `onInsert` se leen en el momento de usarlos, así
// que cambiarlos no reinicia el dictado; cambiar `mage` o `capture` sí crea otro.
export function useDictation(options: UseDictationOptions): DictationControls {
  const { mage, capture, target, onInsert } = options;
  const [view, setView] = useState<DictationView>(IDLE_VIEW);
  const [notice, setNotice] = useState<DictationNotice | null>(null);
  const latest = useRef({ target, onInsert });
  const dictation = useRef<Dictation | null>(null);

  useEffect(() => {
    latest.current = { target, onInsert };
  }, [target, onInsert]);

  useEffect(() => {
    const created = new Dictation({
      mage,
      capture,
      current: () => latest.current.target,
      onView: setView,
      onInsert: (text, where) => latest.current.onInsert(text, where),
      onNotice: setNotice,
    });
    dictation.current = created;
    return () => {
      dictation.current = null;
      created.dispose();
    };
  }, [mage, capture]);

  useEffect(() => {
    dictation.current?.switchTab(target.tabId);
  }, [target.tabId]);

  const toggle = useCallback(() => void dictation.current?.toggle(), []);
  const cancel = useCallback(() => void dictation.current?.cancel(), []);
  const dismissNotice = useCallback(() => setNotice(null), []);
  return { view, notice, toggle, cancel, dismissNotice };
}
