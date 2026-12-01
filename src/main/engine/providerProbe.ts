import { existsSync } from 'node:fs';
import { z } from 'zod';
import type { ProviderProbeParams, ProviderProbeResult } from '@shared/ipc';
import type { ProviderModel } from '@shared/providers';
import { localized, UserFacingError, wrapError, type LocalizedText } from '@shared/i18n/localizedText';
import { AGY_PROVIDER_ID, BUILT_IN_PROVIDERS, CODEX_PROVIDER_ID, modelsUrl } from '@shared/providers';
import { resolveClaudeBinary } from '../os/claudeBinaryResolver';
import { findClaudeVersion, parseClaudeVersion } from '../os/claudeVersion';
import { scrubAgentEnv } from '../os/agentEnv';
import { findAgyBinary } from '../os/agyBinaryResolver';
import { findCodexBinary } from '../os/codexBinaryResolver';
import { isCommandOnPath } from '../os/commandOnPath';
import { execCapturingStdout } from '../os/execCapture';

// Sondeo de un proveedor para la seccion "Proveedores y modelos" de Configuracion (D2): a donde apunta
// (ruta del binario detectada, o URL del endpoint) y que modelos ofrece DE VERDAD.
//
// Que se puede preguntar y que no, MEDIDO el 2026-09-18 contra los CLI reales (no deducido de su
// --help, que ya mintio una vez):
//   - `agy models` -> una linea por modelo, `id<TAB>etiqueta`, precedida de "Fetching available
//     models...". Se consulta en vivo: la lista de `BUILT_IN_PROVIDERS` ya estaba desfasada (la cuenta
//     real ofrece Gemini 3.8 y 3.7, que no figuran ahi).
//   - `claude` NO tiene ningun subcomando ni flag que liste modelos, pero SI los publica en la respuesta
//     a `initialize` (P-026 2.4, medido en 2.1.283 con `spike/init-spike.mjs`, sin turno). Main los
//     sondea al arrancar y los guarda por cuenta; aqui se lee esa cache (`loadClaudeModels`).
//   - proveedores del usuario: `GET <base>/models` (convencion OpenAI).

// CORRECCION del 2026-09-18, MEDIDA sobre el bundle del CLI 2.1.276: era FALSO decir que el catalogo
// de Claude no se puede descubrir. El propio CLI lo pide a `https://api.anthropic.com/v1/models`
// (usando ademas `?beta=true` y `?limit=1000`). Lo que no existe es un SUBCOMANDO que lo liste, que es
// cosa distinta — y confundir las dos es lo que produjo la afirmacion equivocada.
//
// Mage puede hacer la misma llamada: el camino ya esta montado en `usage/usageService.ts`, que lee el
// token OAuth de la cuenta SOLO para la cabecera Authorization y jamas lo cachea ni lo loguea.
//
// Esa llamada NO se hace: seria el Bearer FUERA del camino del CLI. El catalogo sale del propio CLI, por `initialize` (P-026 2.4).
export const CLAUDE_NO_CATALOG_REASON = localized('settings.providers.claudeCatalogPending');

export const CODEX_CATALOG_REASON = localized('settings.providers.codexCatalogPending');

// Tiempos: un sondeo es interactivo, no puede colgar la pantalla de Configuracion.
const CLI_TIMEOUT_MS = 20_000;
const HTTP_TIMEOUT_MS = 10_000;
// `<cli> --version` contesta al momento (medido: codex-cli 0.164.0, agy 1.5.20); no lanza ningun turno.
const VERSION_TIMEOUT_MS = 5_000;
// Cuanto cuerpo de respuesta se cita en un Error (el contrato pide el valor recibido, pero un JSON
// entero en un mensaje no ayuda a nadie).
const BODY_IN_ERROR_MAX = 200;

// Dependencias inyectables -> testable sin FS, sin procesos y sin red.
export interface ProbeDeps {
  readonly findClaudeBinary: () => string | null;
  readonly findAgyBinary: () => string | null;
  readonly findCodexBinary: () => string | null;
  readonly runCli: (bin: string, args: readonly string[]) => Promise<string>;
  readonly fetchJson: (url: string, apiKey: string) => Promise<unknown>;
  readonly env: Readonly<Record<string, string | undefined>>;
  // Clave de un proveedor DEL USUARIO, de la boveda de main ('' = no tiene). Nunca viaja por IPC.
  readonly readCustomApiKey: (providerId: string) => string;
  // Catalogo de Claude cacheado de la cuenta principal (P-026 2.4); vacio si aun no se sondeo.
  readonly loadClaudeModels: () => readonly ProviderModel[];
  // Version del CLI: la de Claude la resuelve `claudeVersion.ts`; la de Codex y agy, su `--version`.
  // null = el binario no la dice. Lanzar tambien vale: el sondeo lo trata como «sin version».
  readonly readClaudeVersion: () => string | null;
  readonly readCliVersion: (bin: string) => Promise<string | null>;
}

