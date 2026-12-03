import { describe, expect, it } from 'vitest';
import { UserFacingError } from './i18n/localizedText';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  MAX_MESSAGE_ATTACHMENT_BYTES,
  MAX_PDF_BYTES,
  assertPastedImages,
  sourcePathOf,
  validateAttachment,
  validateAttachmentSet,
  validateMessageAttachments,
  type ImageAttachmentMeta,
} from './attachments';

const ES = 'es-ES';

const png = (byteLength: number): ImageAttachmentMeta => ({ mediaType: 'image/png', byteLength });

function catchError(action: () => unknown): unknown {
  try {
    action();
  } catch (err) {
    return err;
  }
  throw new Error('la acción no lanzó');
}

describe('validateAttachment', () => {
  it('validateAttachment_png_loAcepta', () => {
    expect(validateAttachment({ mediaType: 'image/png', byteLength: 1024 }, ES)).toEqual({ mediaType: 'image/png', byteLength: 1024 });
  });

  it('validateAttachment_mayusculasYEspacios_seNormaliza', () => {
    expect(validateAttachment({ mediaType: ' IMAGE/PNG ', byteLength: 10 }, ES).mediaType).toBe('image/png');
  });

  it('validateAttachment_svg_lanzaConElTipoRecibido', () => {
    expect(() => validateAttachment({ mediaType: 'image/svg+xml', byteLength: 10 }, ES)).toThrow(/no admitido.*image\/svg\+xml/i);
  });

  it('validateAttachment_tipoVacio_lanza', () => {
    expect(() => validateAttachment({ mediaType: '', byteLength: 10 }, ES)).toThrow(/no admitido/i);
  });

  it('validateAttachment_masDe5MiB_lanzaConElTamanoRecibido', () => {
    expect(() => validateAttachment({ mediaType: 'image/png', byteLength: MAX_ATTACHMENT_BYTES + 1 }, ES)).toThrow(/5,0 MiB/);
  });

  it('validateAttachment_exactamente5MiB_loAcepta', () => {
    expect(validateAttachment({ mediaType: 'image/png', byteLength: MAX_ATTACHMENT_BYTES }, ES).byteLength).toBe(MAX_ATTACHMENT_BYTES);
  });

  it('validateAttachment_masDe5MiB_enUS_cifraConPunto', () => {
    expect(() => validateAttachment({ mediaType: 'image/png', byteLength: MAX_ATTACHMENT_BYTES + 1 }, 'en-US')).toThrow(/5\.0 MiB/);
  });

  it('validateAttachment_masDe5MiB_lanzaUserFacingErrorConClaveYValores', () => {
    const thrown = catchError(() => validateAttachment({ mediaType: 'image/png', byteLength: MAX_ATTACHMENT_BYTES + 1 }, ES));

    expect(thrown).toBeInstanceOf(UserFacingError);
    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.attachments.imageTooLarge', values: { size: '5,0 MiB', max: '5,0 MiB' } });
  });

  it('validateAttachmentSet_adjuntoVeintiuno_lanzaConClaveYCifrasComoTexto', () => {
    const existing = Array.from({ length: MAX_ATTACHMENTS }, () => png(10));
    const thrown = catchError(() => validateAttachmentSet(existing, [{ mediaType: 'image/png', byteLength: 10 }], ES));

    expect((thrown as UserFacingError).localized).toEqual({ key: 'errors.attachments.tooMany', values: { max: '20', count: '21' } });
  });

  it('validateAttachment_pdf_accepted', () => {
    expect(validateAttachment({ mediaType: 'application/pdf', byteLength: 2048 }, ES)).toEqual({ mediaType: 'application/pdf', byteLength: 2048 });
  });

  it('validateAttachment_docx_rejectedListingAllowed', () => {
    const type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const thrown = catchError(() => validateAttachment({ mediaType: type, byteLength: 10 }, ES)) as UserFacingError;

    expect(thrown.localized.key).toBe('errors.attachments.unsupportedType');
    expect(thrown.localized.values?.allowed).toBe('image/png, image/jpeg, image/webp, image/gif, application/pdf');
  });

  it('validateAttachment_ceroBytes_lanza', () => {
    expect(() => validateAttachment({ mediaType: 'image/png', byteLength: 0 }, ES)).toThrow(/tamaño de imagen inválido: 0/i);
    expect(() => validateAttachment({ mediaType: 'image/png', byteLength: -5 }, ES)).toThrow(/inválido: -5/i);
  });

  it('validateAttachment_pdf20MiB_acepta', () => {
    expect(validateAttachment({ mediaType: 'application/pdf', byteLength: MAX_PDF_BYTES }, ES).byteLength).toBe(MAX_PDF_BYTES);
  });

  it('validateAttachment_pdf20MiBMas1_lanzaConClaveDeDocumento', () => {
    const thrown = catchError(() => validateAttachment({ mediaType: 'application/pdf', byteLength: MAX_PDF_BYTES + 1 }, ES)) as UserFacingError;

    expect(thrown.localized).toEqual({ key: 'errors.attachments.documentTooLarge', values: { size: '20,0 MiB', max: '20,0 MiB' } });
  });

  it('validateAttachment_imagen5MiBMas1_lanzaAunqueCabriaComoPdf', () => {
    const thrown = catchError(() => validateAttachment({ mediaType: 'image/png', byteLength: MAX_ATTACHMENT_BYTES + 1 }, ES)) as UserFacingError;

    expect(thrown.localized.key).toBe('errors.attachments.imageTooLarge');
  });

  it('validateAttachment_topeExplicito_sustituyeAlDelTipo', () => {
    const thrown = catchError(() => validateAttachment({ mediaType: 'application/pdf', byteLength: MAX_ATTACHMENT_BYTES + 1 }, ES, MAX_ATTACHMENT_BYTES)) as UserFacingError;

    expect(thrown.localized).toEqual({ key: 'errors.attachments.documentTooLarge', values: { size: '5,0 MiB', max: '5,0 MiB' } });
  });
});

