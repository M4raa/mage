import { describe, expect, it } from 'vitest';
import type { ContextUsage, TurnUsage } from './events';
import { accumulateProviderUsage, nextSavedProviderUsage } from './providerUsage';

const turn = (over: Partial<TurnUsage> = {}): TurnUsage => ({ inputTokens: 18778, outputTokens: 13, totalTokens: 18791, thinkingTokens: 0, cacheReadTokens: 11008, ...over });
const CONTEXT: ContextUsage = { totalTokens: 13023, maxTokens: 1048576, percentage: 1.24, categories: [] };

describe('accumulateProviderUsage', () => {
  it('accumulateProviderUsage_dosTurnos_sumaYGuardaLaEntradaDelUltimo', () => {
    const first = accumulateProviderUsage(undefined, turn())!;
    const second = accumulateProviderUsage(first, turn({ inputTokens: 20000, outputTokens: 50, cacheReadTokens: 18000, thinkingTokens: 5 }))!;

    expect(second).toEqual({ turns: 2, inputTokens: 38778, cachedTokens: 29008, outputTokens: 63, thinkingTokens: 5, lastInputTokens: 20000 });
  });

  it('accumulateProviderUsage_sinEntradaNiSalida_noCuentaElTurno', () => {
    expect(accumulateProviderUsage(undefined, turn({ inputTokens: null, outputTokens: null }))).toBeNull();
  });

  it('accumulateProviderUsage_cacheMayorQueLaEntrada_seAcotaALaEntrada', () => {
    expect(accumulateProviderUsage(undefined, turn({ inputTokens: 100, cacheReadTokens: 500 }))?.cachedTokens).toBe(100);
  });

  it('accumulateProviderUsage_contadorNegativoONoEntero_lanzaConElValor', () => {
    expect(() => accumulateProviderUsage(undefined, turn({ outputTokens: -1 }))).toThrow('-1');
    expect(() => accumulateProviderUsage(undefined, turn({ inputTokens: 1.5 }))).toThrow('1.5');
  });
});

describe('nextSavedProviderUsage', () => {
  it('nextSavedProviderUsage_contextoYTurnos_guardaOcupacionAcumuladoYUltimo', () => {
    const withContext = nextSavedProviderUsage(undefined, { kind: 'context', usage: CONTEXT });
    const first = nextSavedProviderUsage(withContext!, { kind: 'turn', usage: turn() });
    const second = nextSavedProviderUsage(first!, { kind: 'turn', usage: turn({ inputTokens: 100, outputTokens: 7, totalTokens: 107 }) });

    expect(second).toEqual({
      context: CONTEXT,
      totals: { turns: 2, inputTokens: 18878, cachedTokens: 11108, outputTokens: 20, thinkingTokens: 0, lastInputTokens: 100 },
      lastTurn: turn({ inputTokens: 100, outputTokens: 7, totalTokens: 107 }),
    });
  });

  it('nextSavedProviderUsage_turnoSinUso_null', () => {
    expect(nextSavedProviderUsage(undefined, { kind: 'turn', usage: turn({ inputTokens: null, outputTokens: null, totalTokens: 0 }) })).toBeNull();
  });

  it('nextSavedProviderUsage_turnoConCeroTokens_cuentaPeroConservaElUltimo', () => {
    const previous = nextSavedProviderUsage(undefined, { kind: 'turn', usage: turn() })!;

    const next = nextSavedProviderUsage(previous, { kind: 'turn', usage: turn({ inputTokens: 0, outputTokens: 0, totalTokens: 0, cacheReadTokens: 0 }) });

    expect(next?.lastTurn).toEqual(turn());
    expect(next?.totals?.turns).toBe(2);
  });
});
