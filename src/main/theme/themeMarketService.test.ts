import { describe, expect, it, vi } from 'vitest';
import { localized } from '@shared/i18n/localizedText';
import { NOT_A_COLOR_THEME } from '@shared/themeMarket';
import { ThemeMarketService } from './themeMarketService';
import { buildZip } from './zipFixture';

// Respuesta minima de busqueda de Open VSX (solo lo que el servicio necesita).
function searchResponse(): Response {
  const body = JSON.stringify({
    extensions: [
      { namespace: 'dracula-theme', name: 'theme-dracula', version: '2.25.1', displayName: 'Dracula', downloadCount: 42 },
      { namespace: 'roto', name: 'sin-version' }, // descartado: le falta version
    ],
  });
  return new Response(body, { status: 200 });
}

describe('ThemeMarketService.search', () => {
  it('queryVacia_pideLosMasDescargadosSinFiltro', async () => {
    const fetchMock = vi.fn(async (_url: string) => searchResponse());
    const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch });

    await service.search('   ');

    const url = String(fetchMock.mock.calls[0]?.[0]);
    expect(url).not.toContain('query=');
    expect(url).toContain('sortBy=downloadCount');
    expect(url).toContain('category=Themes');
  });

  it('conQuery_laCodificaEnLaUrl', async () => {
    const fetchMock = vi.fn(async (_url: string) => searchResponse());
    const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch });

    await service.search('one dark');

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('query=one%20dark');
  });

  it('descartaExtensionesIncompletas', async () => {
    const fetchMock = vi.fn(async (_url: string) => searchResponse());
    const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch });

    const items = await service.search('dracula');

    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ namespace: 'dracula-theme', name: 'theme-dracula', downloadCount: 42 });
  });

  it('sinOffset_noLoMeteEnLaUrl', async () => {
    const fetchMock = vi.fn(async (_url: string) => searchResponse());
    const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch });

    await service.search('dracula');

    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('offset=');
  });

  it('conOffset_loAnadeALaUrl', async () => {
    const fetchMock = vi.fn(async (_url: string) => searchResponse());
    const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch });

    await service.search('dracula', 100);

    expect(String(fetchMock.mock.calls[0]?.[0])).toContain('offset=100');
  });

  it('offsetNegativo_lanzaConElValorRecibido', async () => {
    const fetchMock = vi.fn(async (_url: string) => searchResponse());
    const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch });

    await expect(service.search('dracula', -1)).rejects.toThrow(/-1/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('respuestaNoOk_lanzaConElEstadoYLaUrl', async () => {
    const fetchMock = vi.fn(async (_url: string) => new Response('nope', { status: 503 }));
    const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch });

    await expect(service.search('dracula')).rejects.toThrow(/503/);
    await expect(service.search('dracula')).rejects.toThrow(expect.objectContaining({ localized: expect.objectContaining({ key: 'errors.theme.openVsxStatus', values: expect.objectContaining({ status: '503' }) }) }));
  });
});

const META_URL = 'https://open-vsx.org/api/vscode/theme-defaults/1.0.0';
const MANIFEST_URL = 'https://cdn.test/package.json';
const DOWNLOAD_URL = 'https://cdn.test/theme-defaults.vsix';
const FETCH_PARAMS = { namespace: 'vscode', name: 'theme-defaults', version: '1.0.0' };

// Open VSX falso: la ficha, el manifest y el `.vsix` (un ZIP en memoria). Cuenta cuántas veces se baja el `.vsix`.
function fakeOpenVsx(manifest: unknown, vsixFiles: Parameters<typeof buildZip>[0], warn: (message: string) => void = () => undefined) {
  const downloads: string[] = [];
  const fetchMock = vi.fn(async (url: string) => {
    if (url === META_URL) return new Response(JSON.stringify({ files: { manifest: MANIFEST_URL, download: DOWNLOAD_URL } }));
    if (url === MANIFEST_URL) return new Response(JSON.stringify(manifest));
    if (url === DOWNLOAD_URL) {
      downloads.push(url);
      return new Response(new Uint8Array(buildZip(vsixFiles)));
    }
    return new Response('no existe', { status: 404 });
  });
  const service = new ThemeMarketService({ fetch: fetchMock as unknown as typeof globalThis.fetch, warn });
  return { service, downloads };
}

