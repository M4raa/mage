import { describe, expect, it } from 'vitest';
import { waitForFile } from './waitForFile.mjs';

const FILE = 'C:/perfil/app-settings.json';
const FAST = { timeoutMs: 60, pollIntervalMs: 5 };

// Devuelve los textos en orden y repite el último: simula un fichero que se va escribiendo.
function readSequence(...texts) {
  let index = 0;
  return () => texts[Math.min(index++, texts.length - 1)];
}

describe('waitForFile', () => {
  it('waitForFile_cumpleAlInstante_devuelveElTexto', async () => {
    const text = await waitForFile(FILE, (t) => t.includes('"a":1'), { ...FAST, read: () => '{"a":1}' });

    expect(text).toBe('{"a":1}');
  });

  it('waitForFile_cumpleTrasVariasLecturas_devuelveElTextoQueCumple', async () => {
    const read = readSequence(null, '{"a":0}', '{"a":1}');

    const text = await waitForFile(FILE, (t) => JSON.parse(t).a === 1, { ...FAST, read });

    expect(text).toBe('{"a":1}');
  });

  it('waitForFile_seAgotaSinCumplirse_lanzaConElFicheroYElUltimoTexto', async () => {
    const read = readSequence('{"a":0}', '{"a":2}');

    const wait = waitForFile(FILE, (t) => JSON.parse(t).a === 1, { ...FAST, read });

    await expect(wait).rejects.toThrow(FILE);
    await expect(waitForFile(FILE, (t) => JSON.parse(t).a === 1, { ...FAST, read })).rejects.toThrow('{"a":2}');
  });

  it('waitForFile_ficheroQueNoAparece_lanzaDiciendoQueNoExiste', async () => {
    const wait = waitForFile(FILE, () => true, { ...FAST, read: () => null });

    await expect(wait).rejects.toThrow('no existe');
  });

  it('waitForFile_ultimoTextoLargo_loRecortaEnElMensaje', async () => {
    const long = 'x'.repeat(10_000);

    const error = await waitForFile(FILE, () => false, { ...FAST, read: () => long }).catch((e) => e);

    expect(error).toBeInstanceOf(Error);
    expect(error.message.length).toBeLessThan(3_000);
    expect(error.message).toContain('recortado');
  });

  it.each([
    [{ timeoutMs: 0, pollIntervalMs: 5 }],
    [{ timeoutMs: 60, pollIntervalMs: -1 }],
    [{ timeoutMs: undefined, pollIntervalMs: 5 }],
  ])('waitForFile_plazosNoValidos_lanzaConLosValores %#', async (opts) => {
    const wait = waitForFile(FILE, () => true, { ...opts, read: () => '{}' });

    await expect(wait).rejects.toThrow(`timeoutMs=${opts.timeoutMs}`);
  });
});
