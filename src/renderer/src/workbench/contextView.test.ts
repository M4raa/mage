import { describe, expect, it } from 'vitest';
import {
  aggregateTokenUsage,
  contextPctOf,
  buildContextSizeSeries,
  contextInfoFromUsage,
  contextUsageAdvice,
  contextWindowForModel,
  countCompactBoundaries,
  currentContextTokens,
  formatTokensShort,
  occupiedCategories,
  providerUsageCategoryTotals,
  resolveContext,
  ringDashFor,
  ringToneFor,
  toContextInfo,
  toTokenCategoryShares,
} from './contextView';
import type { ContextUsage } from '@shared/events';
import type { TranscriptEntry, TranscriptTokenUsage } from '@shared/transcripts';
import { makeEntry } from '@testing/transcriptEntry';

// Fabrica una entrada assistant con usage (los demas campos son irrelevantes para estos calculos).
function assistantEntry(index: number, usage: Partial<TranscriptTokenUsage>): TranscriptEntry {
  return makeEntry({
    index,
    kind: 'assistant',
    summary: 'assistant',
    timestampMs: index * 1000,
    tokenUsage: {
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      cacheCreationInputTokens: usage.cacheCreationInputTokens ?? 0,
      cacheReadInputTokens: usage.cacheReadInputTokens ?? 0,
      model: usage.model ?? null,
    },
  });
}

// Entrada sin uso (user/system/metadata): tokenUsage null.
function nonUsageEntry(index: number, kind = 'user'): TranscriptEntry {
  return {
    index,
    uuid: `u${index}`,
    parentUuid: null,
    isSidechain: false,
    isMeta: false,
    timestampMs: index * 1000,
    category: 'turn',
    kind,
    summary: kind,
    tokenUsage: null,
    raw: {},
  };
}

describe('aggregateTokenUsage', () => {
  it('sinEntradasAssistant_devuelveTodo0', () => {
    const totals = aggregateTokenUsage([nonUsageEntry(0), nonUsageEntry(1, 'system')]);
    expect(totals).toEqual({
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
      totalTokens: 0,
    });
  });

  it('variasEntradas_sumaExacta', () => {
    const totals = aggregateTokenUsage([
      assistantEntry(0, { inputTokens: 2, outputTokens: 100, cacheCreationInputTokens: 10, cacheReadInputTokens: 500 }),
      assistantEntry(1, { inputTokens: 3, outputTokens: 50, cacheCreationInputTokens: 5, cacheReadInputTokens: 700 }),
    ]);
    expect(totals).toEqual({
      inputTokens: 5,
      outputTokens: 150,
      cacheCreationInputTokens: 15,
      cacheReadInputTokens: 1200,
      totalTokens: 1370,
    });
  });

  it('mezclaConYSinTokenUsage_ignoraNullsSinLanzar', () => {
    const totals = aggregateTokenUsage([
      nonUsageEntry(0),
      assistantEntry(1, { inputTokens: 4, outputTokens: 8 }),
      nonUsageEntry(2, 'mode'),
    ]);
    expect(totals.inputTokens).toBe(4);
    expect(totals.outputTokens).toBe(8);
    expect(totals.totalTokens).toBe(12);
  });
});

describe('toTokenCategoryShares', () => {
  it('total0_todosLosPctEn0', () => {
    const shares = toTokenCategoryShares({
      inputTokens: 0,
      outputTokens: 0,
      cacheCreationInputTokens: 0,
      cacheReadInputTokens: 0,
      totalTokens: 0,
    });
    expect(shares).toHaveLength(4);
    expect(shares.every((s) => s.pct === 0)).toBe(true);
  });

  it('totalPositivo_pctsRazonablesYOrdenFijo', () => {
    const shares = toTokenCategoryShares({
      inputTokens: 25,
      outputTokens: 25,
      cacheCreationInputTokens: 25,
      cacheReadInputTokens: 25,
      totalTokens: 100,
    });
    expect(shares.map((s) => s.key)).toEqual(['input', 'output', 'cacheCreation', 'cacheRead']);
    expect(shares.every((s) => s.pct === 25)).toBe(true);
  });
});

