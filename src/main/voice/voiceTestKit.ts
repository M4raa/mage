// Dobles de prueba del dictado, compartidos por los tests de la sesión y del servicio: un reloj a mano y un socket en memoria.
import type { VoiceSocket, VoiceSocketListeners } from './voiceSession';

// Reloj a mano: las funciones se ejecutan al avanzar el tiempo, en orden de vencimiento.
export class FakeTimers {
  private now = 0;
  private nextId = 1;
  private readonly pending = new Map<number, { at: number; fn: () => void }>();
  setTimeout = (fn: () => void, ms: number): unknown => {
    const id = this.nextId++;
    this.pending.set(id, { at: this.now + ms, fn });
    return id;
  };
  clearTimeout = (handle: unknown): void => {
    this.pending.delete(handle as number);
  };
  advance(ms: number): void {
    const target = this.now + ms;
    for (;;) {
      const due = [...this.pending.entries()].filter(([, t]) => t.at <= target).sort(([, a], [, b]) => a.at - b.at)[0];
      if (due === undefined) break;
      this.pending.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
    }
    this.now = target;
  }
}

export class FakeSocket implements VoiceSocket {
  readonly sent: (string | Uint8Array)[] = [];
  readonly closedWith: number[] = [];
  constructor(readonly url: string, readonly headers: Record<string, string>, readonly listeners: VoiceSocketListeners) {}
  send(data: string | Uint8Array): void {
    this.sent.push(data);
  }
  close(code: number): void {
    this.closedWith.push(code);
  }
  get texts(): string[] {
    return this.sent.filter((d): d is string => typeof d === 'string');
  }
}
