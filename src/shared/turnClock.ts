// Inicio del turno que enseña el contador de «pensando». Una sola regla para la pestaña (renderer) y para la
// instantánea de main: el reloj arranca SOLO cuando el turno pasa de reposo a vivo y nada lo reinicia mientras
// sigue vivo (un mensaje que Mage mete o saca de la cola, un `request_started` o un recibo inesperado). Sin turno
// vivo no hay inicio. Ver docs/arquitectura/interfaz-chat.md#el-tiempo-del-turno.

export interface TurnClockStep {
  readonly previous: number | null; // null = sin inicio conocido
  readonly wasLive: boolean;
  readonly isLive: boolean;
  readonly nowMs: number;
}

export function nextTurnStart(step: TurnClockStep): number | null {
  if (!step.isLive) return null;
  if (step.wasLive) return step.previous;
  return step.nowMs;
}
