import { describe, expect, it, vi } from 'vitest';
import { localized } from '@shared/i18n/localizedText';
import { isOpenableDocument, OPENABLE_DOCUMENT_EXTENSIONS } from './openableExtensions';
import { isHttpsUrl, OpenWithService, type OpenWithDeps } from './openWithService';

function deps(overrides: Partial<OpenWithDeps> = {}): OpenWithDeps {
  return {
    reveal: vi.fn(),
    showSaveDialog: vi.fn(async () => '/dest/copia.txt'),
    copyFile: vi.fn(),
    fileExists: () => true,
    openPath: vi.fn(async () => ''),
    openExternal: vi.fn(async () => undefined),
    platform: 'win32',
    spawnDetached: vi.fn(),
    isCommandAvailable: () => false,
    env: { ProgramFiles: 'C:\\Program Files' },
    ...overrides,
  };
}

describe('isHttpsUrl', () => {
  it('isHttpsUrl_https_true', () => {
    expect(isHttpsUrl('https://status.claude.com')).toBe(true);
  });

  it('isHttpsUrl_esquemasPeligrososOLocales_false', () => {
    expect(isHttpsUrl('http://status.claude.com')).toBe(false);
    expect(isHttpsUrl('file:///C:/Windows/System32/calc.exe')).toBe(false);
    expect(isHttpsUrl('javascript:alert(1)')).toBe(false);
    expect(isHttpsUrl('ms-msdt:/id')).toBe(false);
  });

  it('isHttpsUrl_cadenaQueNoEsUrl_false', () => {
    expect(isHttpsUrl('')).toBe(false);
    expect(isHttpsUrl('status.claude.com')).toBe(false);
  });

  it('isHttpsUrl_esquemaEnMayusculas_true', () => {
    // El parser de URL normaliza el protocolo a minusculas: HTTPS sigue siendo https.
    expect(isHttpsUrl('HTTPS://status.claude.com')).toBe(true);
  });
});

