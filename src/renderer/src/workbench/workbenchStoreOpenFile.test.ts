import { describe, expect, it, vi } from 'vitest';
import type { MageApi } from '@shared/ipc';
import { createWorkbenchStore } from './workbenchStore';

// `workbenchStore` carga `panelLayoutStore` de forma dinámica para revelar paneles: el doble absorbe esa llamada.
vi.mock('./panelLayoutStore', () => ({ usePanelLayoutStore: { getState: () => ({ revealPanelById: vi.fn() }) } }));

// Cualquier llamada al cliente IPC lanza: abrir un fichero en el panel no debe tocar main.
function strictMage(): MageApi {
  return new Proxy({} as MageApi, { get: (_target, prop: string) => () => { throw new Error(`El test no esperaba window.mage.${prop}`); } });
}

describe('openFileInPanel', () => {
  it('openFileInPanel_conLinea_guardaLaLineaEnElDestino', () => {
    const store = createWorkbenchStore(strictMage());

    store.getState().openFileInPanel('a', 'file:C:\\proyecto\\src\\app.ts', 42);

    expect(store.getState().documentTarget).toMatchObject({ tabId: 'a', docId: 'file:C:\\proyecto\\src\\app.ts', key: '', line: 42 });
  });

  it('openFileInPanel_sinLinea_lineaNull', () => {
    const store = createWorkbenchStore(strictMage());

    store.getState().openFileInPanel('a', 'file:C:\\proyecto\\src\\app.ts');

    expect(store.getState().documentTarget?.line).toBeNull();
  });
});
