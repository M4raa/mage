import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { ProviderProbeParams, ProviderProbeResult } from '@shared/ipc';
import type { ProviderModel } from '@shared/providers';
import { localized, UserFacingError, wrapError, type LocalizedText } from '@shared/i18n/localizedText';
import { AGY_PROVIDER_ID, BUILT_IN_PROVIDERS, CODEX_PROVIDER_ID, modelsUrl } from '@shared/providers';
import { claudeResolverDeps, resolveClaudeBinary } from '../os/claudeBinaryResolver';
import { findClaudeVersion, parseClaudeVersion } from '../os/claudeVersion';
import { scrubAgentEnv } from '../os/agentEnv';
import { agyResolverDeps, findAgyBinary } from '../os/agyBinaryResolver';
import { codexResolverDeps, findCodexBinary } from '../os/codexBinaryResolver';
import { isCommandOnPath } from '../os/commandOnPath';
import { execCapturingStdout } from '../os/execCapture';

// Sondeo de un proveedor para «Proveedores y modelos» de Configuracion: a donde apunta (binario detectado o URL del
// endpoint) y que modelos ofrece. Lo medido contra los CLI reales:
//   - `agy models`: una linea por modelo, `id<TAB>etiqueta`, tras «Fetching available models…». Se consulta en vivo:
//     la lista fija estaba desfasada.
//   - `claude` no tiene subcomando que liste modelos, pero los publica en la respuesta a `initialize` (medido en
//     2.1.283, `spike/init-spike.mjs`, sin turno); main los sondea al arrancar y aqui se lee esa cache.
//   - proveedores del usuario: `GET <base>/models` (convencion OpenAI).
// El CLI de Claude si pide `https://api.anthropic.com/v1/models` (medido sobre su bundle 2.1.276), pero Mage no hace esa
// llamada: llevaria el Bearer fuera del camino del CLI. ver docs/arquitectura/motor.md#sondeos
export const CLAUDE_NO_CATALOG_REASON = localized('settings.providers.claudeCatalogPending');

export const CODEX_CATALOG_REASON = localized('settings.providers.codexCatalogPending');

// Tiempos: un sondeo es interactivo, no puede colgar la pantalla de Configuracion.
const CLI_TIMEOUT_MS = 20_000;
const HTTP_TIMEOUT_MS = 10_000;
// `<cli> --version` contesta al momento (medido: codex-cli 0.164.0, agy 1.5.20); no lanza ningun turno.
const VERSION_TIMEOUT_MS = 5_000;
// Cuanto cuerpo de respuesta se cita en un Error: el valor recibido, pero no un JSON entero.
const BODY_IN_ERROR_MAX = 200;

// Dependencias inyectables, para probar sin FS, procesos ni red.
export interface ProbeDeps {
  readonly findClaudeBinary: () => string | null;
  readonly findAgyBinary: () => string | null;
  readonly findCodexBinary: () => string | null;
  readonly runCli: (bin: string, args: readonly string[]) => Promise<string>;
  readonly fetchJson: (url: string, apiKey: string) => Promise<unknown>;
  readonly env: Readonly<Record<string, string | undefined>>;
  // Clave de un proveedor del usuario, de la boveda de main ('' = no tiene). Nunca viaja por IPC.
  readonly readCustomApiKey: (providerId: string) => string;
  // Catalogo de Claude cacheado de la cuenta principal; vacio si aun no se sondeo.
  readonly loadClaudeModels: () => readonly ProviderModel[];
  // Version del CLI: la de Claude la resuelve `claudeVersion.ts`; la de Codex y agy, su `--version`.
  // null = el binario no la dice. Lanzar tambien vale: el sondeo lo trata como «sin version».
  readonly readClaudeVersion: () => string | null;
  readonly readCliVersion: (bin: string) => Promise<string | null>;
}

// Sondea un proveedor. Un fallo del proveedor (binario ausente, endpoint caido, JSON raro) viaja en `error` hacia la
// UI y no lanza; solo lanza si la peticion es invalida.
export async function probeProvider(
  params: ProviderProbeParams,
  deps: ProbeDeps,
): Promise<ProviderProbeResult> {
  const providerId = params.providerId.trim();
  if (providerId.length === 0) {
    throw new Error(`El sondeo necesita un id de proveedor (recibido: ${JSON.stringify(params.providerId)})`);
  }
  if (providerId === 'claude') return probeClaude(deps);
  if (providerId === AGY_PROVIDER_ID) return probeAgy(deps);
  if (providerId === CODEX_PROVIDER_ID) return probeCodex(deps);
  return probeHttp(providerId, params, deps);
}

