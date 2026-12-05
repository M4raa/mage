import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AgyUsageGroup, AgyUsageSnapshot, UsageInfo } from '@shared/usage';
import { parseAgyUsage } from '../usage/agyUsage';
import { agyUsageEntryOf, failedUsageEntry, MAX_USAGE_ERROR_CHARS, usageEntryOf, usageWindowOf } from './accountUsage';
import type { UsageAccount } from './accountUsage';

const RESET_MS = Date.UTC(2026, 10, 19, 15, 0, 0);
const claude: UsageAccount = { id: '/h/.claude', provider: 'claude', name: '.claude', billing: 'subscription' };
const usage = (fiveHour: number, sevenDay: number): UsageInfo => ({
  fiveHour: { utilization: fiveHour, resetsAt: RESET_MS }, sevenDay: { utilization: sevenDay, resetsAt: null }, limits: [], apiCreditsMinor: null, fetchedAt: 0,
});

describe('usageWindowOf', () => {
  it('usageWindowOf_fraccion_redondeaAEntero', () => {
    expect(usageWindowOf({ utilization: 36.6, resetsAt: null })).toEqual({ percent: 37, resetsAt: null });
  });
  it('usageWindowOf_resetEnEpochMs_isoUtc', () => {
    expect(usageWindowOf({ utilization: 10, resetsAt: RESET_MS })?.resetsAt).toBe('2026-11-19T15:00:00.000Z');
  });
  it.each([[-5, 0], [0, 0], [100, 100], [180, 100]])('usageWindowOf_%d_acotaA%d', (utilization, expected) => {
    expect(usageWindowOf({ utilization, resetsAt: null })?.percent).toBe(expected);
  });
  it.each([[Number.NaN], [Number.POSITIVE_INFINITY]])('usageWindowOf_porcentajeNoFinito_null', (utilization) => {
    expect(usageWindowOf({ utilization, resetsAt: RESET_MS })).toBeNull();
  });
  it('usageWindowOf_resetNoFinito_resetNull', () => {
    expect(usageWindowOf({ utilization: 10, resetsAt: Number.NaN })).toEqual({ percent: 10, resetsAt: null });
  });
  it('usageWindowOf_resetFueraDeRangoDeFecha_resetNull', () => {
    expect(usageWindowOf({ utilization: 10, resetsAt: 9e15 })).toEqual({ percent: 10, resetsAt: null });
  });
  it('usageWindowOf_sinVentana_null', () => {
    expect(usageWindowOf(undefined)).toBeNull();
  });
});

describe('usageEntryOf', () => {
  it('usageEntryOf_suscripcionDeClaude_ambasVentanas', () => {
    expect(usageEntryOf(claude, usage(42.4, 7))).toEqual({
      accountId: '/h/.claude', provider: 'claude', name: '.claude', billing: 'subscription',
      fiveHour: { percent: 42, resetsAt: '2026-11-19T15:00:00.000Z' }, weekly: { percent: 7, resetsAt: null },
    });
  });
  it('usageEntryOf_suscripcionDeCodex_ambasVentanas', () => {
    expect(usageEntryOf({ ...claude, provider: 'codex' }, usage(1, 2))).toMatchObject({ fiveHour: { percent: 1 }, weekly: { percent: 2 } });
  });
  it('usageEntryOf_cuentaDeApi_ventanasNull', () => {
    expect(usageEntryOf({ ...claude, billing: 'api-key' }, usage(0, 0))).toMatchObject({ billing: 'api-key', fiveHour: null, weekly: null });
  });
  it('usageEntryOf_agy_ventanasNull', () => {
    expect(usageEntryOf({ ...claude, provider: 'agy' }, usage(50, 50))).toMatchObject({ provider: 'agy', fiveHour: null, weekly: null });
  });
  it('usageEntryOf_sinUsoLeido_ventanasNull', () => {
    expect(usageEntryOf(claude, null)).toMatchObject({ fiveHour: null, weekly: null });
  });
});

