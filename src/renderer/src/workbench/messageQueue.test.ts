import { describe, expect, it } from 'vitest';
import type { ImageAttachment } from '@shared/ipc';
import { mergeIntoDraft, queueEditAction, type QueueEditKey, type QueuedMessage } from './messageQueue';
import { composeQuotedMessage } from './quotedMessage';

const img = (data: string): ImageAttachment => ({ mediaType: 'image/png', data });
const msg = (id: string, text: string, attachments: readonly ImageAttachment[] = []): QueuedMessage => ({ id, text, attachments });
const EMPTY_DRAFT = { text: '', attachments: [], mentions: [], documents: [], quotes: [] };

describe('mergeIntoDraft (Stop y editar devuelven al input)', () => {
  it('merge_variosMensajes_seConcatenanEnOrdenDelanteDelBorrador', () => {
    const draft = mergeIntoDraft([msg('a', 'uno'), msg('b', 'dos')], { text: 'tres', attachments: [], mentions: [], documents: [], quotes: [] });

    expect(draft.text).toBe('uno\n\ndos\n\ntres');
  });

  it('merge_conImagenes_renumeraLosTokensYJuntaLosAdjuntos', () => {
    const draft = mergeIntoDraft(
      [msg('a', 'mira [Imagen 1]', [img('AAAA')]), msg('b', '[Imagen 1] y [Imagen 2]', [img('BBBB'), img('CCCC')])],
      { text: 'y [Imagen 1]', attachments: [{ attachment: img('DDDD'), byteLength: 3, sourcePath: null }], mentions: [], documents: [], quotes: [] },
    );

    expect(draft.text).toBe('mira [Imagen 1]\n\n[Imagen 2] y [Imagen 3]\n\ny [Imagen 4]');
    expect(draft.attachments.map((a) => a.attachment.data)).toEqual(['AAAA', 'BBBB', 'CCCC', 'DDDD']);
    expect(draft.attachments[0]?.byteLength).toBe(3);
  });

  it('merge_mensajeSoloImagenYBorradorVacio_noDejaSeparadoresSueltos', () => {
    const draft = mergeIntoDraft([msg('a', '', [img('AAAA')])], EMPTY_DRAFT);

    expect(draft.text).toBe('');
    expect(draft.attachments).toHaveLength(1);
  });

  it('merge_sinMensajes_devuelveElMismoBorrador', () => {
    const current = { text: 'hola', attachments: [], mentions: [], documents: [], quotes: [] };

    expect(mergeIntoDraft([], current)).toBe(current);
  });

  it('merge_conFichasEnElBorrador_lasConserva', () => {
    const fichas = [{ path: '/f/a.pdf', name: 'a.pdf', bytes: 10, kind: 'pdf' as const }];

    const draft = mergeIntoDraft([msg('a', 'uno')], { text: 'dos', attachments: [], mentions: [], documents: fichas, quotes: [] });

    expect(draft.documents).toEqual(fichas);
  });

  it('mergeIntoDraft_queuedMessageWithQuotes_quotesBackAsChips', () => {
    const queued = composeQuotedMessage('explícame esto', [{ id: 'x', text: 'unas palabras', reply: 'ok', from: 'assistant' }]);

    const draft = mergeIntoDraft([msg('a', queued)], EMPTY_DRAFT);

    expect(draft.text).toBe('explícame esto');
    expect(draft.quotes.map(({ text, reply, from }) => ({ text, reply, from }))).toEqual([{ text: 'unas palabras', reply: 'ok', from: 'assistant' }]);
    expect(draft.text).not.toContain('<quote');
  });

  it('mergeIntoDraft_draftQuotesKeptAfterQueued', () => {
    const own = { id: 'own', text: 'la del borrador', reply: '', from: 'user' as const };
    const queued = composeQuotedMessage('', [{ id: 'x', text: 'la encolada', reply: '', from: 'assistant' }]);

    const draft = mergeIntoDraft([msg('a', queued)], { ...EMPTY_DRAFT, text: 'sigo', quotes: [own] });

    expect(draft.quotes.map((quote) => quote.text)).toEqual(['la encolada', 'la del borrador']);
    expect(draft.quotes[1]).toBe(own);
    expect(draft.text).toBe('sigo');
  });
});

describe('queueEditAction (edición en la fila)', () => {
  const key = (over: Partial<QueueEditKey>): QueueEditKey => ({ key: 'Enter', shiftKey: false, value: 'nuevo', original: 'viejo', images: 0, ...over });

  it('queueEditAction_escape_cancela', () => {
    expect(queueEditAction(key({ key: 'Escape' }))).toBe('cancel');
  });

  it('queueEditAction_enterConCambios_guarda', () => {
    expect(queueEditAction(key({}))).toBe('save');
  });

  it('queueEditAction_enterSinCambios_saleSinGuardar', () => {
    expect(queueEditAction(key({ value: 'viejo' }))).toBe('cancel');
  });

  it('queueEditAction_enterVacioSinImagenes_sigueEditando', () => {
    expect(queueEditAction(key({ value: '  ', original: 'x', images: 0 }))).toBe('keep');
  });

  it('queueEditAction_enterVacioConImagenes_guarda', () => {
    expect(queueEditAction(key({ value: '', original: 'x', images: 1 }))).toBe('save');
  });

  it('queueEditAction_shiftEnter_noEsNuestra', () => {
    expect(queueEditAction(key({ shiftKey: true }))).toBeNull();
  });

  it('queueEditAction_otraTecla_noEsNuestra', () => {
    expect(queueEditAction(key({ key: 'a' }))).toBeNull();
  });
});
