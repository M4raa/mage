import { describe, expect, it } from 'vitest';
import type { Translate } from '@shared/i18n/translator';
import { divergeTitle, lastUserMessageId, offeredRewindActions, rewindPointOf, unavailableText, type RewindOfferInput } from './rewindActions';
import type { Block } from './types';

const user = (id: string, text: string, nativeId: string | null = null): Block => ({ kind: 'user', id, text, time: '', attachments: [], nativeId });
const system = (id: string): Block => ({ kind: 'system', id, text: 'aviso' });

const offer = (over: Partial<RewindOfferInput> = {}): RewindOfferInput => ({
  provider: 'claude',
  hasLiveSession: true,
  readOnly: false,
  isWrapper: false,
  nativeIdKnown: true,
  isLastUserMessage: true,
  ...over,
});

// Traductor de prueba: devuelve la clave y sus valores, que es lo que se quiere comprobar.
const fakeT = ((key: string, values?: object) => (values === undefined ? key : `${key}:${JSON.stringify(values)}`)) as unknown as Translate;

describe('rewindPointOf', () => {
  it('rewindPointOf_secondUser_index1', () => {
    const blocks = [user('a', 'uno', 'u-1'), system('s'), user('b', 'dos', 'u-2')];

    expect(rewindPointOf(blocks, 'b')).toEqual({ userIndex: 1, text: 'dos', nativeId: 'u-2' });
  });

  it('rewindPointOf_toolBlock_null', () => {
    const tool = { kind: 'system', id: 't', text: 'x' } as const;

    expect(rewindPointOf([user('a', 'uno'), tool], 't')).toBeNull();
  });

  it('rewindPointOf_unknownId_null', () => {
    expect(rewindPointOf([user('a', 'uno')], 'zzz')).toBeNull();
  });

  it('rewindPointOf_noBlocks_null', () => {
    expect(rewindPointOf([], 'a')).toBeNull();
  });
});

describe('offeredRewindActions', () => {
  const ALL = ['retry', 'diverge', 'rewind'];

  it('offeredRewindActions_claudeWithNativeId_all', () => {
    expect(offeredRewindActions(offer())).toEqual(ALL);
  });

  it('offeredRewindActions_claudeWithoutNativeId_none', () => {
    expect(offeredRewindActions(offer({ nativeIdKnown: false }))).toEqual([]);
  });

  it('offeredRewindActions_codexWithoutNativeId_all', () => {
    expect(offeredRewindActions(offer({ provider: 'codex', nativeIdKnown: false }))).toEqual(ALL);
  });

  it('offeredRewindActions_claudeNotLastMessage_all', () => {
    expect(offeredRewindActions(offer({ isLastUserMessage: false }))).toEqual(ALL);
  });

  // agy solo bifurca, y la conversacion entera: se ofrece en el ultimo mensaje y en ningun otro.
  it('offeredRewindActions_agyLastMessage_onlyDiverge', () => {
    expect(offeredRewindActions(offer({ provider: 'agy', nativeIdKnown: false }))).toEqual(['diverge']);
  });

  it('offeredRewindActions_agyEarlierMessage_none', () => {
    expect(offeredRewindActions(offer({ provider: 'agy', isLastUserMessage: false }))).toEqual([]);
  });

  it('offeredRewindActions_otherProvider_none', () => {
    expect(offeredRewindActions(offer({ provider: 'ollama' }))).toEqual([]);
  });

  it.each(['claude', 'codex', 'agy'])('offeredRewindActions_readOnly_none_%s', (provider) => {
    expect(offeredRewindActions(offer({ provider, readOnly: true }))).toEqual([]);
  });

  it.each(['claude', 'codex', 'agy'])('offeredRewindActions_noLiveSession_none_%s', (provider) => {
    expect(offeredRewindActions(offer({ provider, hasLiveSession: false }))).toEqual([]);
  });

  it.each(['claude', 'codex', 'agy'])('offeredRewindActions_wrapper_none_%s', (provider) => {
    expect(offeredRewindActions(offer({ provider, isWrapper: true }))).toEqual([]);
  });
});

describe('lastUserMessageId', () => {
  it('lastUserMessageId_twoMessages_theSecond', () => {
    expect(lastUserMessageId([user('a', 'uno'), system('s'), user('b', 'dos')])).toBe('b');
  });

  it('lastUserMessageId_noBlocks_null', () => {
    expect(lastUserMessageId([])).toBeNull();
  });

  it('lastUserMessageId_noUserBlocks_null', () => {
    expect(lastUserMessageId([system('s')])).toBeNull();
  });

  // Un resultado de subsesion, un comando con barra o una salida de comando no son un mensaje del usuario: no llevan el boton.
  it.each([
    ['sessionResult', '<mage-session-result name="x" id="y">hecho</mage-session-result>'],
    ['slashCommand', '/compact'],
    ['commandName', '<command-name>/clear</command-name>'],
  ])('lastUserMessageId_%s_skipsToThePreviousMessage', (_name, text) => {
    expect(lastUserMessageId([user('a', 'uno'), user('b', text)])).toBe('a');
  });

  it('lastUserMessageId_slashCommandWithImage_isStillAMessage', () => {
    const withImage: Block = { kind: 'user', id: 'b', text: '/compact', time: '', attachments: [{ mediaType: 'image/png', data: 'x' }], nativeId: null };

    expect(lastUserMessageId([user('a', 'uno'), withImage])).toBe('b');
  });
});

describe('unavailableText', () => {
  it('unavailableText_unsupported_carriesProvider', () => {
    expect(unavailableText(fakeT, 'unsupported', 'agy')).toBe('errors.rewind.unsupported:{"provider":"agy"}');
  });

  it('unavailableText_legacy_legacyKey', () => {
    expect(unavailableText(fakeT, 'legacy', 'Codex')).toBe('errors.rewind.legacy');
  });
});

describe('divergeTitle', () => {
  it('divergeTitle_namedConversation_tabTitleKey', () => {
    expect(divergeTitle('Arreglar login', fakeT)).toBe('chat.diverge.tabTitle:{"title":"Arreglar login"}');
  });

  it('divergeTitle_placeholder_untitledKey', () => {
    expect(divergeTitle('', fakeT)).toBe('chat.diverge.tabTitleUntitled');
    expect(divergeTitle('Nuevo chat', fakeT)).toBe('chat.diverge.tabTitleUntitled');
  });
});
