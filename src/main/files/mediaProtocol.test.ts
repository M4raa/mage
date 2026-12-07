import { describe, expect, it, vi } from 'vitest';
import { createMediaHandler, MAX_MEDIA_BYTES, MediaTokenRegistry, mediaMimeOf, type MediaHandlerDeps, type OpenedMedia } from './mediaProtocol';

const PNG = process.platform === 'win32' ? 'C:\\proj\\img\\a.png' : '/proj/img/a.png';

// Un fichero abierto de mentira: `size` y el texto del cuerpo; `close` para ver si se cierra sin servirlo.
function openedFile(size = 8, body = 'PNGDATA'): OpenedMedia & { readonly close: ReturnType<typeof vi.fn> } {
  return { size, body: () => body, close: vi.fn<() => void>() };
}

function handlerFor(overrides: Partial<MediaHandlerDeps> = {}) {
  const registry = new MediaTokenRegistry(() => 'tok-1');
  const url = registry.issue(PNG, 42);
  const deps: MediaHandlerDeps = {
    registry,
    realPathOf: (path) => path,
    open: () => openedFile(),
    ...overrides,
  };
  return { handle: createMediaHandler(deps), url, deps };
}

describe('mediaMimeOf', () => {
  it('mediaMimeOf_png_imagePng', () => {
    expect(mediaMimeOf('/x/a.png')).toBe('image/png');
  });

  it('mediaMimeOf_SVGUppercase_imageSvgXml', () => {
    expect(mediaMimeOf('/x/LOGO.SVG')).toBe('image/svg+xml');
  });

  it('mediaMimeOf_html_null', () => {
    expect(mediaMimeOf('/x/pagina.html')).toBeNull();
  });

  it.each([
    ['a.jpg', 'image/jpeg'],
    ['a.jpeg', 'image/jpeg'],
    ['a.webp', 'image/webp'],
    ['a.gif', 'image/gif'],
    ['a.pdf', 'application/pdf'],
  ])('mediaMimeOf_%s_%s', (name, mime) => {
    expect(mediaMimeOf(`/x/${name}`)).toBe(mime);
  });

  it('mediaMimeOf_noExtension_null', () => {
    expect(mediaMimeOf('/x/Makefile')).toBeNull();
  });
});

describe('MediaTokenRegistry', () => {
  it('issue_samePathTwice_sameToken', () => {
    const registry = new MediaTokenRegistry(() => crypto.randomUUID());

    const first = registry.issue(PNG, 1);
    const second = registry.issue(PNG, 2);

    expect(new URL(first).pathname).toBe(new URL(second).pathname);
    expect(second).toContain('v=2');
  });

  it('issue_twoPaths_differentTokens', () => {
    const registry = new MediaTokenRegistry(() => crypto.randomUUID());

    expect(new URL(registry.issue(PNG, 1)).pathname).not.toBe(new URL(registry.issue(`${PNG}.2.png`, 1)).pathname);
  });

  it('issue_urlUsesTheMediaScheme', () => {
    const url = new MediaTokenRegistry(() => 'tok-1').issue(PNG, 7);

    expect(url).toBe('mage-file://v/tok-1?v=7');
  });

  it('resolve_issuedUrl_returnsTheRealPath', () => {
    const registry = new MediaTokenRegistry(() => 'tok-1');

    expect(registry.resolve(registry.issue(PNG, 7))).toBe(PNG);
  });

  it('resolve_unknownToken_null', () => {
    expect(new MediaTokenRegistry(() => 'tok-1').resolve('mage-file://v/otro')).toBeNull();
  });

  it('resolve_notAUrl_null', () => {
    expect(new MediaTokenRegistry(() => 'tok-1').resolve('no es una url')).toBeNull();
  });

  it('resolve_otherHostOrScheme_null', () => {
    const registry = new MediaTokenRegistry(() => 'tok-1');
    registry.issue(PNG, 1);

    expect(registry.resolve('mage-file://otro/tok-1')).toBeNull();
    expect(registry.resolve('https://v/tok-1')).toBeNull();
  });

  it('issue_emptyPath_throwsWithValue', () => {
    expect(() => new MediaTokenRegistry(() => 'tok-1').issue('  ', 1)).toThrow(/"  "/);
  });
});

describe('createMediaHandler', () => {
  it('handle_unknownToken_403', async () => {
    const { handle } = handlerFor();

    const response = await handle(new Request('mage-file://v/desconocido'));

    expect(response.status).toBe(403);
  });

  it('handle_validPng_200WithMimeNosniffNoStore', async () => {
    const { handle, url } = handlerFor();

    const response = await handle(new Request(url));

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(response.headers.get('x-content-type-options')).toBe('nosniff');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('PNGDATA');
  });

  it('handle_validResponse_carriesItsOwnRestrictivePolicy', async () => {
    const { handle, url } = handlerFor();

    const response = await handle(new Request(url));

    expect(response.headers.get('content-security-policy')).toBe("default-src 'none'; style-src 'unsafe-inline'");
  });

  it('handle_overCap_413AndClosesTheFileWithoutReadingIt', async () => {
    const file = openedFile(MAX_MEDIA_BYTES + 1);
    const body = vi.spyOn(file, 'body');
    const { handle, url } = handlerFor({ open: () => file });

    expect((await handle(new Request(url))).status).toBe(413);
    expect(file.close).toHaveBeenCalledTimes(1);
    expect(body).not.toHaveBeenCalled();
  });

  it('handle_atCap_200', async () => {
    const { handle, url } = handlerFor({ open: () => openedFile(MAX_MEDIA_BYTES) });

    expect((await handle(new Request(url))).status).toBe(200);
  });

  it('handle_realPathChangedSinceIssue_403', async () => {
    // Entre emitir el token y servir, el fichero pasó a ser un enlace a otra parte.
    const open = vi.fn(() => openedFile(8, 'SECRETO'));
    const { handle, url } = handlerFor({ realPathOf: () => '/otro/secreto.png', open });

    const response = await handle(new Request(url));

    expect(response.status).toBe(403);
    expect(open).not.toHaveBeenCalled();
  });

  it('handle_serves_theResolvedPathTheTokenWasIssuedFor', async () => {
    // Se abre la ruta REAL aprobada, nunca otra: lo que se sirve es lo que se comprobó.
    const open = vi.fn(() => openedFile());
    const { handle, url } = handlerFor({ open });

    await handle(new Request(url));

    expect(open).toHaveBeenCalledWith(PNG);
  });

  it('handle_missingOrNotRegularOrSwappedFile_404', async () => {
    // `open` devuelve null para lo que no existe, no es un fichero regular o ya no es el aprobado.
    const { handle, url } = handlerFor({ open: () => null });

    expect((await handle(new Request(url))).status).toBe(404);
  });

  it('handle_postMethod_405', async () => {
    const { handle, url } = handlerFor();

    const response = await handle(new Request(url, { method: 'POST', body: 'x' }));

    expect(response.status).toBe(405);
    expect(response.headers.get('allow')).toBe('GET');
  });

  it('handle_tokenOfNonMediaExtension_403', async () => {
    // Defensa en profundidad: aunque se hubiera emitido un token para un .html, nunca se sirve.
    const registry = new MediaTokenRegistry(() => 'tok-html');
    const html = process.platform === 'win32' ? 'C:\\proj\\a.html' : '/proj/a.html';
    const handle = createMediaHandler({ registry, realPathOf: (p) => p, open: () => openedFile(3, '<b>') });

    expect((await handle(new Request(registry.issue(html, 1)))).status).toBe(403);
  });
});