// Claude: el binario y el catalogo que dio su `initialize` (cacheado por main).
function probeClaude(deps: ProbeDeps): ProviderProbeResult {
  const bin = deps.findClaudeBinary();
  if (bin === null) {
    return { kind: 'cli', endpoint: null, models: null, error: localized('settings.providers.claudeBinaryNotFound') };
  }
  const models = deps.loadClaudeModels();
  const version = versionPart(deps.readClaudeVersion());
  return models.length === 0
    ? { kind: 'cli', endpoint: bin, models: null, error: CLAUDE_NO_CATALOG_REASON, ...version }
    : { kind: 'cli', endpoint: bin, models, error: null, ...version };
}

function versionPart(version: string | null): { readonly version?: string } {
  return version === null ? {} : { version };
}

// La version es informativa: si el binario no la da, la fila sale sin ella (que no funcione ya lo dice el resto del sondeo).
async function cliVersion(deps: ProbeDeps, bin: string): Promise<{ readonly version?: string }> {
  try {
    return versionPart(await deps.readCliVersion(bin));
  } catch {
    return {};
  }
}

// agy: binario por su resolutor y catalogo por `agy models` contra la cuenta real.
async function probeAgy(deps: ProbeDeps): Promise<ProviderProbeResult> {
  const bin = deps.findAgyBinary();
  if (bin === null) {
    return {
      kind: 'cli',
      endpoint: null,
      models: null,
      error: localized('settings.providers.agyCliNotFound'),
    };
  }
  const version = cliVersion(deps, bin);
  try {
    const stdout = await deps.runCli(bin, ['models']);
    return { kind: 'cli', endpoint: bin, models: parseAgyModelsOutput(stdout), error: null, ...(await version) };
  } catch (err) {
    return { kind: 'cli', endpoint: bin, models: null, error: wrapError('settings.providers.listFailed', {}, err), ...(await version) };
  }
}

// Codex corre sobre `codex app-server` (codexAdapter.ts), con catalogo propio (`model/list`, medido sin cuenta en
// 0.144.4). El sondeo de Ajustes no lanza el app-server: el catalogo vivo llega con la primera conversacion.
async function probeCodex(deps: ProbeDeps): Promise<ProviderProbeResult> {
  const bin = deps.findCodexBinary();
  if (bin === null) return { kind: 'cli', endpoint: null, models: null, error: localized('settings.providers.codexCliNotFound') };
  return { kind: 'cli', endpoint: bin, models: null, error: CODEX_CATALOG_REASON, ...(await cliVersion(deps, bin)) };
}

// Proveedores OpenAI-compatibles (los del usuario): GET <base>/models.
async function probeHttp(
  providerId: string,
  params: ProviderProbeParams,
  deps: ProbeDeps,
): Promise<ProviderProbeResult> {
  const target = resolveHttpTarget(providerId, params, deps);
  if (!('baseUrl' in target)) return { kind: 'http', endpoint: null, models: null, error: target };
  try {
    const url = modelsUrl(target.baseUrl);
    return { kind: 'http', endpoint: url, models: parseOpenAiModels(await deps.fetchJson(url, target.apiKey)), error: null };
  } catch (err) {
    return { kind: 'http', endpoint: target.baseUrl, models: null, error: wrapError('settings.providers.listFailed', {}, err) };
  }
}

interface HttpTarget {
  readonly baseUrl: string;
  readonly apiKey: string;
}

// URL y credencial con las que sondear: la URL viene en la peticion y la clave sale de la boveda (nunca viaja por
// IPC). Los de serie son todos CLI y no tienen endpoint. Si no hay con que sondear devuelve el motivo, que es para la UI.
function resolveHttpTarget(providerId: string, params: ProviderProbeParams, deps: ProbeDeps): HttpTarget | LocalizedText {
  if (BUILT_IN_PROVIDERS.some((provider) => provider.id === providerId)) {
    return localized('settings.providers.builtInNoEndpoint', { provider: JSON.stringify(providerId) });
  }
  const baseUrl = (params.baseUrl ?? '').trim();
  if (baseUrl.length === 0) return localized('settings.providers.baseUrlMissing', { provider: JSON.stringify(providerId) });
  return { baseUrl, apiKey: deps.readCustomApiKey(providerId).trim() };
}

