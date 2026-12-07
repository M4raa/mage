import { describe, expect, it, vi } from 'vitest';
import type { MageApi } from '@shared/ipc';
import { createWorkbenchStore } from './workbenchStore';
import { singleLeaf } from './splitLayout';
import type { Tab } from './types';

const SCRATCH_ROOT = 'C:\\tmp\\scratch';
const FRESH_SCRATCH = `${SCRATCH_ROOT}\\6f1c2d3e`;

const projectTab = (over: Partial<Tab> = {}): Tab => ({
  id: 'a', accountId: 'C:\\Users\\u\\.claude', accountAlias: 'principal', cwd: 'C:\\proyecto', model: 'sonnet', provider: 'claude', title: 'proyecto', ...over,
});

// Cualquier llamada al cliente IPC que el caso no declare lanza: un doble que se las traga esconde justo lo que se busca.
function fakeMage(over: Partial<MageApi> = {}): MageApi {
  return new Proxy({ ...over } as MageApi, {
    get: (target, prop: string) => (prop in target ? (target as unknown as Record<string, unknown>)[prop] : () => { throw new Error(`El test no esperaba window.mage.${prop}`); }),
  });
}

function storeWith(tab: Tab, sessionId?: string) {
  const getScratchDir = vi.fn().mockResolvedValue(FRESH_SCRATCH);
  const store = createWorkbenchStore(fakeMage({
    getScratchDir, getScratchRoot: vi.fn().mockResolvedValue(SCRATCH_ROOT), getScratchRoots: vi.fn().mockResolvedValue([SCRATCH_ROOT]),
    saveWorkspace: vi.fn().mockResolvedValue(undefined),
  }));
  store.setState({
    tabs: [tab], activeTabId: tab.id, splitLayout: singleLeaf(tab.id),
    sessionIdByChat: sessionId === undefined ? {} : { [tab.id]: sessionId },
  });
  return { store, getScratchDir };
}

describe('resetActiveCwdToScratch', () => {
  it('resetActiveCwdToScratch_carpetaElegida_vuelveAUnaCarpetaTemporalSinTituloDerivado', async () => {
    const { store } = storeWith(projectTab());

    await store.getState().resetActiveCwdToScratch('a');

    const tab = store.getState().tabs[0];
    expect(tab?.cwd).toBe(FRESH_SCRATCH);
    expect(tab?.title).toBe('');
  });

  it('resetActiveCwdToScratch_tituloEscritoAMano_loConserva', async () => {
    const { store } = storeWith(projectTab({ title: 'Mi plan' }));

    await store.getState().resetActiveCwdToScratch('a');

    expect(store.getState().tabs[0]).toMatchObject({ cwd: FRESH_SCRATCH, title: 'Mi plan' });
  });

  it('resetActiveCwdToScratch_yaEnScratchpad_noAcunaOtraCarpeta', async () => {
    const inScratch = `${SCRATCH_ROOT}\\ya-existente`;
    const { store, getScratchDir } = storeWith(projectTab({ cwd: inScratch, title: '' }));

    await store.getState().resetActiveCwdToScratch('a');

    expect(getScratchDir).not.toHaveBeenCalled();
    expect(store.getState().tabs[0]?.cwd).toBe(inScratch);
  });

  it('resetActiveCwdToScratch_conSesionViva_lanzaYNoCambiaLaCarpeta', async () => {
    const { store } = storeWith(projectTab(), 's-a');

    await expect(store.getState().resetActiveCwdToScratch('a')).rejects.toThrow('No se puede cambiar la carpeta');

    expect(store.getState().tabs[0]?.cwd).toBe('C:\\proyecto');
  });
});
