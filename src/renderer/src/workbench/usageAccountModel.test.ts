import { describe, expect, it } from 'vitest';
import {
  accountUsageState,
  recommendNextAccount,
  weeklyThresholds,
  weeklyWarnPctOf,
  windowTimeline,
  type RecommendationCandidate,
} from './usageAccountModel';
import { FIVE_HOUR_WINDOW_MS, SEVEN_DAY_WINDOW_MS } from './usageView';

const NOW = 1_000_000_000_000;

describe('weeklyWarnPctOf', () => {
  it('weeklyWarnPctOf_missing_returns70', () => {
    expect(weeklyWarnPctOf({ 'C:/a': 90 }, 'C:/b')).toBe(70);
  });

  it('weeklyWarnPctOf_set_returnsIt', () => {
    expect(weeklyWarnPctOf({ 'C:/a': 90 }, 'C:/a')).toBe(90);
  });
});

describe('weeklyThresholds', () => {
  it('weeklyThresholds_cap70_warnsAt70', () => {
    expect(weeklyThresholds(70)).toEqual({ warn: 70, crit: 95 });
  });

  it('weeklyThresholds_cap90_warnsAt80', () => {
    expect(weeklyThresholds(90)).toEqual({ warn: 80, crit: 95 });
  });

  it('weeklyThresholds_notFinite_throwsWithTheValue', () => {
    expect(() => weeklyThresholds(Number.NaN)).toThrow('NaN');
  });
});

describe('windowTimeline', () => {
  it('windowTimeline_midWindow_elapsedHalf', () => {
    const timeline = windowTimeline({ pct: 30, resetsAt: NOW + FIVE_HOUR_WINDOW_MS / 2, windowMs: FIVE_HOUR_WINDOW_MS, now: NOW });

    expect(timeline).toMatchObject({ usedPct: 30, elapsedPct: 50, startsAt: NOW - FIVE_HOUR_WINDOW_MS / 2, resetsAt: NOW + FIVE_HOUR_WINDOW_MS / 2, ahead: false });
  });

  it('windowTimeline_resetsAtNull_elapsedNull', () => {
    const timeline = windowTimeline({ pct: 30, resetsAt: null, windowMs: SEVEN_DAY_WINDOW_MS, now: NOW });

    expect(timeline).toMatchObject({ elapsedPct: null, startsAt: null, resetsAt: null, ahead: false, projection: { kind: 'unknown' } });
  });

  it('windowTimeline_resetInPast_elapsedNull', () => {
    const timeline = windowTimeline({ pct: 30, resetsAt: NOW - 1, windowMs: SEVEN_DAY_WINDOW_MS, now: NOW });

    expect(timeline.elapsedPct).toBeNull();
  });

  it('windowTimeline_resetFartherThanWindow_elapsedNull', () => {
    const timeline = windowTimeline({ pct: 30, resetsAt: NOW + FIVE_HOUR_WINDOW_MS + 1, windowMs: FIVE_HOUR_WINDOW_MS, now: NOW });

    expect(timeline.elapsedPct).toBeNull();
  });

  it('windowTimeline_usedAboveElapsed_isAhead', () => {
    const timeline = windowTimeline({ pct: 80, resetsAt: NOW + SEVEN_DAY_WINDOW_MS / 2, windowMs: SEVEN_DAY_WINDOW_MS, now: NOW });

    expect(timeline).toMatchObject({ elapsedPct: 50, ahead: true, projection: { kind: 'depleting' } });
  });

  it('windowTimeline_pctAbove100_clampsTheUsedPct', () => {
    const timeline = windowTimeline({ pct: 130, resetsAt: NOW + 1000, windowMs: FIVE_HOUR_WINDOW_MS, now: NOW });

    expect(timeline.usedPct).toBe(100);
  });

  it('windowTimeline_invalidInput_throwsWithTheValue', () => {
    expect(() => windowTimeline({ pct: Number.NaN, resetsAt: null, windowMs: FIVE_HOUR_WINDOW_MS, now: NOW })).toThrow('NaN');
    expect(() => windowTimeline({ pct: 10, resetsAt: null, windowMs: 0, now: NOW })).toThrow('0');
  });
});

