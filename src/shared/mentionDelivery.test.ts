import { describe, expect, it } from 'vitest';
import { MAX_OFFICE_FILE_BYTES, MAX_PDF_BYTES } from './attachments';
import { documentKindOf, documentKindOfBytes, documentMaxBytes, MENTION_INLINE_MAX_BYTES, planDelivery, planFileAttach } from './mentionDelivery';
import { SNIFF_BYTES } from './mentions';

const textBytes = (content: string): Uint8Array => new TextEncoder().encode(content);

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
  it('planFileAttach_txtFuera_document', () => {
    expect(planFileAttach(documentKindOfBytes('notas.txt', textBytes('hola')), 'claude')).toBe('document');
    expect(planFileAttach(documentKindOfBytes('notas.txt', textBytes('hola')), 'codex')).toBe('document');
  });
  it('planFileAttach_textoGrandeDeFuera_dejaLaRutaConAviso', () => {
    // Pasa del tope en línea: no hay ficha ni error, cae a la ruta (y quien llama pone el aviso «no se puede adjuntar»).
    expect(planFileAttach('text', 'claude', MENTION_INLINE_MAX_BYTES + 1)).toBe('path');
    expect(planFileAttach('text', 'codex', MENTION_INLINE_MAX_BYTES + 1)).toBe('path');
  });
  it('planFileAttach_textoEnElTope_document', () => {
    expect(planFileAttach('text', 'claude', MENTION_INLINE_MAX_BYTES)).toBe('document');
    expect(planFileAttach('text', 'claude', 0)).toBe('document');
  });
  it('planFileAttach_pdfYOfficeGrandes_siguenSiendoFicha', () => {
    // Su tope no cambia: sigue rechazándolos `documentSizeProblem` con su nombre.
    expect(planFileAttach('pdf', 'claude', MENTION_INLINE_MAX_BYTES + 1)).toBe('document');
    expect(planFileAttach('office', 'claude', MENTION_INLINE_MAX_BYTES + 1)).toBe('document');
  });
  it('planFileAttach_exe_pathConAviso', () => {
    expect(planFileAttach(documentKindOfBytes('programa.exe', Uint8Array.of(0x4d, 0x5a, 0, 0)), 'claude')).toBe('path');
  });
});

describe('documentKindOfBytes', () => {
  it('documentKindOfBytes_pdfYOffice_mandaLaExtension', () => {
    expect(documentKindOfBytes('a.pdf', Uint8Array.of(0, 1))).toBe('pdf');
    expect(documentKindOfBytes('a.docx', Uint8Array.of(0, 1))).toBe('office');
  });
  it('documentKindOfBytes_sinBytesCero_text', () => expect(documentKindOfBytes('LEEME', textBytes('hola'))).toBe('text'));
  it('documentKindOfBytes_conByteCero_null', () => expect(documentKindOfBytes('ajeno.bin', Uint8Array.of(1, 0, 2))).toBeNull());
  it('documentKindOfBytes_ficheroVacio_text', () => expect(documentKindOfBytes('vacio.txt', new Uint8Array())).toBe('text'));
  it('documentKindOfBytes_byteCeroTrasLaCabecera_text', () => {
    const head = new Uint8Array(SNIFF_BYTES + 1).fill(65);
    head[SNIFF_BYTES] = 0;
    expect(documentKindOfBytes('grande.log', head)).toBe('text');
  });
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
