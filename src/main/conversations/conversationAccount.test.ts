import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { UserFacingError } from '@shared/i18n/localizedText';
import { requireConversationAccount, type ConversationAccountLookup } from './conversationAccount';

const AGY_DIR = join('data', 'agy-accounts', 'gemini');
const CODEX_DIR = join('home', '.codex-work');
const CLAUDE_DIR = join('home', '.claude-personal');

const lookup: ConversationAccountLookup = {
  isClaudeConfigDir: (dir) => dir === CLAUDE_DIR,
  isRegistered: (provider, dir) => (provider === 'agy' && dir === AGY_DIR) || (provider === 'codex' && dir === CODEX_DIR),
};

function thrownBy(action: () => unknown): unknown {
  try {
    action();
  } catch (error) {
    return error;
  }
  return null;
}

describe('requireConversationAccount', () => {
  it('requireConversationAccount_registeredAgyAccount_returnsAgy', () => {
    expect(requireConversationAccount(lookup, AGY_DIR)).toBe('agy');
  });

  it('requireConversationAccount_registeredCodexAccount_returnsCodex', () => {
    expect(requireConversationAccount(lookup, CODEX_DIR)).toBe('codex');
  });

  it('requireConversationAccount_claudeConfigDir_returnsClaude', () => {
    expect(requireConversationAccount(lookup, CLAUDE_DIR)).toBe('claude');
  });

  it('requireConversationAccount_deletedAgyAccount_namesTheAccountInTheError', () => {
    const gone = join('data', 'agy-accounts', 'dmp');

    const failure = thrownBy(() => requireConversationAccount(lookup, gone));

    expect(failure).toBeInstanceOf(UserFacingError);
    expect((failure as UserFacingError).localized).toEqual({ key: 'errors.conversations.accountMissing', values: { name: 'dmp', path: gone } });
  });

  it('requireConversationAccount_pathWithTrailingSeparator_stillNamesTheAccount', () => {
    const failure = thrownBy(() => requireConversationAccount(lookup, `${join('data', 'agy-accounts', 'dmp')}/`));

    expect((failure as UserFacingError).localized.values).toMatchObject({ name: 'dmp' });
  });

  it('requireConversationAccount_emptyDir_failsWithoutNamingAnAccount', () => {
    const failure = thrownBy(() => requireConversationAccount(lookup, ''));

    expect(failure).toBeInstanceOf(UserFacingError);
  });
});
