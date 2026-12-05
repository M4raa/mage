import type { MageEvent } from '@shared/events';

// Qué hacer con un evento que llega a una pestaña cuyo turno el usuario ya paró y el agente aún no ha cerrado.
// - `drop`: lo que abriría o alimentaría el turno (texto, pensamiento, herramientas nuevas, permisos, estado de la
//   sesión): se descarta, porque la pestaña ya está en reposo y nada de ese turno debe pintarse como si siguiera.
// - `end`: el `result` que cierra el turno parado. No cambia el estado (puede haber ya un turno nuevo detrás).
// - `release`: el turno no va a cerrarse con un `result` (el motor reinició o falló): la marca se retira y el evento
//   se aplica como siempre.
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
]);

export function stoppedTurnVerdict(event: MageEvent): StoppedTurnVerdict {
  if (event.kind === 'result') return 'end';
  if (RELEASING_KINDS.has(event.kind)) return 'release';
  return DROPPED_KINDS.has(event.kind) ? 'drop' : 'apply';
}
