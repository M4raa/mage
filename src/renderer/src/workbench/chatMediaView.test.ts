import { describe, expect, it } from 'vitest';
import { MAX_MEDIA_PER_MESSAGE, mediaRefsOf } from './chatMediaView';

const CWD = '/home/u/proj';

describe('mediaRefsOf', () => {
  it('mediaRefsOf_relativePngInsideCwd_imageRef', () => {
    const refs = mediaRefsOf('El banner está en public/img/banner.png y listo.', CWD);

    expect(refs).toEqual([{ path: '/home/u/proj/public/img/banner.png', kind: 'image' }]);
  });

  it('mediaRefsOf_pdf_pdfRef', () => {
    const refs = mediaRefsOf('Informe: docs/ventas.PDF.', CWD);

    expect(refs).toEqual([{ path: '/home/u/proj/docs/ventas.PDF', kind: 'pdf' }]);
  });

  it('mediaRefsOf_outsideCwd_ignored', () => {
    const refs = mediaRefsOf('mira ../fuera.png y /etc/otra.png y C:\\otro\\x.pdf', CWD);

    expect(refs).toEqual([]);
  });

  it('mediaRefsOf_httpsUrlEndingPng_ignored', () => {
    const refs = mediaRefsOf('ver https://example.com/a.png y ![x](https://example.com/b.png)', CWD);

    expect(refs).toEqual([]);
  });

  it('mediaRefsOf_sameFileTwice_once', () => {
    const refs = mediaRefsOf('a.png, luego ./a.png y `src/../a.png`', CWD);

    expect(refs.map((ref) => ref.path)).toEqual(['/home/u/proj/a.png']);
  });

  it('mediaRefsOf_tenRefs_eight', () => {
    const text = Array.from({ length: 10 }, (_, index) => `img${index}.png`).join(' ');

    const refs = mediaRefsOf(text, CWD);

    expect(refs).toHaveLength(MAX_MEDIA_PER_MESSAGE);
    expect(refs[0]?.path).toBe('/home/u/proj/img0.png');
  });

  it('mediaRefsOf_backtickWrapped_found', () => {
    const refs = mediaRefsOf('Guardado en `out/grafico.webp`.', CWD);

    expect(refs).toEqual([{ path: '/home/u/proj/out/grafico.webp', kind: 'image' }]);
  });

  it('mediaRefsOf_noMediaExtension_empty', () => {
    const refs = mediaRefsOf('src/a.ts, notas.md y png sin punto', CWD);

    expect(refs).toEqual([]);
  });

  it('mediaRefsOf_windowsCwdBackslashPath_resolved', () => {
    const refs = mediaRefsOf('en docs\\fig.jpg', 'C:\\proj');

    expect(refs).toEqual([{ path: 'C:/proj/docs/fig.jpg', kind: 'image' }]);
  });
});
