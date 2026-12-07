import { describe, expect, it } from 'vitest';
import { MAX_ATTACHMENT_BYTES } from '@shared/attachments';
import type { ImageAttachment } from '@shared/ipc';
import { UserFacingError } from '@shared/i18n/localizedText';
import { validateAttachments } from './ipcAttachments';

const MIB = 1024 * 1024;

const attachmentOf = (mediaType: ImageAttachment['mediaType'], bytes: number): ImageAttachment => ({ mediaType, data: Buffer.alloc(bytes).toString('base64') });

function thrownBy(action: () => unknown): UserFacingError {
  try {
    action();
  } catch (error) {
    return error as UserFacingError;
  }
  throw new Error('la acción no lanzó');
}

describe('validateAttachments (IPC)', () => {
  it('validateAttachments_sinAdjuntos_devuelveVacio', () => {
    expect(validateAttachments(undefined)).toEqual([]);
    expect(validateAttachments([])).toEqual([]);
  });

  it('validateAttachments_imagenDe5MiB_acepta', () => {
    const image = attachmentOf('image/png', MAX_ATTACHMENT_BYTES);

    expect(validateAttachments([image])).toEqual([image]);
  });

  it('validateAttachments_ipcPdfDe6MiB_lanza', () => {
    const thrown = thrownBy(() => validateAttachments([attachmentOf('application/pdf', 6 * MIB)]));

    expect(thrown).toBeInstanceOf(UserFacingError);
    expect(thrown.localized).toEqual({ key: 'errors.attachments.documentTooLarge', values: { size: '6,0 MiB', max: '5,0 MiB' } });
  });

  it('validateAttachments_pdfDe5MiB_acepta', () => {
    expect(validateAttachments([attachmentOf('application/pdf', MAX_ATTACHMENT_BYTES)])).toHaveLength(1);
  });

  it('validateAttachments_cuatroDe5MiB_lanzaPorElTotalDe15', () => {
    const four = Array.from({ length: 4 }, () => attachmentOf('image/png', MAX_ATTACHMENT_BYTES));

    expect(thrownBy(() => validateAttachments(four)).localized.key).toBe('errors.attachments.totalTooLarge');
  });
});
