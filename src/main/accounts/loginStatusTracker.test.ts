import { describe, expect, it } from 'vitest';
import { LoginStatusTracker } from './loginStatusTracker';

const DIR = '~/.claude-work';
const NOW = Date.UTC(2026, 10, 29, 10, 0, 0);
const MIN = 60_000;

describe('LoginStatusTracker.observe', () => {
  it('observe_primeraVez_devuelveLinea', () => {
    const tracker = new LoginStatusTracker();

    expect(tracker.observe(DIR, 'logged_in', NOW + 90 * MIN, NOW)).toBe('Login de ~/.claude-work: sin leer → logged_in (caduca en 90 min)');
  });

  it('observe_mismoEstado_null', () => {
    const tracker = new LoginStatusTracker();
    tracker.observe(DIR, 'logged_in', NOW + 90 * MIN, NOW);

    expect(tracker.observe(DIR, 'logged_in', NOW + 80 * MIN, NOW + 10 * MIN)).toBeNull();
  });

  it('observe_cambioACaducada_linea', () => {
    const tracker = new LoginStatusTracker();
    tracker.observe(DIR, 'logged_in', NOW + 5 * MIN, NOW);

    expect(tracker.observe(DIR, 'expired', NOW + 5 * MIN, NOW + 20 * MIN)).toBe('Login de ~/.claude-work: logged_in → expired (caducó hace 15 min)');
  });

  it('observe_sinCaducidad_loDice', () => {
    const tracker = new LoginStatusTracker();

    expect(tracker.observe(DIR, 'logged_out', null, NOW)).toBe('Login de ~/.claude-work: sin leer → logged_out (sin caducidad)');
  });

  it('observe_otraCuenta_llevaSuPropioEstado', () => {
    const tracker = new LoginStatusTracker();
    tracker.observe(DIR, 'logged_in', null, NOW);

    expect(tracker.observe('~/.claude-otra', 'logged_in', null, NOW)).not.toBeNull();
  });
});