const DARK_FILE = { name: 'extension/themes/dark.json', content: '{"type":"dark","colors":{"editor.background":"#111111"}}' };
const LIGHT_FILE = { name: 'extension/themes/light.json', content: '{"type":"light","colors":{"editor.background":"#ffffff"}}' };
const TWO_THEMES = {
  contributes: {
    themes: [
      { label: 'Dark Modern', uiTheme: 'vs-dark', path: './themes/dark.json' },
      { label: 'Light Modern', uiTheme: 'vs', path: './themes/light.json' },
    ],
  },
};

describe('ThemeMarketService.fetchThemes', () => {
  it('fetchThemes_variasContribuciones_unaPorCadaUnaConSuRuta', async () => {
    // Arrange
    const { service } = fakeOpenVsx(TWO_THEMES, [DARK_FILE, LIGHT_FILE]);

    // Act
    const themes = await service.fetchThemes(FETCH_PARAMS);

    // Assert
    expect(themes.map((theme) => theme.label)).toEqual(['Dark Modern', 'Light Modern']);
    expect(themes.map((theme) => theme.path)).toEqual(['./themes/dark.json', './themes/light.json']);
    expect(themes.map((theme) => theme.colors['editor.background'])).toEqual(['#111111', '#ffffff']);
    expect(themes.map((theme) => theme.type)).toEqual(['dark', 'light']);
  });

  it('fetchThemes_unaContribucion_unResultado', async () => {
    const manifest = { contributes: { themes: [{ label: 'Dracula', uiTheme: 'vs-dark', path: './themes/dark.json' }] } };
    const { service } = fakeOpenVsx(manifest, [DARK_FILE]);

    const themes = await service.fetchThemes(FETCH_PARAMS);

    expect(themes).toHaveLength(1);
    expect(themes[0]).toMatchObject({ label: 'Dracula', path: './themes/dark.json' });
  });

  it('fetchThemes_contribucionSinPath_seSalta', async () => {
    const manifest = { contributes: { themes: [{ label: 'Sin ruta', uiTheme: 'vs' }, { label: 'Con ruta', path: './themes/light.json' }, null] } };
    const { service } = fakeOpenVsx(manifest, [LIGHT_FILE]);

    const themes = await service.fetchThemes(FETCH_PARAMS);

    expect(themes.map((theme) => theme.label)).toEqual(['Con ruta']);
  });

  it('fetchThemes_sinTemasDeColor_errorNotAColorTheme', async () => {
    const { service, downloads } = fakeOpenVsx({ contributes: { iconThemes: [{ id: 'iconos', path: './icons.json' }] } }, []);

    await expect(service.fetchThemes(FETCH_PARAMS)).rejects.toThrow(NOT_A_COLOR_THEME);
    expect(downloads).toHaveLength(0);
  });

  it('fetchThemes_varianteRota_seSaltaYQuedanLasDemas', async () => {
    // Arrange: la variante clara no está en el paquete
    const warn = vi.fn();
    const { service } = fakeOpenVsx(TWO_THEMES, [DARK_FILE], warn);

    // Act
    const themes = await service.fetchThemes(FETCH_PARAMS);

    // Assert
    expect(themes.map((theme) => theme.label)).toEqual(['Dark Modern']);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain('./themes/light.json');
  });

  it('fetchThemes_todasRotas_falla', async () => {
    const warn = vi.fn();
    const { service } = fakeOpenVsx(TWO_THEMES, [], warn);

    await expect(service.fetchThemes(FETCH_PARAMS)).rejects.toThrow(/themes\/dark\.json/);
    expect(warn).toHaveBeenCalledTimes(2);
  });

  it('fetchThemes_bajaElVsixUnaSolaVez', async () => {
    const { service, downloads } = fakeOpenVsx(TWO_THEMES, [DARK_FILE, LIGHT_FILE]);

    await service.fetchThemes(FETCH_PARAMS);

    expect(downloads).toHaveLength(1);
  });
});
