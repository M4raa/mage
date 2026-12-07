import { describe, expect, it, vi } from 'vitest';
import { UserFacingError } from '@shared/i18n/localizedText';
import { agyConversationCleanArgs, deleteAgyConversation, type AgyDeletionDeps } from './agyDeletion';

const PROFILE = '/data/agy-accounts/gemini';
const REAL_HOME = '/home/user';
const ID = '434c5ede-7054-44d7-827e-60d64988eac5';
const OWN_DB = `${PROFILE}/.gemini/antigravity-cli/conversations/${ID}.db`;
const REAL_DB = `${REAL_HOME}/.gemini/antigravity-cli/conversations/${ID}.db`;

// Un disco de mentira: `agy ... clean` quita la base del perfil, salvo que `survives` diga que no la suelta.
function makeDeps(dbs: readonly string[], options: { readonly survives?: boolean; readonly cleanError?: Error } = {}) {
  const onDisk = new Set(dbs);
  const clean = vi.fn((_profile: string, _id: string): Promise<void> => {
    if (options.cleanError !== undefined) return Promise.reject(options.cleanError);
    if (options.survives !== true) onDisk.delete(OWN_DB);
    return Promise.resolve();
  });
  const findDb: AgyDeletionDeps['findDb'] = (profile, _id, external) => [profile, ...external].map((dir) => `${dir}/.gemini/antigravity-cli/conversations/${ID}.db`).find((path) => onDisk.has(path)) ?? null;
  return { deps: { findDb, clean } satisfies AgyDeletionDeps, clean };
}

async function failureOf(promise: Promise<void>): Promise<unknown> {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  return null;
}

describe('agyConversationCleanArgs', () => {
  it('agyConversationCleanArgs_anyId_putsTheFlagsBeforeTheId', () => {
    expect(agyConversationCleanArgs(ID)).toEqual(['conversations', 'clean', '--yes', ID]);
  });
});

describe('deleteAgyConversation', () => {
  it('deleteAgyConversation_conversationInTheAccountProfile_cleansItThroughAgy', async () => {
    const { deps, clean } = makeDeps([OWN_DB]);

    await deleteAgyConversation(deps, PROFILE, [REAL_HOME], ID);

    expect(clean).toHaveBeenCalledExactlyOnceWith(PROFILE, ID);
  });

  it('deleteAgyConversation_conversationOnlyInTheRealProfile_refusesAndNeverCleans', async () => {
    const { deps, clean } = makeDeps([REAL_DB]);

    const failure = await failureOf(deleteAgyConversation(deps, PROFILE, [REAL_HOME], ID));

    expect(failure).toBeInstanceOf(UserFacingError);
    expect((failure as UserFacingError).localized.key).toBe('errors.conversations.agyForeignProfile');
    expect(clean).not.toHaveBeenCalled();
  });

  it('deleteAgyConversation_conversationAlreadyGone_isANoOp', async () => {
    const { deps, clean } = makeDeps([]);

    await deleteAgyConversation(deps, PROFILE, [REAL_HOME], ID);

    expect(clean).not.toHaveBeenCalled();
  });

  it('deleteAgyConversation_idThatLooksLikeAFlag_throwsWithTheValueAndNeverCleans', async () => {
    const { deps, clean } = makeDeps([OWN_DB]);

    await expect(deleteAgyConversation(deps, PROFILE, [], '--older-than')).rejects.toThrow('--older-than');
    expect(clean).not.toHaveBeenCalled();
  });

  it('deleteAgyConversation_cleanFails_propagatesTheError', async () => {
    const { deps } = makeDeps([OWN_DB], { cleanError: new Error('agy se cayó') });

    await expect(deleteAgyConversation(deps, PROFILE, [], ID)).rejects.toThrow('agy se cayó');
  });

  it('deleteAgyConversation_cleanSucceedsButTheDbRemains_throws', async () => {
    const { deps } = makeDeps([OWN_DB], { survives: true });

    await expect(deleteAgyConversation(deps, PROFILE, [], ID)).rejects.toThrow(ID);
  });
});
