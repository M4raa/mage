import { describe, expect, it } from 'vitest';
import { chatRows } from './chatVisibility';
import { currentThinkingTurn, liveThinkingKey, thinkingElapsedMs, thinkingTurns } from './threadThinking';
import type { Block } from './types';

const user = (id: string): Block => ({ kind: 'user', id, text: 'hola', time: '', attachments: [], nativeId: null });
const agent = (id: string): Block => ({ kind: 'agent', id, runs: [{ code: false, text: 'respuesta' }], streaming: false });
const thinking = (id: string, text: string, elapsedMs: number | null = null): Extract<Block, { kind: 'thinking' }> => ({
  kind: 'thinking',
  id,
  runs: text.length > 0 ? [{ code: false, text }] : [],
  streaming: false,
  elapsedMs,
});

describe('thinkingTurns', () => {
  it('thinkingTurns_tresBloquesEnUnTurno_losDevuelveEnOrdenConLaDuracionSumada', () => {
    const turns = thinkingTurns([user('u1'), thinking('a', 'uno', 1000), agent('x'), thinking('b', 'dos', 2500), thinking('c', 'tres', 500)]);

    expect(turns).toHaveLength(1);
    expect(turns[0]?.blocks.map((b) => b.id)).toEqual(['a', 'b', 'c']);
    expect(turns[0]?.elapsedMs).toBe(4000);
    expect(turns[0]?.turnIndex).toBe(1);
    expect(turns[0]?.id).toBe('thinking-a');
  });

  it('thinkingTurns_turnoSinPensamiento_noDevuelveNada', () => {
    expect(thinkingTurns([user('u1'), agent('x')])).toEqual([]);
    expect(thinkingTurns([])).toEqual([]);
  });

  it('thinkingTurns_dosTurnos_cadaUnoConSusBloques', () => {
    const turns = thinkingTurns([user('u1'), thinking('a', 'uno'), user('u2'), thinking('b', 'dos')]);

    expect(turns.map((t) => [t.turnIndex, t.blocks.map((b) => b.id)])).toEqual([
      [1, ['a']],
      [2, ['b']],
    ]);
  });

  it('thinkingElapsedMs_ningunaDuracionConocida_devuelveNull', () => {
    expect(thinkingElapsedMs([thinking('a', 'x'), thinking('b', 'y')])).toBeNull();
    expect(thinkingElapsedMs([thinking('a', 'x', 0)])).toBe(0);
  });
});

describe('currentThinkingTurn', () => {
  it('currentThinkingTurn_turnoEnCursoSinPensamientoTodavia_devuelveSuIndiceYVacio', () => {
    expect(currentThinkingTurn([user('u1'), agent('x'), user('u2')])).toMatchObject({ turnIndex: 2, blocks: [] });
  });

  it('currentThinkingTurn_soloCuentaLosBloquesDelUltimoTurno', () => {
    const turn = currentThinkingTurn([user('u1'), thinking('a', 'viejo'), user('u2'), thinking('b', 'nuevo')]);

    expect(turn.blocks.map((b) => b.id)).toEqual(['b']);
  });
});

describe('estado de despliegue', () => {
  it('liveThinkingKey_distintosTurnos_clavesDistintas', () => {
    expect(liveThinkingKey(1)).not.toBe(liveThinkingKey(2));
  });

  it('liveThinkingKey_alCerrarseElTurno_noCoincideConLaClaveDeSuLineaPlegada', () => {
    const [turn] = thinkingTurns([user('u1'), thinking('a', 'x')]);

    expect(liveThinkingKey(turn?.turnIndex ?? -1)).not.toBe(turn?.id);
  });
});

describe('chatRows con pensamiento', () => {
  it('chatRows_turnoTerminadoConPensamiento_poneUnaFilaAntesDeLaRespuesta', () => {
    const rows = chatRows([user('u1'), thinking('a', 'uno'), thinking('b', 'dos'), agent('x')]);

    expect(rows.map((r) => r.kind)).toEqual(['block', 'thinking', 'block']);
    expect(rows[1]).toMatchObject({ kind: 'thinking', id: 'thinking-a', turnIndex: 1 });
  });

  it('chatRows_turnoVivo_noPintaLaFilaDelTurnoEnCursoPeroSiLaDeLosAnteriores', () => {
    const rows = chatRows([user('u1'), thinking('a', 'uno'), agent('x'), user('u2'), thinking('b', 'dos')], true);

    expect(rows.filter((r) => r.kind === 'thinking').map((r) => r.kind === 'thinking' && r.id)).toEqual(['thinking-a']);
  });

  it('chatRows_pensamientoSinTexto_noPintaNada', () => {
    expect(chatRows([user('u1'), thinking('a', ''), agent('x')]).map((r) => r.kind)).toEqual(['block', 'block']);
  });

  it('chatRows_sinPensamiento_igualQueAntes', () => {
    expect(chatRows([user('u1'), agent('x')]).map((r) => r.kind)).toEqual(['block', 'block']);
  });
});
