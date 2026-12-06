import { describe, expect, it } from 'vitest';
import type { AgyUsageSnapshot, UsageInfo } from '@shared/usage';
import { accountNameOf, accountTabSummary, candidateOf, lastDays, ledgerMoneyFormatter, localDay, needsAttention, NO_READING, PERIODS, periodOf, stateOfSummary, windowsReadingOf, type WindowsReading } from './accountsUsageView';

describe('ledgerMoneyFormatter', () => {
  const decimalsOf = (text: string): number => text.split(/[.,]/)[1]?.length ?? 0;

  it('ledgerMoneyFormatter_cuentaSinAtribuirYTotalConDistintaPrecision_mismosDecimalesEnTodas', () => {
    const format = ledgerMoneyFormatter([45_400, 2_385, 47_785], 'es-ES');

    expect([45_400, 2_385, 47_785].map(format)).toEqual(['$0,045400', '$0,002385', '$0,047785']);
  });

  it('ledgerMoneyFormatter_importesEnterosYRedondos_dosDecimales', () => {
    const format = ledgerMoneyFormatter([1_000_000, 2_500_000, 0], 'en-US');

    expect([1_000_000, 2_500_000, 0].map(format)).toEqual(['$1.00', '$2.50', '$0.00']);
  });

  it('ledgerMoneyFormatter_unImporteCortoYOtroGrande_ambosConLosDecimalesDelMasLargo', () => {
    const format = ledgerMoneyFormatter([123_456_000_000, 19], 'en-US');

    expect(format(123_456_000_000)).toBe('$123456.000000');
    expect(format(19)).toBe('$0.000019');
    expect(decimalsOf(format(19))).toBe(decimalsOf(format(123_456_000_000)));
  });

  it('ledgerMoneyFormatter_unDecimalDeDosCifras_noSeAmpliaSiNadieNecesitaMas', () => {
    const format = ledgerMoneyFormatter([450_000, 1_230_000], 'es-ES');

    expect(format(450_000)).toBe('$0,45');
    expect(format(1_230_000)).toBe('$1,23');
  });

  it('ledgerMoneyFormatter_sinImportes_dosDecimales', () => {
    expect(ledgerMoneyFormatter([], 'en-US')(0)).toBe('$0.00');
  });

  it('ledgerMoneyFormatter_importeNegativo_lanza', () => {
    expect(() => ledgerMoneyFormatter([-1], 'en-US')).toThrow(/microUSD/);
  });
});

describe('periodOf', () => {
  it('periodOf_sieteYTreinta_losUltimosDiasHastaHoy', () => {
    expect(periodOf(7, '2026-12-06', '2026-01-01')).toEqual(lastDays('2026-12-06', 7));
    expect(periodOf(30, '2026-12-06', null)).toHaveLength(30);
  });

  it('periodOf_todo_desdeElPrimerDiaConActividadConLosDiasSinActividad', () => {
    expect(periodOf('all', '2026-12-06', '2026-12-03')).toEqual(['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06']);
    expect(periodOf('all', '2026-12-06', '2026-08-19')).toHaveLength(110);
  });

  it('periodOf_todoSinHistorialOConPrimerDiaFuturo_soloHoy', () => {
    expect(periodOf('all', '2026-12-06', null)).toEqual(['2026-12-06']);
    expect(periodOf('all', '2026-12-06', '2026-12-09')).toEqual(['2026-12-06']);
  });

  it('periodOf_todoConDiaRaro_lanza', () => {
    expect(() => periodOf('all', '2026-12-06', 'ayer')).toThrow(/ayer/);
  });

  it('PERIODS_sieteTreintaYTodo', () => {
    expect(PERIODS).toEqual([7, 30, 'all']);
  });
});