describe('validateMessageAttachments', () => {
  it('validateMessageAttachments_imagenYPdfDentroDeLosTopes_devuelveLosValidados', () => {
    const result = validateMessageAttachments([{ mediaType: 'image/png', byteLength: MAX_ATTACHMENT_BYTES }, { mediaType: 'application/pdf', byteLength: 10 * 1024 * 1024 }], ES);

    expect(result).toHaveLength(2);
  });

  it('validateMessageAttachments_veintiunAdjuntos_lanza', () => {
    const all = Array.from({ length: MAX_ATTACHMENTS + 1 }, () => png(10));
    const thrown = catchError(() => validateMessageAttachments(all, ES)) as UserFacingError;

    expect(thrown.localized).toEqual({ key: 'errors.attachments.tooMany', values: { max: '20', count: '21' } });
  });

  it('validateMessageAttachments_totalSupera20MiB_lanza', () => {
    const all = [{ mediaType: 'application/pdf', byteLength: MAX_PDF_BYTES }, png(1024)];
    const thrown = catchError(() => validateMessageAttachments(all, ES)) as UserFacingError;

    expect(thrown.localized.key).toBe('errors.attachments.totalTooLarge');
  });

  it('validateMessageAttachments_exactamente20MiB_acepta', () => {
    expect(validateMessageAttachments([{ mediaType: 'application/pdf', byteLength: MAX_MESSAGE_ATTACHMENT_BYTES }], ES)).toHaveLength(1);
  });

  it('validateMessageAttachments_vacio_devuelveVacio', () => {
    expect(validateMessageAttachments([], ES)).toEqual([]);
  });
});

describe('validateAttachmentSet', () => {
  it('validateAttachmentSet_conjuntoVacio_devuelveVacio', () => {
    expect(validateAttachmentSet([], [], ES)).toEqual([]);
  });

  it('validateAttachmentSet_devuelveElConjuntoResultante', () => {
    const result = validateAttachmentSet([png(10)], [{ mediaType: 'image/webp', byteLength: 20 }], ES);

    expect(result).toEqual([png(10), { mediaType: 'image/webp', byteLength: 20 }]);
  });

  it('validateAttachmentSet_adjuntoVeintiuno_lanza', () => {
    const existing = Array.from({ length: MAX_ATTACHMENTS }, () => png(10));

    expect(() => validateAttachmentSet(existing, [{ mediaType: 'image/png', byteLength: 10 }], ES)).toThrow(/no más de 20|no se pueden adjuntar más de 20/i);
  });

  it('validateAttachmentSet_sumaSuperaElTotal_lanza', () => {
    const existing = [png(MAX_ATTACHMENT_BYTES), png(MAX_ATTACHMENT_BYTES), png(MAX_ATTACHMENT_BYTES)];

    expect(() => validateAttachmentSet(existing, [{ mediaType: 'image/png', byteLength: 1024 }], ES)).toThrow(/máximo por mensaje/i);
  });

  it('validateAttachmentSet_unoInvalidoEnElLote_lanzaYNoAdjuntaNinguno', () => {
    // Se valida ANTES de devolver nada: no se cuela media tanda.
    expect(() =>
      validateAttachmentSet([], [{ mediaType: 'image/png', byteLength: 10 }, { mediaType: 'application/zip', byteLength: 10 }], ES),
    ).toThrow(/no admitido/i);
  });
});

describe('assertPastedImages', () => {
  it('assertPastedImages_png_noLanza', () => {
    expect(() => assertPastedImages([{ mediaType: 'image/png', byteLength: 10 }])).not.toThrow();
  });

  it('assertPastedImages_listaVacia_noLanza', () => {
    expect(() => assertPastedImages([])).not.toThrow();
  });

  it('assertPastedImages_pdf_lanzaConElTipoYSoloImagenes', () => {
    const thrown = catchError(() => assertPastedImages([{ mediaType: 'application/pdf', byteLength: 10 }])) as UserFacingError;

    expect(thrown).toBeInstanceOf(UserFacingError);
    expect(thrown.localized.key).toBe('errors.attachments.unsupportedType');
    expect(thrown.localized.values?.type).toBe('"application/pdf"');
    expect(thrown.localized.values?.allowed).toBe('image/png, image/jpeg, image/webp, image/gif');
  });

  it('assertPastedImages_mayusculas_noLanza', () => {
    expect(() => assertPastedImages([{ mediaType: 'IMAGE/PNG', byteLength: 10 }])).not.toThrow();
  });
});

describe('sourcePathOf', () => {
  it('sourcePathOf_pegado_nullSinPreguntarLaRuta', () => {
    // Arrange
    let asked = false;
    // Act
    const result = sourcePathOf('pasted', () => {
      asked = true;
      return 'C:\\a.png';
    });
    // Assert
    expect(result).toBeNull();
    expect(asked).toBe(false);
  });

  it('sourcePathOf_botonConRuta_laRuta', () => {
    expect(sourcePathOf('disk', () => 'C:\\capturas\\a.png')).toBe('C:\\capturas\\a.png');
  });

  it('sourcePathOf_discoSinRuta_null', () => {
    expect(sourcePathOf('disk', () => '')).toBeNull();
  });
});
