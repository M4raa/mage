import { describe, expect, it, vi, type Mock } from 'vitest';
import type { AccountLoginState, LoginStatus } from '@shared/accounts';
import { AUTO_RETRY_MS, LoginRenewal, REFRESH_SKIP_MARGIN_MS, type LoginRenewalDeps } from './loginRenewal';
import type { RenewResult } from './tokenRefreshService';

const DIR = '/home/u/.claude-work';
const NOW = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;
const EXPIRED_AT = NOW - HOUR_MS;

const state = (loginStatus: LoginStatus, expiresAt: number | null = null): AccountLoginState => ({ loginStatus, expiresAt });
const EXPIRED = state('expired', EXPIRED_AT);
const RENEWED = state('logged_in', NOW + 8 * HOUR_MS);

type TestDeps = LoginRenewalDeps & {
  readonly renew: Mock<LoginRenewalDeps['renew']>;
  readonly publish: Mock<LoginRenewalDeps['publish']>;
  readonly log: Mock<LoginRenewalDeps['log']>;
  clock: number;
};

// Estados que va devolviendo la lectura del disco, en orden (el último se repite).
function deps(states: readonly AccountLoginState[], result: RenewResult = { kind: 'renewed' }, enabled = true): TestDeps {
  let read = 0;
  const d: TestDeps = {
    readLoginState: () => states[Math.min(read++, states.length - 1)] ?? state('logged_out'),
    renew: vi.fn<LoginRenewalDeps['renew']>(async () => result),
    now: () => d.clock,
    log: vi.fn<LoginRenewalDeps['log']>(),
    publish: vi.fn<LoginRenewalDeps['publish']>(),
    enabled,
    clock: NOW,
  };
  return d;
}

// Deja correr la renovación que `observe` lanza en segundo plano.
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

describe('LoginRenewal.refresh', () => {
  it('refresh_configDirVacio_lanza', async () => {
    await expect(new LoginRenewal(deps([EXPIRED])).refresh('  ', 'button')).rejects.toThrow('"  "');
  });

  it('refresh_vigenteConMargen_devuelveFreshSinRenovar', async () => {
    const d = deps([state('logged_in', NOW + HOUR_MS)]);

    const outcome = await new LoginRenewal(d).refresh(DIR, 'button');

    expect(outcome).toBe('fresh');
    expect(d.renew).not.toHaveBeenCalled();
    expect(d.publish).not.toHaveBeenCalled();
  });

  it('refresh_caducaEnMenosDelMargen_renueva', async () => {
    const d = deps([state('logged_in', NOW + REFRESH_SKIP_MARGIN_MS), RENEWED]);

    const outcome = await new LoginRenewal(d).refresh(DIR, 'button');

    expect(outcome).toBe('renewed');
    expect(d.renew).toHaveBeenCalledWith(DIR);
  });

  it('refresh_sinTokens_devuelveNoSessionSinRenovar', async () => {
    const d = deps([state('logged_out')]);

    const outcome = await new LoginRenewal(d).refresh(DIR, 'button');

    expect(outcome).toBe('no-session');
    expect(d.renew).not.toHaveBeenCalled();
  });

  it('refresh_caducada_renuevaYPublicaElEstadoReleido', async () => {
    const d = deps([EXPIRED, RENEWED]);

    const outcome = await new LoginRenewal(d).refresh(DIR, 'button');

    expect(outcome).toBe('renewed');
    expect(d.publish).toHaveBeenCalledWith(DIR, RENEWED);
  });

  it('refresh_rechazada_publicaLoggedOut', async () => {
    const d = deps([EXPIRED], { kind: 'rejected' });

    const outcome = await new LoginRenewal(d).refresh(DIR, 'button');

    expect(outcome).toBe('rejected');
    expect(d.publish).toHaveBeenCalledWith(DIR, state('logged_out', EXPIRED_AT));
  });

  it('refresh_noDisponible_sigueExpiredYLoPublica', async () => {
    const d = deps([EXPIRED], { kind: 'unavailable' });

    const outcome = await new LoginRenewal(d).refresh(DIR, 'button');

    expect(outcome).toBe('unavailable');
    expect(d.publish).toHaveBeenCalledWith(DIR, EXPIRED);
  });

  it('refresh_sinRefreshToken_devuelveNoSession', async () => {
    const d = deps([EXPIRED], { kind: 'no-refresh-token' });

    expect(await new LoginRenewal(d).refresh(DIR, 'button')).toBe('no-session');
  });

  it('refresh_deshabilitada_devuelveOffSinRenovar', async () => {
    const d = deps([EXPIRED], { kind: 'renewed' }, false);

    const outcome = await new LoginRenewal(d).refresh(DIR, 'button');

    expect(outcome).toBe('off');
    expect(d.renew).not.toHaveBeenCalled();
  });

  it('refresh_lineaDelLog_diceDisparadorYResultadoSinToken', async () => {
    const button = deps([EXPIRED, RENEWED]);
    const detected = deps([EXPIRED], { kind: 'unavailable' });

    await new LoginRenewal(button).refresh(DIR, 'button');
    await new LoginRenewal(detected).refresh(DIR, 'detected');

    expect(button.log).toHaveBeenCalledWith('info', `Renovar sesión de ${DIR} (botón Refrescar sesión): antes expired, renovada, después logged_in`);
    expect(detected.log).toHaveBeenCalledWith('warn', `Renovar sesión de ${DIR} (caducada al leerla): antes expired, sin conexión con el servidor, después expired`);
    const lines = [...button.log.mock.calls, ...detected.log.mock.calls].map(([, message]) => message).join('\n');
    expect(lines).not.toMatch(/token\b|sk-|rt-|\d{13}/);
  });
});