// Marcador que el CLI escribe al compactar (forma medida en Claude Code 2.1.3xx).
function compactBoundary(index: number, subtype = 'compact_boundary'): TranscriptEntry {
  return makeEntry({ index, kind: 'system', raw: { type: 'system', subtype, compactMetadata: { trigger: 'auto', preTokens: 190000, postTokens: 30000 } } });
}

describe('buildContextSizeSeries', () => {
  it('serieVacia_devuelveVacio', () => {
    expect(buildContextSizeSeries([])).toEqual([]);
  });

  it('buildContextSizeSeries_caidaDeCacheTrasPausaSinMarcador_noEsCompactacion', () => {
    const series = buildContextSizeSeries([
      assistantEntry(0, { cacheReadInputTokens: 300000 }),
      assistantEntry(1, { cacheReadInputTokens: 18324 }),
    ]);
    expect(series.map((p) => p.isCompaction)).toEqual([false, false]);
  });

  it('buildContextSizeSeries_compactBoundary_marcaSoloElPuntoSiguiente', () => {
    const series = buildContextSizeSeries([
      assistantEntry(0, { cacheReadInputTokens: 300000 }),
      compactBoundary(1),
      assistantEntry(2, { cacheReadInputTokens: 30000 }),
      assistantEntry(3, { cacheReadInputTokens: 31000 }),
    ]);
    expect(series.map((p) => p.isCompaction)).toEqual([false, true, false]);
  });

  it('ignoraEntradasSinTokenUsage', () => {
    const series = buildContextSizeSeries([
      nonUsageEntry(0),
      assistantEntry(1, { cacheReadInputTokens: 500 }),
      nonUsageEntry(2, 'system'),
      assistantEntry(3, { cacheReadInputTokens: 600 }),
    ]);
    expect(series).toHaveLength(2);
    expect(series.map((p) => p.entryIndex)).toEqual([1, 3]);
  });
});

describe('countCompactBoundaries', () => {
  it('countCompactBoundaries_dosMarcadores_devuelveDos', () => {
    expect(countCompactBoundaries([compactBoundary(0), assistantEntry(1, {}), compactBoundary(2)])).toBe(2);
  });

  it('countCompactBoundaries_systemConOtroSubtipo_noCuenta', () => {
    expect(countCompactBoundaries([compactBoundary(0, 'turn_duration'), makeEntry({ index: 1, kind: 'system', raw: null })])).toBe(0);
  });

  it('countCompactBoundaries_sinMarcadores_devuelveCero', () => {
    expect(countCompactBoundaries([assistantEntry(0, { cacheReadInputTokens: 10 })])).toBe(0);
    expect(countCompactBoundaries([])).toBe(0);
  });
});

describe('contextUsageAdvice', () => {
  it('bajaOcupacion_nivelOk', () => {
    expect(contextUsageAdvice(100_000, 200_000)).toEqual({ pct: 50, level: 'ok' });
  });

  it('cruzaUmbralDeAviso_nivelWarn', () => {
    expect(contextUsageAdvice(140_000, 200_000)).toEqual({ pct: 70, level: 'warn' });
  });

  it('cruzaUmbralAlto_nivelHigh', () => {
    expect(contextUsageAdvice(190_000, 200_000)).toEqual({ pct: 95, level: 'high' });
  });

  it('excedeLaVentana_pctAcotadoA100', () => {
    expect(contextUsageAdvice(250_000, 200_000)).toEqual({ pct: 100, level: 'high' });
  });

  it('ventanaCeroOInvalida_devuelveOk', () => {
    expect(contextUsageAdvice(50_000, 0)).toEqual({ pct: 0, level: 'ok' });
  });
});

