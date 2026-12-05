import { describe, expect, it, vi } from 'vitest';
import type { CachedProviderPlugins, ProviderPluginView } from '@shared/providerCapabilities';
import { createPluginsCacheStore, parsePluginsCache, pluginsCacheKey, type PluginsCacheStoreDeps } from './providerPluginsCache';

const PLUGIN: ProviderPluginView = {
  id: 'documents@marketplace',
  name: 'documents',
  version: '1.2.0',
  enabled: true,
  source: 'remote',
  marketplace: 'marketplace',
  components: [{ kind: 'skills', names: ['docx'] }],
};
const ENTRY: CachedProviderPlugins = { plugins: [PLUGIN], fetchedAt: 1_765_000_000_000 };
const PATH = 'C:\\datos\\provider-plugins-cache.json';

function memoryStore(initial: string | null = null, over: Partial<PluginsCacheStoreDeps> = {}) {
  let text = initial;
  const warn = vi.fn<(message: string) => void>();
  const store = createPluginsCacheStore({
    path: PATH,
    readFile: () => text,
    writeFile: (_path, data) => {
      text = data;
    },
    warn,
    ...over,
  });
  return { store, warn, text: () => text };
}

describe('pluginsCacheKey', () => {
  it('pluginsCacheKey_mismoHomeEnOtroProveedor_daClavesDistintas', () => {
    expect(pluginsCacheKey('codex', 'C:\\a')).not.toBe(pluginsCacheKey('agy', 'C:\\a'));
  });

  it('pluginsCacheKey_dosHomes_daClavesDistintas', () => {
    expect(pluginsCacheKey('codex', 'C:\\a')).not.toBe(pluginsCacheKey('codex', 'C:\\b'));
  });
});

describe('parsePluginsCache', () => {
  it('parsePluginsCache_sinFichero_devuelveVacioSinAvisar', () => {
    const warn = vi.fn();

    expect(parsePluginsCache(null, warn)).toEqual({});
    expect(warn).not.toHaveBeenCalled();
  });

  it('parsePluginsCache_ficheroValido_devuelveLasEntradas', () => {
    const warn = vi.fn();

    expect(parsePluginsCache(JSON.stringify({ k: ENTRY }), warn)).toEqual({ k: ENTRY });
    expect(warn).not.toHaveBeenCalled();
  });

  it('parsePluginsCache_textoQueNoEsJson_avisaYDevuelveVacio', () => {
    const warn = vi.fn();

    expect(parsePluginsCache('{ roto', warn)).toEqual({});
    expect(warn).toHaveBeenCalledOnce();
  });

  it.each([
    ['sin_fecha', { k: { plugins: [] } }],
    ['fecha_no_numerica', { k: { plugins: [], fetchedAt: 'ayer' } }],
    ['plugin_sin_nombre', { k: { plugins: [{ id: 'x' }], fetchedAt: 1 } }],
    ['no_es_objeto', [1, 2]],
  ])('parsePluginsCache_formaInesperada_%s_avisaYDevuelveVacio', (_name, value) => {
    const warn = vi.fn();

    expect(parsePluginsCache(JSON.stringify(value), warn)).toEqual({});
    expect(warn).toHaveBeenCalledOnce();
  });
});

describe('createPluginsCacheStore', () => {
  it('read_sinFichero_devuelveNull', () => {
    expect(memoryStore().store.read('k')).toBeNull();
  });

  it('write_luegoRead_devuelveLoGuardado', () => {
    const { store } = memoryStore();

    store.write('k', ENTRY);

    expect(store.read('k')).toEqual(ENTRY);
  });

  it('write_otraClave_conservaLasDemas', () => {
    const { store } = memoryStore();
    const other: CachedProviderPlugins = { plugins: [], fetchedAt: 5 };

    store.write('a', ENTRY);
    store.write('b', other);

    expect(store.read('a')).toEqual(ENTRY);
    expect(store.read('b')).toEqual(other);
  });

  it('write_mismaClave_reemplazaLaAnterior', () => {
    const { store } = memoryStore();

    store.write('k', ENTRY);
    store.write('k', { plugins: [], fetchedAt: 9 });

    expect(store.read('k')).toEqual({ plugins: [], fetchedAt: 9 });
  });

  it('write_escribeEnLaRutaIndicada', () => {
    const writeFile = vi.fn<(path: string, text: string) => void>();
    const { store } = memoryStore(null, { writeFile });

    store.write('k', ENTRY);

    expect(writeFile).toHaveBeenCalledExactlyOnceWith(PATH, expect.stringContaining('documents@marketplace'));
  });

  it('write_fallaLaEscritura_avisaConElMotivoYNoLanza', () => {
    const { store, warn } = memoryStore(null, {
      writeFile: () => {
        throw new Error('EACCES');
      },
    });

    expect(() => store.write('k', ENTRY)).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EACCES'));
  });

  it('read_ficheroCorrupto_avisaYDevuelveNull', () => {
    const { store, warn } = memoryStore('{ roto');

    expect(store.read('k')).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
  });

  it('read_fallaLaLectura_avisaConElMotivoYDevuelveNull', () => {
    const { store, warn } = memoryStore(null, {
      readFile: () => {
        throw new Error('EBUSY');
      },
    });

    expect(store.read('k')).toBeNull();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('EBUSY'));
  });

  it('write_ficheroCorrupto_loReescribeSoloConLaEntradaNueva', () => {
    const { store, text } = memoryStore('{ roto');

    store.write('k', ENTRY);

    expect(JSON.parse(text() as string)).toEqual({ k: ENTRY });
  });
});
