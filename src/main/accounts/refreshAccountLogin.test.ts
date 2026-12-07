import { describe, expect, it, vi, type Mock } from 'vitest';
import type { LoginStatus } from '@shared/accounts';
import { REFRESH_SKIP_MARGIN_MS, refreshAccountLogin, type RefreshAccountLoginDeps } from './refreshAccountLogin';

const DIR = '/home/u/.claude-work';
const MODELS = [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }] as const;
const NOW = 1_800_000_000_000;
const HOUR_MS = 60 * 60 * 1000;

type DiskState = { readonly status: LoginStatus; readonly expiresAt: number | null };
const state = (status: LoginStatus, expiresAt: number | null = null): DiskState => ({ status, expiresAt });

// Estado del disco que va devolviendo la lectura, en orden (el último se repite).
function deps(states: readonly DiskState[], probeModels: RefreshAccountLoginDeps['probeModels']): RefreshAccountLoginDeps & { log: Mock<RefreshAccountLoginDeps['log']> } {
  let read = 0;
  return {
    readLoginState: () => states[Math.min(read++, states.length - 1)] ?? state('logged_out'),
    now: () => NOW,
    probeModels,
    log: vi.fn<RefreshAccountLoginDeps['log']>(),
  };
}

describe('refreshAccountLogin', () => {
  it('refresh_vigenteConMargen_salta', async () => {
    const probeModels = vi.fn(async () => MODELS);
    const d = deps([state('logged_in', NOW + HOUR_MS)], probeModels);

    const result = await refreshAccountLogin(d, DIR);

    expect(result).toBeNull();
    expect(probeModels).not.toHaveBeenCalled();
    expect(d.log).toHaveBeenCalledWith('info', `Refrescar sesión de ${DIR}: antes logged_in, saltado: vigente en disco, después logged_in`);
  });

  it('refresh_caducaDentroDelMargen_lanzaElSondeo', async () => {
    const probeModels = vi.fn(async () => MODELS);
    const d = deps([state('logged_in', NOW + REFRESH_SKIP_MARGIN_MS)], probeModels);

    await refreshAccountLogin(d, DIR);

    expect(probeModels).toHaveBeenCalledWith(DIR);
    expect(d.log).toHaveBeenCalledWith('info', `Refrescar sesión de ${DIR}: antes logged_in (caduca en menos de 5 min), sondeo con 2 modelos, después logged_in`);
  });

  it('refresh_sinExpiresAt_lanzaElSondeo', async () => {
    const probeModels = vi.fn(async () => MODELS);
    const d = deps([state('logged_in', null)], probeModels);

    await refreshAccountLogin(d, DIR);

    expect(probeModels).toHaveBeenCalledWith(DIR);
    expect(d.log).toHaveBeenCalledWith('info', `Refrescar sesión de ${DIR}: antes logged_in (sin caducidad legible), sondeo con 2 modelos, después logged_in`);
  });

  it.each([['texto', '2020-01-01'], ['NaN', Number.NaN], ['infinito', Number.POSITIVE_INFINITY]])('refresh_expiresAtNoNumerico_lanzaElSondeo (%s)', async (_nombre, expiresAt) => {
    const probeModels = vi.fn(async () => MODELS);
    const d = deps([{ status: 'logged_in', expiresAt: expiresAt as unknown as number }], probeModels);

    await refreshAccountLogin(d, DIR);

    expect(probeModels).toHaveBeenCalledWith(DIR);
    expect(d.log).toHaveBeenCalledWith('info', expect.stringContaining('(sin caducidad legible)'));
  });

  it('refreshAccountLogin_caducada_lanzaElSondeoYLoAnota', async () => {
    const probeModels = vi.fn(async () => MODELS);
    const d = deps([state('expired'), state('logged_in')], probeModels);

    const result = await refreshAccountLogin(d, DIR);

    expect(result).toBe(MODELS);
    expect(probeModels).toHaveBeenCalledWith(DIR);
    expect(d.log).toHaveBeenCalledWith('info', `Refrescar sesión de ${DIR}: antes expired, sondeo con 2 modelos, después logged_in`);
  });

  it('refreshAccountLogin_sondeoSinRespuesta_loAnotaSinLanzar', async () => {
    const d = deps([state('expired')], async () => null);

    expect(await refreshAccountLogin(d, DIR)).toBeNull();
    expect(d.log).toHaveBeenCalledWith('warn', `Refrescar sesión de ${DIR}: antes expired, sondeo fallido: el CLI no respondió, después expired`);
  });

  it('refreshAccountLogin_sondeoFallido_loAnotaYLanza', async () => {
    const fallo = Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    const d = deps([state('expired')], async () => {
      throw fallo;
    });

    await expect(refreshAccountLogin(d, DIR)).rejects.toBe(fallo);
    expect(d.log).toHaveBeenCalledWith('warn', `Refrescar sesión de ${DIR}: antes expired, sondeo fallido: Error ENOENT, después expired`);
  });

  it('refresh_sondeoLanzaConMensajeAjeno_noLoEscribe', async () => {
    const d = deps([state('expired')], async () => {
      throw new TypeError('salida del CLI con /ruta/secreta');
    });

    await expect(refreshAccountLogin(d, DIR)).rejects.toThrow('/ruta/secreta');

    const lines = d.log.mock.calls.map(([, message]) => String(message));
    expect(lines.some((line) => line.includes('/ruta/secreta'))).toBe(false);
    expect(lines).toContain(`Refrescar sesión de ${DIR}: antes expired, sondeo fallido: TypeError, después expired`);
  });

  it('refresh_estadoPosteriorIlegibleConMensajeAjeno_soloNombreDelError', async () => {
    let reads = 0;
    const d: RefreshAccountLoginDeps & { log: Mock<RefreshAccountLoginDeps['log']> } = {
      readLoginState: () => {
        if (reads++ > 0) throw new Error('Cuenta desconocida: "/ruta/secreta"');
        return state('expired');
      },
      now: () => NOW,
      probeModels: async () => null,
      log: vi.fn<RefreshAccountLoginDeps['log']>(),
    };

    await refreshAccountLogin(d, DIR);

    expect(d.log).toHaveBeenCalledWith('warn', `Refrescar sesión de ${DIR}: antes expired, sondeo fallido: el CLI no respondió, después ilegible (Error)`);
  });
});