describe('agyUsageEntryOf', () => {
  const agy: UsageAccount = { id: '/data/agy-accounts/gemini', provider: 'agy', name: 'agy-gemini', billing: 'subscription' };
  const RESET = Date.parse('2026-12-11T11:34:42Z');
  const bucket = (window: string, usedPercent: number, resetsAt: number | null = RESET) => ({ id: `b-${window}`, name: window, window, usedPercent, resetsAt });
  const ok = (...groups: AgyUsageGroup[]): AgyUsageSnapshot => ({ status: 'ok', groups, fetchedAt: 1 });
  const MEASURED = parseAgyUsage(readFileSync(join(__dirname, '..', 'usage', '__fixtures__', 'agy-usage-1.5.24.json'), 'utf8'));

  it('agyUsageEntryOf_salidaMedidaDeLaGratuita_semanalSinCuboDeCincoHoras', () => {
    expect(agyUsageEntryOf(agy, ok(...MEASURED))).toEqual({
      accountId: agy.id, provider: 'agy', name: 'agy-gemini', billing: 'subscription',
      fiveHour: null, weekly: { percent: 7, resetsAt: '2026-12-11T11:34:42.000Z' },
    });
  });
  it('agyUsageEntryOf_grupoGeminiConDosCubos_ambasVentanas', () => {
    const entry = agyUsageEntryOf(agy, ok({ name: 'Gemini Models', buckets: [bucket('weekly', 40), bucket('5h', 12)] }));

    expect(entry).toMatchObject({ fiveHour: { percent: 12 }, weekly: { percent: 40 } });
  });
  it('agyUsageEntryOf_variosGrupos_usaElDeGeminiYNoElDeClaudeYGpt', () => {
    const entry = agyUsageEntryOf(agy, ok({ name: 'Claude and GPT models', buckets: [bucket('weekly', 90)] }, { name: 'Gemini Models', buckets: [bucket('weekly', 3)] }));

    expect(entry.weekly?.percent).toBe(3);
  });
  it('agyUsageEntryOf_variosGruposSinGemini_ventanasNullEnVezDeAdivinar', () => {
    const entry = agyUsageEntryOf(agy, ok({ name: 'A', buckets: [bucket('weekly', 1)] }, { name: 'B', buckets: [bucket('weekly', 2)] }));

    expect(entry).toMatchObject({ fiveHour: null, weekly: null });
    expect(entry).not.toHaveProperty('error');
  });
  it('agyUsageEntryOf_unSoloGrupoConOtroNombre_loUsa', () => {
    expect(agyUsageEntryOf(agy, ok({ name: 'Modelos', buckets: [bucket('weekly', 55)] })).weekly?.percent).toBe(55);
  });
  it('agyUsageEntryOf_sinGrupos_ventanasNull', () => {
    expect(agyUsageEntryOf(agy, ok())).toMatchObject({ fiveHour: null, weekly: null });
  });
  it('agyUsageEntryOf_resetSinFecha_resetNull', () => {
    expect(agyUsageEntryOf(agy, ok({ name: 'Gemini Models', buckets: [bucket('weekly', 5, null)] })).weekly).toEqual({ percent: 5, resetsAt: null });
  });
  it('agyUsageEntryOf_sinSesion_errorConElMotivoYSinVentanas', () => {
    const entry = agyUsageEntryOf(agy, { status: 'unavailable', reason: 'Error: Please sign in to view account usage.', fetchedAt: 1 });

    expect(entry).toMatchObject({ fiveHour: null, weekly: null, error: 'usage_unavailable: Error: Please sign in to view account usage.' });
  });
});

describe('failedUsageEntry', () => {
  it('failedUsageEntry_error_ensenaElMotivoYNoTraeVentanas', () => {
    expect(failedUsageEntry(claude, new Error('HTTP 401'))).toMatchObject({ accountId: '/h/.claude', fiveHour: null, weekly: null, error: 'usage_unavailable: HTTP 401' });
  });
  it('failedUsageEntry_motivoLargo_seAcota', () => {
    expect(failedUsageEntry(claude, 'x'.repeat(1000)).error).toHaveLength(MAX_USAGE_ERROR_CHARS);
  });
});
