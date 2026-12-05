// Catálogo de proveedores. Hay dos clases, y la diferencia es de DATOS, no de código:
//   - de serie (`BUILT_IN_PROVIDERS`): los de motor NATIVO, cada uno con su CLI: `claude` (habla directo con
//     Anthropic), `agy` (Antigravity, el CLI de Google) y `codex` (el de OpenAI, sobre `codex app-server`).
//     Suscripción o clave de API es cosa de la CUENTA, no del proveedor.
//   - del usuario (`AppSettings.customProviders`): CUALQUIER endpoint compatible con la API de OpenAI
//     —runtime local (Ollama, LM Studio) o remoto— con su URL base, sus modelos y una api key opcional.
//     Los ejecuta el runtime propio de Mage: añadir uno NO requiere código nuevo.
//
// `PROVIDER_TEMPLATES` son solo valores PREFIJADOS para el formulario de «añadir proveedor»: Mage no asume que
// el usuario tenga ninguna IA local instalada, así que de serie no existe ninguna entrada local. Cambiar
// host/puerto es editar su proveedor, no el código.

import { foreignText, localized, UserFacingError, type LocalizedText } from './i18n/localizedText';

export interface ProviderModel {
  readonly id: string; // id que se manda al proveedor (--model y payload OpenAI)
  readonly label: string; // texto visible en los selectores
  readonly supportedEfforts?: readonly string[]; // esfuerzos medidos por modelo; ausente = sin catálogo
}

// Proveedor configurado por el usuario. `id` lo genera Mage (prefijo CUSTOM_PROVIDER_ID_PREFIX) para
// que nunca colisione con uno de serie; el usuario no lo escribe.
// Su api key NO vive aquí: está cifrada en la bóveda de main (`SecretStore`) y el renderer solo sabe si
// existe (`hasApiKey`). Sin clave = sin autenticación (lo normal en runtimes locales): no se manda cabecera
// Authorization.
export interface CustomProvider {
  readonly id: string;
  readonly label: string;
  readonly baseUrl: string;
  readonly hasApiKey: boolean;
  readonly models: readonly ProviderModel[];
  // Ventana de contexto del modelo y si admite herramientas, si el usuario los fija (o los rellena
  // «Probar conexión»). Ausentes = los pregunta el runtime al servidor.
  readonly contextWindow?: number;
  readonly supportsTools?: boolean;
}

// Proveedor de serie: siempre un CLI nativo.
export interface BuiltInProvider {
  readonly id: string;
  readonly label: LocalizedText;
  readonly models: readonly ProviderModel[];
}

// Proveedores de serie retirados: `openai` y `gemini` por clave de API iban por el CLI de Claude detrás de
// un proxy; sus cuentas son ahora de codex y de agy. Una pestaña guardada con uno de ellos se reabre con Claude (`restoreTabs`).
export const RETIRED_PROVIDER_IDS: readonly string[] = ['openai', 'gemini'];

// Id del proveedor `agy`. Constante porque lo miran main (fábrica de adapters), el renderer (el aviso de
// permisos) y los tests.
export const AGY_PROVIDER_ID = 'agy';

// Id del proveedor `codex` (CLI de OpenAI). Mismo motivo que el de `agy`: lo miran el sondeo, el
// catalogo y los tests.
export const CODEX_PROVIDER_ID = 'codex';

// Id del proveedor Claude: lo mira `supportsSteer`.
export const CLAUDE_PROVIDER_ID = 'claude';

// Proveedores con mensaje directo en el turno en marcha: Claude (`uuid` + command_lifecycle) y codex
// (`turn/steer`). agy y el runtime propio no: su «Enviar ahora» se desactiva con su motivo.
export function supportsSteer(providerId: string): boolean {
  return providerId === CLAUDE_PROVIDER_ID || providerId === CODEX_PROVIDER_ID;
}

// Codex corre sobre `codex app-server` (JSON-RPC por stdio), que SI tiene puente de permisos
// (`item/*/requestApproval`) y catalogo de modelos (`model/list`). Su adapter esta escrito desde el
// esquema y lo medido con cuenta en codex-cli 0.160.0 (`spike/codex-spike.mjs --verify --real`).
// Se conserva el mecanismo de aviso para proveedores que se incorporen sin haber sido medidos.
export const UNVERIFIED_PROVIDER_IDS: readonly string[] = [];
// El aviso que se pinta es la clave `prompt.providers.unverifiedNote`.