describe('LoginRenewal.observe', () => {
  it('observe_rechazadaYMismoExpiresAt_devuelveLoggedOut', async () => {
    const d = deps([EXPIRED], { kind: 'rejected' });
    const renewal = new LoginRenewal(d);
    await renewal.refresh(DIR, 'button');

    expect(renewal.observe(DIR, EXPIRED)).toEqual(state('logged_out', EXPIRED_AT));
  });

  it('observe_rechazadaYFicheroNuevo_devuelveElDiscoYOlvidaLaHuella', async () => {
    const d = deps([EXPIRED], { kind: 'rejected' });
    const renewal = new LoginRenewal(d);
    await renewal.refresh(DIR, 'button');

    expect(renewal.observe(DIR, RENEWED)).toEqual(RENEWED);
    expect(renewal.observe(DIR, EXPIRED)).toEqual(EXPIRED);
  });

  it('observe_caducada_lanzaUnaRenovacionAutomatica', async () => {
    const d = deps([EXPIRED, RENEWED]);
    const renewal = new LoginRenewal(d);

    const effective = renewal.observe(DIR, EXPIRED);
    await settle();

    expect(effective).toEqual(EXPIRED);
    expect(d.renew).toHaveBeenCalledTimes(1);
    expect(d.publish).toHaveBeenCalledWith(DIR, RENEWED);
    expect(d.log).toHaveBeenCalledWith('info', expect.stringContaining('(caducada al leerla)'));
  });

  it('observe_caducadaDosVecesDentroDelPlazo_unaSolaRenovacion', async () => {
    const d = deps([EXPIRED], { kind: 'unavailable' });
    const renewal = new LoginRenewal(d);

    renewal.observe(DIR, EXPIRED);
    await settle();
    d.clock = NOW + AUTO_RETRY_MS - 1;
    renewal.observe(DIR, EXPIRED);
    await settle();

    expect(d.renew).toHaveBeenCalledTimes(1);
  });

  it('observe_caducadaPasadoElPlazo_vuelveAIntentar', async () => {
    const d = deps([EXPIRED], { kind: 'unavailable' });
    const renewal = new LoginRenewal(d);

    renewal.observe(DIR, EXPIRED);
    await settle();
    d.clock = NOW + AUTO_RETRY_MS;
    renewal.observe(DIR, EXPIRED);
    await settle();

    expect(d.renew).toHaveBeenCalledTimes(2);
  });

  it('observe_rechazada_noReintentaSola', async () => {
    const d = deps([EXPIRED], { kind: 'rejected' });
    const renewal = new LoginRenewal(d);

    renewal.observe(DIR, EXPIRED);
    await settle();
    d.clock = NOW + 2 * AUTO_RETRY_MS;
    const effective = renewal.observe(DIR, EXPIRED);
    await settle();

    expect(effective.loginStatus).toBe('logged_out');
    expect(d.renew).toHaveBeenCalledTimes(1);
  });

  it('observe_deshabilitada_noRenueva', async () => {
    const d = deps([EXPIRED], { kind: 'renewed' }, false);

    new LoginRenewal(d).observe(DIR, EXPIRED);
    await settle();

    expect(d.renew).not.toHaveBeenCalled();
  });

  it('observe_vigenteOSinSesion_noRenueva', async () => {
    const d = deps([RENEWED]);
    const renewal = new LoginRenewal(d);

    renewal.observe(DIR, RENEWED);
    renewal.observe(DIR, state('logged_out'));
    await settle();

    expect(d.renew).not.toHaveBeenCalled();
  });

  it('observe_renovacionQueLanza_loRegistraSinPropagar', async () => {
    const d = deps([EXPIRED]);
    d.renew.mockRejectedValueOnce(Object.assign(new Error('fallo con /ruta/secreta'), { code: 'EACCES' }));

    new LoginRenewal(d).observe(DIR, EXPIRED);
    await settle();

    expect(d.log).toHaveBeenCalledWith('warn', `No se pudo renovar la sesión de ${DIR}: Error EACCES`);
  });
});
