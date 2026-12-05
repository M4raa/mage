import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import { stoppedTurnVerdict, type StoppedTurnVerdict } from './stoppedTurn';

const RESULT: MageEvent = { kind: 'result', result: { isError: false, subtype: 'interrupted', numTurns: null } };

describe('stoppedTurnVerdict', () => {
  it.each<[MageEvent, StoppedTurnVerdict]>([
    [{ kind: 'stream_delta', text: 'hola' }, 'drop'],
    [{ kind: 'thinking_delta', text: 'hmm' }, 'drop'],
    [{ kind: 'session_state', state: 'running' }, 'drop'],
    [{ kind: 'request_started' }, 'drop'],
    [RESULT, 'end'],
    [{ kind: 'session_restarting', attempt: 1, delayMs: 0 }, 'release'],
    [{ kind: 'closed_by_mage' }, 'release'],
    [{ kind: 'permission_cancelled', requestId: 'p' }, 'apply'],
    [{ kind: 'queue_changed', queue: [] }, 'apply'],
  ])('stoppedTurnVerdict_%j_es_%s', (event, expected) => {
    expect(stoppedTurnVerdict(event)).toBe(expected);
  });
});
