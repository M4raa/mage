import { describe, expect, it } from 'vitest';
import { decodeGuiState, encodeGuiState, restoreWithRecovery, settingsMismatchFields, stopGuiSession, waitForRestoredState } from './guiCheckState.mjs';

describe('guiCheckState', () => {
  it('stop_sesionFicticiaOYaCerrada_limpiezaIdempotente', async () => {
    await expect(stopGuiSession(async () => {
      throw new Error("Error invoking remote method 'session:stop': Error: Sesion inexistente: v39-session");
    }, 'v39-session')).resolves.toBeUndefined();
  });

  it('stop_falloRealOAusenciaDeOtraSesion_noOcultaElError', async () => {
    for (const message of ['IPC desconectado', 'Sesion inexistente: otra-sesion']) {
      const error = new Error(message);
      await expect(stopGuiSession(async () => { throw error; }, 'v39-session')).rejects.toBe(error);
    }
  });

  it('restauracion_ajustesQueLleganTarde_esperaALaCondicionSinFallar', async () => {
    const lecturas = [['settings(uiScale)'], ['settings(uiScale)'], []];
    let llamadas = 0;

    await expect(waitForRestoredState(async () => lecturas[Math.min(llamadas++, lecturas.length - 1)], { timeoutMs: 1_000, pollMs: 1 })).resolves.toBeUndefined();

    expect(llamadas).toBe(3);
  });

  it('restauracion_ajustesQueNoVuelven_lanzaConLasClavesTrasElTope', async () => {
    await expect(waitForRestoredState(async () => ['settings(uiScale)'], { timeoutMs: 20, pollMs: 5 }))
      .rejects.toThrow('Estado GUI sin restaurar: settings(uiScale)');
  });

  it('restoreWithRecovery_restauracionCorrecta_noLaRepite', async () => {
    let llamadas = 0;

    await expect(restoreWithRecovery(async () => { llamadas += 1; })).resolves.toBeUndefined();

    expect(llamadas).toBe(1);
  });

  it('restoreWithRecovery_fallaUnaVezYElReintentoVa_lanzaLaCausaYDejaElEstadoRecuperado', async () => {
    const causa = new Error('locator.waitFor: Timeout 30000ms exceeded.');
    let llamadas = 0;

    const error = await restoreWithRecovery(async () => { llamadas += 1; if (llamadas === 1) throw causa; }).catch((e) => e);

    expect(llamadas).toBe(2);
    expect(error).toBeInstanceOf(Error);
    expect(error.cause).toBe(causa);
    expect(error.message).toContain('locator.waitFor: Timeout 30000ms exceeded.');
    expect(error.message).toContain('recuperado');
  });

  it('restoreWithRecovery_fallanLosDosIntentos_lanzaAmbosErrores', async () => {
    const primero = new Error('primero');
    const segundo = new Error('segundo');
    let llamadas = 0;

    const error = await restoreWithRecovery(async () => { llamadas += 1; throw llamadas === 1 ? primero : segundo; }).catch((e) => e);

    expect(llamadas).toBe(2);
    expect(error).toBeInstanceOf(AggregateError);
    expect(error.errors).toEqual([primero, segundo]);
    expect(error.message).toContain('primero');
    expect(error.message).toContain('segundo');
  });

  it('settingsMismatchFields_carpetaNuevaQueAnadeLaApp_noCuentaComoSinRestaurar', () => {
    const expected = { uiScale: 100, projectOrder: ['p:a', 'd:b'] };

    expect(settingsMismatchFields({ uiScale: 100, projectOrder: ['d:nueva', 'p:a', 'd:b'] }, expected)).toEqual([]);
  });

  it('settingsMismatchFields_ordenCambiadoOOtroCampo_loNombra', () => {
    const expected = { uiScale: 100, projectOrder: ['p:a', 'd:b'] };

    expect(settingsMismatchFields({ uiScale: 100, projectOrder: ['d:b', 'p:a'] }, expected)).toEqual(['projectOrder']);
    expect(settingsMismatchFields({ uiScale: 120, projectOrder: ['p:a', 'd:b'] }, expected)).toEqual(['uiScale']);
    expect(settingsMismatchFields({ uiScale: 100, projectOrder: ['p:a'] }, expected)).toEqual(['projectOrder']);
  });

  it('snapshot_estadoConSetsYMaps_conservaTiposYContenidoTrasCDP', () => {
    const state = { draft: { text: 'borrador anterior' }, expanded: new Set(['tab1']), sessions: new Map([['tab1', new Set(['req1'])]]) };

    const restored = decodeGuiState(encodeGuiState(state));

    expect(restored).toEqual(state);
    expect(restored.expanded.has('tab1')).toBe(true);
    expect(restored.sessions.get('tab1').has('req1')).toBe(true);
  });
});
