import type { ScratchRetention } from '@shared/settings';

// Que carpetas de scratchpad toca borrar segun la politica del usuario. Puro: solo decide (entradas, politica y ahora a
// nombres a borrar) y main toca el disco; asi se prueba una funcion que borra ficheros sin borrar ninguno.
// Claude Code no barre su temp nunca: lo que purga con `cleanupPeriodDays` (30 por defecto) vive en `~/.claude`
// (mensajes, logs MCP, transcripciones de `projects/`…) y su scratchpad se queda donde esta. Las dos limpiezas son
// disjuntas: a los 30 dias el CLI se lleva el `.jsonl` aunque Mage conserve la carpeta de trabajo.

export interface ScratchEntry {
  readonly name: string;
  readonly mtimeMs: number;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_AGE_MS: Readonly<Record<ScratchRetention, number | null>> = {
  never: null,
  session: 0, // todo lo que sobrevivio a la ejecucion anterior
  '7d': 7 * DAY_MS,
  '30d': 30 * DAY_MS,
};

// Nombres a borrar. Vacio con 'never'. Una entrada con `mtimeMs` no finito (un stat que fallo, un reloj raro) se
// conserva: sin fecha fiable, no se borra.
export function expiredScratchDirs(
  entries: readonly ScratchEntry[],
  retention: ScratchRetention,
  nowMs: number,
): readonly string[] {
  const maxAgeMs = MAX_AGE_MS[retention];
  if (maxAgeMs === null) return [];
  const cutoff = nowMs - maxAgeMs;
  return entries.filter((entry) => Number.isFinite(entry.mtimeMs) && entry.mtimeMs <= cutoff).map((entry) => entry.name);
}

// Cada cuanto se repite el barrido mientras la app sigue abierta (24 h: las sesiones pueden durar dias).
export const SWEEP_INTERVAL_MS = DAY_MS;
