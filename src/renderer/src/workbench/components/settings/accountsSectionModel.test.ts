import { describe, expect, it, vi } from 'vitest';
import {
  ACCOUNT_GROUP_ORDER,
  agyMeters,
  accountDraftProblem,
  aliasToStore,
  applyAccountDraft,
  canBeSelected,
  canDelete,
  groupOfAccount,
  initialOpenFor,
  isMeterHot,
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
  const source = { account: { alias: 'trabajo' }, accent: 3, hidden: true, planPriceMicroUsd: 19_990_000, weeklyWarnPct: 60 };

  it('toAccountDraft_accountWithAccentAndHidden_copiesThem', () => {
    const draft = toAccountDraft(source);

    expect(draft).toEqual({ name: 'trabajo', accent: 3, hidden: true, planPrice: '19.99', weeklyWarnPct: 60 });
  });

  it('toAccountDraft_withoutAccent_usesNullForAutomatic', () => {
    expect(toAccountDraft({ ...source, accent: undefined }).accent).toBeNull();
  });

  it('toAccountDraft_withoutPlanPrice_usesEmptyText', () => {
    expect(toAccountDraft({ ...source, planPriceMicroUsd: undefined }).planPrice).toBe('');
  });
});

describe('accountDraftProblem', () => {
  const draft = { name: 'a', accent: null, hidden: false, planPrice: '', weeklyWarnPct: 70 };

  it('accountDraftProblem_planPriceInvalid_returnsKey', () => {
    expect(accountDraftProblem({ ...draft, planPrice: 'veinte' })).toBe('settings.accounts.field.planPriceInvalid');
  });

  it.each(['', '20', ' 19,99 ', '$20'])('accountDraftProblem_planPriceValid_returnsNull_%s', (planPrice) => {
    expect(accountDraftProblem({ ...draft, planPrice })).toBeNull();
  });
});

function fakeActions(): AccountDraftActions & { readonly calls: ReturnType<typeof vi.fn> } {
  const calls = vi.fn();
  return {
    calls,
    rename: (id, alias) => calls('rename', id, alias),
    setAccent: (id, index) => calls('setAccent', id, index),
    setHidden: (id, hidden) => calls('setHidden', id, hidden),
    setPlanPrice: (id, microUsd) => calls('setPlanPrice', id, microUsd),
    setWeeklyWarnPct: (id, pct) => calls('setWeeklyWarnPct', id, pct),
  };
}

describe('applyAccountDraft', () => {
  const account = { id: 'C:\\a', baseAlias: 'a' };
  const before = { name: 'a', accent: null, hidden: false, planPrice: '', weeklyWarnPct: 70 };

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

    applyAccountDraft(actions, account, before, { name: 'x', accent: 1, hidden: true, planPrice: '20', weeklyWarnPct: 60 });

    expect(actions.calls.mock.calls.map((call) => call[0])).toEqual(['rename', 'setAccent', 'setHidden', 'setPlanPrice', 'setWeeklyWarnPct']);
  });

  it('applyAccountDraft_weeklyWarnChanged_setsIt', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, before, { ...before, weeklyWarnPct: 60 });

    expect(actions.calls.mock.calls).toEqual([['setWeeklyWarnPct', 'C:\\a', 60]]);
  });

  it('applyAccountDraft_weeklyWarnBackToDefault_clearsIt', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, { ...before, weeklyWarnPct: 60 }, { ...before, weeklyWarnPct: 70 });

    expect(actions.calls.mock.calls).toEqual([['setWeeklyWarnPct', 'C:\\a', null]]);
  });

  it('applyAccountDraft_planPriceTyped_savesMicroUsd', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, before, { ...before, planPrice: '19,99' });

    expect(actions.calls.mock.calls).toEqual([['setPlanPrice', 'C:\\a', 19_990_000]]);
  });

  it('applyAccountDraft_planPriceBlank_clearsIt', () => {
    const actions = fakeActions();

    applyAccountDraft(actions, account, { ...before, planPrice: '20' }, { ...before, planPrice: '  ' });

    expect(actions.calls.mock.calls).toEqual([['setPlanPrice', 'C:\\a', null]]);
  });

  it('applyAccountDraft_planPriceInvalid_throwsWithTheValueAndSavesNothing', () => {
    const actions = fakeActions();

    expect(() => applyAccountDraft(actions, account, before, { ...before, planPrice: 'veinte' })).toThrow('veinte');
    expect(actions.calls).not.toHaveBeenCalled();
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

describe('isMeterHot', () => {
  it('isMeterHot_weeklyAtTheAccountCap_true', () => {
    expect(isMeterHot(60, 'weekly', 60)).toBe(true);
  });

  it('isMeterHot_weeklyJustBelowTheAccountCap_false', () => {
    expect(isMeterHot(59, 'weekly', 60)).toBe(false);
  });

  it('isMeterHot_weeklyWithTheDefaultCap_warnsAt70', () => {
    expect(isMeterHot(70, 'weekly', 70)).toBe(true);
    expect(isMeterHot(69, 'weekly', 70)).toBe(false);
  });

  it('isMeterHot_weeklyWithCapAbove80_warnsAt80', () => {
    expect(isMeterHot(80, 'weekly', 100)).toBe(true);
    expect(isMeterHot(79, 'weekly', 100)).toBe(false);
  });

  it('isMeterHot_fiveHour_ignoresTheWeeklyCap', () => {
    expect(isMeterHot(75, 'fiveHour', 50)).toBe(false);
    expect(isMeterHot(80, 'fiveHour', 50)).toBe(true);
    expect(isMeterHot(79, 'fiveHour', 50)).toBe(false);
  });

  it('isMeterHot_weeklyWithInvalidCap_throwsWithTheValue', () => {
    expect(() => isMeterHot(50, 'weekly', Number.NaN)).toThrow('NaN');
  });
});
