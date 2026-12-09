// Politica de reinicio de una sesion de agente: decide si se relanza el CLI cuando muere (crash, OOM, cierre tras un
// error de red) y cuando; el relanzado usa `--resume` y la conversacion continua. Modulo puro: ni timers, ni procesos,
// ni reloj.

export interface RestartContext {
  readonly attempt: number; // reinicios ya consumidos en esta racha (0 = primera muerte)
  readonly uptimeMs: number; // cuanto vivio el proceso que acaba de morir
  readonly exitCode: number | null;
  readonly signal: string | null;
  readonly launchErrorCode?: string;
  readonly intentional: boolean; // lo paramos nosotros (stop()) -> no es un fallo
  // El CLI dijo que no encuentra la conversacion que se le pidio reanudar (`isConversationNotFound`).
  readonly conversationNotFound?: boolean;
}

export interface RestartPolicy {
  readonly maxAttempts: number; // reinicios seguidos antes de rendirse
  readonly baseDelayMs: number; // espera del primer reinicio
  readonly maxDelayMs: number; // tope del backoff exponencial
  readonly healthyUptimeMs: number; // vivir esto es "arranco bien" -> la racha se reinicia
}

// Valores por defecto: backoff de 1, 2, 4, 8 y 16 s (tope 30 s) y 5 intentos, que cubre un crash puntual o una caida de
// red sin relanzar eternamente un binario que no arranca. Un proceso que aguanta 1 minuto es sano: si muere despues la
// racha empieza de cero, o dos crashes espaciados en un dia agotarian los intentos.
export const DEFAULT_RESTART_POLICY: RestartPolicy = {
  maxAttempts: 5,
  baseDelayMs: 1_000,
  maxDelayMs: 30_000,
  healthyUptimeMs: 60_000,
};

export type RestartDecision =
  // No hay nada que reiniciar: fallo determinista de arranque o salida intencionada (el consumidor elige la frase).
  | { readonly action: 'none'; readonly reason: 'startup_failure' | 'intentional' | 'conversation_not_found' }
  // Relanzar tras `delayMs`. `attempt` es el numero de intento que se va a consumir (1-based) y
  // `streakReset` avisa de que la racha anterior se descarto por haber sido un proceso sano.
  | { readonly action: 'restart'; readonly delayMs: number; readonly attempt: number; readonly streakReset: boolean }
  // Agotados los intentos: el consumidor reporta el error y deja la pestana en manos del usuario.
  // Lleva los DATOS (no la frase): cuantas veces murio y como fue el ultimo cierre.
  | { readonly action: 'give_up'; readonly attempts: number; readonly lastCode: string; readonly lastSignal: string };

export function decideRestart(
  context: RestartContext,
  policy: RestartPolicy = DEFAULT_RESTART_POLICY,
): RestartDecision {
  assertValid(context, policy);

  if (context.launchErrorCode === 'ENOENT' || context.launchErrorCode === 'ENOTDIR' || context.launchErrorCode === 'EACCES') return { action: 'none', reason: 'startup_failure' };
  if (context.intentional) {
    return { action: 'none', reason: 'intentional' };
  }
  // Reanudar una conversacion que no esta en la cuenta falla igual en cada intento.
  if (context.conversationNotFound === true) return { action: 'none', reason: 'conversation_not_found' };
  // Proceso que vivio lo suficiente: la muerte no es un fallo de arranque encadenado, asi que la
  // racha vuelve a empezar y se reintenta ya (con la espera base).
  if (context.uptimeMs >= policy.healthyUptimeMs) {
    return { action: 'restart', delayMs: policy.baseDelayMs, attempt: 1, streakReset: true };
  }
  if (context.attempt >= policy.maxAttempts) {
    return {
      action: 'give_up',
      attempts: context.attempt + 1,
      lastCode: String(context.exitCode ?? 'none'),
      lastSignal: context.signal ?? 'none',
    };
  }
  return {
    action: 'restart',
    delayMs: backoffDelay(context.attempt, policy),
    attempt: context.attempt + 1,
    streakReset: false,
  };
}

// Lo que escribe Claude Code por stderr al reanudar (`--resume`) un id sin transcripcion en esa cuenta, y sale con
// codigo 1 (medido en 2.1.337; su `result` trae ademas `startup_failure_reason: "resume_target_not_found"`).
const CONVERSATION_NOT_FOUND_PATTERN = /No conversation found with session ID/;

export function isConversationNotFound(stderr: string): boolean {
  return CONVERSATION_NOT_FOUND_PATTERN.test(stderr);
}

// Backoff exponencial acotado: base * 2^intentos, con tope. Sin jitter: hay un cliente contra un proceso local y el
// jitter solo restaria determinismo a los tests.
function backoffDelay(attempt: number, policy: RestartPolicy): number {
  const exponential = policy.baseDelayMs * 2 ** attempt;
  return Math.min(exponential, policy.maxDelayMs);
}

// Un contexto o una politica imposibles son un bug del llamador: lanza.
function assertValid(context: RestartContext, policy: RestartPolicy): void {
  if (!Number.isInteger(context.attempt) || context.attempt < 0) {
    throw new Error(`Numero de intento invalido: ${context.attempt}`);
  }
  if (!Number.isFinite(context.uptimeMs) || context.uptimeMs < 0) {
    throw new Error(`Uptime invalido: ${context.uptimeMs}`);
  }
  if (policy.maxAttempts < 0 || policy.baseDelayMs <= 0 || policy.maxDelayMs < policy.baseDelayMs) {
    throw new Error(
      `Politica de reinicio invalida: maxAttempts=${policy.maxAttempts} baseDelayMs=${policy.baseDelayMs} maxDelayMs=${policy.maxDelayMs}`,
    );
  }
}