describe('contextWindowForModel', () => {
  it('modelo1m_devuelve1Millon', () => {
    expect(contextWindowForModel('opus[1m]')).toBe(1_000_000);
    expect(contextWindowForModel('sonnet[1m]')).toBe(1_000_000);
  });

  it('modeloGrandeSinSufijo_devuelve1Millon', () => {
    // Desde 2026-09-26 el 1M es el contexto de los modelos grandes sin necesidad de sufijo.
    expect(contextWindowForModel('sonnet')).toBe(1_000_000);
    expect(contextWindowForModel('claude-opus-4-8')).toBe(1_000_000);
    expect(contextWindowForModel('claude-fable-5-1')).toBe(1_000_000);
  });

  it('contextWindowForModel_haiku55_1M', () => {
    expect(contextWindowForModel('claude-haiku-5-5')).toBe(1_000_000);
  });

  it('contextWindowForModel_haiku45_200k', () => {
    expect(contextWindowForModel('claude-haiku-4-5')).toBe(200_000);
  });

  it('haikuODesconocido_devuelve200k', () => {
    expect(contextWindowForModel('haiku')).toBe(200_000);
    expect(contextWindowForModel('gpt-4o')).toBe(200_000);
    expect(contextWindowForModel('')).toBe(200_000);
  });
});

describe('formatTokensShort', () => {
  it('formateaRangos', () => {
    expect(formatTokensShort(0)).toBe('0');
    expect(formatTokensShort(950)).toBe('950');
    expect(formatTokensShort(12_340)).toBe('12,3k');
    expect(formatTokensShort(1_200_000)).toBe('1,2M');
  });

  it('negativoOInvalido_seSaneaA0', () => {
    expect(formatTokensShort(-5)).toBe('0');
  });
});

describe('contextInfoFromUsage / occupiedCategories', () => {
  // Desglose LITERAL capturado del CLI 2.1.220 (recortado a lo que Mage usa).
  const REAL_USAGE: ContextUsage = {
    totalTokens: 39_365,
    maxTokens: 967_000,
    percentage: 4,
    categories: [
      { name: 'System prompt', tokens: 9_882, isDeferred: false },
      { name: 'System tools', tokens: 22_471, isDeferred: false },
      { name: 'MCP tools (deferred)', tokens: 3_954, isDeferred: true },
      { name: 'System tools (deferred)', tokens: 17_517, isDeferred: true },
      { name: 'Memory files', tokens: 2_178, isDeferred: false },
      { name: 'Skills', tokens: 4_826, isDeferred: false },
      { name: 'Messages', tokens: 8, isDeferred: false },
      { name: 'Autocompact buffer', tokens: 33_000, isDeferred: false },
      { name: 'Free space', tokens: 894_635, isDeferred: false },
    ],
  };

  it('contextInfoFromUsage_desgloseReal_usaLaVentanaEfectivaYNoLaAdivinada', () => {
    const info = contextInfoFromUsage(REAL_USAGE, 1_234, 'opus');

    // 967k -> "967k" (ni "200k" ni "1M", que es lo que daria adivinar por el nombre del modelo).
    expect(info.maxTokens).toBe('967k');
    expect(info.usedTokens).toBe('39,4k');
    expect(info.usedPct).toBe(4);
    expect(info.tokensOut).toBe('1,2k');
  });

  it('contextInfoFromUsage_porcentajeFueraDeRango_seAcota', () => {
    expect(contextInfoFromUsage({ ...REAL_USAGE, percentage: 130 }, 0, 'opus').usedPct).toBe(100);
    expect(contextInfoFromUsage({ ...REAL_USAGE, percentage: -5 }, 0, 'opus').usedPct).toBe(0);
  });

  it('contextInfoFromUsage_ventanaInvalida_lanza', () => {
    expect(() => contextInfoFromUsage({ ...REAL_USAGE, maxTokens: 0 }, 0, 'opus')).toThrow(/ventana de contexto invalida.*: 0$/i);
  });

  // Medido con el CLI 2.1.337 (spike/context-window-spike.mjs): sin nada configurado, `model-default` y 1M; con
  // `CLAUDE_CODE_AUTO_COMPACT_WINDOW=400000`, `env` y 400k para un modelo de 1M.
  const live = (over: Partial<ContextUsage>): ContextUsage => ({ totalTokens: 36_000, maxTokens: 1_000_000, percentage: 4, categories: [], ...over });

  it('contextInfoFromUsage_modelDefault1M_ventana1MSinCompactado', () => {
    const info = contextInfoFromUsage(live({ autocompactSource: 'model-default', model: 'claude-opus-5-5' }), 0, 'opus');

    expect(info.maxTokens).toBe('1M');
    expect(info.compactWindow).toBeUndefined();
  });

  it('contextInfoFromUsage_env400kOpus_ventana1MYCompacta400k', () => {
    const info = contextInfoFromUsage(live({ maxTokens: 400_000, percentage: 9, autocompactSource: 'env', model: 'claude-opus-5-5' }), 0, 'haiku');

    expect(info).toMatchObject({ usedTokens: '36,0k', maxTokens: '1M', usedPct: 9, compactWindow: '400k' });
  });

  it('contextInfoFromUsage_sinFuente_ventanaEsMaxTokens', () => {
    // Codex, agy y el runtime propio no dan fuente: su `maxTokens` es la ventana del modelo, aunque el nombre diga otra.
    const info = contextInfoFromUsage(live({ maxTokens: 258_400 }), 0, 'claude-opus-5-5');

    expect(info.maxTokens).toBe('258k');
    expect(info.compactWindow).toBeUndefined();
  });

  it('contextInfoFromUsage_envSinModeloDelCli_usaElDeLaPestana', () => {
    expect(contextInfoFromUsage(live({ maxTokens: 400_000, autocompactSource: 'env' }), 0, 'claude-haiku-4-5')).toEqual(expect.not.objectContaining({ compactWindow: expect.anything() }));
    expect(contextInfoFromUsage(live({ maxTokens: 400_000, autocompactSource: 'env' }), 0, 'claude-haiku-4-5').maxTokens).toBe('400k');
    expect(contextInfoFromUsage(live({ maxTokens: 400_000, autocompactSource: 'env' }), 0, 'opus')).toMatchObject({ maxTokens: '1M', compactWindow: '400k' });
  });

  it('occupiedCategories_conFreeSpaceYDeferred_lasExcluye', () => {
    // El popover del indicador de contexto (2.8) pinta ESTA lista entera, no el resumen recortado.
    const names = occupiedCategories(REAL_USAGE).map((category) => category.name);

    expect(names).toEqual(['Autocompact buffer', 'System tools', 'System prompt', 'Skills', 'Memory files', 'Messages']);
  });

  it('occupiedCategories_todasLasCategoriasACero_devuelveVacio', () => {
    // Con la lista vacia el popover dice "Sin desglose todavia", no pinta una lista en blanco.
    const usage: ContextUsage = {
      ...REAL_USAGE,
      categories: [
        { name: 'Messages', tokens: 0, isDeferred: false },
        { name: 'Free space', tokens: 900_000, isDeferred: false },
      ],
    };

    expect(occupiedCategories(usage)).toEqual([]);
  });

});

