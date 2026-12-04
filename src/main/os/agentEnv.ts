// Saneado del entorno de los hijos de agente: lista negra de credenciales y redirecciones.
// ver docs/arquitectura/sistema.md#entorno-de-los-hijos-agentenv

// Variable de pruebas: apunta el hijo de una cuenta de Claude por API a un servidor Messages falso local.
export const TEST_ANTHROPIC_BASE_URL_ENV = 'MAGE_TEST_ANTHROPIC_BASE_URL';

// Variable de pruebas del dictado: apunta el WebSocket de voz de main a un servidor falso. Solo la lee main.
export const TEST_VOICE_URL_ENV = 'MAGE_TEST_VOICE_URL';

// Variables que nunca deben llegar al hijo: credenciales y redirecciones de endpoint.
// Contrastadas con claude 2.1.319, codex-cli 0.164.0 y agy 1.5.3.
const BLOCKED_ENV_VARS = [
  // Anthropic: clave de API, token de auth alternativo y redireccion de endpoint.
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  // Las dos de pruebas solo las lee main (`decideTestAnthropicBaseUrl`); ningun hijo las hereda.
  TEST_ANTHROPIC_BASE_URL_ENV,
  TEST_VOICE_URL_ENV,
  // Claude Code: token OAuth inyectado y sus backends alternativos, que cambian a quien se factura.
  'CLAUDE_CODE_OAUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  // Microsoft Foundry y el token de Bedrock: con cualquiera, el CLI factura a la nube en vez de al login de la cuenta.
  'CLAUDE_CODE_USE_FOUNDRY',
  'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_FOUNDRY_BASE_URL',
  'ANTHROPIC_FOUNDRY_RESOURCE',
  'AWS_BEARER_TOKEN_BEDROCK',
  // Cabeceras que el CLI añade a cada petición: pueden llevar la credencial de un proxy.
  'ANTHROPIC_CUSTOM_HEADERS',
  // Otros proveedores, para los adapters que no son Claude (agy usa Gemini).
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  // OpenAI: `codex` lee las dos del entorno y con cualquiera factura la API en vez de la cuenta.
  'OPENAI_API_KEY',
  'CODEX_API_KEY',
  // Redirecciones de endpoint de los otros CLI: `codex` hacia otro servidor OpenAI y `agy` hacia Vertex AI.
  'OPENAI_BASE_URL',
  'GOOGLE_GENAI_USE_VERTEXAI',
  // Credencial MCP de una sesion de Mage: un Mage lanzado desde una sesion no se la hereda a sus hijos;
  // cada adapter pone la suya despues del saneado.
  'MAGE_MCP_CALLER',
] as const;

// Copia de `baseEnv` sin las variables prohibidas; no muta la entrada (suele ser `process.env`).
// Se aplica antes de que el llamante ponga las suyas: la clave de una cuenta por API la pone despues el
// adapter de su CLI, y solo en el hijo de esa cuenta.
export function scrubAgentEnv(baseEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv };
  for (const name of BLOCKED_ENV_VARS) delete env[name];
  return env;
}

export type TestEndpointDecision =
  | { readonly kind: 'none' } // variable ausente o vacia
  | { readonly kind: 'use'; readonly url: string }
  | { readonly kind: 'ignored'; readonly reason: 'packaged' | 'not_loopback' | 'not_api_account' };

export const LOOPBACK_HOSTNAMES: readonly string[] = ['127.0.0.1', 'localhost', '[::1]'];

// Decide si el hijo recibe la URL de pruebas. El orden de las guardas importa: la ultima (cuenta de API)
// impide que un token OAuth salga hacia el servidor falso.
export function decideTestAnthropicBaseUrl(input: {
  readonly value: string | undefined;
  readonly isPackaged: boolean;
  readonly isApiKeyAccount: boolean;
}): TestEndpointDecision {
  const raw = input.value?.trim() ?? '';
  if (raw.length === 0) return { kind: 'none' };
  if (input.isPackaged) return { kind: 'ignored', reason: 'packaged' };
  const url = parseLoopbackHttpUrl(raw);
  if (url === null) return { kind: 'ignored', reason: 'not_loopback' };
  if (!input.isApiKeyAccount) return { kind: 'ignored', reason: 'not_api_account' };
  return { kind: 'use', url: url.origin };
}

export function parseLoopbackHttpUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' && LOOPBACK_HOSTNAMES.includes(url.hostname) ? url : null;
  } catch {
    // No es una URL: no es un fallo tragado, la decision lo devuelve como `not_loopback`.
    return null;
  }
}

// Exportada solo para que el test pueda comprobar la lista sin duplicarla.
export const BLOCKED_AGENT_ENV_VARS: readonly string[] = BLOCKED_ENV_VARS;