// Sondea un proveedor. NUNCA lanza por un fallo del proveedor (binario ausente, endpoint caido, JSON
// raro): eso es informacion para la UI y viaja en `error`. Solo lanza si la PETICION es invalida.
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

// Claude: el binario y el catalogo que dio su `initialize` (cacheado por main; ver cabecera).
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

// La version es un dato informativo de la fila: si el binario no la da, la fila sale sin ella. Que el
// binario no funcione ya lo dice el resto del sondeo (ruta, catalogo, error), no esta lectura.
async function cliVersion(deps: ProbeDeps, bin: string): Promise<{ readonly version?: string }> {
  try {
    return versionPart(await deps.readCliVersion(bin));
  } catch {
    return {};
  }
}

// agy: binario por el resolutor de siempre y catalogo por `agy models` contra la cuenta real.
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

// Codex (OpenAI) corre sobre `codex app-server` (codexAdapter.ts), que SI tiene puente de permisos y
// catalogo (`model/list`, medido sin cuenta en 0.144.4). El sondeo de Ajustes no lanza el app-server: el
// catalogo vivo llega con la primera conversacion, y aqui se dice.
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

// URL y credencial con las que sondear: la URL viene en la peticion y la clave sale de la boveda (la key
// nunca viaja por IPC). Los de serie son todos CLI y no tienen endpoint. Devuelve el MOTIVO (un texto)
// cuando no hay con que sondear, que es informacion para la UI y no un fallo del programa.
function resolveHttpTarget(providerId: string, params: ProviderProbeParams, deps: ProbeDeps): HttpTarget | LocalizedText {
  if (BUILT_IN_PROVIDERS.some((provider) => provider.id === providerId)) {
    return localized('settings.providers.builtInNoEndpoint', { provider: JSON.stringify(providerId) });
  }
  const baseUrl = (params.baseUrl ?? '').trim();
  if (baseUrl.length === 0) return localized('settings.providers.baseUrlMissing', { provider: JSON.stringify(providerId) });
  return { baseUrl, apiKey: deps.readCustomApiKey(providerId).trim() };
}

// Salida de `agy models`: una linea por modelo, `id<TAB>etiqueta`. Las lineas sin tabulador (la
// cabecera "Fetching available models...", o cualquier aviso) se ignoran a proposito.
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

// Respuesta de GET /models (convencion OpenAI). Se valida en la frontera: un cuerpo que no encaja
// lanza con lo recibido en vez de colar una lista vacia como si el proveedor no tuviera modelos.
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
): ProbeDeps {
  return {
    loadClaudeModels,
    readCustomApiKey,
    findClaudeBinary: findInstalledClaudeBinary,
    findAgyBinary: () => findAgyBinary(),
    findCodexBinary: () => findCodexBinary(),
    runCli: runCliCapturingStdout,
    fetchJson: fetchJsonBody,
    env: process.env,
    readClaudeVersion: findClaudeVersion,
    readCliVersion: readCliVersionOutput,
  };
}

// `<bin> --version` con el entorno saneado (ningun hijo ve una credencial) y su version extraida.
async function readCliVersionOutput(bin: string): Promise<string | null> {
  const stdout = await execCapturingStdout(bin, ['--version'], { timeoutMs: VERSION_TIMEOUT_MS, env: scrubAgentEnv(process.env) });
  return parseClaudeVersion(stdout);
}

// `resolveClaudeBinary` NUNCA devuelve null: su ultimo recurso es confiar en el PATH. Para la UI eso no
// vale (hay que poder decir "no lo encuentro"), asi que aqui se comprueba que lo que devuelve sea una
// ruta que EXISTE; si es el nombre pelado del comando, se busca en el PATH con el mismo criterio.
function findInstalledClaudeBinary(): string | null {
  const resolved = resolveClaudeBinary();
  if (existsSync(resolved)) return resolved;
  return isCommandOnPath(resolved) ? resolved : null;
}

// Ejecuta un CLI y devuelve su stdout. Lanza (con el mensaje del propio proceso) si falla o si tarda
// mas de CLI_TIMEOUT_MS: el llamante lo convierte en el texto que ve el usuario.
function runCliCapturingStdout(bin: string, args: readonly string[]): Promise<string> {
  return execCapturingStdout(bin, args, { timeoutMs: CLI_TIMEOUT_MS });
}

// GET con timeout y, si hay credencial, cabecera Authorization. Un status != 2xx lanza con el codigo:
// un 401 y un 404 se arreglan de formas distintas y el usuario necesita saber cual le ha tocado.
async function fetchJsonBody(url: string, apiKey: string): Promise<unknown> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (apiKey.length > 0) headers['Authorization'] = `Bearer ${apiKey}`;
  const response = await fetch(url, { method: 'GET', headers, signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) });
  if (!response.ok) {
    throw new UserFacingError(localized('errors.engine.probeHttpStatus', { url, status: String(response.status), statusText: response.statusText }));
  }
  return await response.json();
}
