import { describe, expect, it } from 'vitest';
import { MAX_OFFICE_FILE_BYTES, MAX_PDF_BYTES } from '@shared/attachments';
import { MENTION_INLINE_MAX_BYTES } from '@shared/mentionDelivery';
import { addDocument, blockDocumentsOf, documentRefsOf, documentSizeProblem, draftDocumentsOf, removeDocument } from './documentDraft';
import type { DraftDocument } from './types';

const pdf: DraftDocument = { path: '/f/informe.pdf', name: 'informe.pdf', bytes: 1200, kind: 'pdf' };
const docx: DraftDocument = { path: '/f/informe.docx', name: 'informe.docx', bytes: 800, kind: 'office' };

describe('addDocument', () => {
  it('addDocument_documentoNuevo_loAñadeAlFinal', () => {
    expect(addDocument([pdf], docx)).toEqual([pdf, docx]);
  });
  it('addDocument_mismaRuta_noDuplica', () => {
    expect(addDocument([pdf, docx], { ...pdf, bytes: 5 })).toEqual([pdf, docx]);
  });
});

describe('removeDocument', () => {
  it('removeDocument_rutaPresente_laQuita', () => {
    expect(removeDocument([pdf, docx], pdf.path)).toEqual([docx]);
  });
  it('removeDocument_rutaAusente_noCambiaNada', () => {
    expect(removeDocument([pdf], '/otra/x.pdf')).toEqual([pdf]);
  });
});

describe('documentRefsOf', () => {
  it('documentRefsOf_fichas_dejaSoloRutaYNombre', () => {
    expect(documentRefsOf([pdf, docx])).toEqual([{ path: pdf.path, name: pdf.name }, { path: docx.path, name: docx.name }]);
  });
});

describe('draftDocumentsOf', () => {
  it('draftDocumentsOf_refs_clasePorExtensionYSinTamano', () => {
    const result = draftDocumentsOf([{ path: '/f/a.PDF', name: 'a.PDF' }, { path: '/f/b.xlsx', name: 'b.xlsx' }]);

    expect(result).toEqual([
      { path: '/f/a.PDF', name: 'a.PDF', bytes: 0, kind: 'pdf' },
      { path: '/f/b.xlsx', name: 'b.xlsx', bytes: 0, kind: 'office' },
    ]);
  });
  it('draftDocumentsOf_extensionSinClase_texto', () => {
    expect(draftDocumentsOf([{ path: '/f/notas.md', name: 'notas.md' }])[0]?.kind).toBe('text');
  });
  it('draftDocumentsOf_vacio_vacio', () => {
    expect(draftDocumentsOf([])).toEqual([]);
  });
});

describe('blockDocumentsOf', () => {
  it('blockDocumentsOf_refs_nombreYClase', () => {
    expect(blockDocumentsOf([{ path: '/f/a.pdf', name: 'a.pdf' }, { path: '/f/b.docx', name: 'b.docx' }])).toEqual([
      { name: 'a.pdf', kind: 'pdf' },
      { name: 'b.docx', kind: 'office' },
    ]);
  });
});

describe('documentSizeProblem', () => {
  it('documentSizeProblem_pdfEnElTope_null', () => {
    expect(documentSizeProblem({ ...pdf, bytes: MAX_PDF_BYTES }, 'es-ES')).toBeNull();
  });
  it('documentSizeProblem_pdfPasaDe20MiB_pdfTooLargeConNombre', () => {
    const problem = documentSizeProblem({ ...pdf, bytes: MAX_PDF_BYTES + 1 }, 'es-ES');

    expect(problem?.key).toBe('errors.documents.pdfTooLarge');
    expect(problem?.values?.name).toBe('informe.pdf');
  });
  it('documentSizeProblem_officePasaDe50MiB_officeTooLarge', () => {
    expect(documentSizeProblem({ ...docx, bytes: MAX_OFFICE_FILE_BYTES + 1 }, 'es-ES')?.key).toBe('errors.documents.officeTooLarge');
  });
  it('documentSizeProblem_textoPasaDe100KiB_textTooLarge', () => {
    const text: DraftDocument = { path: '/f/log.txt', name: 'log.txt', bytes: MENTION_INLINE_MAX_BYTES + 1, kind: 'text' };

    expect(documentSizeProblem(text, 'es-ES')?.key).toBe('errors.documents.textTooLarge');
  });
  it('documentSizeProblem_sinTamanoConocido_null', () => {
    expect(documentSizeProblem({ ...pdf, bytes: 0 }, 'es-ES')).toBeNull();
  });
});
