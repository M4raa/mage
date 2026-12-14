import { describe, expect, it } from 'vitest';
import { reopenedProviderModel, resolveReopenedTabPrefs, seedSavedProviderUsage, toConversationPrefs } from './conversationPrefs';

const BASE = { accountDefaultModel: 'sonnet', providerDefaultModel: null } as const;

describe('resolveReopenedTabPrefs', () => {
  it('resolveReopenedTabPrefs_indiceConLosTres_ganaElIndice', () => {
    const prefs = resolveReopenedTabPrefs({
      ...BASE,
      indexPrefs: { model: 'opus', effort: 'high', permissionMode: 'plan' },
    });

    expect(prefs).toEqual({ model: 'opus', effort: 'high', permissionMode: 'plan' });
  });

  it('resolveReopenedTabPrefs_migradaConTramos_losPasaSaneados', () => {
    const answeredBy = [{ provider: 'claude', untilMs: 100 }, { provider: '', untilMs: 5 }];

    const prefs = resolveReopenedTabPrefs({ ...BASE, indexPrefs: { model: 'gpt', answeredBy } });

    expect(prefs.answeredBy).toEqual([{ provider: 'claude', untilMs: 100 }]);
  });

  it('resolveReopenedTabPrefs_indiceSinEffort_noPoneEffort', () => {
    const prefs = resolveReopenedTabPrefs({ ...BASE, indexPrefs: { model: 'opus' } });

    expect(prefs).toEqual({ model: 'opus' });
    expect('effort' in prefs).toBe(false); // un `effort: undefined` explicito acabaria persistido
  });

  it('resolveReopenedTabPrefs_sinIndice_caeAlComportamientoActual', () => {
    expect(resolveReopenedTabPrefs({ ...BASE, indexPrefs: null })).toEqual({ model: 'sonnet' });
  });

  it('resolveReopenedTabPrefs_sinIndice_respetaElModeloPorProveedor', () => {
    // HALLAZGO 3: `openConversation` no pasaba `providerDefaultModel`, asi que reabrir del historial se
    // saltaba el ajuste de "🧠 Modelos" que `createConversation` si respeta.
    const prefs = resolveReopenedTabPrefs({ ...BASE, indexPrefs: null, providerDefaultModel: 'opus' });

    expect(prefs.model).toBe('opus');
  });

  it('resolveReopenedTabPrefs_indiceConModelo_ganaAlModeloDelProveedor', () => {
    const prefs = resolveReopenedTabPrefs({
      ...BASE,
      providerDefaultModel: 'opus',
      indexPrefs: { model: 'haiku' },
    });

    expect(prefs.model).toBe('haiku');
  });

  it('resolveReopenedTabPrefs_permissionModeInvalidoEnDisco_caeADefault', () => {
    const prefs = resolveReopenedTabPrefs({
      ...BASE,
      indexPrefs: { model: 'opus', permissionMode: 'dontAsk' as never },
    });

    expect('permissionMode' in prefs).toBe(false); // nunca se arranca con un modo que Mage no ofrece
  });

  it('resolveReopenedTabPrefs_autoYBypassEnDisco_seRespetan', () => {
    // Los dos modos nuevos del ciclo sobreviven al cierre de la pestaña.
    expect(resolveReopenedTabPrefs({ ...BASE, indexPrefs: { model: 'opus', permissionMode: 'auto' } }).permissionMode).toBe('auto');
    expect(resolveReopenedTabPrefs({ ...BASE, indexPrefs: { model: 'opus', permissionMode: 'bypassPermissions' } }).permissionMode).toBe(
      'bypassPermissions',
    );
  });

  it('resolveReopenedTabPrefs_camposEnBlancoEnDisco_seIgnoran', () => {
    const prefs = resolveReopenedTabPrefs({ ...BASE, indexPrefs: { model: '   ', effort: '' } });

    expect(prefs).toEqual({ model: 'sonnet' });
  });
});

