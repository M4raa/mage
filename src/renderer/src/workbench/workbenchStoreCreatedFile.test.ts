import { describe, expect, it, vi } from 'vitest';
import type { MageApi } from '@shared/ipc';
import { createWorkbenchStore } from './workbenchStore';
import { singleLeaf } from './splitLayout';
import { createdFilesOf } from './createdFilesView';
import type { Tab } from './types';

// `workbenchStore` carga `panelLayoutStore` de forma dinámica para revelar paneles: el doble cuenta esas llamadas.
const revealPanelById = vi.fn();
vi.mock('./panelLayoutStore', () => ({ usePanelLayoutStore: { getState: () => ({ revealPanelById }) } }));

const TAB: Tab = { id: 'a', accountId: 'C:\\Users\\u\\.claude', accountAlias: 'principal', cwd: 'C:\\proyecto', model: 'sonnet', provider: 'claude', title: 'Conversacion a' };

// Cualquier llamada al cliente IPC que el caso no declare lanza: un doble que se las traga esconde justo lo que se busca.
function strictMage(): MageApi {
  return new Proxy({} as MageApi, { get: (_target, prop: string) => () => { throw new Error(`El test no esperaba window.mage.${prop}`); } });
}

function storeWithActiveTab() {
  const store = createWorkbenchStore(strictMage());
  store.setState({ tabs: [TAB], activeTabId: 'a', splitLayout: singleLeaf('a'), sessionIdByChat: { a: 's-a' }, statusByChat: { a: 'streaming' } });
  return store;
}

function writeFile(store: ReturnType<typeof storeWithActiveTab>, path: string): void {
  const handle = store.getState().handleEvent;
  handle('s-a', { kind: 'tool_use', tool: { toolUseId: 'tu-1', toolName: 'Write', input: { file_path: path, content: '# Plan' } } });
  handle('s-a', { kind: 'tool_result', result: { toolUseId: 'tu-1', isError: false, output: 'File created successfully', durationMs: 5, file: { path, content: '# Plan', structuredPatch: null } } });
}

describe('handleEvent › fichero creado', () => {
  it('handleEvent_elAgenteCreaUnFichero_noRevelaElPanelDeFicheros', async () => {
    revealPanelById.mockClear();
    const store = storeWithActiveTab();

    writeFile(store, 'C:\\proyecto\\plan.md');
    await vi.dynamicImportSettled();

    expect(revealPanelById).not.toHaveBeenCalled();
  });

  it('handleEvent_elAgenteCreaUnFichero_sigueEnLaListaDelPanel', () => {
    const store = storeWithActiveTab();

    writeFile(store, 'C:\\proyecto\\plan.md');

    expect(createdFilesOf(store.getState().blocksByChat['a'] ?? []).map((f) => f.name)).toEqual(['plan.md']);
  });
});
