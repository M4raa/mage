import { describe, expect, it } from 'vitest';
import { nextTurnStart } from './turnClock';

const NOW = 50_000;
const STARTED = 1_000;

// La causa (envío, encolado, inyectado, recibo, `request_started`) no cambia la regla: cada caso es la causa con el
// estado del turno que tenía la pestaña cuando llegó.
describe('nextTurnStart', () => {
  it('nextTurnStart_envioEnReposo_arrancaAhora', () => {
    expect(nextTurnStart({ previous: null, wasLive: false, isLive: true, nowMs: NOW })).toBe(NOW);
  });

  it('nextTurnStart_inyectadoConTurnoVivo_conservaElInicio', () => {
    expect(nextTurnStart({ previous: STARTED, wasLive: true, isLive: true, nowMs: NOW })).toBe(STARTED);
  });

  it('nextTurnStart_encoladoConTurnoVivo_conservaElInicio', () => {
    expect(nextTurnStart({ previous: STARTED, wasLive: true, isLive: true, nowMs: NOW + 1 })).toBe(STARTED);
  });

  it('nextTurnStart_encoladoEnReposo_arrancaAlSalirDeLaCola', () => {
    expect(nextTurnStart({ previous: STARTED, wasLive: false, isLive: true, nowMs: NOW })).toBe(NOW);
  });

  it('nextTurnStart_acceptedInesperadoConTurnoVivo_conservaElInicio', () => {
    expect(nextTurnStart({ previous: STARTED, wasLive: true, isLive: true, nowMs: NOW })).toBe(STARTED);
  });

  it('nextTurnStart_turnoDelCliEnReposo_arrancaEnRequestStarted', () => {
    expect(nextTurnStart({ previous: STARTED, wasLive: false, isLive: true, nowMs: NOW })).toBe(NOW);
  });

  it('nextTurnStart_requestStartedConTurnoVivo_conservaElInicio', () => {
    expect(nextTurnStart({ previous: STARTED, wasLive: true, isLive: true, nowMs: NOW })).toBe(STARTED);
  });

  it('nextTurnStart_sinInicioYTurnoVivo_null', () => {
    expect(nextTurnStart({ previous: null, wasLive: true, isLive: true, nowMs: NOW })).toBeNull();
  });

  it('nextTurnStart_inicioViejoYTurnoNuevo_ignoraElViejo', () => {
    expect(nextTurnStart({ previous: STARTED - 600_000, wasLive: false, isLive: true, nowMs: NOW })).toBe(NOW);
  });

  it('nextTurnStart_turnoAcabado_sinInicio', () => {
    expect(nextTurnStart({ previous: STARTED, wasLive: true, isLive: false, nowMs: NOW })).toBeNull();
  });

  it('nextTurnStart_inicioCero_seConserva', () => {
    expect(nextTurnStart({ previous: 0, wasLive: true, isLive: true, nowMs: NOW })).toBe(0);
  });
});
