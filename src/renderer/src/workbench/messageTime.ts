import { formatClockTime, formatDayMonth } from '../i18n/format';

// Hora pequeña de cada mensaje del chat: `HH:mm` si es de hoy y, si no, la fecha corta delante. Sin dato no se
// pinta nada. La marca es epoch UTC; el día se compara en hora local. `nowMs` inyectado.
export function formatMessageTime(atMs: number | null | undefined, nowMs: number): string | null {
  if (atMs === null || atMs === undefined) return null;
  const time = formatClockTime(atMs);
  const sameDay = new Date(nowMs).toDateString() === new Date(atMs).toDateString();
  return sameDay ? time : `${formatDayMonth(atMs)} ${time}`;
}