describe('accountsUsageView', () => {
  it('lastDays_sieteDias_delMasAntiguoAlDeHoy', () => {
    expect(lastDays('2026-11-09', 3)).toEqual(['2026-11-07', '2026-11-08', '2026-11-09']);
  });

  it('lastDays_ceroODiaRaro_lanza', () => {
    expect(() => lastDays('2026-11-09', 0)).toThrow(/0/);
    expect(() => lastDays('ayer', 3)).toThrow(/ayer/);
  });

  it('localDay_fechaLocal_formato', () => {
    expect(localDay(new Date(2026, 10, 9, 23, 30))).toBe('2026-11-09');
  });

  it('lastDays_cruzaCambioDeHora_sinHuecosNiRepetidos', () => {
    expect(lastDays('2026-10-26', 3)).toEqual(['2026-10-24', '2026-10-25', '2026-10-26']);
    expect(lastDays('2026-03-30', 3)).toEqual(['2026-03-28', '2026-03-29', '2026-03-30']);
  });
});

const CAP = 70;
const reading = (fiveHourPct: number | null, weeklyPct: number | null): WindowsReading => ({ fiveHourPct, weeklyPct, fiveHourResetsAt: 1000, weeklyResetsAt: 2000 });
const subscription = { apiBilled: false, loginStatus: 'logged_in' } as const;

describe('windowsReadingOf', () => {
  it('windowsReadingOf_claudeInfo_mapsTheTwoWindowsRounded', () => {
    // Arrange
    const info: UsageInfo = {
      fiveHour: { utilization: 41.6, resetsAt: 111 },
      sevenDay: { utilization: 70, resetsAt: null },
      limits: [],
      apiCreditsMinor: null,
      fetchedAt: 5,
    };

    // Act
    const result = windowsReadingOf('claude', info, null);

    // Assert
    expect(result).toEqual({ fiveHourPct: 42, weeklyPct: 70, fiveHourResetsAt: 111, weeklyResetsAt: null });
  });

  it('windowsReadingOf_agy_usesTheMostSpentGroupOfEachWindow', () => {
    // Arrange
    const snapshot: AgyUsageSnapshot = {
      status: 'ok',
      fetchedAt: 1,
      groups: [
        { name: 'Pro', buckets: [{ id: 'a', name: 'a', window: '5h', usedPercent: 20, resetsAt: null }, { id: 'b', name: 'b', window: 'week', usedPercent: 60, resetsAt: null }] },
        { name: 'Flash', buckets: [{ id: 'c', name: 'c', window: '5h', usedPercent: 35, resetsAt: null }] },
      ],
    };

    // Act
    const result = windowsReadingOf('agy', null, snapshot);

    // Assert
    expect(result).toEqual({ fiveHourPct: 35, weeklyPct: 60, fiveHourResetsAt: null, weeklyResetsAt: null });
  });

  it('windowsReadingOf_nothingRead_returnsNoReading', () => {
    expect(windowsReadingOf('claude', null, null)).toEqual(NO_READING);
    expect(windowsReadingOf('agy', null, null)).toEqual(NO_READING);
  });
});

