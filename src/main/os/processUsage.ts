// Lógica PURA del consumo de una conversación: el árbol de procesos bajo el agente, la CPU entre dos muestras, las
// sumas y los parseadores de lo que dan el sistema (Linux `/proc`, macOS `ps`, el auxiliar de Windows). Sin E/S: los
// lectores de cada SO viven en `processSnapshot.ts`. ver docs/arquitectura/sistema.md#consumo-de-una-conversación

import { z } from 'zod';
import type { ProcessUsage, ProcessUsageEntry } from '@shared/ipc';

// Un proceso de la instantánea. `startMs` sirve para descartar PID reutilizados; null si el SO no lo da en la
// instantánea (Windows y macOS: llega con las métricas). Solo se compara entre procesos de la misma fuente.
export interface ProcessEntry {
  readonly pid: number;
  readonly parentPid: number;
  readonly name: string;
  readonly startMs: number | null;
}

export type ProcessTable = readonly ProcessEntry[];

// Lo medido de un proceso: tiempo de CPU acumulado (usuario + sistema) y su conjunto de trabajo.
export interface ProcessMetrics {
  readonly pid: number;
  readonly startMs: number | null;
  readonly cpuMs: number;
  readonly memoryBytes: number | null;
}

const PERCENT = 100;

// Descendientes de `rootPid` (sin él). Recorrido por padre con un índice padre -> hijos: O(n). Un hijo que empezó
// ANTES que su padre se descarta con su rama: en Windows un PID se reutiliza y un huérfano conserva el PID de un padre
// muerto que ya es otro proceso. Un PID visto dos veces (ciclo en una tabla rara) no se vuelve a recorrer.
export function descendantsOf(table: ProcessTable, rootPid: number): readonly ProcessEntry[] {
  const root = table.find((entry) => entry.pid === rootPid);
  if (root === undefined) return [];
  const childrenOf = indexChildren(table);
  const result: ProcessEntry[] = [];
  const seen = new Set<number>([rootPid]);
  const pending: ProcessEntry[] = [root];
  for (let parent = pending.pop(); parent !== undefined; parent = pending.pop()) {
    for (const child of childrenOf.get(parent.pid) ?? []) {
      if (seen.has(child.pid) || startedBefore(child, parent)) continue;
      seen.add(child.pid);
      result.push(child);
      pending.push(child);
    }
  }
  return result;
}

function indexChildren(table: ProcessTable): Map<number, ProcessEntry[]> {
  const childrenOf = new Map<number, ProcessEntry[]>();
  for (const entry of table) {
    if (entry.pid === entry.parentPid) continue;
    const siblings = childrenOf.get(entry.parentPid);
    if (siblings === undefined) childrenOf.set(entry.parentPid, [entry]);
    else siblings.push(entry);
  }
  return childrenOf;
}

function startedBefore(child: ProcessEntry, parent: ProcessEntry): boolean {
  return child.startMs !== null && parent.startMs !== null && child.startMs < parent.startMs;
}

// % del equipo entero (como el Administrador de tareas): CPU consumida en el intervalo / reloj / núcleos, en [0, 100].
// Un tiempo que baja es un PID reutilizado: null, sin dato.
export function cpuPercent(previousCpuMs: number, currentCpuMs: number, elapsedMs: number, cores: number): number | null {
  if (!(elapsedMs > 0)) throw new Error(`Intervalo de muestreo invalido: ${String(elapsedMs)} ms`);
  if (!Number.isInteger(cores) || cores < 1) throw new Error(`Numero de nucleos invalido: ${String(cores)}`);
  if (currentCpuMs < previousCpuMs) return null;
  const pct = ((currentCpuMs - previousCpuMs) / elapsedMs / cores) * PERCENT;
  return Math.min(PERCENT, Math.max(0, pct));
}

// La muestra anterior de un árbol: cuándo se tomó (reloj monótono) y la CPU de cada proceso, con su inicio.
export interface PreviousSample {
  readonly atMs: number;
  readonly byPid: ReadonlyMap<number, { readonly startMs: number | null; readonly cpuMs: number }>;
}

export interface AggregateInput {
  readonly rootPid: number;
  readonly tree: readonly ProcessEntry[]; // la raíz y sus descendientes
  readonly metrics: ReadonlyMap<number, ProcessMetrics>;
  readonly previous: PreviousSample | null;
  readonly nowMs: number;
  readonly cores: number;
}

export interface AggregateResult {
  readonly usage: Extract<ProcessUsage, { status: 'ok' }>;
  readonly sample: PreviousSample;
}