describe('toContextInfo', () => {
  it('modelo1m_usaVentana1MyCalculaPct', () => {
    const info = toContextInfo(500_000, 42_000, 'opus[1m]');

    expect(info.maxTokens).toBe('1M');
    expect(info.usedTokens).toBe('500,0k');
    expect(info.usedPct).toBe(50);
    expect(info.tokensOut).toBe('42,0k');
  });

  it('haiku_usaVentana200k', () => {
    const info = toContextInfo(100_000, 0, 'haiku');

    expect(info.maxTokens).toBe('200k');
    expect(info.usedPct).toBe(50);
  });

  it('contextoMayorQueVentana_pctAcotadoA100', () => {
    expect(toContextInfo(300_000, 0, 'haiku').usedPct).toBe(100);
  });
});

describe('currentContextTokens', () => {
  it('sinPuntos_devuelve0', () => {
    expect(currentContextTokens([])).toBe(0);
  });

  it('conPuntos_devuelveElContextTokensDelUltimo', () => {
    const series = buildContextSizeSeries([
      assistantEntry(0, { inputTokens: 10 }),
      assistantEntry(1, { inputTokens: 42 }),
    ]);
    expect(currentContextTokens(series)).toBe(42);
  });
});

// Lo que enseña el panel de Contexto.
describe('resolveContext', () => {
  const usage: ContextUsage = { totalTokens: 140_000, maxTokens: 1_000_000, percentage: 14, categories: [] };

  it('resolveContext_conDesgloseDelCli_noEsEstimadoYAvisaConSuPorcentaje', () => {
    const resolved = resolveContext(usage, { contextTokens: 150_000, tokensOut: 10, model: 'opus' });

    expect(resolved.estimated).toBe(false);
    expect(resolved.info.usedPct).toBe(14);
    // Antes: 140k sobre 200k fijos = 70 % y aviso ambar con un 14 % real.
    expect(resolved.advice).toEqual({ pct: 14, level: 'ok' });
  });

  it('resolveContext_sinDesglose_estimaConLaVentanaDelModelo', () => {
    const resolved = resolveContext(undefined, { contextTokens: 150_000, tokensOut: 0, model: 'claude-opus-4-8' });

    expect(resolved.estimated).toBe(true);
    expect(resolved.advice).toEqual({ pct: 15, level: 'ok' });
  });

  it('resolveContext_sinDesgloseModeloDe200k_avisa', () => {
    expect(resolveContext(undefined, { contextTokens: 190_000, tokensOut: 0, model: 'haiku' }).advice.level).toBe('high');
  });

  it('resolveContext_desgloseConVentanaCero_caeALaEstimacion', () => {
    const resolved = resolveContext({ ...usage, maxTokens: 0 }, { contextTokens: 0, tokensOut: 0, model: 'haiku' });

    expect(resolved.estimated).toBe(true);
    expect(resolved.advice).toEqual({ pct: 0, level: 'ok' });
  });
});

