import { describe, expect, it } from 'vitest';
import type { UsageInfo } from '@shared/usage';
import type { DailyDetail, UsageHistory } from '@shared/usageHistory';
import { buildAccountRows, type AccountRowsInput } from './accountRows';
import type { Account } from './types';

const PERIOD = ['2026-12-01', '2026-12-02'];

function account(over: Partial<Account> & Pick<Account, 'id'>): Account {
  return {
    monogram: 'A',
    alias: over.id,
    provider: 'Claude',
    providerId: 'claude',
    apiBilled: false,
    defaultModel: 'sonnet',
    accent: { base: '#fff' } as Account['accent'],
    activity: 'idle' as Account['activity'],
    usage: { fiveHour: { pct: 0, label: '' }, weekly: { pct: 0, label: '' } },
    email: null,
    loginStatus: 'logged_in',
    isMain: false,
    ...over,
  };
}

const info = (fiveHour: number, weekly: number): UsageInfo => ({ fiveHour: { utilization: fiveHour, resetsAt: 10 }, sevenDay: { utilization: weekly, resetsAt: 20 }, limits: [], apiCreditsMinor: null, fetchedAt: 1 });

function day(dayKey: string, turns: number): DailyDetail {
  return {
    day: dayKey,
    byModel: { 'claude-opus-5-5': { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWrite5mTokens: 0, cacheWrite1hTokens: 0, turns } },
    limits: { fiveHour: 0, weekly: 0, other: 0 },
    hours: new Array(24).fill(0),
    tools: {},
    sessions: ['s'],
    projects: {},
  };
}

function inputOf(over: Partial<AccountRowsInput>): AccountRowsInput {
  return { accounts: [], usageByAccount: {}, agyUsageByAccount: {}, hiddenIds: [], weeklyWarnByAccount: {}, planPriceByAccount: {}, history: null, period: PERIOD, ...over };
}

function historyOf(accountId: string): UsageHistory {
  return { generatedAt: 1, fromDay: PERIOD[0] as string, unattributed: [], accounts: [{ accountId, days: [], detail: [day('2026-12-02', 3)], windows: [] }] };
}

describe('buildAccountRows', () => {
  it('buildAccountRows_subscriptionWithUsage_summaryWindowsAndCap', () => {
    // Arrange
    const sub = account({ id: 'a' });

    // Act
    const [row] = buildAccountRows(inputOf({ accounts: [sub], usageByAccount: { a: info(30, 75) }, weeklyWarnByAccount: { a: 60 } }));

    // Assert
    expect(row?.cap).toBe(60);
    expect(row?.reading).toMatchObject({ fiveHourPct: 30, weeklyPct: 75 });
    expect(row?.summary).toEqual({ kind: 'windows', fiveHourPct: 30, weeklyPct: 75, state: 'overCap' });
  });

  it('buildAccountRows_noHistory_metricsNullAndCapDefault', () => {
    // Act
    const [row] = buildAccountRows(inputOf({ accounts: [account({ id: 'a' })] }));

    // Assert
    expect(row?.metrics).toBeNull();
    expect(row?.cap).toBe(70);
    expect(row?.summary).toEqual({ kind: 'noData' });
  });

  it('buildAccountRows_apiAccountWithPlanPrice_summaryBudgetProrated', () => {
    // Arrange
    const api = account({ id: 'k', apiBilled: true });
    const monthly = 30_000_000;

    // Act
    const [row] = buildAccountRows(inputOf({ accounts: [api], history: historyOf('k'), planPriceByAccount: { k: monthly } }));

    // Assert
    expect(row?.spend?.costMicroUsd).toBeGreaterThan(0);
    expect(row?.spend?.budgetMicroUsd).toBe(2_000_000);
    expect(row?.summary).toMatchObject({ kind: 'budget', budgetMicroUsd: 2_000_000 });
  });

  it('buildAccountRows_apiAccountWithoutPlanPrice_budgetNull', () => {
    // Act
    const [row] = buildAccountRows(inputOf({ accounts: [account({ id: 'k', apiBilled: true })], history: historyOf('k') }));

    // Assert
    expect(row?.summary).toMatchObject({ kind: 'budget', budgetMicroUsd: null });
  });

  it('buildAccountRows_hiddenId_flagsOnlyThatAccount', () => {
    // Act
    const rows = buildAccountRows(inputOf({ accounts: [account({ id: 'a' }), account({ id: 'b' })], hiddenIds: ['b'] }));

    // Assert
    expect(rows.map((row) => row.hidden)).toEqual([false, true]);
  });

  it('buildAccountRows_agyAccount_readsItsQuotaNotUsageInfo', () => {
    // Arrange
    const agy = account({ id: 'g', providerId: 'agy', provider: 'agy' });

    // Act
    const [row] = buildAccountRows(inputOf({
      accounts: [agy],
      agyUsageByAccount: { g: { status: 'ok', fetchedAt: 1, groups: [{ name: 'Pro', buckets: [{ id: 'x', name: 'x', window: '5h', usedPercent: 12, resetsAt: null }] }] } },
    }));

    // Assert
    expect(row?.reading).toMatchObject({ fiveHourPct: 12, weeklyPct: null });
  });
});
