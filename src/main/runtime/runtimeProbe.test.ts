import { describe, expect, it, vi } from 'vitest';
import { renderLocalized } from '@shared/i18n/localizedText';
import { createTranslator } from '@shared/i18n/translator';
import { ModelCatalog } from './modelCatalog';
import { parseRuntimeProbeParams, probeRuntimeEndpoint } from './runtimeProbe';

const KEY = 'sk-de-la-boveda-123';
const SAVED = 'http://127.0.0.1:1234/v1';

// `fetch` falso que registra la cabecera Authorization y devuelve un catalogo LM Studio.
function catalogWith(seen: string[], fail = false): ModelCatalog {
  const fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    if (headers.authorization !== undefined) seen.push(headers.authorization);
    if (fail) return new Response(`clave incorrecta: ${KEY}`, { status: 401 });
    const path = new URL(typeof input === 'string' ? input : input.toString()).pathname;
    if (path === '/v1/chat/completions') return Response.json({ error: { message: 'model is required' } }, { status: 400 });
    if (path === '/v1/models') return Response.json({ data: [{ id: 'qwen' }, { id: 'llama' }] });
    if (path === '/api/v1/models') return Response.json({ models: [{ key: 'qwen', max_context_length: 32768, capabilities: { trained_for_tool_use: true } }] });
    return new Response('no', { status: 404 });
  }) as typeof globalThis.fetch;
  return new ModelCatalog({ fetch, now: () => 0 });
}

describe('parseRuntimeProbeParams', () => {
  it('parse_withApiKeyField_rejected', () => {
    expect(() => parseRuntimeProbeParams({ providerId: 'custom:a', baseUrl: 'http://h/v1', apiKey: KEY })).toThrow(/invalida/);
  });

  it('parse_errorMessage_neverQuotesValues', () => {
    try {
      parseRuntimeProbeParams({ providerId: 'custom:a', baseUrl: 'http://h/v1', apiKey: KEY });
    } catch (err) {
      expect((err as Error).message).not.toContain(KEY);
    }
  });

  it('parse_builtInId_rejected', () => {
    expect(() => parseRuntimeProbeParams({ providerId: 'claude', baseUrl: 'http://h/v1' })).toThrow();
  });

  it('parse_newProvider_ok', () => {
    expect(parseRuntimeProbeParams({ providerId: null, baseUrl: ' http://h/v1 ' })).toEqual({ providerId: null, baseUrl: 'http://h/v1' });
  });

  it('parse_soloChat_ok', () => {
    expect(parseRuntimeProbeParams({ providerId: null, baseUrl: 'http://h/v1', chatOnly: true })).toEqual({ providerId: null, baseUrl: 'http://h/v1', chatOnly: true });
  });

  it('parse_soloChatQueNoEsBooleano_rechazado', () => {
    expect(() => parseRuntimeProbeParams({ providerId: null, baseUrl: 'http://h/v1', chatOnly: 'si' })).toThrow(/invalida/);
  });
});

