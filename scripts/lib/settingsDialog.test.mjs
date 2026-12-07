import { afterEach, describe, expect, it } from 'vitest';
import { isSettingsPainted, openSettingsDialog } from './settingsDialog.mjs';

const MODAL = '[role="dialog"][aria-modal="true"]';

function fakePage() {
  const calls = [];
  return {
    calls,
    keyboard: { press: async (key) => calls.push({ kind: 'press', key }) },
    waitForFunction: async (fn, arg, options) => calls.push({ kind: 'wait', fn, arg, options }),
  };
}

// Un DOM mínimo: solo lo que la condición consulta (el diálogo, su pestaña elegida y su panel).
function fakeDocument({ selectedTabId = null, panelLabelledBy = null, withDialog = true }) {
  const tab = selectedTabId === null ? null : { id: selectedTabId };
  const panel = panelLabelledBy === null ? null : { getAttribute: (name) => (name === 'aria-labelledby' ? panelLabelledBy : null) };
  const dialog = {
    querySelector: (selector) => (selector.includes('role="tab"') ? tab : selector.includes('role="tabpanel"') ? panel : null),
  };
  return { querySelector: (selector) => (withDialog && selector === `${MODAL}[aria-labelledby="settings-title"]` ? dialog : null) };
}

describe('settingsDialog', () => {
  afterEach(() => {
    delete globalThis.document;
  });

  it('openSettingsDialog_ctrlComa_esperaAlContenidoConElTopeRecibido', async () => {
    const page = fakePage();

    await openSettingsDialog(page, { modal: MODAL, timeoutMs: 30_000 });

    expect(page.calls.map((c) => c.kind)).toEqual(['press', 'wait']);
    expect(page.calls[0].key).toBe('Control+Comma');
    expect(page.calls[1].fn).toBe(isSettingsPainted);
    expect(page.calls[1].arg).toBe(MODAL);
    expect(page.calls[1].options).toEqual({ timeout: 30_000 });
  });

  it('openSettingsDialog_sinTope_lanzaConElValorRecibido', async () => {
    await expect(openSettingsDialog(fakePage(), { modal: MODAL, timeoutMs: 0 })).rejects.toThrow('timeoutMs invalido: 0');
  });

  it('isSettingsPainted_sinDialogo_esFalso', () => {
    globalThis.document = fakeDocument({ withDialog: false });

    expect(isSettingsPainted(MODAL)).toBe(false);
  });

  it('isSettingsPainted_dialogoSinPanelDeLaSeccion_esFalso', () => {
    globalThis.document = fakeDocument({ selectedTabId: 'settings-tab-providers', panelLabelledBy: null });

    expect(isSettingsPainted(MODAL)).toBe(false);
  });

  it('isSettingsPainted_panelDeOtraSeccion_esFalso', () => {
    globalThis.document = fakeDocument({ selectedTabId: 'settings-tab-providers', panelLabelledBy: 'settings-tab-appearance' });

    expect(isSettingsPainted(MODAL)).toBe(false);
  });

  it('isSettingsPainted_pestanaElegidaYSuPanel_esVerdadero', () => {
    globalThis.document = fakeDocument({ selectedTabId: 'settings-tab-providers', panelLabelledBy: 'settings-tab-providers' });

    expect(isSettingsPainted(MODAL)).toBe(true);
  });
});