describe('reopenedProviderModel', () => {
  const GEMINI_4 = [{ id: 'gemini-4-hydrogen-high' }, { id: 'gemini-4-hydrogen-medium' }];

  it('reopenedProviderModel_indiceDelMismoProveedor_ganaSuModelo', () => {
    const model = reopenedProviderModel({ model: 'gemini-4-hydrogen-medium', provider: 'agy' }, 'agy', 'gemini-4-hydrogen-high', GEMINI_4);

    expect(model).toEqual({ model: 'gemini-4-hydrogen-medium', replaced: null });
  });

  // Una conversación guardada por una versión anterior con un modelo que el proveedor ya no tiene: el de por defecto y se
  // dice cuál había.
  it('reopenedProviderModel_modeloQueYaNoEstaEnElCatalogo_elDelProveedorYElQueHabia', () => {
    const model = reopenedProviderModel({ model: 'gemini-3.1-pro-high', provider: 'agy' }, 'agy', 'gemini-4-hydrogen-high', GEMINI_4);

    expect(model).toEqual({ model: 'gemini-4-hydrogen-high', replaced: 'gemini-3.1-pro-high' });
  });

  it('reopenedProviderModel_sinCatalogo_noPuedeComprobarloYGanaElGuardado', () => {
    expect(reopenedProviderModel({ model: 'modelo-x', provider: 'mio' }, 'mio', 'modelo-y', [])).toEqual({ model: 'modelo-x', replaced: null });
    expect(reopenedProviderModel({ model: 'modelo-x', provider: 'mio' }, 'mio', 'modelo-y', null)).toEqual({ model: 'modelo-x', replaced: null });
  });

  it.each([
    ['sin índice', null],
    ['índice de Claude (sin proveedor)', { model: 'opus' }],
    ['índice de otro proveedor', { model: 'gpt-5.5', provider: 'codex' }],
    ['índice sin modelo', { model: '  ', provider: 'agy' }],
  ] as const)('reopenedProviderModel_%s_caeAlDelProveedor', (_case, indexPrefs) => {
    expect(reopenedProviderModel(indexPrefs, 'agy', 'gemini-4-hydrogen-high', GEMINI_4)).toEqual({ model: 'gemini-4-hydrogen-high', replaced: null });
  });
});

describe('toConversationPrefs', () => {
  it('toConversationPrefs_pestanaConLosTres_losGuardaTodos', () => {
    expect(toConversationPrefs({ model: 'opus', effort: 'high', permissionMode: 'plan', accountId: 'acc-1' })).toEqual({
      model: 'opus',
      effort: 'high',
      ultracode: false,
      permissionMode: 'plan',
      accountId: 'acc-1',
    });
  });

  it('toConversationPrefs_conUltracode_loGuarda', () => {
    expect(toConversationPrefs({ model: 'opus', ultracode: true, accountId: 'acc-1' }).ultracode).toBe(true);
  });

  it('resolveReopenedTabPrefs_indiceConUltracode_loDevuelve', () => {
    const prefs = resolveReopenedTabPrefs({ ...BASE, indexPrefs: { model: 'opus', ultracode: true } });

    expect(prefs).toEqual({ model: 'opus', ultracode: true });
  });

  it('toConversationPrefs_sinEffort_loMandaVacioParaQueSeBorre', () => {
    // Con `undefined` el indice conservaria el esfuerzo viejo y la conversacion seguiria reabriendose
    // con un esfuerzo que el usuario acaba de quitar.
    expect(toConversationPrefs({ model: 'opus', accountId: 'acc-1' })).toEqual({ model: 'opus', effort: '', ultracode: false, accountId: 'acc-1' });
  });

  it('toConversationPrefs_withAccount_keepsAccountId', () => {
    expect(toConversationPrefs({ model: 'opus', accountId: 'acc-2' }).accountId).toBe('acc-2');
  });
});

describe('seedSavedProviderUsage', () => {
  const EMPTY_MAPS = { contextUsageByChat: {}, providerUsageByChat: {}, lastTurnUsageByChat: {} };
  const CONTEXT = { totalTokens: 13023, maxTokens: 1048576, percentage: 1.24, categories: [] };
  const TOTALS = { turns: 1, inputTokens: 100, cachedTokens: 0, outputTokens: 5, thinkingTokens: 0, lastInputTokens: 100 };
  const TURN = { inputTokens: 100, outputTokens: 5, totalTokens: 105, thinkingTokens: null, cacheReadTokens: null };

  it('seedSavedProviderUsage_conUsoGuardado_siembraLosTresMapas', () => {
    expect(seedSavedProviderUsage(EMPTY_MAPS, 't1', { context: CONTEXT, totals: TOTALS, lastTurn: TURN })).toEqual({
      contextUsageByChat: { t1: CONTEXT },
      providerUsageByChat: { t1: TOTALS },
      lastTurnUsageByChat: { t1: TURN },
    });
  });

  it('seedSavedProviderUsage_conDatoVivo_noLoPisa', () => {
    const live = { ...EMPTY_MAPS, providerUsageByChat: { t1: { ...TOTALS, turns: 9 } } };

    expect(seedSavedProviderUsage(live, 't1', { context: CONTEXT, totals: TOTALS })).toEqual({ contextUsageByChat: { t1: CONTEXT } });
  });

  it('seedSavedProviderUsage_sinNadaGuardado_vacio', () => {
    expect(seedSavedProviderUsage(EMPTY_MAPS, 't1', undefined)).toEqual({});
    expect(seedSavedProviderUsage(EMPTY_MAPS, 't1', {})).toEqual({});
  });
});