describe('OpenWithService', () => {
  it('openExternal_urlHttps_laAbre', async () => {
    const d = deps();
    await new OpenWithService(d).openExternal('https://status.claude.com');

    expect(d.openExternal).toHaveBeenCalledWith('https://status.claude.com');
  });

  it('openExternal_esquemaNoHttps_lanzaYNoLlamaAlSo', async () => {
    const d = deps();

    await expect(new OpenWithService(d).openExternal('file:///C:/x.exe')).rejects.toThrow(/file:/);
    await expect(new OpenWithService(d).openExternal('file:///C:/x.exe')).rejects.toThrow(expect.objectContaining({ localized: localized('errors.os.httpsOnly', { url: JSON.stringify('file:///C:/x.exe') }) }));
    expect(d.openExternal).not.toHaveBeenCalled();
  });

  it('openAuthorizationUrl_https_laAbre', async () => {
    const d = deps();

    await new OpenWithService(d).openAuthorizationUrl('https://auth.example.com/authorize');

    expect(d.openExternal).toHaveBeenCalledWith('https://auth.example.com/authorize');
  });

  it('openAuthorizationUrl_httpLoopback_laAbre', async () => {
    const d = deps();
    const service = new OpenWithService(d);

    await service.openAuthorizationUrl('http://127.0.0.1:8123/cb');
    await service.openAuthorizationUrl('http://localhost:3000/auth');

    expect(d.openExternal).toHaveBeenCalledTimes(2);
  });

  it('openAuthorizationUrl_httpRemoto_lanzaSinAbrir', async () => {
    const d = deps();

    await expect(new OpenWithService(d).openAuthorizationUrl('http://example.com/auth')).rejects.toThrow(expect.objectContaining({ localized: localized('errors.os.httpsOnly', { url: JSON.stringify('http://example.com/auth') }) }));
    expect(d.openExternal).not.toHaveBeenCalled();
  });

  it('openAuthorizationUrl_esquemaFile_lanzaSinAbrir', async () => {
    const d = deps();

    await expect(new OpenWithService(d).openAuthorizationUrl('file:///C:/x.exe')).rejects.toThrow(/file:/);
    expect(d.openExternal).not.toHaveBeenCalled();
  });

  it('reveal_existingFile_callsReveal', () => {
    const d = deps();
    new OpenWithService(d).reveal('/tmp/a.txt');

    expect(d.reveal).toHaveBeenCalledWith('/tmp/a.txt');
  });

  it('reveal_missingFile_throwsWithPath', () => {
    const d = deps({ fileExists: () => false });

    expect(() => new OpenWithService(d).reveal('/tmp/x.txt')).toThrow(/\/tmp\/x\.txt/);
  });

  it('saveAs_userChoosesPath_copiesAndReturnsTrue', async () => {
    const d = deps({ showSaveDialog: vi.fn(async () => '/dest/copia.txt') });

    const saved = await new OpenWithService(d).saveAs('/tmp/a.txt');

    expect(saved).toBe(true);
    expect(d.copyFile).toHaveBeenCalledWith('/tmp/a.txt', '/dest/copia.txt');
  });

  it('saveAs_userCancels_returnsFalseAndDoesNotCopy', async () => {
    const d = deps({ showSaveDialog: vi.fn(async () => null) });

    const saved = await new OpenWithService(d).saveAs('/tmp/a.txt');

    expect(saved).toBe(false);
    expect(d.copyFile).not.toHaveBeenCalled();
  });

  it('saveAs_missingFile_throws', async () => {
    const d = deps({ fileExists: () => false });

    await expect(new OpenWithService(d).saveAs('/tmp/x.txt')).rejects.toThrow(/no existe/);
  });

  it('openPath_ok_llamaAOpenPathConLaRuta', async () => {
    const d = deps({ openPath: vi.fn(async () => '') });

    await new OpenWithService(d).openPath('/proj');

    expect(d.openPath).toHaveBeenCalledWith('/proj');
  });

  it('openPath_rutaVacia_lanza', async () => {
    await expect(new OpenWithService(deps()).openPath('  ')).rejects.toThrow(/vacia/i);
  });

  it('openPath_errorDelSO_lanzaConElMensaje', async () => {
    const d = deps({ openPath: vi.fn(async () => 'no such directory') });

    await expect(new OpenWithService(d).openPath('/no/existe')).rejects.toThrow(/no such directory/);
  });

});