export function isUnverifiedProvider(providerId: string): boolean {
  return UNVERIFIED_PROVIDER_IDS.includes(providerId);
}

// Auto en el runtime propio: una lista blanca, no el sandbox de Codex. Lo dicen el
// aviso al entrar en el modo (main) y la nota del deslizador (renderer): clave
// `prompt.providers.runtimeAutoModeNote`.

// Niveles de esfuerzo de `agy` por ACP: los valores de su opcion `thought_level`, medidos en 1.5.24 con Gemini 4
// Hydrogen (`xhigh` se llama «Extra»). En 1.5.19 Flash solo daba low|medium|high: los niveles de cada modelo se leen de
// `configOptions`. Un solo sitio: lo usan su adapter (main) y los selectores (renderer).
export const AGY_EFFORT_LEVELS: readonly string[] = ['low', 'medium', 'high', 'xhigh'];

// MEDIDO con agy 1.5.2 (2026-11-07) y por ACP en 1.5.19: un id con sufijo de esfuerzo (`gemini-3.8-flash-high`) ya lo
// fija (`session/set_model` fija modelo y `thought_level` a la vez). En 1.5.24 el catalogo sigue dando ids con sufijo
// (`gemini-4-hydrogen-medium`) y `set_model` los acepta. Con sufijo, Mage no manda el esfuerzo ni enseña su
// control. `-high` no casa con `-xhigh`: el guion va delante del nivel.
export function agyModelFixesEffort(modelId: string): boolean {
  return AGY_EFFORT_LEVELS.some((level) => modelId.endsWith(`-${level}`));
}

// Modos de permiso de agy por ACP (medidos en 1.5.24: `plan`, `default`, `accept-edits` y `auto`), con los nombres de
// Mage y de menos a mas permiso. `bypassPermissions` no existe en ACP («Unknown mode», -32602). `auto` solo lo ofrece
// donde su sandbox de terminal funciona: la lista real es la de `session/new` (`modes.availableModes`).
export const AGY_PERMISSION_MODES: readonly string[] = ['plan', 'default', 'acceptEdits', 'auto'];

// ¿Corre este proveedor en el runtime propio de Mage? Los del usuario (endpoints
// OpenAI-compatibles, locales o remotos): no tienen CLI. Los de serie con CLI nunca.
export function runsOnMageRuntime(providerId: string): boolean {
  return providerId.startsWith(CUSTOM_PROVIDER_ID_PREFIX);
}

// Modos de permiso del runtime propio: los cinco, con un Auto propio como el preset de
// Codex (escribir y ejecutar dentro del workspace sin preguntar; preguntar fuera y para red).
export const RUNTIME_PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const;
export type RuntimePermissionMode = (typeof RUNTIME_PERMISSION_MODES)[number];

// ¿Deja este proveedor una transcripcion en el formato del CLI de Claude Code, que Mage sabe releer?
// La escribe ese CLI (`claude`) y, en el mismo formato, el runtime propio (los del usuario, en
// `userData/runtime`). `agy` y `codex` no: llevan su propio historial en su carpeta, en formato propio, y Mage
// lo lee con su lector (`agyHistory.ts`, `codexHistory.ts`) para reconstruir el hilo al reabrir la pestaña.
export function writesClaudeTranscript(providerId: string): boolean {
  return providerId !== AGY_PROVIDER_ID && providerId !== CODEX_PROVIDER_ID;
}

// ¿Es el proveedor el dueño de su conversación? Lo es quien no escribe la transcripción de Claude (Codex y agy):
// su id de conversación lo da el CLI en el `session_init` (`threadId`, `cascadeId`) y la sesión de Mage lleva otro,
// un UUID propio. Única fuente de la regla para main y el renderer.
export function ownsConversation(providerId: string): boolean {
  return !writesClaudeTranscript(providerId);
}

