import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import { STOPPED_TURN_TTL_MS, stoppedTurnExpired, stoppedTurnVerdict, type StoppedTurnVerdict } from './stoppedTurn';

const RESULT: MageEvent = { kind: 'result', result: { isError: false, subtype: 'interrupted', numTurns: null } };

describe('stoppedTurnExpired', () => {
  it.each<[string, number, boolean]>([
    ['acabaDeParar', 0, false],
    ['unMilisegundoAntesDelTope', STOPPED_TURN_TTL_MS - 1, false],
    ['justoEnElTope', STOPPED_TURN_TTL_MS, true],
    ['muyPasadoElTope', STOPPED_TURN_TTL_MS * 10, true],
  ])('stoppedTurnExpired_%s_devuelve_%s', (_name, elapsed, expected) => {
    expect(stoppedTurnExpired(1_000, 1_000 + elapsed)).toBe(expected);
  });

  it('stoppedTurnExpired_relojQueRetrocede_noCaduca', () => {
    expect(stoppedTurnExpired(5_000, 1_000)).toBe(false);
  });
});

describe('stoppedTurnVerdict', () => {
  it.each<[MageEvent, StoppedTurnVerdict]>([
    [{ kind: 'stream_delta', text: 'hola' }, 'drop'],
    [{ kind: 'thinking_delta', text: 'hmm' }, 'drop'],
    [{ kind: 'session_state', state: 'running' }, 'drop'],
    [{ kind: 'request_started' }, 'drop'],
    [RESULT, 'end'],
    [{ kind: 'session_restarting', attempt: 1, delayMs: 0 }, 'release'],
    [{ kind: 'closed_by_mage' }, 'release'],
    [{ kind: 'queued_message_sent', message: { id: 'q1', text: 'siguiente', attachments: [] } }, 'release'],
    [{ kind: 'injected_message_sent', text: 'respuesta de una subsesión' }, 'release'],
    [{ kind: 'permission_cancelled', requestId: 'p' }, 'apply'],
    [{ kind: 'queue_changed', queue: [] }, 'apply'],
  ])('stoppedTurnVerdict_%j_es_%s', (event, expected) => {
    expect(stoppedTurnVerdict(event)).toBe(expected);
  });
});
