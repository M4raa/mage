import { chatCompletionsUrl, modelsUrl } from '@shared/providers';
import { localized, localizedWithParts, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import { LMSTUDIO_MODELS_SCHEMA, MODELS_LIST_SCHEMA, OLLAMA_SHOW_SCHEMA } from './chatSchemas';
import { urlPart } from './chatClient';

// Lo que Mage sabe de un modelo de un endpoint OpenAI-compatible: su ventana de contexto y si admite
// herramientas. Fuentes por prioridad:
//   1. lo que el usuario puso en su proveedor (`contextWindow`/`supportsTools`);
//   2. LM Studio `GET /api/v1/models`: el contexto CARGADO (`loaded_instances[].config.context_length`)
//      o el maximo, y `capabilities.trained_for_tool_use`;
//   3. Ollama `POST /api/show`: `model_info["<arq>.context_length"]` y `capabilities`. Ollama CARGA menos
//      de lo que declara si no se fija `num_ctx` (4k con menos de 24 GiB de VRAM), asi que se toma
//      min(declarado, OLLAMA_DEFAULT_CTX) y se avisa;
//   4. DEFAULT_CONTEXT_WINDOW.
// Con cache por (proveedor, modelo) y TTL: no se pregunta en cada turno.

export const DEFAULT_CONTEXT_WINDOW = 8_192;
export const OLLAMA_DEFAULT_CTX = 4_096;
export const MODEL_CATALOG_TTL_MS = 5 * 60_000;
// Tope del sondeo de chat: un servidor que no contesta no deja colgado «Probar conexión» ni el guardado.
export const OFFERS_CHAT_TIMEOUT_MS = 10_000;
// Una ruta que no existe (404) o que no admite POST (405): ese servidor no tiene chat.
const NO_ROUTE_STATUSES: ReadonlySet<number> = new Set([404, 405]);
const SERVER_ERROR_MIN_STATUS = 500;

export type ContextSource = 'manual' | 'lmstudio' | 'ollama' | 'default';

export interface ModelInfo {
  readonly contextWindow: number;
  readonly contextSource: ContextSource;
  // null = no se sabe: se mandan `tools` y, si el servidor las rechaza, el bucle pasa a solo chat.
  readonly supportsTools: boolean | null;
  // Aviso para el usuario (p.ej. la ventana real de Ollama es menor que la del modelo).
  readonly warning: LocalizedText | null;
}

export interface CatalogEndpoint {
  readonly id: string;
  readonly baseUrl: string;
  readonly apiKey: string | null;
  readonly contextWindow?: number;
  readonly supportsTools?: boolean;
}

export interface ModelCatalogDeps {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly ttlMs?: number;
}

interface Probe {
  readonly contextWindow: number | null;
  readonly supportsTools: boolean | null;
  readonly source: Exclude<ContextSource, 'manual' | 'default'>;
  readonly declared?: number;
}

export class ModelCatalog {
  private readonly cache = new Map<string, { readonly at: number; readonly value: Promise<Probe | null> }>();

  constructor(private readonly deps: ModelCatalogDeps) {}

  // Ids de `GET /v1/models`. Lanza con el estado y la URL (sin credenciales) si el servidor falla.
  async listModels(endpoint: CatalogEndpoint): Promise<string[]> {
    const url = modelsUrl(endpoint.baseUrl);
    const response = await this.deps.fetch(url, { headers: authHeaders(endpoint.apiKey) });
    if (!response.ok) throw new UserFacingError(localizedWithParts('errors.runtime.catalogHttpStatus', { status: String(response.status) }, { url: urlPart(url) }));
    const parsed = MODELS_LIST_SCHEMA.safeParse(await response.json());
    if (!parsed.success) throw new UserFacingError(localizedWithParts('errors.runtime.catalogUnexpectedShape', {}, { url: urlPart(url) }));
    return parsed.data.data.map((entry) => entry.id);
  }

  // ¿Ofrece el servidor Chat Completions? Un POST vacío a `/chat/completions`: un servidor de chat lo rechaza validándolo
  // (4xx con su error, o 200 con `error`) o contesta con `choices`; uno sin esa ruta da 404/405 u otra forma. null = no se
  // pudo saber (5xx, red caída, tiempo agotado): quien llama no concluye que no hay chat.
  async offersChat(endpoint: CatalogEndpoint): Promise<boolean | null> {
    const init: RequestInit = {
      method: 'POST',
      headers: { ...authHeaders(endpoint.apiKey), 'content-type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(OFFERS_CHAT_TIMEOUT_MS),
    };
    try {
      return await chatVerdict(await this.deps.fetch(chatCompletionsUrl(endpoint.baseUrl), init));
    } catch (err) {
      if (isUnreachable(err)) return null;
      throw err;
    }
  }

  async info(endpoint: CatalogEndpoint, model: string): Promise<ModelInfo> {
    const probe = endpoint.contextWindow !== undefined && endpoint.supportsTools !== undefined ? null : await this.probe(endpoint, model);
    const supportsTools = endpoint.supportsTools ?? probe?.supportsTools ?? null;
    if (endpoint.contextWindow !== undefined) {
      if (!Number.isInteger(endpoint.contextWindow) || endpoint.contextWindow <= 0) {
        throw new UserFacingError(localized('errors.runtime.contextWindowInvalidProvider', { provider: endpoint.id, window: String(endpoint.contextWindow) }));
      }
      return { contextWindow: endpoint.contextWindow, contextSource: 'manual', supportsTools, warning: null };
    }
    if (probe === null || probe.contextWindow === null) {
      return { contextWindow: DEFAULT_CONTEXT_WINDOW, contextSource: 'default', supportsTools, warning: null };
    }
    return { contextWindow: probe.contextWindow, contextSource: probe.source, supportsTools, warning: ollamaWarning(probe, model) };
  }

  private probe(endpoint: CatalogEndpoint, model: string): Promise<Probe | null> {
    const key = `${endpoint.id}\u0000${endpoint.baseUrl}\u0000${model}`;
    const cached = this.cache.get(key);
    if (cached !== undefined && this.deps.now() - cached.at < (this.deps.ttlMs ?? MODEL_CATALOG_TTL_MS)) return cached.value;
    const value = this.probeServers(endpoint, model);
    this.cache.set(key, { at: this.deps.now(), value });
    return value;
  }

  // Primero LM Studio, luego Ollama; un servidor que no es ninguno de los dos (404, otra forma) da null.
  private async probeServers(endpoint: CatalogEndpoint, model: string): Promise<Probe | null> {
    const root = serverRoot(endpoint.baseUrl);
    return (await this.probeLmStudio(root, endpoint.apiKey, model)) ?? (await this.probeOllama(root, endpoint.apiKey, model));
  }

  private async probeLmStudio(root: string, apiKey: string | null, model: string): Promise<Probe | null> {
    const body = await this.getJson(`${root}/api/v1/models`, { headers: authHeaders(apiKey) });
    const parsed = LMSTUDIO_MODELS_SCHEMA.safeParse(body);
    if (body === null || !parsed.success) return null;
    const entry = parsed.data.models.find((candidate) => candidate.key === model);
    if (entry === undefined) return null;
    const loaded = entry.loaded_instances?.find((instance) => instance.config?.context_length !== undefined)?.config?.context_length;
    return { contextWindow: loaded ?? entry.max_context_length ?? null, supportsTools: entry.capabilities?.trained_for_tool_use ?? null, source: 'lmstudio' };
  }

  private async probeOllama(root: string, apiKey: string | null, model: string): Promise<Probe | null> {
    const init = { method: 'POST', headers: { ...authHeaders(apiKey), 'content-type': 'application/json' }, body: JSON.stringify({ model }) };
    const body = await this.getJson(`${root}/api/show`, init);
    const parsed = OLLAMA_SHOW_SCHEMA.safeParse(body);
    if (body === null || !parsed.success) return null;
    const declared = declaredContextLength(parsed.data.model_info);
    const capabilities = parsed.data.capabilities;
    return {
      contextWindow: declared === null ? null : Math.min(declared, OLLAMA_DEFAULT_CTX),
      supportsTools: capabilities === undefined ? null : capabilities.includes('tools'),
      source: 'ollama',
      ...(declared === null ? {} : { declared }),
    };
  }

  // JSON de un GET/POST de sondeo, o null si el servidor no lo tiene (404, red caida, no es JSON): el
  // sondeo es OPCIONAL por diseño y su ausencia se resuelve con la fuente siguiente.
  private async getJson(url: string, init: RequestInit): Promise<unknown> {
    try {
      const response = await this.deps.fetch(url, init);
      if (!response.ok) return null;
      return (await response.json()) as unknown;
    } catch (err) {
      // Red caida (`fetch` lanza TypeError) o cuerpo que no es JSON (SyntaxError): no es ese servidor.
      if (err instanceof TypeError || err instanceof SyntaxError) return null;
      throw err;
    }
  }
}

async function chatVerdict(response: Response): Promise<boolean | null> {
  if (NO_ROUTE_STATUSES.has(response.status)) return false;
  if (response.status >= SERVER_ERROR_MIN_STATUS) return null;
  if (!response.ok) return true;
  let body: unknown;
  try {
    body = JSON.parse(await response.text());
  } catch (err) {
    if (err instanceof SyntaxError) return false;
    throw err;
  }
  return typeof body === 'object' && body !== null && ('choices' in body || 'error' in body);
}

// Red caída (`fetch` lanza TypeError) o el tope de tiempo del sondeo.
function isUnreachable(err: unknown): boolean {
  return err instanceof TypeError || (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError'));
}

function authHeaders(apiKey: string | null): Record<string, string> {
  return apiKey === null || apiKey.length === 0 ? {} : { authorization: `Bearer ${apiKey}` };
}

// `http://host:11434/v1` -> `http://host:11434`: las API propias de Ollama y LM Studio cuelgan de la raiz.
export function serverRoot(baseUrl: string): string {
  const url = new URL(baseUrl.trim());
  url.search = '';
  url.hash = '';
  url.pathname = url.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
  return url.toString().replace(/\/+$/, '');
}

function declaredContextLength(modelInfo: Readonly<Record<string, unknown>> | undefined): number | null {
  if (modelInfo === undefined) return null;
  for (const [key, value] of Object.entries(modelInfo)) {
    if (key.endsWith('.context_length') && typeof value === 'number' && Number.isInteger(value) && value > 0) return value;
  }
  return null;
}

function ollamaWarning(probe: Probe, model: string): LocalizedText | null {
  if (probe.source !== 'ollama' || probe.declared === undefined || probe.declared <= OLLAMA_DEFAULT_CTX) return null;
  return localized('events.runtime.ollamaContextLimited', { model, declared: String(probe.declared), loaded: String(OLLAMA_DEFAULT_CTX) });
}
