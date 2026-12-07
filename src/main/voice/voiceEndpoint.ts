// A dónde habla el dictado: el endpoint real, un servidor falso de loopback (solo pruebas) o ninguno. Módulo PURO.
import { LOOPBACK_HOSTNAMES } from '../os/agentEnv';

export const REAL_VOICE_BASE_URL = 'wss://api.anthropic.com';

export type VoiceEndpoint =
  | { readonly kind: 'real'; readonly url: string }
  | { readonly kind: 'test'; readonly url: string }
  // HOME de prueba sin servidor falso: el dictado no sale a la red.
  | { readonly kind: 'closed' };

export type VoiceEndpointIgnored = 'packaged' | 'not_loopback' | 'not_test_home';

export interface VoiceEndpointDecision {
  readonly endpoint: VoiceEndpoint;
  // La URL de pruebas venía puesta y se descartó: quien llama lo deja en el log.
  readonly ignored?: VoiceEndpointIgnored;
}

export interface VoiceEndpointInput {
  // Valor de `MAGE_TEST_VOICE_URL`.
  readonly value: string | undefined;
  readonly isPackaged: boolean;
  // Valor de `MAGE_TEST_HOME` (el HOME de prueba de verify:gui), si lo hay.
  readonly testHome: string | undefined;
}

function isLoopbackWebSocketUrl(raw: string): boolean {
  if (!URL.canParse(raw)) return false;
  const url = new URL(raw);
  return url.protocol === 'ws:' && LOOPBACK_HOSTNAMES.includes(url.hostname);
}

function hasTestHome(testHome: string | undefined): boolean {
  return (testHome?.trim() ?? '') !== '';
}

// Qué hacer con la URL de pruebas: `null` si no viene, y si viene, usarla o ignorarla (con el motivo).
function testUrlOutcome(input: VoiceEndpointInput): { use: string } | { ignored: VoiceEndpointIgnored } | null {
  const raw = input.value?.trim() ?? '';
  if (raw === '') return null;
  if (input.isPackaged) return { ignored: 'packaged' };
  if (!isLoopbackWebSocketUrl(raw)) return { ignored: 'not_loopback' };
  if (!hasTestHome(input.testHome)) return { ignored: 'not_test_home' };
  return { use: new URL(raw).origin };
}

// Las guardas van en este orden a propósito: empaquetada, fuera de loopback o sin el HOME de prueba, la URL de pruebas se
// ignora y el token de una cuenta real nunca puede salir hacia un servidor ajeno. Con el HOME de prueba y sin URL válida
// no se sale a la red.
export function decideVoiceEndpoint(input: VoiceEndpointInput): VoiceEndpointDecision {
  const outcome = testUrlOutcome(input);
  if (outcome !== null && 'use' in outcome) return { endpoint: { kind: 'test', url: outcome.use } };
  const ignored = outcome === null ? {} : { ignored: outcome.ignored };
  const inTestHome = hasTestHome(input.testHome);
  const endpoint: VoiceEndpoint = inTestHome ? { kind: 'closed' } : { kind: 'real', url: REAL_VOICE_BASE_URL };
  return { endpoint, ...ignored };
}