// Salida de `agy models`: una linea por modelo, `id<TAB>etiqueta`. Las lineas sin tabulador (cabecera, avisos) se ignoran.
export function parseAgyModelsOutput(stdout: string): readonly ProviderModel[] {
  const models: ProviderModel[] = [];
  for (const line of stdout.split(/\r?\n/)) {
    const separator = line.indexOf('\t');
    if (separator < 0) continue;
    const id = line.slice(0, separator).trim();
    if (id.length === 0) continue;
    const label = line.slice(separator + 1).trim();
    models.push({ id, label: label.length === 0 ? id : label });
  }
  return models;
}

const ModelsResponseSchema = z.object({ data: z.array(z.object({ id: z.string().min(1) })) });

// Respuesta de GET /models (convencion OpenAI). Un cuerpo que no encaja lanza con lo recibido en vez de colar una lista
// vacia como si el proveedor no tuviera modelos.
export function parseOpenAiModels(body: unknown): readonly ProviderModel[] {
  const parsed = ModelsResponseSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error(`la respuesta de /models no tiene la forma esperada ({data:[{id}]}): ${preview(body)}`);
  }
  // Etiqueta = id: un endpoint OpenAI-compatible no publica nombre legible.
  return parsed.data.data.map((model) => ({ id: model.id, label: model.id }));
}

function preview(body: unknown): string {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return (text ?? String(body)).slice(0, BODY_IN_ERROR_MAX);
}

// Los reales, salvo el catalogo de Claude: vive en un store de main que este modulo no conoce.
export function defaultProbeDeps(
  loadClaudeModels: () => readonly ProviderModel[],
  readCustomApiKey: (providerId: string) => string,
  isPackaged: boolean, // app.isPackaged: decide si valen las variables MAGE_<CLI>_BIN
): ProbeDeps {
  const claudeBinary = (): string => resolveClaudeBinary(claudeResolverDeps(isPackaged));
  return {
    loadClaudeModels,
    readCustomApiKey,
    findClaudeBinary: () => findInstalledClaudeBinary(claudeBinary()),
    findAgyBinary: () => findAgyBinary(agyResolverDeps(isPackaged)),
    findCodexBinary: () => findCodexBinary(codexResolverDeps(isPackaged)),
    runCli: runCliCapturingStdout,
    fetchJson: fetchJsonBody,
    env: process.env,
    readClaudeVersion: () => findClaudeVersion(claudeBinary),
    readCliVersion: readCliVersionOutput,
  };
}

// `<bin> --version` con el entorno saneado (ningun hijo ve una credencial) y su version extraida.
async function readCliVersionOutput(bin: string): Promise<string | null> {
  const stdout = await execCapturingStdout(bin, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS, env: scrubAgentEnv(process.env) });
  return parseClaudeVersion(stdout);
}

// `resolveClaudeBinary` nunca devuelve null (su ultimo recurso es el PATH) y la UI necesita poder decir «no lo
// encuentro»: aqui se comprueba que sea una ruta que existe; el nombre pelado se busca en el PATH.
function findInstalledClaudeBinary(resolved: string): string | null {
  if (existsSync(resolved)) return resolved;
  return isCommandOnPath(resolved) ? resolved : null;
}

// Ejecuta un CLI y devuelve su stdout. Lanza (con el mensaje del propio proceso) si falla o tarda mas de CLI_TIMEOUT_MS.
function runCliCapturingStdout(bin: string, args: readonly string[]): Promise<string> {
  return execCapturingStdout(bin, args, { timeoutMs: CLI_TIMEOUT_MS });
}

// GET con timeout y, si hay credencial, cabecera Authorization. Un estado distinto de 2xx lanza con el codigo: un 401 y
// un 404 se arreglan de formas distintas.
async function fetchJsonBody(url: string, apiKey: string): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey.length > 0) headers['Authorization'] = `Bearer ${apiKey}`;
  const response = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  if (!response.ok) {
    throw new UserFacingError(localized('errors.engine.probeHttpStatus', { url, status: String(response.status), statusText: response.statusText }));
  }
  return await response.json();
}
