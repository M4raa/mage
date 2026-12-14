import { describe, expect, it } from 'vitest';
import { refreshLoginResultKey, retryLoginResultKey } from './retryLoginResult';

describe('retryLoginResultKey', () => {
  it('retryLoginResultKey_sigueSinSesionTrasComprobar_avisaDeSinSesion', () => {
    expect(retryLoginResultKey('logged_out', 'logged_out')).toBe('accountsUsage.retryLoginNoSession');
  });

  it('retryLoginResultKey_sigueCaducadaTrasComprobar_avisaDeQueSigueCaducada', () => {
    expect(retryLoginResultKey('expired', 'expired')).toBe('accountsUsage.retryLoginStillExpired');
  });

  it('retryLoginResultKey_sesionVigente_noEnseñaNada', () => {
    expect(retryLoginResultKey('logged_in', 'logged_in')).toBeNull();
  });

  it('retryLoginResultKey_sinComprobarTodavia_noEnseñaNada', () => {
    expect(retryLoginResultKey('expired', null)).toBeNull();
    expect(retryLoginResultKey('logged_out', null)).toBeNull();
  });

  it('retryLoginResultKey_elEstadoCambioDespuesDeComprobar_noEnseñaLaLineaVieja', () => {
    // Se comprobó con la sesión vigente y más tarde caducó: esa comprobación no dice nada de la caducada.
    expect(retryLoginResultKey('expired', 'logged_in')).toBeNull();
  });
});

describe('refreshLoginResultKey', () => {
  it.each([
    ['renewed', 'accountsUsage.refreshLoginResult.renewed'],
    ['fresh', 'accountsUsage.refreshLoginResult.fresh'],
    ['rejected', 'accountsUsage.refreshLoginResult.rejected'],
    ['unavailable', 'accountsUsage.refreshLoginResult.unavailable'],
    ['no-session', 'accountsUsage.refreshLoginResult.noSession'],
    ['off', 'accountsUsage.refreshLoginResult.off'],
  ] as const)('refreshLoginResultKey_cadaResultado_devuelveSuClave (%s)', (outcome, key) => {
    expect(refreshLoginResultKey(outcome)).toBe(key);
  });
});
