import { describe, expect, it } from 'vitest';
import { MAX_OFFICE_FILE_BYTES, MAX_PDF_BYTES } from './attachments';
import { documentKindOf, documentMaxBytes, MENTION_INLINE_MAX_BYTES, planDelivery, planFileAttach } from './mentionDelivery';

describe('planDelivery', () => {
  it('planDelivery_imageRuntime_pathOnly', () => expect(planDelivery('image', 10, 'ollama-local')).toBe('pathOnly'));
  it('planDelivery_imageCodex_attach', () => expect(planDelivery('image', 10, 'codex')).toBe('attach'));
  it('planDelivery_pdfClaude_document', () => expect(planDelivery('pdf', 10, 'claude')).toBe('document'));
  it('planDelivery_pdfClaudeDe20MiB_document', () => expect(planDelivery('pdf', MAX_PDF_BYTES, 'claude')).toBe('document'));
  it('planDelivery_pdfClaudeDe20MiBMas1_pathOnly', () => expect(planDelivery('pdf', MAX_PDF_BYTES + 1, 'claude')).toBe('pathOnly'));
  it('planDelivery_pdfCodex_pathOnly', () => expect(planDelivery('pdf', 10, 'codex')).toBe('pathOnly'));
  it('planDelivery_pdfEnAgy_pathOnly', () => expect(planDelivery('pdf', 10, 'agy')).toBe('pathOnly'));
  it('planDelivery_officeEnCodex_document', () => expect(planDelivery('office', 10, 'codex')).toBe('document'));
  it('planDelivery_officeEnRuntime_document', () => expect(planDelivery('office', 10, 'ollama-local')).toBe('document'));
  it('planDelivery_officeDe50MiBMas1_pathOnly', () => expect(planDelivery('office', MAX_OFFICE_FILE_BYTES + 1, 'claude')).toBe('pathOnly'));
  it('planDelivery_textUnderLimit_inline', () => expect(planDelivery('text', MENTION_INLINE_MAX_BYTES, 'claude')).toBe('inline'));
  it('planDelivery_textOverLimit_pathOnly', () => expect(planDelivery('text', MENTION_INLINE_MAX_BYTES + 1, 'claude')).toBe('pathOnly'));
  it('planDelivery_binaryClaude_pathOnly', () => expect(planDelivery('binary', 10, 'claude')).toBe('pathOnly'));
});

describe('planFileAttach', () => {
  it('planFileAttach_pdfClaude_document', () => expect(planFileAttach('pdf', 'claude')).toBe('document'));
  it('planFileAttach_pdfCodex_path', () => expect(planFileAttach('pdf', 'codex')).toBe('path'));
  it('planFileAttach_pdfRuntime_path', () => expect(planFileAttach('pdf', 'ollama-local')).toBe('path'));
  it('planFileAttach_docxAgy_document', () => expect(planFileAttach('office', 'agy')).toBe('document'));
  it('planFileAttach_textoEnCodex_document', () => expect(planFileAttach('text', 'codex')).toBe('document'));
  it('planFileAttach_zip_path', () => expect(planFileAttach(documentKindOf('datos.zip'), 'claude')).toBe('path'));
});

describe('documentKindOf', () => {
  it('documentKindOf_mayusculas_reconoce', () => {
    expect(documentKindOf('INFORME.PDF')).toBe('pdf');
    expect(documentKindOf('Plan.DocX')).toBe('office');
    expect(documentKindOf('hojas.xlsx')).toBe('office');
    expect(documentKindOf('charla.pptx')).toBe('office');
  });
  it('documentKindOf_sinExtension_null', () => expect(documentKindOf('LEEME')).toBeNull());
  it('documentKindOf_formatoAntiguoDeOffice_null', () => expect(documentKindOf('viejo.doc')).toBeNull());
});

describe('documentMaxBytes', () => {
  it('documentMaxBytes_porClase_usaElTopeDeCadaUna', () => {
    expect(documentMaxBytes('pdf')).toBe(MAX_PDF_BYTES);
    expect(documentMaxBytes('office')).toBe(MAX_OFFICE_FILE_BYTES);
    expect(documentMaxBytes('text')).toBe(MENTION_INLINE_MAX_BYTES);
  });
});
