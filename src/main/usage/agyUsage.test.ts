import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { AGY_USAGE_ARGS, AGY_USAGE_JSON_ARGS, parseAgyUsage, readAgyUsage } from './agyUsage';

// `agy --output-format json --print /usage` de agy 1.2.14 (gratis), copiado el 2026-10-01.
const MEASURED = readFileSync(join(__dirname, '__fixtures__', 'agy-usage.json'), 'utf8');

describe('parseAgyUsage', () => {
  it('parseAgyUsage_salidaMedida_dosGruposConSusDosVentanas', () => {
    const groups = parseAgyUsage(MEASURED);

    expect(groups.map((g) => g.name)).toEqual(['Gemini Models', 'Claude and GPT models']);
    expect(groups[0]!.buckets.map((b) => b.window).sort()).toEqual(['5h', 'weekly']);
    for (const bucket of groups.flatMap((g) => g.buckets)) {
      expect(Number.isInteger(bucket.usedPercent)).toBe(true);
      expect(bucket.usedPercent).toBeGreaterThanOrEqual(0);
      expect(bucket.resetsAt).not.toBeNull();
    }
  });

  it('parseAgyUsage_fraccionRestante_porcentajeGastadoEntero', () => {
    const output = JSON.stringify({ command: { data: { groups: [{ name: 'G', buckets: [{ id: 'g-5h', name: 'x', window: '5h', remaining_fraction: 0.9894, reset_time: '2026-10-01T11:46:58Z' }] }] } } });

    expect(parseAgyUsage(output)[0]!.buckets[0]).toEqual({ id: 'g-5h', name: 'x', window: '5h', usedPercent: 1, resetsAt: Date.parse('2026-10-01T11:46:58Z') });
  });

  it('parseAgyUsage_cuboRaro_seOmiteSinTumbarAlResto', () => {
    const output = JSON.stringify({ command: { data: { groups: [{ name: 'G', buckets: [{ id: 'a', remaining_fraction: 2 }, { id: 'b', remaining_fraction: 0.5 }] }] } } });

    expect(parseAgyUsage(output)[0]!.buckets.map((b) => b.id)).toEqual(['b']);
  });

  it('parseAgyUsage_modoClaveSinGrupos_listaVacia', () => {
    expect(parseAgyUsage(JSON.stringify({ command: { data: { groups: [] } } }))).toEqual([]);
  });

  it.each(['no es json', '{"status":"SUCCESS"}'])('parseAgyUsage_salidaInvalida_lanza_%#', (output) => {
    expect(() => parseAgyUsage(output)).toThrow(/agy \/usage/);
  });
});

// `agy usage --json` de agy 1.5.24 con la cuenta gratuita (cero turnos), copiado el 2026-12-05: un grupo y solo el cubo semanal.
const MEASURED_1524 = readFileSync(join(__dirname, '__fixtures__', 'agy-usage-1.5.24.json'), 'utf8');
const SIGN_IN_ERROR = 'Error: Please sign in to view account usage. Launch the CLI without arguments to sign in.';

describe('parseAgyUsage con agy 1.5.24', () => {
  it('parseAgyUsage_salidaDeUsageJson_unGrupoConSoloElCuboSemanal', () => {
    expect(parseAgyUsage(MEASURED_1524)).toEqual([{
      name: 'Gemini Models',
      buckets: [{ id: 'gemini-weekly', name: 'Weekly Limit Remaining', window: 'weekly', usedPercent: 7, resetsAt: Date.parse('2026-12-11T11:34:42Z') }],
    }]);
  });
});

describe('AGY_USAGE_JSON_ARGS', () => {
  it('agyUsageJsonArgs_esElSubcomandoUsageConJson', () => {
    expect(AGY_USAGE_JSON_ARGS).toEqual(['usage', '--json']);
  });
});

describe('readAgyUsage: sesion recien caducada', () => {
  it('readAgyUsage_pleaseSignInYLaSiguienteVaBien_reintentaUnaVezYDaElUso', async () => {
    const runUsage = vi.fn<() => Promise<string>>().mockRejectedValueOnce(new Error(SIGN_IN_ERROR)).mockResolvedValueOnce(MEASURED_1524);

    const snapshot = await readAgyUsage({ runUsage, now: () => 5 });

    expect(snapshot.status).toBe('ok');
    expect(runUsage).toHaveBeenCalledTimes(2);
  });

  it('readAgyUsage_pleaseSignInDosVeces_unSoloReintentoYLuegoElError', async () => {
    const runUsage = vi.fn<() => Promise<string>>().mockRejectedValue(new Error(SIGN_IN_ERROR));

    const snapshot = await readAgyUsage({ runUsage, now: () => 5 });

    expect(snapshot).toEqual({ status: 'unavailable', reason: SIGN_IN_ERROR, fetchedAt: 5 });
    expect(runUsage).toHaveBeenCalledTimes(2);
  });

  it('readAgyUsage_otroError_noSeReintenta', async () => {
    const runUsage = vi.fn<() => Promise<string>>().mockRejectedValue(new Error('No se pudo lanzar agy'));

    await readAgyUsage({ runUsage, now: () => 5 });

    expect(runUsage).toHaveBeenCalledTimes(1);
  });
});