describe('isOpenableDocument', () => {
  const FAMILIES: Readonly<Record<string, readonly string[]>> = {
    imagenes: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'tif', 'tiff', 'ico', 'heic', 'avif'],
    pdf: ['pdf'],
    textoYDatos: ['txt', 'md', 'markdown', 'csv', 'tsv', 'json', 'log', 'xml', 'yaml', 'yml'],
    ofimatica: ['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'odt', 'ods', 'odp', 'rtf'],
    multimedia: ['mp3', 'wav', 'ogg', 'flac', 'm4a', 'mp4', 'mov', 'webm', 'mkv', 'avi'],
  };

  it.each(Object.entries(FAMILIES))('isOpenableDocument_familia_%s_todasTrue', (_family, extensions) => {
    expect(extensions.filter((extension) => !isOpenableDocument(`/proj/informe.${extension}`))).toEqual([]);
  });

  it('isOpenableDocument_listaBlanca_noTieneNadaMasQueLasFamilias', () => {
    expect([...OPENABLE_DOCUMENT_EXTENSIONS].sort()).toEqual(Object.values(FAMILIES).flat().sort());
  });

  // Lo que NO está en la lista: ejecutables, accesos directos y atajos (un `.url` ejecuta su destino), scripts, código
  // fuente, páginas que ejecutan script en el navegador y cualquier tipo desconocido.
  it.each(['a.url', 'a.URL', 'a.appref-ms', 'a.py', 'a.html', 'a.htm', 'a.svg', 'a.exe', 'a.bat', 'a.ps1', 'a.sh', 'a.lnk', 'a.jar', 'a.webloc', 'a.terminal', 'a.ts', 'a.desconocido'])(
    'isOpenableDocument_%s_false',
    (name) => {
      expect(isOpenableDocument(`/proj/${name}`)).toBe(false);
    },
  );

  it('isOpenableDocument_sinExtension_false', () => {
    // En macOS un script con bit de ejecución y sin extensión lo abre Terminal y lo ejecuta.
    expect(isOpenableDocument('/proj/informe')).toBe(false);
    expect(isOpenableDocument('/proj/Makefile')).toBe(false);
  });

  it('isOpenableDocument_dobleExtension_mandaLaUltima', () => {
    expect(isOpenableDocument('/proj/informe.pdf.url')).toBe(false);
    expect(isOpenableDocument('/proj/script.bat.pdf')).toBe(true);
  });

  it('isOpenable_flujoAlternativoNtfs_noSeAbre', () => {
    expect(isOpenableDocument('C:\\a\\b.url:x.pdf')).toBe(false);
    expect(isOpenableDocument('b.url:x.pdf')).toBe(false);
    expect(isOpenableDocument('C:\\a\\b.pdf:Zone.Identifier')).toBe(false);
    expect(isOpenableDocument('C:\\a\\b.pdf')).toBe(true);
  });

  it('isOpenableDocument_mayusculas_true', () => {
    expect(isOpenableDocument('/proj/a.PDF')).toBe(true);
    expect(isOpenableDocument('C:\\proj\\Foto.JPG')).toBe(true);
  });

  it('isOpenableDocument_puntosYEspaciosFinales_seIgnoranComoWindows', () => {
    // Windows ignora los puntos y espacios del final: «a.pdf.» es «a.pdf» y «a.url.» es «a.url».
    expect(isOpenableDocument('C:\\proj\\a.pdf.')).toBe(true);
    expect(isOpenableDocument('C:\\proj\\a.pdf ')).toBe(true);
    expect(isOpenableDocument('C:\\proj\\a.url.')).toBe(false);
    expect(isOpenableDocument('C:\\proj\\a.url  ')).toBe(false);
  });

  it('isOpenableDocument_ficheroOcultoNombradoComoExtension_false', () => {
    // «.pdf» a secas es un fichero oculto sin extensión: no es un PDF.
    expect(isOpenableDocument('/proj/.pdf')).toBe(false);
  });

  it('isOpenableDocument_rutaVacia_false', () => {
    expect(isOpenableDocument('')).toBe(false);
  });
});