// Suma el árbol. La CPU total es null en la primera muestra; después suma la de los procesos que ya estaban en la
// anterior (uno que nace y muere entre dos muestras no cuenta). Un proceso sin métricas (no se pudo abrir) sale sin
// dato y no suma. Devuelve también la muestra para la siguiente vez.
export function aggregateUsage(input: AggregateInput): AggregateResult {
  const elapsedMs = input.previous !== null && input.nowMs > input.previous.atMs ? input.nowMs - input.previous.atMs : null;
  const byPid = new Map<number, { startMs: number | null; cpuMs: number }>();
  const entries: ProcessUsageEntry[] = [];
  let memoryBytes = 0;
  let cpuDeltaMs = 0;
  for (const proc of input.tree) {
    const measured = input.metrics.get(proc.pid);
    if (measured !== undefined) byPid.set(proc.pid, { startMs: measured.startMs, cpuMs: measured.cpuMs });
    const delta = measured === undefined ? null : cpuDeltaOf(measured, input.previous?.byPid.get(proc.pid));
    if (delta !== null) cpuDeltaMs += delta;
    memoryBytes += measured?.memoryBytes ?? 0;
    const cpuPct = elapsedMs !== null && delta !== null ? cpuPercent(0, delta, elapsedMs, input.cores) : null;
    entries.push({ pid: proc.pid, name: proc.name, cpuPct, memoryBytes: measured?.memoryBytes ?? null });
  }
  const cpuPct = elapsedMs === null ? null : cpuPercent(0, cpuDeltaMs, elapsedMs, input.cores);
  const processes = sortAgentFirstThenMemory(entries, input.rootPid);
  return { usage: { status: 'ok', cpuPct, memoryBytes, processes }, sample: { atMs: input.nowMs, byPid } };
}

// CPU consumida desde la muestra anterior; null si no había o si el PID es otro proceso (otro inicio o un tiempo que baja).
function cpuDeltaOf(current: ProcessMetrics, before: { readonly startMs: number | null; readonly cpuMs: number } | undefined): number | null {
  if (before === undefined || before.startMs !== current.startMs || current.cpuMs < before.cpuMs) return null;
  return current.cpuMs - before.cpuMs;
}

function sortAgentFirstThenMemory(entries: readonly ProcessUsageEntry[], rootPid: number): readonly ProcessUsageEntry[] {
  const rank = (entry: ProcessUsageEntry): number => (entry.pid === rootPid ? 0 : 1);
  return [...entries].sort((a, b) => rank(a) - rank(b) || (b.memoryBytes ?? 0) - (a.memoryBytes ?? 0) || a.pid - b.pid);
}

// --- Parseadores de frontera -------------------------------------------------------------------------------------

// `USER_HZ` de `/proc`: los tiempos de `/proc/<pid>/stat` van en ticks de 1/100 s. Es parte del ABI de Linux hacia el
// espacio de usuario (fijo en 100 aunque el núcleo use otro HZ), así que no hace falta `sysconf(_SC_CLK_TCK)`.
export const LINUX_USER_HZ = 100;
const MS_PER_SECOND = 1000;
const LINUX_MS_PER_TICK = MS_PER_SECOND / LINUX_USER_HZ;
// Campos de `/proc/<pid>/stat` (man 5 proc, numerados desde 1) contados desde el que sigue al nombre (el 3, `state`).
const STAT_FIRST_FIELD_AFTER_NAME = 3;
const STAT_PPID = 4;
const STAT_UTIME = 14;
const STAT_STIME = 15;
const STAT_STARTTIME = 22;
const BYTES_PER_KB = 1024;

const nonNegativeInt = z.coerce.number().int().nonnegative();

export interface LinuxStat {
  readonly pid: number;
  readonly parentPid: number;
  readonly name: string;
  readonly cpuMs: number;
  readonly startMs: number; // desde el arranque del sistema: solo se compara entre procesos
}

// Una línea de `/proc/<pid>/stat`. El nombre va entre paréntesis y puede llevar espacios y paréntesis: se corta en el
// ÚLTIMO `)`.
export function parseLinuxStat(text: string): LinuxStat {
  const open = text.indexOf('(');
  const close = text.lastIndexOf(')');
  if (open < 0 || close < open) throw new Error(`Linea de /proc/<pid>/stat invalida: ${JSON.stringify(text.slice(0, 200))}`);
  const rest = text.slice(close + 1).trim().split(/\s+/);
  const field = (n: number): string | undefined => rest[n - STAT_FIRST_FIELD_AFTER_NAME];
  const parsed = z
    .tuple([nonNegativeInt, nonNegativeInt, nonNegativeInt, nonNegativeInt, nonNegativeInt])
    .safeParse([text.slice(0, open).trim(), field(STAT_PPID), field(STAT_UTIME), field(STAT_STIME), field(STAT_STARTTIME)]);
  if (!parsed.success) throw new Error(`Linea de /proc/<pid>/stat invalida: ${JSON.stringify(text.slice(0, 200))}`);
  const [pid, parentPid, utime, stime, starttime] = parsed.data;
  return { pid, parentPid, name: text.slice(open + 1, close), cpuMs: (utime + stime) * LINUX_MS_PER_TICK, startMs: starttime * LINUX_MS_PER_TICK };
}

