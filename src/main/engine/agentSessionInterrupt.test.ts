import { describe, expect, it } from 'vitest';
import type { MageEvent } from '@shared/events';
import { foreignText } from '@shared/i18n/localizedText';
import { emitLine, fakeAdapter, harness, written, type FakeChild } from './agentSession.harness';

const RESULT: MageEvent = { kind: 'result', result: { isError: false, subtype: 'success', numTurns: 1 } };
const NOISE: MageEvent = { kind: 'notice', localized: foreignText('algo pasa') };
const INTERRUPT_PAYLOAD = { interrupt: true };

// Adapter como el de Codex o agy: no hay turno al que interrumpir hasta que el proveedor lo abre (`turnOpen`).
function lateTurn() {
  const base = fakeAdapter();
  const turn = { open: false };
  const adapter = { ...base.adapter, encodeInterrupt: () => (turn.open ? INTERRUPT_PAYLOAD : null) };
  return { turn, h: harness({ plans: base.plans, adapter }) };
}

const interruptsWritten = (child: FakeChild): number => written(child).filter((line) => JSON.stringify(line) === JSON.stringify(INTERRUPT_PAYLOAD)).length;

describe('AgentSession interrupt antes de que exista el turno', () => {
  it('interrupt_elMotorAunNoTieneTurno_noEscribeNadaTodavia', () => {
    const { h } = lateTurn();
    h.session.start();
    h.session.sendUserMessage('hola');

    h.session.interrupt();

    expect(interruptsWritten(h.children[0]!)).toBe(0);
  });

  it('interrupt_elMotorAunNoTieneTurno_laMandaEnCuantoElTurnoSeAbre', () => {
    const { turn, h } = lateTurn();
    h.session.start();
    h.session.sendUserMessage('hola');
    h.session.interrupt();

    turn.open = true;
    emitLine(h.children[0]!, [NOISE]);

    expect(interruptsWritten(h.children[0]!)).toBe(1);
  });

  it('interrupt_laMandaUnaSolaVezAunqueLleguenMasLineas', () => {
    const { turn, h } = lateTurn();
    h.session.start();
    h.session.sendUserMessage('hola');
    h.session.interrupt();
    turn.open = true;

    emitLine(h.children[0]!, [NOISE]);
    emitLine(h.children[0]!, [NOISE]);

    expect(interruptsWritten(h.children[0]!)).toBe(1);
  });

  it('interrupt_sinMensajeEnCurso_noLaRecuerdaYElTurnoSiguienteNoSeParaSolo', () => {
    const { turn, h } = lateTurn();
    h.session.start();

    h.session.interrupt();
    h.session.sendUserMessage('hola');
    turn.open = true;
    emitLine(h.children[0]!, [NOISE]);

    expect(interruptsWritten(h.children[0]!)).toBe(0);
  });

  it('interrupt_elTurnoAcabaSinHaberseAbierto_olvidaLaParadaYElSiguienteTurnoNoSeParaSolo', () => {
    const { turn, h } = lateTurn();
    h.session.start();
    h.session.sendUserMessage('uno');
    h.session.interrupt();
    emitLine(h.children[0]!, [RESULT]);

    h.session.sendUserMessage('dos');
    turn.open = true;
    emitLine(h.children[0]!, [NOISE]);

    expect(interruptsWritten(h.children[0]!)).toBe(0);
  });

  it('interrupt_elMotorYaTieneTurno_laEscribeAlMomentoYNoLaRepite', () => {
    const h = harness();
    h.session.start();
    h.session.sendUserMessage('hola');

    h.session.interrupt();
    emitLine(h.children[0]!, [NOISE]);

    expect(interruptsWritten(h.children[0]!)).toBe(1);
  });
});
