import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { runWhilePending } from './pendingCall.mjs';

const REFUSED_CODE = -32014;
const refusal = () => Object.assign(new Error('Se rechazó el emparejamiento'), { code: REFUSED_CODE });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

describe('runWhilePending', () => {
  let unhandled;
  const onUnhandled = (reason) => unhandled.push(reason);
  beforeEach(() => {
    unhandled = [];
    process.on('unhandledRejection', onUnhandled);
  });
  afterEach(() => process.off('unhandledRejection', onUnhandled));

  it('pendienteResuelve_duranteDevuelve_entregaAmbosValores', async () => {
    const pending = sleep(5).then(() => 'token');

    const result = await runWhilePending(pending, async () => 'clic');

    expect(result).toEqual(['token', 'clic']);
  });

  it('pendienteRechazaMientrasDurante_esperaDespues_lanzaSuErrorSinExcepcionNoCapturada', async () => {
    const pending = new Promise((_, reject) => setTimeout(() => reject(refusal()), 5));

    const run = runWhilePending(pending, () => sleep(40));

    await expect(run).rejects.toMatchObject({ code: REFUSED_CODE });
    await sleep(10);
    expect(unhandled).toEqual([]);
  });

  it('duranteFalla_pendienteSigueViva_lanzaElErrorDeDurante', async () => {
    const pending = new Promise(() => {});

    const run = runWhilePending(pending, async () => { throw new Error('el botón no apareció'); });

    await expect(run).rejects.toThrow('el botón no apareció');
  });

  it('duranteFalla_pendienteYaRechazo_elMensajeCuentaAmbos', async () => {
    const pending = Promise.reject(refusal());

    const run = runWhilePending(pending, async () => { await sleep(5); throw new Error('el botón no apareció'); });

    await expect(run).rejects.toThrow(/el botón no apareció.*Se rechazó el emparejamiento/);
    expect(unhandled).toEqual([]);
  });
});
