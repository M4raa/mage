import type { MageEvent } from '@shared/events';

// Eventos de una sesión que llegan antes de que su pestaña la conozca. Main arranca el proceso dentro de
// `createSession` y Node emite el `error` de un spawn fallido (ENOENT) en un `nextTick`, antes de la respuesta: sin
// guardarlo, la pestaña nunca veía por qué no arrancó. Acotado en número y en tiempo: lo de una sesión que nunca llega
// a ligarse (otra ventana, una parada) se descarta solo.
export const EARLY_EVENTS_PER_SESSION = 50;
export const EARLY_EVENT_TTL_MS = 5_000;

export interface EarlyEvent {
  readonly event: MageEvent;
  readonly seq: number | undefined;
  readonly atMs: number;
}

export class EarlyEventBuffer {
  private readonly bySession = new Map<string, EarlyEvent[]>();

  hold(sessionId: string, item: EarlyEvent): void {
    const held = this.bySession.get(sessionId);
    if (held !== undefined) {
      held.push(item);
      if (held.length > EARLY_EVENTS_PER_SESSION) held.shift();
      return;
    }
    // Una sesión nueva en el búfer es el único momento en que se barren las caducadas: no se paga por evento.
    this.dropExpired(item.atMs);
    this.bySession.set(sessionId, [item]);
  }

  // Lo guardado de la sesión, en orden y sin lo caducado; la sesión sale del búfer.
  take(sessionId: string, nowMs: number): readonly EarlyEvent[] {
    const held = this.bySession.get(sessionId) ?? [];
    this.bySession.delete(sessionId);
    return held.filter((item) => !isExpired(item, nowMs));
  }

  sessionCount(): number {
    return this.bySession.size;
  }

  private dropExpired(nowMs: number): void {
    for (const [sessionId, held] of this.bySession) {
      if (held.every((item) => isExpired(item, nowMs))) this.bySession.delete(sessionId);
    }
  }
}

function isExpired(item: EarlyEvent, nowMs: number): boolean {
  return nowMs - item.atMs > EARLY_EVENT_TTL_MS;
}