// Medido en agy 1.5.25 con un subcomando que no existe (no hay un agy anterior a 1.5.22 en la maquina de medida): sale con 2,
// sin stdout y con este texto en stderr, sin tocar la red. Un agy sin `usage` lo dice igual con `"usage"`.
const NO_USAGE_SUBCOMMAND =
  'Error: unexpected argument "usage". Prompts are read only from -p/--print, -i/--prompt-interactive, or stdin, so this argument would have been ignored.';

type RunUsage = (args: readonly string[]) => Promise<string>;

describe('readAgyUsage: agy anterior a 1.5.22 (sin el subcomando usage)', () => {
  it('readAgyUsage_agySinSubcomandoUsage_caeAPrintUsageConLaMismaSalida', async () => {
    const runUsage = vi.fn<RunUsage>().mockRejectedValueOnce(new Error(NO_USAGE_SUBCOMMAND)).mockResolvedValueOnce(MEASURED);

    const snapshot = await readAgyUsage({ runUsage, now: () => 5 });

    expect(runUsage.mock.calls).toEqual([[AGY_USAGE_JSON_ARGS], [AGY_USAGE_ARGS]]);
    expect(snapshot.status).toBe('ok');
    expect(snapshot).toEqual(await readAgyUsage({ runUsage: () => Promise.resolve(MEASURED), now: () => 5 }));
  });

  it('readAgyUsage_agyActual_noUsaElPlanB', async () => {
    const runUsage = vi.fn<RunUsage>().mockResolvedValue(MEASURED_1524);

    await readAgyUsage({ runUsage, now: () => 5 });

    expect(runUsage.mock.calls).toEqual([[AGY_USAGE_JSON_ARGS]]);
  });

  it('readAgyUsage_pleaseSignIn_reintentaElSubcomandoYNoCaeAPrintUsage', async () => {
    const runUsage = vi.fn<RunUsage>().mockRejectedValueOnce(new Error(SIGN_IN_ERROR)).mockResolvedValueOnce(MEASURED_1524);

    await readAgyUsage({ runUsage, now: () => 5 });

    expect(runUsage.mock.calls).toEqual([[AGY_USAGE_JSON_ARGS], [AGY_USAGE_JSON_ARGS]]);
  });

  it('readAgyUsage_otroFalloDelSubcomando_noCaeAPrintUsage', async () => {
    const runUsage = vi.fn<RunUsage>().mockRejectedValue(new Error('No se pudo lanzar agy'));

    const snapshot = await readAgyUsage({ runUsage, now: () => 5 });

    expect(runUsage.mock.calls).toEqual([[AGY_USAGE_JSON_ARGS]]);
    expect(snapshot).toEqual({ status: 'unavailable', reason: 'No se pudo lanzar agy', fetchedAt: 5 });
  });

  it('readAgyUsage_elPlanBTambienFalla_unavailableConElMotivoDelPlanB', async () => {
    const runUsage = vi.fn<RunUsage>().mockRejectedValueOnce(new Error(NO_USAGE_SUBCOMMAND)).mockRejectedValueOnce(new Error('agy se cerro'));

    const snapshot = await readAgyUsage({ runUsage, now: () => 5 });

    expect(snapshot).toEqual({ status: 'unavailable', reason: 'agy se cerro', fetchedAt: 5 });
  });
});

describe('AGY_USAGE_ARGS', () => {
  it('agyUsageArgs_sonElPrintUsageEnJson', () => {
    expect(AGY_USAGE_ARGS).toEqual(['--output-format', 'json', '--print', '/usage']);
  });
});

describe('readAgyUsage', () => {
  it('readAgyUsage_agyFalla_unavailableConElMotivo', async () => {
    const snapshot = await readAgyUsage({ runUsage: () => Promise.reject(new Error('No se encontro el CLI')), now: () => 5 });

    expect(snapshot).toEqual({ status: 'unavailable', reason: 'No se encontro el CLI', fetchedAt: 5 });
  });

  it('readAgyUsage_salidaMedida_ok', async () => {
    const snapshot = await readAgyUsage({ runUsage: () => Promise.resolve(MEASURED), now: () => 5 });

    expect(snapshot.status).toBe('ok');
  });
});
