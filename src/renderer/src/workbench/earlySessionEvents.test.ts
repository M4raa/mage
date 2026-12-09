import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import { EARLY_EVENT_TTL_MS, EARLY_EVENTS_PER_SESSION, EarlyEventBuffer } from './earlySessionEvents';

const delta = (text: string): MageEvent => ({ kind: 'stream_delta', text });

describe('EarlyEventBuffer', () => {
  it('take_eventosGuardados_salenEnOrdenYLaSesionSeVacia', () => {
    const buffer = new EarlyEventBuffer();
    buffer.hold('s1', { event: delta('a'), seq: 1, atMs: 0 });
    buffer.hold('s1', { event: delta('b'), seq: 2, atMs: 10 });

    expect(buffer.take('s1', 20).map((item) => item.seq)).toEqual([1, 2]);
    expect(buffer.take('s1', 20)).toEqual([]);
    expect(buffer.sessionCount()).toBe(0);
  });

  it('hold_masDelTope_conservaLosUltimos', () => {
    const buffer = new EarlyEventBuffer();
    for (let seq = 1; seq <= EARLY_EVENTS_PER_SESSION + 3; seq += 1) buffer.hold('s1', { event: delta(String(seq)), seq, atMs: 0 });

    const held = buffer.take('s1', 0);
    expect(held).toHaveLength(EARLY_EVENTS_PER_SESSION);
    expect(held[0]!.seq).toBe(4);
  });

  it('take_eventoCaducado_noSeDevuelve', () => {
    const buffer = new EarlyEventBuffer();
    buffer.hold('s1', { event: delta('viejo'), seq: 1, atMs: 0 });
    buffer.hold('s1', { event: delta('nuevo'), seq: 2, atMs: EARLY_EVENT_TTL_MS });

    expect(buffer.take('s1', EARLY_EVENT_TTL_MS + 1).map((item) => item.seq)).toEqual([2]);
  });

  it('hold_sesionNueva_barreLasSesionesCaducadas', () => {
    // Eventos rezagados de sesiones paradas que nunca se ligan: no se acumulan.
    const buffer = new EarlyEventBuffer();
    buffer.hold('parada-1', { event: delta('x'), seq: 1, atMs: 0 });
    buffer.hold('parada-2', { event: delta('y'), seq: 1, atMs: 0 });

    buffer.hold('nueva', { event: delta('z'), seq: 1, atMs: EARLY_EVENT_TTL_MS + 1 });

    expect(buffer.sessionCount()).toBe(1);
  });
});