describe('contextPctOf', () => {
  const usage = (percentage: number, maxTokens = 200_000): ContextUsage => ({ totalTokens: 0, maxTokens, percentage, categories: [] });

  it('contextPctOf_sinDato_null', () => {
    expect(contextPctOf(undefined)).toBeNull();
  });

  it('contextPctOf_ventanaCeroONaN_null', () => {
    expect(contextPctOf(usage(40, 0))).toBeNull();
    expect(contextPctOf(usage(Number.NaN))).toBeNull();
  });

  it('contextPctOf_fueraDeRango_acotadoYRedondeado', () => {
    expect(contextPctOf(usage(41.6))).toBe(42);
    expect(contextPctOf(usage(-3))).toBe(0);
    expect(contextPctOf(usage(140))).toBe(100);
  });
});

describe('ringDashFor', () => {
  const R = 5;
  const FULL = 2 * Math.PI * R;

  it('ringDashFor_cero_arcoVacio', () => {
    expect(ringDashFor(0, R)).toEqual({ circumference: FULL, filled: 0 });
  });

  it('ringDashFor_cincuenta_mitad', () => {
    expect(ringDashFor(50, R).filled).toBeCloseTo(FULL / 2, 10);
  });

  it('ringDashFor_cien_lleno', () => {
    expect(ringDashFor(100, R).filled).toBeCloseTo(FULL, 10);
  });

  it('ringDashFor_fueraDeRango_acotadoA0y100', () => {
    expect(ringDashFor(-20, R).filled).toBe(0);
    expect(ringDashFor(250, R).filled).toBeCloseTo(FULL, 10);
  });

  it('ringDashFor_noFinito_lanzaConElValor', () => {
    expect(() => ringDashFor(Number.NaN, R)).toThrow('NaN');
  });
});

describe('ringToneFor', () => {
  it('ringToneFor_umbrales_79_80_94_95', () => {
    expect(ringToneFor(0)).toBe('normal');
    expect(ringToneFor(79)).toBe('normal');
    expect(ringToneFor(80)).toBe('warn');
    expect(ringToneFor(94)).toBe('warn');
    expect(ringToneFor(95)).toBe('danger');
    expect(ringToneFor(100)).toBe('danger');
  });
});

describe('providerUsageCategoryTotals', () => {
  it('providerUsageCategoryTotals_separaLaCacheDeLaEntradaYLasCategoriasSumanElTotal', () => {
    const totals = providerUsageCategoryTotals({ turns: 1, inputTokens: 18778, cachedTokens: 11008, outputTokens: 13, thinkingTokens: 0, lastInputTokens: 18778 });

    expect(totals).toEqual({ inputTokens: 7770, outputTokens: 13, cacheCreationInputTokens: 0, cacheReadInputTokens: 11008, totalTokens: 18791 });
    expect(totals.inputTokens + totals.outputTokens + totals.cacheReadInputTokens).toBe(totals.totalTokens);
  });
});