export const BUILT_IN_PROVIDERS: readonly BuiltInProvider[] = [
  {
    id: 'claude',
    label: foreignText('Claude (Anthropic)'),
    // Los ids son ALIAS del CLI (`sonnet`, `opus`, `haiku`): apuntan siempre a la última versión de esa
    // familia, y por eso no se ponen ids con versión (quedarían clavados en un modelo viejo). La VERSIÓN va
    // en la etiqueta.
    //
    // Esta lista es la RESERVA: el CLI publica su catálogo en la respuesta a `initialize` (medido en 2.1.283,
    // 11 modelos por cuenta), y Mage lo sondea al arrancar y lo cachea por cuenta. Esto solo se ve antes del
    // primer sondeo, o si el CLI no contesta. Sin variantes `[1m]`: el 1M es ya el contexto de todos.
    //
    // No hace falta que esté todo: `modelOptionsForProvider` conserva SIEMPRE el modelo actual de la pestaña
    // aunque no figure, así que un id escrito a mano o arrastrado de otra versión sigue funcionando.
    models: [
      { id: 'sonnet', label: 'Sonnet 5' },
      { id: 'opus', label: 'Opus 5.5' },
      { id: 'haiku', label: 'Haiku 4.5' },
      // Fable va con su id COMPLETO porque no tiene alias corto, al contrario que los tres de arriba.
      { id: 'claude-fable-5-1', label: 'Fable 5.1' },
    ],
  },
  {
    // El CLI `agy` de Antigravity por ACP (`agy acp`), que consume la SUSCRIPCIÓN de Google con su propio login
    // OAuth (nada de GEMINI_API_KEY, que facturaría la API, salvo en una cuenta por clave).
    // Modelos medidos con `agy models` contra la cuenta real (2026-09-18), en su mismo orden. Esta lista es solo
    // el RESPALDO de «Proveedores y modelos», que sondea el CLI en vivo: cuando se pudo preguntar manda lo que
    // responda `agy models`. Se mantiene al día porque es lo que se ofrece sin `agy` instalado o sin conexión.
    id: AGY_PROVIDER_ID,
    label: localized('prompt.providers.agyLabel'),
    models: [
      { id: 'gemini-3.8-flash-high', label: 'Gemini 3.8 Flash (High)' },
      { id: 'gemini-3.8-flash-medium', label: 'Gemini 3.8 Flash (Medium)' },
      { id: 'gemini-3.8-flash-low', label: 'Gemini 3.8 Flash (Low)' },
      { id: 'gemini-3.7-flash-high', label: 'Gemini 3.7 Flash (High)' },
      { id: 'gemini-3.7-flash-medium', label: 'Gemini 3.7 Flash (Medium)' },
      { id: 'gemini-3.7-flash-low', label: 'Gemini 3.7 Flash (Low)' },
      { id: 'gemini-3.1-pro-high', label: 'Gemini 3.1 Pro (High)' },
      { id: 'gemini-3.1-pro-low', label: 'Gemini 3.1 Pro (Low)' },
      { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6 (Thinking)' },
      { id: 'claude-opus-4-6-thinking', label: 'Claude Opus 4.6 (Thinking)' },
      { id: 'gpt-oss-120b-medium', label: 'GPT-OSS 120B (Medium)' },
    ],
  },
  {
    // Codex sobre app-server. Reserva medida con cuenta ChatGPT el 2026-10-06
    // contra codex-cli 0.160.0 (spike/codex-spike.mjs --catalog): model/list paginado, en su orden,
    // sin ocultos, con etiquetas y esfuerzos por modelo. Sin cuenta también aparece GPT-5.5;
    // no pertenece al catálogo de esta cuenta. El sondeo vivo manda sobre esta reserva.
    id: CODEX_PROVIDER_ID,
    label: foreignText('Codex (OpenAI)'),
    models: [
      { id: 'gpt-6.1-sol', label: 'GPT-6.1-Sol', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
      { id: 'gpt-6-astra', label: 'GPT-6-Astra', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
      { id: 'gpt-6-sol', label: 'GPT-6-Sol', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
      { id: 'gpt-6-luna', label: 'GPT-6-Luna', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
      { id: 'gpt-5.6-sol', label: 'GPT-5.6-Sol', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
      { id: 'gpt-5.6-terra', label: 'GPT-5.6-Terra', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'] },
      { id: 'gpt-5.6-luna', label: 'GPT-5.6-Luna', supportedEfforts: ['low', 'medium', 'high', 'xhigh', 'max'] },
    ],
  },
];

// Plantilla del formulario de «añadir proveedor»: los runtimes locales habituales con su puerto por defecto
// y unos modelos de ejemplo. Todo editable antes de guardar (host remoto, otro puerto, etc.).
export interface ProviderTemplate {
  readonly label: string;
  readonly baseUrl: string;
  readonly modelIds: readonly string[];
}

export const PROVIDER_TEMPLATES: readonly ProviderTemplate[] = [
  { label: 'Ollama', baseUrl: 'http://localhost:11434/v1', modelIds: ['llama3', 'mistral', 'qwen2.5-coder'] },
  { label: 'LM Studio', baseUrl: 'http://localhost:1234/v1', modelIds: ['local-model'] },
];

export const MAX_MODEL_ID_CHARS = 128;

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

// El id de un modelo es una cadena OPACA que da el proveedor (`kev`, `llama3:8b`, `org/modelo-v2`): se acepta cualquiera
// no vacío, de largo razonable y sin caracteres de control. Ninguna lista de ids ni patrón de fabricante (`claude-…`,
// `gpt-…`): el catálogo de un endpoint propio lo decide su dueño, no Mage. Los de control se rechazan porque el id acaba
// como argumento `--model` de un CLI o en el cuerpo de una petición.
export function isAcceptableModelId(id: string): boolean {
  return id.trim().length > 0 && id.length <= MAX_MODEL_ID_CHARS && !CONTROL_CHARS.test(id);
}

// Prefijo de los ids generados para proveedores del usuario: garantiza que jamas colisionen con un id
// de serie (que no lo lleva) sin tener que validar contra la lista.
export const CUSTOM_PROVIDER_ID_PREFIX = 'custom:';

const CHAT_COMPLETIONS_PATH = '/chat/completions';
const MODELS_PATH = '/models';
const DEFAULT_VERSION_PATH = '/v1';

// URL final del endpoint de chat a partir de la URL base de un proveedor. Vive en `shared` a proposito:
// la usan el runtime propio (para hablar con el servidor) y la validacion del formulario, asi lo que la
// UI acepta es exactamente lo que el runtime podra llamar. Lanza Error con el valor recibido si no sirve.
export function chatCompletionsUrl(baseUrl: string): string {
  return endpointUrl(baseUrl, CHAT_COMPLETIONS_PATH);
}

// URL del catalogo de modelos del mismo proveedor (GET, convencion OpenAI). La usa el sondeo de
// Configuracion para listar los modelos que el endpoint ofrece DE VERDAD en vez de los tecleados.
export function modelsUrl(baseUrl: string): string {
  return endpointUrl(baseUrl, MODELS_PATH);
}

// Normaliza la URL base y le pega la ruta pedida. Guard clauses primero: vacia, no parseable o con un
// protocolo que no es http(s) lanzan con el valor recibido (el formulario pinta ese mensaje tal cual).
function endpointUrl(baseUrl: string, path: string): string {
  const trimmed = baseUrl.trim();
  if (trimmed.length === 0) throw new UserFacingError(localized('settings.providers.baseUrlEmpty'));
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    throw new UserFacingError(localized('settings.providers.baseUrlInvalid', { value: JSON.stringify(baseUrl) }));
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new UserFacingError(localized('settings.providers.baseUrlNotHttp', { value: JSON.stringify(baseUrl) }));
  }
  url.search = '';
  url.hash = '';
  url.pathname = `${versionPath(url.pathname)}${path}`;
  return url.toString();
}

// Si la URL base no trae ruta se asume `/v1` (convención OpenAI, cubre «host:puerto» a secas); una ruta
// explícita se respeta tal cual, así el `/v1beta/openai` de Gemini no se rompe. Si el usuario pegó la URL
// ENTERA hasta /chat/completions se recorta, para poder colgar también /models de la misma raíz. Un endpoint
// con ruta de versión rara y sin indicarla falla.
function versionPath(pathname: string): string {
  const path = pathname.replace(/\/+$/, '');
  if (path.endsWith(CHAT_COMPLETIONS_PATH)) return path.slice(0, -CHAT_COMPLETIONS_PATH.length);
  return path.length === 0 ? DEFAULT_VERSION_PATH : path;
}
