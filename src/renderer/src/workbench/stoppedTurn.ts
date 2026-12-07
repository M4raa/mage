import type { MageEvent } from '@shared/events';

// Qué hacer con un evento que llega a una pestaña cuyo turno el usuario ya paró y el agente aún no ha cerrado.
// - `drop`: lo que abriría o alimentaría el turno (texto, pensamiento, herramientas nuevas, permisos, estado de la
//   sesión): se descarta, porque la pestaña ya está en reposo y nada de ese turno debe pintarse como si siguiera.
// - `end`: el `result` que cierra el turno parado. No cambia el estado (puede haber ya un turno nuevo detrás).
// - `release`: el turno no va a cerrarse con un `result` (el motor reinició o falló) o main anuncia uno NUEVO (sale un
//   mensaje de la cola o entra uno inyectado): la marca se retira y el evento se aplica como siempre. `request_started`
//   no vale como aviso de turno nuevo: el turno parado también puede emitirlo después de parar.
// - `apply`: el resto, que deja la conversación como está o cierra lo que ya estaba pintado (`tool_result`,
//   `permission_cancelled`, la cola…).
export type StoppedTurnVerdict = 'drop' | 'end' | 'release' | 'apply';

const DROPPED_KINDS: ReadonlySet<MageEvent['kind']> = new Set<MageEvent['kind']>([
  'stream_delta',
  'assistant_text',
  'thinking_delta',
  'tool_use',
  'permission_request',
  'elicitation_request',
  'request_started',
  'session_state',
]);

const RELEASING_KINDS: ReadonlySet<MageEvent['kind']> = new Set<MageEvent['kind']>([
  'error',
  'session_restarting',
  'closed_by_mage',
  'conversation_reset',
  'queued_message_sent',
  'injected_message_sent',
]);

// Cuánto se descarta lo que llega de un turno parado si el agente no lo cierra con un `result`. Una interrupción
// aceptada cierra en torno a un segundo; 30 s cubren con holgura una herramienta lenta de abortar, y acotan lo que
// perdería el turno siguiente con un motor que no cerrara.
export const STOPPED_TURN_TTL_MS = 30_000;

export function stoppedTurnExpired(stoppedAt: number, now: number): boolean {
  return now - stoppedAt >= STOPPED_TURN_TTL_MS;
}

export function stoppedTurnVerdict(event: MageEvent): StoppedTurnVerdict {
  if (event.kind === 'result') return 'end';
  if (RELEASING_KINDS.has(event.kind)) return 'release';
  return DROPPED_KINDS.has(event.kind) ? 'drop' : 'apply';
}
