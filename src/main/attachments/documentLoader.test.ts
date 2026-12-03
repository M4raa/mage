import { strToU8, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import { MAX_PDF_BYTES } from '@shared/attachments';
import { UserFacingError } from '@shared/i18n/localizedText';
import type { DocumentRef, ImageAttachment } from '@shared/ipc';
import { MENTION_INLINE_MAX_BYTES } from '@shared/mentionDelivery';
import { inlineBlock } from '../mentions/mentionDelivery';
import { classifyDocument, loadDocuments, type DocumentLoaderDeps } from './documentLoader';

const MIB = 1024 * 1024;
const PDF_HEAD = '%PDF-1.4\n';

interface FakeDisk {
  readonly files: Map<string, Buffer>;
  // Tamaño que dice `stat` cuando no es el del contenido (para no reservar 20 MiB en cada test).
  readonly declaredBytes: Map<string, number>;
  readonly directories: Set<string>;
}

function disk(entries: Record<string, string | Buffer> = {}): FakeDisk {
  return { files: new Map(Object.entries(entries).map(([path, content]) => [path, Buffer.from(content)])), declaredBytes: new Map(), directories: new Set() };
}

function depsOf(fake: FakeDisk): DocumentLoaderDeps {
  return {
    realpath: (path) => (fake.files.has(path) || fake.directories.has(path) ? path : null),
    stat: async (path) => {
      const file = fake.files.get(path);
      return file === undefined ? null : { bytes: fake.declaredBytes.get(path) ?? file.length };
    },
    readHead: async (path, bytes) => fake.files.get(path)?.subarray(0, bytes) ?? null,
    readFile: async (path) => {
      const file = fake.files.get(path);
      if (file === undefined) throw new Error(`no existe ${path}`);
      return file;
    },
  };
}

const refOf = (path: string): DocumentRef => ({ path, name: path.slice(path.lastIndexOf('/') + 1) });

function docx(paragraphs: readonly string[]): Buffer {
  const body = paragraphs.map((text) => `<w:p><w:r><w:t>${text}</w:t></w:r></w:p>`).join('');
  return Buffer.from(zipSync({ 'word/document.xml': strToU8(`<w:document><w:body>${body}</w:body></w:document>`) }));
}

async function failureOf(action: Promise<unknown>): Promise<unknown> {
  try {
    await action;
  } catch (error) {
    return error;
  }
  throw new Error('la acción no lanzó');
}

describe('loadDocuments', () => {
  it('loadDocuments_pdf_adjuntoBase64', async () => {
    const fake = disk({ '/docs/informe.pdf': `${PDF_HEAD}contenido` });

    const loaded = await loadDocuments([refOf('/docs/informe.pdf')], depsOf(fake));

    expect(loaded.attachments).toEqual([{ mediaType: 'application/pdf', data: Buffer.from(`${PDF_HEAD}contenido`).toString('base64') }]);
    expect(loaded.text).toBe('');
  });

  it('loadDocuments_pdfDe20MiBMas1_lanzaConNombreYTamano', async () => {
    const fake = disk({ '/docs/grande.pdf': PDF_HEAD });
    fake.declaredBytes.set('/docs/grande.pdf', MAX_PDF_BYTES + 1);

    const thrown = await failureOf(loadDocuments([refOf('/docs/grande.pdf')], depsOf(fake)));

    expect(thrown).toBeInstanceOf(UserFacingError);
    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.documents.pdfTooLarge', values: { name: 'grande.pdf', size: '20,0 MiB', max: '20,0 MiB' } });
  });

  it('loadDocuments_pdfDeExactamente20MiB_acepta', async () => {
    const fake = disk({ '/docs/justo.pdf': PDF_HEAD });
    fake.declaredBytes.set('/docs/justo.pdf', MAX_PDF_BYTES);

    const loaded = await loadDocuments([refOf('/docs/justo.pdf')], depsOf(fake));

    expect(loaded.attachments).toHaveLength(1);
  });

  it('loadDocuments_extensionPdfSinMagia_unsupported', async () => {
    const fake = disk({ '/docs/falso.pdf': 'esto es texto plano, no un PDF' });

    const thrown = await failureOf(loadDocuments([refOf('/docs/falso.pdf')], depsOf(fake)));

    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.documents.unsupported', values: { name: 'falso.pdf' } });
  });

  it('loadDocuments_docx_textoEnLineaConNombre', async () => {
    const fake = disk({ '/docs/informe.docx': docx(['Hola', 'mundo']) });

    const loaded = await loadDocuments([refOf('/docs/informe.docx')], depsOf(fake));

    expect(loaded.text).toBe(inlineBlock('informe.docx', 'Hola\nmundo'));
    expect(loaded.attachments).toEqual([]);
  });

  it('loadDocuments_docxVacio_officeEmpty', async () => {
    const fake = disk({ '/docs/vacio.docx': docx([]) });

    const thrown = await failureOf(loadDocuments([refOf('/docs/vacio.docx')], depsOf(fake)));

    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.documents.officeEmpty', values: { name: 'vacio.docx' } });
  });

  it('loadDocuments_docxSinCabeceraZip_unsupported', async () => {
    const fake = disk({ '/docs/renombrado.docx': 'texto plano con extensión de Word' });

    const thrown = await failureOf(loadDocuments([refOf('/docs/renombrado.docx')], depsOf(fake)));

    expect((thrown as UserFacingError).localized.key).toBe('errors.documents.unsupported');
  });

  it('loadDocuments_texto_enLinea', async () => {
    const fake = disk({ '/docs/notas.txt': 'una línea\notra' });

    const loaded = await loadDocuments([refOf('/docs/notas.txt')], depsOf(fake));

    expect(loaded.text).toBe(inlineBlock('notas.txt', 'una línea\notra'));
  });

  it('loadDocuments_textoGrande_textTooLarge', async () => {
    const fake = disk({ '/docs/log.txt': 'x' });
    fake.declaredBytes.set('/docs/log.txt', MENTION_INLINE_MAX_BYTES + 1);

    const thrown = await failureOf(loadDocuments([refOf('/docs/log.txt')], depsOf(fake)));

    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.documents.textTooLarge', values: { name: 'log.txt', size: '100 KiB', max: '100 KiB' } });
  });

  it('loadDocuments_binario_unsupported', async () => {
    const fake = disk({ '/docs/datos.bin': Buffer.from([1, 2, 0, 3]) });

    const thrown = await failureOf(loadDocuments([refOf('/docs/datos.bin')], depsOf(fake)));

    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.documents.unsupported', values: { name: 'datos.bin' } });
  });

  it('loadDocuments_rutaRelativa_lanza', async () => {
    const thrown = await failureOf(loadDocuments([{ path: 'docs/relativa.txt', name: 'relativa.txt' }], depsOf(disk())));

    expect((thrown as Error).message).toContain('"docs/relativa.txt"');
  });

  it('loadDocuments_noExiste_missing', async () => {
    const thrown = await failureOf(loadDocuments([refOf('/docs/borrado.pdf')], depsOf(disk())));

    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.documents.missing', values: { name: 'borrado.pdf' } });
  });

  it('loadDocuments_directorio_missing', async () => {
    const fake = disk();
    fake.directories.add('/docs/carpeta.pdf');

    const thrown = await failureOf(loadDocuments([refOf('/docs/carpeta.pdf')], depsOf(fake)));

    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.documents.missing', values: { name: 'carpeta.pdf' } });
  });

  it('loadDocuments_totalSupera20MiB_lanza', async () => {
    const fake = disk({ '/docs/seis.pdf': Buffer.concat([Buffer.from(PDF_HEAD), Buffer.alloc(6 * MIB)]) });
    const image: ImageAttachment = { mediaType: 'image/png', data: Buffer.alloc(5 * MIB).toString('base64') };
    const existing = [image, image, image];

    const thrown = await failureOf(loadDocuments([refOf('/docs/seis.pdf')], depsOf(fake), existing));

    expect((thrown as UserFacingError).localized.key).toBe('errors.attachments.totalTooLarge');
  });

  it('loadDocuments_variosDocumentos_conservanElOrden', async () => {
    const fake = disk({ '/docs/a.txt': 'AAA', '/docs/b.pdf': `${PDF_HEAD}B`, '/docs/c.txt': 'CCC', '/docs/d.pdf': `${PDF_HEAD}D` });

    const loaded = await loadDocuments(['a.txt', 'b.pdf', 'c.txt', 'd.pdf'].map((name) => refOf(`/docs/${name}`)), depsOf(fake));

    expect(loaded.text).toBe(`${inlineBlock('a.txt', 'AAA')}${inlineBlock('c.txt', 'CCC')}`);
    expect(loaded.attachments.map((attachment) => Buffer.from(attachment.data, 'base64').toString().slice(-1))).toEqual(['B', 'D']);
  });

  it('loadDocuments_sinDocumentos_devuelveVacio', async () => {
    expect(await loadDocuments([], depsOf(disk()))).toEqual({ attachments: [], text: '' });
  });

  it('loadDocuments_unoFallaEnElLote_lanzaYNoDevuelveNinguno', async () => {
    const fake = disk({ '/docs/ok.txt': 'bien' });

    await expect(loadDocuments([refOf('/docs/ok.txt'), refOf('/docs/falta.txt')], depsOf(fake))).rejects.toBeInstanceOf(UserFacingError);
  });
});

describe('classifyDocument', () => {
  it('classifyDocument_cabeceraPdfConOtraExtension_esPdf', () => {
    expect(classifyDocument('copia.txt', Buffer.from(PDF_HEAD))).toEqual({ kind: 'pdf' });
  });

  it('classifyDocument_zipConExtensionPptx_esOffice', () => {
    expect(classifyDocument('Charla.PPTX', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0]))).toEqual({ kind: 'office', office: 'pptx' });
  });

  it('classifyDocument_ficheroVacioSinExtension_esTexto', () => {
    expect(classifyDocument('LEEME', Buffer.alloc(0))).toEqual({ kind: 'text' });
  });

  it('classifyDocument_ceroDespuesDeLosPrimeros8000_sigueSiendoTexto', () => {
    const head = Buffer.concat([Buffer.alloc(8000, 'a'), Buffer.from([0])]);

    expect(classifyDocument('largo.log', head)).toEqual({ kind: 'text' });
  });
});