describe('probeRuntimeEndpoint', () => {
  it('probe_savedProvider_usesVaultKeyAndResultHasNoKey', async () => {
    const seen: string[] = [];

    const result = await probeRuntimeEndpoint({ providerId: 'custom:a', baseUrl: 'http://127.0.0.1:1234/v1' }, { catalog: catalogWith(seen), apiKeyFor: () => KEY, savedBaseUrlFor: () => SAVED });

    expect(result).toEqual({ models: ['qwen', 'llama'], contextWindow: 32768, supportsTools: true, warning: null, error: null, offersChat: true });
    expect(seen.every((header) => header === `Bearer ${KEY}`)).toBe(true);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('probe_existingProviderOtherBaseUrl_sendsNoKey', async () => {
    const seen: string[] = [];

    await probeRuntimeEndpoint({ providerId: 'custom:a', baseUrl: 'http://127.0.0.1:9999/v1' }, { catalog: catalogWith(seen), apiKeyFor: () => KEY, savedBaseUrlFor: () => SAVED });

    expect(seen).toEqual([]);
  });

  it('probe_sameBaseUrlWithTrailingSlashAndHostCase_usesKey', async () => {
    const seen: string[] = [];

    await probeRuntimeEndpoint({ providerId: 'custom:a', baseUrl: 'http://127.0.0.1:1234/v1/' }, { catalog: catalogWith(seen), apiKeyFor: () => KEY, savedBaseUrlFor: () => 'HTTP://127.0.0.1:1234/v1' });

    expect(seen.length).toBeGreaterThan(0);
  });

  it('probe_newProvider_noAuthorization', async () => {
    const seen: string[] = [];

    await probeRuntimeEndpoint({ providerId: null, baseUrl: 'http://127.0.0.1:1234/v1' }, { catalog: catalogWith(seen), apiKeyFor: () => KEY, savedBaseUrlFor: () => SAVED });

    expect(seen).toEqual([]);
  });

  it('probe_serverRejects_errorWithoutKey', async () => {
    const result = await probeRuntimeEndpoint({ providerId: 'custom:a', baseUrl: 'http://127.0.0.1:1234/v1' }, { catalog: catalogWith([], true), apiKeyFor: () => KEY, savedBaseUrlFor: () => SAVED });

    expect(result.models).toBeNull();
    expect(result.error === null ? null : renderLocalized(createTranslator('es'), result.error)).toMatch(/401/);
    expect(JSON.stringify(result)).not.toContain(KEY);
  });

  it('probe_serverRejects_errorEnvuelveLaFraseDeMageConLaClave', async () => {
    const result = await probeRuntimeEndpoint({ providerId: 'custom:a', baseUrl: 'http://127.0.0.1:1234/v1' }, { catalog: catalogWith([], true), apiKeyFor: () => KEY, savedBaseUrlFor: () => SAVED });

    expect(result.error?.key).toBe('settings.providers.runtimeProbeConnectFailed');
    expect(result.error?.parts?.detail?.key).toBe('errors.runtime.catalogHttpStatus');
    expect(result.error?.parts?.detail?.values).toEqual({ status: '401' });
  });

  it('probe_servidorSinChat_loDiceClaroSinListarModelos', async () => {
    const listModels = vi.fn();
    const catalog = { offersChat: async () => false, listModels } as unknown as ModelCatalog;

    const result = await probeRuntimeEndpoint({ providerId: null, baseUrl: SAVED }, { catalog, apiKeyFor: () => null, savedBaseUrlFor: () => null });

    expect(result).toEqual({ models: null, contextWindow: null, supportsTools: null, warning: null, error: { key: 'settings.providers.runtimeProbeNotChat' }, offersChat: false });
    expect(listModels).not.toHaveBeenCalled();
  });

  it('probe_soloChat_noListaModelos', async () => {
    const listModels = vi.fn();
    const catalog = { offersChat: async () => null, listModels } as unknown as ModelCatalog;

    const result = await probeRuntimeEndpoint({ providerId: null, baseUrl: SAVED, chatOnly: true }, { catalog, apiKeyFor: () => null, savedBaseUrlFor: () => null });

    expect(result).toEqual({ models: null, contextWindow: null, supportsTools: null, warning: null, error: null, offersChat: null });
    expect(listModels).not.toHaveBeenCalled();
  });

  it('probe_soloChatConLaClaveGuardada_preguntaConLaClave', async () => {
    const seen: string[] = [];

    await probeRuntimeEndpoint({ providerId: 'custom:a', baseUrl: SAVED, chatOnly: true }, { catalog: catalogWith(seen), apiKeyFor: () => KEY, savedBaseUrlFor: () => SAVED });

    expect(seen).toEqual([`Bearer ${KEY}`]);
  });

  it('probe_fallaAjena_ladetalleAjenoPasaPorScrubSinLaClave', async () => {
    const catalog = { offersChat: async () => true, listModels: () => Promise.reject(new Error(`fallo con ${KEY}`)) } as unknown as ModelCatalog;

    const result = await probeRuntimeEndpoint({ providerId: 'custom:a', baseUrl: SAVED }, { catalog, apiKeyFor: () => KEY, savedBaseUrlFor: () => SAVED });

    expect(result.error?.parts?.detail).toEqual({ key: 'events.detailOnly', values: { detail: 'fallo con ***' } });
  });
});