describe('OpenWithService.openOutside', () => {
  it('openOutside_batFile_revealsWithoutOpening', async () => {
    const d = deps();

    const result = await new OpenWithService(d).openOutside('/proj/run.bat');

    expect(result).toBe('revealed');
    expect(d.reveal).toHaveBeenCalledWith('/proj/run.bat');
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it.each(['informe.pdf.url', 'acceso.URL', 'app.appref-ms', 'tool.py', 'pagina.html', 'logo.svg', 'informe'])(
    'openOutside_%s_revealsWithoutOpening',
    async (name) => {
      const d = deps();

      const result = await new OpenWithService(d).openOutside(`/proj/${name}`);

      expect(result).toBe('revealed');
      expect(d.reveal).toHaveBeenCalledWith(`/proj/${name}`);
      expect(d.openPath).not.toHaveBeenCalled();
    },
  );

  it('openOutside_pdfFile_opensWithSystem', async () => {
    const d = deps();

    const result = await new OpenWithService(d).openOutside('/proj/informe.pdf');

    expect(result).toBe('opened');
    expect(d.openPath).toHaveBeenCalledWith('/proj/informe.pdf');
    expect(d.reveal).not.toHaveBeenCalled();
  });

  it('openOutside_missingProgramFile_throwsWithPathInsteadOfSilentlyDoingNothing', async () => {
    const d = deps({ fileExists: () => false });

    await expect(new OpenWithService(d).openOutside('/proj/run.sh')).rejects.toThrow(/\/proj\/run\.sh/);
    expect(d.openPath).not.toHaveBeenCalled();
  });

  it('openOutside_osError_throwsWithMessage', async () => {
    const d = deps({ openPath: vi.fn(async () => 'sin aplicación asociada') });

    await expect(new OpenWithService(d).openOutside('/proj/a.png')).rejects.toThrow(/sin aplicación asociada/);
  });
});

// Fase 9.2: el alta de cuenta abre el login en ventana PRIVADA. Si no la hay, se abre igual en el
// navegador por defecto y se DEVUELVE 'normal' para que la UI avise: en un navegador con sesion ya
// iniciada, autorizar da de alta la cuenta equivocada sin que nadie se entere.
describe('OpenWithService.openPrivate', () => {
  const URL_LOGIN = 'https://claude.com/cai/oauth/authorize?code=true&state=abc';

  it('openPrivate_esquemaNoHttps_lanza', async () => {
    await expect(new OpenWithService(deps()).openPrivate('file:///etc/passwd')).rejects.toThrow(/https/i);
  });

  it('openPrivate_chromeInstaladoEnWindows_lanzaConIncognitoYLaUrlComoArgumentoSuelto', async () => {
    const spawnDetached = vi.fn();
    const service = new OpenWithService(
      deps({
        platform: 'win32',
        env: { ProgramFiles: 'C:\\Program Files' },
        fileExists: (path) => path.endsWith('chrome.exe'),
        spawnDetached,
      }),
    );

    const how = await service.openPrivate(URL_LOGIN);

    expect(how).toBe('private');
    expect(spawnDetached).toHaveBeenCalledWith(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      ['--incognito', URL_LOGIN],
      expect.any(String),
    );
  });

  it('openPrivate_soloEdge_usaInprivateQueEsSuBanderaPropia', async () => {
    const spawnDetached = vi.fn();
    const service = new OpenWithService(
      deps({
        platform: 'win32',
        env: { ProgramFiles: 'C:\\Program Files' },
        fileExists: (path) => path.endsWith('msedge.exe'),
        spawnDetached,
      }),
    );

    await service.openPrivate(URL_LOGIN);

    expect(spawnDetached.mock.calls[0]?.[1]).toEqual(['--inprivate', URL_LOGIN]);
  });

  it('openPrivate_firefoxEnLinux_seBuscaEnElPathNoEnDisco', async () => {
    const spawnDetached = vi.fn();
    const service = new OpenWithService(
      deps({
        platform: 'linux',
        env: {},
        fileExists: () => false, // en Linux el candidato es un COMANDO, no una ruta
        isCommandAvailable: (bin) => bin === 'firefox',
        spawnDetached,
      }),
    );

    const how = await service.openPrivate(URL_LOGIN);

    expect(how).toBe('private');
    expect(spawnDetached).toHaveBeenCalledWith('firefox', ['-private-window', URL_LOGIN], expect.any(String));
  });

  it('openPrivate_sinNingunNavegadorConocido_abreElPorDefectoYAvisa', async () => {
    const openExternal = vi.fn(async () => undefined);
    const spawnDetached = vi.fn();
    const service = new OpenWithService(
      deps({ platform: 'darwin', env: {}, fileExists: () => false, isCommandAvailable: () => false, openExternal, spawnDetached }),
    );

    const how = await service.openPrivate(URL_LOGIN);

    expect(how).toBe('normal'); // nunca se falla el login por esto
    expect(openExternal).toHaveBeenCalledWith(URL_LOGIN);
    expect(spawnDetached).not.toHaveBeenCalled();
  });

  it('openPrivate_elNavegadorExistePeroNoArranca_caeAlPorDefectoYAvisa', async () => {
    const openExternal = vi.fn(async () => undefined);
    const service = new OpenWithService(
      deps({
        platform: 'darwin',
        env: {},
        fileExists: () => true,
        spawnDetached: vi.fn(() => {
          throw new Error('EACCES');
        }),
        openExternal,
      }),
    );

    expect(await service.openPrivate(URL_LOGIN)).toBe('normal');
    expect(openExternal).toHaveBeenCalledWith(URL_LOGIN);
  });
});