describe('accountUsageState', () => {
  const base = { subscription: true, loginStatus: 'logged_in' as const, hasData: true, fiveHourPct: 20, weeklyPct: 30, cap: 70 };

  it('accountUsageState_expiredSession_sessionExpired', () => {
    expect(accountUsageState({ ...base, loginStatus: 'expired' })).toBe('sessionExpired');
  });

  it('accountUsageState_fiveHour100_exhausted', () => {
    expect(accountUsageState({ ...base, fiveHourPct: 100, weeklyPct: 90 })).toBe('exhausted');
  });

  it('accountUsageState_weeklyAtCap_overCap', () => {
    expect(accountUsageState({ ...base, weeklyPct: 70 })).toBe('overCap');
  });

  it('accountUsageState_noWindows_noData', () => {
    expect(accountUsageState({ ...base, hasData: false, fiveHourPct: null, weeklyPct: null })).toBe('noData');
  });

  it('accountUsageState_belowCap_available', () => {
    expect(accountUsageState({ ...base, weeklyPct: 69 })).toBe('available');
  });

  it('accountUsageState_loggedOutWithData_sessionExpired', () => {
    expect(accountUsageState({ ...base, loginStatus: 'logged_out' })).toBe('sessionExpired');
  });

  it('accountUsageState_apiAccountWithData_availableWhateverTheWindows', () => {
    expect(accountUsageState({ ...base, subscription: false, fiveHourPct: 100, weeklyPct: 100 })).toBe('available');
  });
});

describe('recommendNextAccount', () => {
  const candidate = (accountId: string, overrides: Partial<RecommendationCandidate> = {}): RecommendationCandidate => ({
    accountId,
    providerId: 'claude',
    subscription: true,
    loggedIn: true,
    hidden: false,
    fiveHourPct: 10,
    weeklyPct: 10,
    cap: 70,
    fiveHourResetsAt: NOW + 60_000,
    ...overrides,
  });

  it('recommendNextAccount_sameProviderFirst', () => {
    const list = [
      candidate('active', { fiveHourPct: 90, weeklyPct: 60 }),
      candidate('codex', { providerId: 'codex', fiveHourPct: 0, weeklyPct: 0 }),
      candidate('claudeB', { fiveHourPct: 50, weeklyPct: 40 }),
    ];

    expect(recommendNextAccount(list, 'active')).toEqual({ kind: 'switch', accountId: 'claudeB', fiveHourLeftPct: 50, weeklyLeftPct: 60 });
  });

  it('recommendNextAccount_activeIsBest_stay', () => {
    const list = [candidate('active', { fiveHourPct: 5, weeklyPct: 20 }), candidate('b', { fiveHourPct: 30, weeklyPct: 10 })];

    expect(recommendNextAccount(list, 'active')).toEqual({ kind: 'stay', accountId: 'active', fiveHourLeftPct: 95, weeklyLeftPct: 80 });
  });

  it('recommendNextAccount_otherProviderOnlyOption_isUsed', () => {
    const list = [candidate('active', { fiveHourPct: 100 }), candidate('codex', { providerId: 'codex', fiveHourPct: 40, weeklyPct: 20 })];

    expect(recommendNextAccount(list, 'active')).toMatchObject({ kind: 'switch', accountId: 'codex' });
  });

  it('recommendNextAccount_tie_firstInInputWins', () => {
    const list = [candidate('active', { fiveHourPct: 100 }), candidate('b', { fiveHourPct: 20, weeklyPct: 20 }), candidate('c', { fiveHourPct: 20, weeklyPct: 20 })];

    expect(recommendNextAccount(list, 'active')).toMatchObject({ accountId: 'b' });
  });

  it('recommendNextAccount_noneEligible_noneWithActiveReset', () => {
    const list = [
      candidate('active', { fiveHourPct: 100, fiveHourResetsAt: NOW + 5000 }),
      candidate('b', { weeklyPct: 70 }),
    ];

    expect(recommendNextAccount(list, 'active')).toEqual({ kind: 'none', activeResetsAt: NOW + 5000 });
  });

  it('recommendNextAccount_activeNotInList_noneWithNullReset', () => {
    expect(recommendNextAccount([candidate('b', { fiveHourPct: 100 })], 'ghost')).toEqual({ kind: 'none', activeResetsAt: null });
  });

  it('recommendNextAccount_apiHiddenAndLoggedOut_skipped', () => {
    const list = [
      candidate('active', { fiveHourPct: 100 }),
      candidate('api', { subscription: false }),
      candidate('hidden', { hidden: true }),
      candidate('out', { loggedIn: false }),
    ];

    expect(recommendNextAccount(list, 'active')).toMatchObject({ kind: 'none' });
  });

  it('recommendNextAccount_unknownWindows_skipped', () => {
    const list = [candidate('active', { fiveHourPct: 100 }), candidate('b', { weeklyPct: null }), candidate('c', { fiveHourPct: null })];

    expect(recommendNextAccount(list, 'active')).toMatchObject({ kind: 'none' });
  });

  it('recommendNextAccount_allWithoutData_hidden', () => {
    const list = [candidate('active', { fiveHourPct: null, weeklyPct: null }), candidate('b', { fiveHourPct: null, weeklyPct: null })];

    expect(recommendNextAccount(list, 'active')).toEqual({ kind: 'hidden' });
  });

  it('recommendNextAccount_emptyList_hidden', () => {
    expect(recommendNextAccount([], 'active')).toEqual({ kind: 'hidden' });
  });
});
