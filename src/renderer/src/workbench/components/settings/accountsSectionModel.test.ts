import { describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_GROUP_ORDER,
  agyMeters,
  aliasToStore,
  applyAccountDraft,
  canBeSelected,
  canDelete,
  groupOfAccount,
  initialOpenFor,
  toAccountDraft,
  type AccountDraftActions,
} from './accountsSectionModel';

describe('initialOpenFor', () => {
  const accounts = [{ id: 'C:\\a' }, { id: 'C:\\b' }];

  it('initialOpenFor_addIntent_opensTheAdd', () => {
    expect(initialOpenFor({ kind: 'addAccount' }, accounts)).toEqual({ adding: true });
  });

  it('initialOpenFor_accountIntentKnown_opensThatAccount', () => {
    expect(initialOpenFor({ kind: 'account', accountId: 'C:\\b' }, accounts)).toEqual({ id: 'C:\\b' });
  });

  it('initialOpenFor_accountIntentGone_returnsUndefined', () => {
    expect(initialOpenFor({ kind: 'account', accountId: 'C:\\borrada' }, accounts)).toBeUndefined();
  });

  it('initialOpenFor_noIntent_returnsUndefined', () => {
    expect(initialOpenFor(null, accounts)).toBeUndefined();
  });
});

describe('groupOfAccount', () => {
  it('groupOfAccount_agyProvider_returnsAntigravity', () => {
    expect(groupOfAccount({ providerId: 'agy', provider: 'agy' })).toBe('Antigravity');
  });

  it('groupOfAccount_claudeAndCodex_returnTheirOwnName', () => {
    expect(groupOfAccount({ providerId: 'claude', provider: 'Claude' })).toBe('Claude');
    expect(groupOfAccount({ providerId: 'codex', provider: 'Codex' })).toBe('Codex');
  });

  it('groupOfAccount_unknownProvider_usesItsLabelSoItStillShows', () => {
    expect(groupOfAccount({ providerId: 'otro', provider: 'Otro' })).toBe('Otro');
  });

  it('accountGroupOrder_listsTheThreeVendorsInOrder', () => {
    expect(ACCOUNT_GROUP_ORDER).toEqual(['Claude', 'Codex', 'Antigravity']);
  });
});

describe('canBeSelected', () => {
  it('canBeSelected_apiBilled_false', () => {
    expect(canBeSelected({ apiBilled: true })).toBe(false);
  });

  it('canBeSelected_subscription_true', () => {
    expect(canBeSelected({ apiBilled: false })).toBe(true);
  });
});

describe('canDelete', () => {
  it('canDelete_isMain_false', () => {
    expect(canDelete({ isMain: true })).toBe(false);
  });

  it('canDelete_notMain_true', () => {
    expect(canDelete({ isMain: false })).toBe(true);
  });
});

describe('aliasToStore', () => {
  it('aliasToStore_sameAsFolderName_returnsNull', () => {
    expect(aliasToStore('  p  ', 'p')).toBeNull();
  });

  it('aliasToStore_differentName_returnsTrimmedName', () => {
    expect(aliasToStore('  trabajo ', 'p')).toBe('trabajo');
  });

  it('aliasToStore_blank_returnsNullToGoBackToFolderName', () => {
    expect(aliasToStore('   ', 'p')).toBeNull();
  });

  it('aliasToStore_noBaseAlias_keepsTheName', () => {
    expect(aliasToStore('trabajo', undefined)).toBe('trabajo');
  });
});

describe('toAccountDraft', () => {
  it('toAccountDraft_accountWithAccentAndHidden_copiesThem', () => {
    const draft = toAccountDraft({ alias: 'trabajo' }, 3, true);

    expect(draft).toEqual({ name: 'trabajo', accent: 3, hidden: true });
  });

  it('toAccountDraft_withoutAccent_usesNullForAutomatic', () => {
    expect(toAccountDraft({ alias: 'p' }, undefined, false).accent).toBeNull();
  });
});

function fakeActions(): AccountDraftActions & { readonly calls: ReturnType<typeof vi.fn> } {
  const calls = vi.fn();
  return {
    calls,
    rename: (id, alias) => calls('rename', id, alias),
    setAccent: (id, index) => calls('setAccent', id, index),
    setHidden: (id, hidden) => calls('setHidden', id, hidden),
  };
}

describe('applyAccountDraft', () => {
  const account = { id: 'C:\\a', baseAlias: 'a' };
  const before = { name: 'a', accent: null, hidden: false };

  it('applyAccountDraft_nothingChanged_callsNothing', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, before, { ...before });

    expect(actions.calls).not.toHaveBeenCalled();
  });

  it('applyAccountDraft_onlyNameChanged_callsOnlyRename', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, before, { ...before, name: ' trabajo ' });

    expect(actions.calls.mock.calls).toEqual([['rename', 'C:\\a', 'trabajo']]);
  });

  it('applyAccountDraft_nameBackToFolderName_renamesToNull', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, { ...before, name: 'trabajo' }, { ...before, name: 'a' });

    expect(actions.calls.mock.calls).toEqual([['rename', 'C:\\a', null]]);
  });

  it('applyAccountDraft_accentAutomatic_passesUndefined', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, { ...before, accent: 2 }, { ...before, accent: null });

    expect(actions.calls.mock.calls).toEqual([['setAccent', 'C:\\a', undefined]]);
  });

  it('applyAccountDraft_everythingChanged_callsTheThree', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, before, { name: 'x', accent: 1, hidden: true });

    expect(actions.calls.mock.calls.map((call) => call[0])).toEqual(['rename', 'setAccent', 'setHidden']);
  });
});

describe('agyMeters', () => {
  const bucket = (id: string, window: string, usedPercent: number) => ({ id, name: id, window, usedPercent, resetsAt: null });

  it('agyMeters_severalModelGroups_takesTheMostUsedOfEachWindow', () => {
    const snapshot = {
      status: 'ok' as const,
      fetchedAt: 1,
      groups: [
        { name: 'Gemini', buckets: [bucket('g5', '5h', 20), bucket('g7', '7d', 70)] },
        { name: 'Claude', buckets: [bucket('c5', '5h', 45), bucket('c7', '7d', 10)] },
      ],
    };

    expect(agyMeters(snapshot)).toEqual({ fiveHour: 45, weekly: 70 });
  });

  it('agyMeters_notReadYet_returnsNull', () => {
    expect(agyMeters(null)).toBeNull();
  });

  it('agyMeters_unavailable_returnsNull', () => {
    expect(agyMeters({ status: 'unavailable', reason: 'sin login', fetchedAt: 1 })).toBeNull();
  });

  it('agyMeters_onlyFiveHourWindow_weeklyIsNull', () => {
    const snapshot = { status: 'ok' as const, fetchedAt: 1, groups: [{ name: 'Gemini', buckets: [bucket('g5', '5h', 0)] }] };

    expect(agyMeters(snapshot)).toEqual({ fiveHour: 0, weekly: null });
  });
});