// `VmRSS` de `/proc/<pid>/status` en bytes; null si no está (los hilos del núcleo no lo tienen).
export function parseLinuxStatusRss(text: string): number | null {
  const match = /^VmRSS:\s*(\d+)\s*kB\s*$/m.exec(text);
  return match === null ? null : Number(match[1]) * BYTES_PER_KB;
}

export interface PsRow {
  readonly pid: number;
  readonly parentPid: number;
  readonly memoryBytes: number;
  readonly cpuMs: number;
  readonly name: string;
}

const PS_LINE = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/;
// `[[dd-]hh:]mm:ss[.cc]`: el tiempo de CPU acumulado que da `ps -o time=`.
const PS_TIME = /^(?:(?:(\d+)-)?(\d+):)?(\d+):(\d+)(?:\.(\d{1,2}))?$/;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;
const CENTISECONDS_PER_SECOND = 100;

// Una línea de `ps -A -o pid=,ppid=,rss=,time=,comm=` (macOS). `rss` va en KiB.
export function parsePsLine(line: string): PsRow {
  const match = PS_LINE.exec(line);
  const cpuMs = match === null ? null : parsePsTime(match[4] ?? '');
  if (match === null || cpuMs === null) throw new Error(`Linea de ps invalida: ${JSON.stringify(line.slice(0, 200))}`);
  return { pid: Number(match[1]), parentPid: Number(match[2]), memoryBytes: Number(match[3]) * BYTES_PER_KB, cpuMs, name: match[5] ?? '' };
}

function parsePsTime(text: string): number | null {
  const match = PS_TIME.exec(text);
  if (match === null) return null;
  const [days, hours, minutes, seconds] = [match[1], match[2], match[3], match[4]].map((part) => Number(part ?? 0)) as [number, number, number, number];
  const centis = Number((match[5] ?? '0').padEnd(2, '0'));
  const totalSeconds = ((days * HOURS_PER_DAY + hours) * MINUTES_PER_HOUR + minutes) * SECONDS_PER_MINUTE + seconds;
  return totalSeconds * MS_PER_SECOND + centis * (MS_PER_SECOND / CENTISECONDS_PER_SECOND);
}

// Lo que contesta el auxiliar de Windows, una línea JSON por petición: `snap` -> [pid, padre, nombre] de todos;
// `stat` -> [pid, inicio en ms Unix, CPU en ms, conjunto de trabajo en bytes] de los que se pudieron abrir.
const pid = z.number().int().positive();
const HelperLineSchema = z.union([
  z.object({ snap: z.array(z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative(), z.string()])) }),
  z.object({ stat: z.array(z.tuple([pid, z.number().int(), z.number().int().nonnegative(), z.number().int().nonnegative()])) }),
  z.object({ error: z.string() }),
]);

export type HelperReply =
  | { readonly kind: 'snap'; readonly table: ProcessTable }
  | { readonly kind: 'stat'; readonly metrics: readonly ProcessMetrics[] }
  | { readonly kind: 'error'; readonly message: string };

export function parseHelperLine(line: string): HelperReply {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch (error) {
    throw new Error(`Respuesta del auxiliar de procesos ilegible: ${JSON.stringify(line.slice(0, 200))}`, { cause: error });
  }
  const parsed = HelperLineSchema.safeParse(raw);
  if (!parsed.success) throw new Error(`Respuesta del auxiliar de procesos inesperada: ${JSON.stringify(line.slice(0, 200))}`);
  const data = parsed.data;
  if ('snap' in data) return { kind: 'snap', table: data.snap.map(([p, parent, name]) => ({ pid: p, parentPid: parent, name, startMs: null })) };
  if ('stat' in data) return { kind: 'stat', metrics: data.stat.map(([p, startMs, cpuMs, memoryBytes]) => ({ pid: p, startMs, cpuMs, memoryBytes })) };
  return { kind: 'error', message: data.error };
}
