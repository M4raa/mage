import { describe, expect, it } from 'vitest';
import { AGY_PROVIDER_ID, agyModelFixesEffort, BUILT_IN_PROVIDERS, chatCompletionsUrl, CODEX_PROVIDER_ID, isAcceptableModelId, MAX_MODEL_ID_CHARS, supportsSteer } from './providers';
import { renderForLog, UserFacingError } from './i18n/localizedText';
import measuredModels from './__fixtures__/codex-models-0160.json';

describe('Codex fallback catalog', () => {
  it('builtInProviders_codex0160_preservesMeasuredIdsLabelsAndEfforts', () => {
    // Preparar: contrato de model/list medido, independiente de la reserva.
    const codex = BUILT_IN_PROVIDERS.find((provider) => provider.id === CODEX_PROVIDER_ID);

    // Ejecutar.
    const models = codex?.models;

    // Comprobar: incluye los límites por modelo; Luna no admite ultra.
    expect(models).toEqual(measuredModels);
  });
});

describe('isAcceptableModelId', () => {
  it.each(['kev', 'jev', 'llama3:8b', 'org/modelo-v2.1', 'fake:eco', 'claude-sonnet-5[1m]', 'Modelo de decisiones 7', 'x'.repeat(MAX_MODEL_ID_CHARS)])(
    'isAcceptableModelId_%s_seAcepta',
    (id) => {
      expect(isAcceptableModelId(id)).toBe(true);
    },
  );

  it.each([
    ['vacío', ''],
    ['solo espacios', '   '],
    ['con salto de línea', 'kev\njev'],
    ['con tabulador', 'kev\tjev'],
    ['con carácter nulo', 'kev\u0000'],
    ['con DEL', 'kev\u007f'],
    ['más largo que el tope', 'x'.repeat(MAX_MODEL_ID_CHARS + 1)],
  ])('isAcceptableModelId_%s_seRechaza', (_caso, id) => {
    expect(isAcceptableModelId(id)).toBe(false);
  });
});

describe('BUILT_IN_PROVIDERS labels', () => {
  it('builtInProviders_agy_labelEsLaClaveDeLaEtiqueta', () => {
    const agy = BUILT_IN_PROVIDERS.find((provider) => provider.id === AGY_PROVIDER_ID);

    expect(agy?.label).toEqual({ key: 'prompt.providers.agyLabel' });
    expect(agy === undefined ? '' : renderForLog(agy.label)).toBe('Antigravity · el CLI de Google (agy)');
  });

  it('builtInProviders_agyRespaldo_esElCatalogoDeGemini4ConHighPorDefecto', () => {
    // Preparar.
    const agy = BUILT_IN_PROVIDERS.find((provider) => provider.id === AGY_PROVIDER_ID);

    // Ejecutar.
    const models = agy?.models ?? [];

    // Comprobar: el catálogo medido de la cuenta gratuita, con High el primero (el de por defecto).
    expect(models.map((model) => model.id)).toEqual(['gemini-4-hydrogen-high', 'gemini-4-hydrogen-xhigh', 'gemini-4-hydrogen-medium', 'gemini-4-hydrogen-low']);
    expect(models[0]?.label).toBe('Gemini 4 Hydrogen (High)');
  });

  it('builtInProviders_agyRespaldo_todosLosModelosFijanSuEsfuerzo', () => {
    const agy = BUILT_IN_PROVIDERS.find((provider) => provider.id === AGY_PROVIDER_ID);

    expect((agy?.models ?? []).filter((model) => !agyModelFixesEffort(model.id))).toEqual([]);
  });
});

describe('chatCompletionsUrl', () => {
  it('chatCompletionsUrl_urlVacia_lanzaUserFacingErrorConLaClave', () => {
    expect(() => chatCompletionsUrl('  ')).toThrow(UserFacingError);
    expect(() => chatCompletionsUrl('  ')).toThrow(/URL base del proveedor está vacía/);
  });

  it('chatCompletionsUrl_protocoloFtp_lanzaConClaveYValorRecibido', () => {
    const thrown = (() => {
      try {
        return chatCompletionsUrl('ftp://host');
      } catch (err) {
        return err;
      }
    })();

    expect((thrown as UserFacingError).localized).toEqual({ key: 'settings.providers.baseUrlNotHttp', values: { value: '"ftp://host"' } });
  });
});

describe('supportsSteer', () => {
  it('supportsSteer_claudeYCodex_true', () => {
    expect(supportsSteer('claude')).toBe(true);
    expect(supportsSteer(CODEX_PROVIDER_ID)).toBe(true);
  });

  it('supportsSteer_agyYRuntimePropio_false', () => {
    expect(supportsSteer('agy')).toBe(false);
    expect(supportsSteer('ollama-local')).toBe(false);
  });
});

describe('agyModelFixesEffort', () => {
  it.each(['gemini-3.8-flash-high', 'gemini-3.8-flash-medium', 'gemini-3.8-flash-low', 'gpt-oss-120b-medium', 'gemini-4-hydrogen-xhigh'])(
    'agyModelFixesEffort_idConSufijo_%s_true',
    (modelId) => {
      expect(agyModelFixesEffort(modelId)).toBe(true);
    },
  );

  it.each(['claude-sonnet-4-6', 'claude-opus-4-6-thinking', 'gemini-3.8-flash', 'flash-highest', ''])(
    'agyModelFixesEffort_idSinSufijo_%s_false',
    (modelId) => {
      expect(agyModelFixesEffort(modelId)).toBe(false);
    },
  );
});