describe('accountTabSummary', () => {
  it('accountTabSummary_subscription_windows', () => {
    // Act
    const summary = accountTabSummary(subscription, reading(30, 40), null, CAP);

    // Assert
    expect(summary).toEqual({ kind: 'windows', fiveHourPct: 30, weeklyPct: 40, state: 'available' });
  });

  it('accountTabSummary_subscriptionOverCap_stateOverCap', () => {
    expect(accountTabSummary(subscription, reading(30, 70), null, CAP)).toEqual({ kind: 'windows', fiveHourPct: 30, weeklyPct: 70, state: 'overCap' });
  });

  it('accountTabSummary_api_budget', () => {
    // Act
    const summary = accountTabSummary({ apiBilled: true, loginStatus: 'logged_in' }, null, { costMicroUsd: 4_000_000, budgetMicroUsd: 20_000_000 }, CAP);

    // Assert
    expect(summary).toEqual({ kind: 'budget', spentMicroUsd: 4_000_000, budgetMicroUsd: 20_000_000 });
  });

  it('accountTabSummary_apiWithoutBudget_budgetNull', () => {
    expect(accountTabSummary({ apiBilled: true, loginStatus: 'logged_in' }, null, { costMicroUsd: 5, budgetMicroUsd: null }, CAP)).toEqual({ kind: 'budget', spentMicroUsd: 5, budgetMicroUsd: null });
  });

  it('accountTabSummary_expired_expired', () => {
    expect(accountTabSummary({ apiBilled: false, loginStatus: 'expired' }, reading(10, 10), null, CAP)).toEqual({ kind: 'expired' });
    expect(accountTabSummary({ apiBilled: false, loginStatus: 'logged_out' }, reading(10, 10), null, CAP)).toEqual({ kind: 'expired' });
  });

  it('accountTabSummary_noUsage_noData', () => {
    expect(accountTabSummary(subscription, null, null, CAP)).toEqual({ kind: 'noData' });
    expect(accountTabSummary(subscription, NO_READING, null, CAP)).toEqual({ kind: 'noData' });
    expect(accountTabSummary({ apiBilled: false, loginStatus: 'expired' }, NO_READING, null, CAP)).toEqual({ kind: 'noData' });
    expect(accountTabSummary({ apiBilled: true, loginStatus: 'logged_in' }, null, null, CAP)).toEqual({ kind: 'noData' });
  });
});

describe('accountNameOf', () => {
  it('accountNameOf_providerAndAlias_joinsThemWithADot', () => {
    expect(accountNameOf({ provider: 'Claude', alias: 'personal' })).toBe('Claude · personal');
  });
});

describe('stateOfSummary', () => {
  it('stateOfSummary_eachKind_mapsToItsState', () => {
    expect(stateOfSummary({ kind: 'windows', fiveHourPct: 100, weeklyPct: 1, state: 'exhausted' })).toBe('exhausted');
    expect(stateOfSummary({ kind: 'windows', fiveHourPct: 1, weeklyPct: 90, state: 'overCap' })).toBe('overCap');
    expect(stateOfSummary({ kind: 'expired' })).toBe('sessionExpired');
    expect(stateOfSummary({ kind: 'noData' })).toBe('noData');
    expect(stateOfSummary({ kind: 'budget', spentMicroUsd: 1, budgetMicroUsd: null })).toBe('available');
  });
});

describe('needsAttention', () => {
  it('needsAttention_exhaustedOverCapExpired_true', () => {
    expect(needsAttention('exhausted')).toBe(true);
    expect(needsAttention('overCap')).toBe(true);
    expect(needsAttention('sessionExpired')).toBe(true);
  });

  it('needsAttention_availableOrNoData_false', () => {
    expect(needsAttention('available')).toBe(false);
    expect(needsAttention('noData')).toBe(false);
  });
});

describe('candidateOf', () => {
  it('candidateOf_subscription_carriesReadingAndCap', () => {
    // Act
    const candidate = candidateOf({ id: 'a', providerId: 'claude', ...subscription }, reading(10, 20), false, CAP);

    // Assert
    expect(candidate).toEqual({ accountId: 'a', providerId: 'claude', subscription: true, loggedIn: true, hidden: false, fiveHourPct: 10, weeklyPct: 20, cap: CAP, fiveHourResetsAt: 1000 });
  });

  it('candidateOf_apiExpiredHidden_flagsThem', () => {
    // Act
    const api = candidateOf({ id: 'k', providerId: 'claude', apiBilled: true, loginStatus: 'logged_in' }, NO_READING, true, CAP);
    const expired = candidateOf({ id: 'e', providerId: 'codex', apiBilled: false, loginStatus: 'expired' }, NO_READING, false, CAP);

    // Assert
    expect(api).toMatchObject({ subscription: false, hidden: true });
    expect(expired).toMatchObject({ subscription: true, loggedIn: false });
  });
});
