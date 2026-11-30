import { describe, expect, it, vi } from 'vitest';
import type { LoginStatus } from '@shared/accounts';
import { refreshAccountLogin, type RefreshAccountLoginDeps } from './refreshAccountLogin';

const DIR = '/home/u/.claude-work';
const MODELS = [{ id: 'sonnet', label: 'Sonnet' }, { id: 'opus', label: 'Opus' }] as const;

// Estado del disco que va devolviendo la lectura, en orden (el último se repite).
function deps(statuses: readonly LoginStatus[], probeModels: RefreshAccountLoginDeps['probeModels']): RefreshAccountLoginDeps & { log: ReturnType<typeof vi.fn> } {
  let read = 0;
  return {
    readLoginStatus: () => statuses[Math.min(read++, statuses.length - 1)] ?? 'logged_out',
    probeModels,
    log: vi.fn(),
  };
}

describe('refreshAccountLogin', () => {
  it('refreshAccountLogin_vigenteEnDisco_noLanzaElSondeo', async () => {
    const probeModels = vi.fn(async () => MODELS);
    const d = deps(['logged_in'], probeModels);

    const result = await refreshAccountLogin(d, DIR);

    expect(result).toBeNull();
    expect(probeModels).not.toHaveBeenCalled();
    expect(d.log).toHaveBeenCalledWith('info', `Refrescar sesión de ${DIR}: antes logged_in, saltado: vigente en disco, después logged_in`);
  });

  it('refreshAccountLogin_caducada_lanzaElSondeoYLoAnota', async () => {
    const probeModels = vi.fn(async () => MODELS);
    const d = deps(['expired', 'logged_in'], probeModels);

    const result = await refreshAccountLogin(d, DIR);

    expect(result).toBe(MODELS);
    expect(probeModels).toHaveBeenCalledWith(DIR);
    expect(d.log).toHaveBeenCalledWith('info', `Refrescar sesión de ${DIR}: antes expired, sondeo con 2 modelos, después logged_in`);
  });

  it('refreshAccountLogin_sondeoSinRespuesta_loAnotaSinLanzar', async () => {
    const d = deps(['expired'], async () => null);

    expect(await refreshAccountLogin(d, DIR)).toBeNull();
    expect(d.log).toHaveBeenCalledWith('warn', `Refrescar sesión de ${DIR}: antes expired, sondeo fallido: el CLI no respondió, después expired`);
  });

  it('refreshAccountLogin_sondeoFallido_loAnotaYLanza', async () => {
    const d = deps(['expired'], async () => {
      throw new Error('spawn ENOENT');
    });

    await expect(refreshAccountLogin(d, DIR)).rejects.toThrow('spawn ENOENT');
    expect(d.log).toHaveBeenCalledWith('warn', `Refrescar sesión de ${DIR}: antes expired, sondeo fallido: spawn ENOENT, después expired`);
  });
});
