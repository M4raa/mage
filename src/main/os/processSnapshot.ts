// Lectura del consumo de los procesos de una conversación en cada SO, tras `ProcessSource`: Linux por `/proc`, macOS
// con un `ps` por muestra y Windows con UN PowerShell auxiliar vivo que solo hace las llamadas al sistema. La lógica
// (árbol, CPU, sumas) es la de `processUsage.ts`. ver docs/arquitectura/sistema.md#consumo-de-una-conversación

import { execFile, spawn } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { performance } from 'node:perf_hooks';
import type { ProcessUsage } from '@shared/ipc';
import type { LogFn } from '../debug/logBus';
import { logStdinErrors } from './childStdin';
import { defaultKillTreeDeps, killProcessTree } from './processTree';
import {
  aggregateUsage,
  descendantsOf,
  parseHelperLine,
  parseLinuxStat,
  parseLinuxStatusRss,
  parsePsLine,
  type PreviousSample,
  type ProcessEntry,
  type ProcessMetrics,
  type ProcessTable,
  type PsRow,
} from './processUsage';

export interface ProcessSource {
  snapshot(): Promise<ProcessTable>;
  // Las de los PID que se pudieron leer; uno que ya no existe o no se puede abrir no sale (no es un error).
  metrics(pids: readonly number[]): Promise<ReadonlyMap<number, ProcessMetrics>>;
  dispose(): void;
}

// Una instantánea pedida hace menos de esto se reutiliza: dos ventanas a la vez cuestan como mucho una por segundo.
export const PROCESS_SNAPSHOT_REUSE_MS = 1000;
// El auxiliar de Windows se para tras este tiempo sin peticiones (el panel se cerró o la ventana se ocultó).
export const PROCESS_HELPER_IDLE_MS = 30_000;
// Una petición sin respuesta en este tiempo cuenta como fallo. Holgado: lanzar PowerShell cuesta segundos en un
// equipo cargado y la primera petición incluye compilar la clase.
export const PROCESS_HELPER_REPLY_TIMEOUT_MS = 20_000;
// Fallos seguidos del auxiliar tras los que queda «no disponible» hasta reiniciar Mage.
export const PROCESS_HELPER_MAX_FAILURES = 3;

// --- Linux ---------------------------------------------------------------------------------------------------------

export interface LinuxSourceDeps {
  readonly readdir: (path: string) => Promise<readonly string[]>;
  readonly readFile: (path: string) => Promise<string>;
}

const PROC_ROOT = '/proc';
const NUMERIC = /^\d+$/;

export function createLinuxSource(deps: LinuxSourceDeps): ProcessSource {
  const readStat = async (pid: string): Promise<ProcessEntry | null> => {
    const text = await readIfStillThere(deps, `${PROC_ROOT}/${pid}/stat`);
    if (text === null) return null;
    const stat = parseLinuxStat(text);
    return { pid: stat.pid, parentPid: stat.parentPid, name: stat.name, startMs: stat.startMs };
  };
  return {
    snapshot: async () => {
      const pids = (await deps.readdir(PROC_ROOT)).filter((name) => NUMERIC.test(name));
      const entries = await Promise.all(pids.map(readStat));
      return entries.filter((entry): entry is ProcessEntry => entry !== null);
    },
    metrics: async (pids) => {
      const measured = await Promise.all(pids.map((pid) => readLinuxMetrics(deps, pid)));
      return new Map(measured.filter((m): m is ProcessMetrics => m !== null).map((m) => [m.pid, m]));
    },
    dispose: () => undefined,
  };
}

async function readLinuxMetrics(deps: LinuxSourceDeps, pid: number): Promise<ProcessMetrics | null> {
  const [statText, statusText] = await Promise.all([
    readIfStillThere(deps, `${PROC_ROOT}/${pid}/stat`),
    readIfStillThere(deps, `${PROC_ROOT}/${pid}/status`),
  ]);
  if (statText === null || statusText === null) return null;
  const stat = parseLinuxStat(statText);
  return { pid, startMs: stat.startMs, cpuMs: stat.cpuMs, memoryBytes: parseLinuxStatusRss(statusText) };
}

// Un proceso que termina entre listar `/proc` y leerlo deja de existir: se ignora. Cualquier otro error sube.
const VANISHED_PROCESS_CODES = new Set(['ENOENT', 'ESRCH']);

async function readIfStillThere(deps: LinuxSourceDeps, path: string): Promise<string | null> {
  try {
    return await deps.readFile(path);
  } catch (error) {
    if (VANISHED_PROCESS_CODES.has(String((error as NodeJS.ErrnoException).code))) return null;
    throw error;
  }
}

// --- macOS ---------------------------------------------------------------------------------------------------------

export interface MacSourceDeps {
  // Sin shell: el comando y sus argumentos en array.
  readonly execFile: (command: string, args: readonly string[]) => Promise<string>;
}

const PS_COMMAND = 'ps';
const PS_ARGS = ['-A', '-o', 'pid=,ppid=,rss=,time=,comm='] as const;

// Un `ps` por muestra da todo; las métricas salen de la última instantánea (la de esta misma muestra).
export function createMacSource(deps: MacSourceDeps): ProcessSource {
  let lastRows = new Map<number, PsRow>();
  return {
    snapshot: async () => {
      const lines = (await deps.execFile(PS_COMMAND, PS_ARGS)).split('\n').filter((line) => line.trim().length > 0);
      lastRows = new Map(lines.map(parsePsLine).map((row) => [row.pid, row]));
      return [...lastRows.values()].map((row) => ({ pid: row.pid, parentPid: row.parentPid, name: row.name, startMs: null }));
    },
    metrics: (pids) => {
      const found = pids.map((pid) => lastRows.get(pid)).filter((row): row is PsRow => row !== undefined);
      return Promise.resolve(new Map(found.map((row) => [row.pid, { pid: row.pid, startMs: null, cpuMs: row.cpuMs, memoryBytes: row.memoryBytes }])));
    },
    dispose: () => undefined,
  };
}

// --- Windows -------------------------------------------------------------------------------------------------------

// La clase se compila UNA vez al arrancar el auxiliar y solo usa APIs documentadas: Toolhelp32 (pid, padre y nombre de
// todos) y, por PID, `OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION)` + `GetProcessTimes` + `K32GetProcessMemoryInfo`.
// Uno que no se puede abrir no sale. Los nombres van con lo que no es ASCII escapado (`\uXXXX`): la salida no depende de
// la página de códigos de la consola. Protocolo: una petición por línea (`snap` o `stat pid,pid,…`), una línea JSON.
export const PROCESS_HELPER_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class MageProcessInfo {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct PROCESSENTRY32W {
    public uint dwSize; public uint cntUsage; public uint th32ProcessID; public IntPtr th32DefaultHeapID; public uint th32ModuleID;
    public uint cntThreads; public uint th32ParentProcessID; public int pcPriClassBase; public uint dwFlags;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string szExeFile;
  }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_MEMORY_COUNTERS {
    public uint cb; public uint PageFaultCount; public UIntPtr PeakWorkingSetSize; public UIntPtr WorkingSetSize;
    public UIntPtr QuotaPeakPagedPoolUsage; public UIntPtr QuotaPagedPoolUsage; public UIntPtr QuotaPeakNonPagedPoolUsage;
    public UIntPtr QuotaNonPagedPoolUsage; public UIntPtr PagefileUsage; public UIntPtr PeakPagefileUsage;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool Process32FirstW(IntPtr snapshot, ref PROCESSENTRY32W entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern bool Process32NextW(IntPtr snapshot, ref PROCESSENTRY32W entry);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool GetProcessTimes(IntPtr handle, out long creation, out long exit, out long kernel, out long user);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool K32GetProcessMemoryInfo(IntPtr handle, out PROCESS_MEMORY_COUNTERS counters, uint size);
  const uint TH32CS_SNAPPROCESS = 2;
  const uint PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;
  const long FILETIME_UNIX_EPOCH = 116444736000000000;
  const long FILETIME_TICKS_PER_MS = 10000;
  static readonly IntPtr INVALID_HANDLE = new IntPtr(-1);

  public static string Snap() {
    IntPtr snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
    if (snapshot == INVALID_HANDLE) return "{\"error\":\"CreateToolhelp32Snapshot " + Marshal.GetLastWin32Error() + "\"}";
    var json = new StringBuilder("{\"snap\":[");
    try {
      var entry = new PROCESSENTRY32W();
      entry.dwSize = (uint)Marshal.SizeOf(typeof(PROCESSENTRY32W));
      bool first = true;
      for (bool more = Process32FirstW(snapshot, ref entry); more; more = Process32NextW(snapshot, ref entry)) {
        if (!first) json.Append(',');
        first = false;
        json.Append('[').Append(entry.th32ProcessID).Append(',').Append(entry.th32ParentProcessID).Append(',');
        AppendString(json, entry.szExeFile);
        json.Append(']');
      }
    } finally { CloseHandle(snapshot); }
    return json.Append("]}").ToString();
  }

  public static string Stat(string pidList) {
    var json = new StringBuilder("{\"stat\":[");
    bool first = true;
    foreach (string part in pidList.Split(',')) {
      uint pid;
      if (!UInt32.TryParse(part.Trim(), out pid) || pid == 0) continue;
      IntPtr handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
      if (handle == IntPtr.Zero) continue;
      try {
        long creation, exit, kernel, user;
        PROCESS_MEMORY_COUNTERS counters;
        if (!GetProcessTimes(handle, out creation, out exit, out kernel, out user)) continue;
        if (!K32GetProcessMemoryInfo(handle, out counters, (uint)Marshal.SizeOf(typeof(PROCESS_MEMORY_COUNTERS)))) continue;
        if (!first) json.Append(',');
        first = false;
        json.Append('[').Append(pid).Append(',').Append((creation - FILETIME_UNIX_EPOCH) / FILETIME_TICKS_PER_MS).Append(',')
          .Append((kernel + user) / FILETIME_TICKS_PER_MS).Append(',').Append(counters.WorkingSetSize.ToUInt64()).Append(']');
      } finally { CloseHandle(handle); }
    }
    return json.Append("]}").ToString();
  }

  static void AppendString(StringBuilder json, string text) {
    json.Append('"');
    foreach (char c in text) {
      if (c == '"' || c == '\\') json.Append('\\').Append(c);
      else if (c < 0x20 || c > 0x7e) json.Append("\\u").Append(((int)c).ToString("x4"));
      else json.Append(c);
    }
    json.Append('"');
  }
}
"@
while ($null -ne ($line = [Console]::In.ReadLine())) {
  if ($line -eq 'snap') { $reply = [MageProcessInfo]::Snap() }
  elseif ($line.StartsWith('stat ')) { $reply = [MageProcessInfo]::Stat($line.Substring(5)) }
  else { $reply = '{"error":"peticion desconocida"}' }
  [Console]::Out.WriteLine($reply)
  [Console]::Out.Flush()
}
`;

// Lo mínimo del proceso auxiliar, para inyectar un doble en los tests.
export interface HelperProcess {
  readonly pid?: number | undefined;
  readonly stdin: { write: (text: string) => unknown; on: (event: 'error', listener: (err: Error) => void) => unknown };
  readonly stdout: { on: (event: 'data', listener: (chunk: Buffer | string) => void) => unknown };
  readonly stderr: { on: (event: 'data', listener: (chunk: Buffer | string) => void) => unknown };
  on(event: 'exit', listener: (code: number | null) => void): unknown;
  on(event: 'error', listener: (err: Error) => void): unknown;
  kill(signal?: NodeJS.Signals): boolean;
}

export interface WindowsHelperDeps {
  readonly spawnHelper: (script: string) => HelperProcess;
  // Mata el auxiliar con sus descendientes (`killProcessTree`).
  readonly killTree: (child: HelperProcess) => void;
  readonly log: LogFn;
}

interface PendingReply {
  readonly resolve: (line: string) => void;
  readonly reject: (error: Error) => void;
}

const STDERR_TAIL_CHARS = 300;

// UN PowerShell vivo, arrancado con la primera petición y parado tras `PROCESS_HELPER_IDLE_MS` sin ninguna. Si se cae, la
// siguiente petición lo relanza; tras `PROCESS_HELPER_MAX_FAILURES` fallos seguidos queda no disponible hasta
// reiniciar Mage, con el motivo en el log de main.
export class WindowsProcessHelper {
  private child: HelperProcess | null = null;
  private buffer = '';
  private stderrTail = '';
  private readonly pending: PendingReply[] = [];
  private failures = 0;
  private unavailableReason: string | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private replyTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly deps: WindowsHelperDeps) {}

  request(line: string): Promise<string> {
    if (this.unavailableReason !== null) return Promise.reject(new Error(this.unavailableReason));
    const child = this.child ?? this.start();
    this.clearIdleTimer();
    return new Promise<string>((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.armReplyTimer();
      child.stdin.write(`${line}\n`);
    });
  }

  isRunning(): boolean {
    return this.child !== null;
  }

  dispose(): void {
    this.stop();
    this.rejectPending(new Error('Auxiliar de procesos parado'));
  }

  private start(): HelperProcess {
    const child = this.deps.spawnHelper(PROCESS_HELPER_SCRIPT);
    this.child = child;
    this.buffer = '';
    this.stderrTail = '';
    child.stdout.on('data', (chunk) => this.onStdout(child, chunk.toString()));
    child.stderr.on('data', (chunk) => { this.stderrTail = (this.stderrTail + chunk.toString()).slice(-STDERR_TAIL_CHARS); });
    child.on('exit', (code) => this.onFailure(child, `el auxiliar salio con codigo ${String(code)}`));
    child.on('error', (err) => this.onFailure(child, `no se pudo lanzar el auxiliar: ${err.message}`));
    logStdinErrors(child, this.deps.log, 'process-usage-helper');
    return child;
  }

  private onStdout(child: HelperProcess, text: string): void {
    if (this.child !== child) return;
    this.buffer += text;
    for (let newline = this.buffer.indexOf('\n'); newline >= 0; newline = this.buffer.indexOf('\n')) {
      const line = this.buffer.slice(0, newline).trim();
      this.buffer = this.buffer.slice(newline + 1);
      if (line.length > 0) this.settleNext(line);
    }
  }

  private settleNext(line: string): void {
    const next = this.pending.shift();
    if (next === undefined) return;
    this.failures = 0;
    next.resolve(line);
    if (this.pending.length > 0) this.armReplyTimer();
    else this.armIdleTimer();
  }

  // Solo cuenta el auxiliar vigente: el `exit` de uno parado a propósito (inactividad) ya no es `this.child`.
  private onFailure(child: HelperProcess, reason: string): void {
    if (this.child !== child) return;
    const detail = this.stderrTail.trim().split('\n').at(-1)?.trim() ?? '';
    const message = detail.length > 0 ? `${reason}: ${detail}` : reason;
    this.stop();
    this.failures += 1;
    if (this.failures >= PROCESS_HELPER_MAX_FAILURES) {
      this.unavailableReason = message;
      this.deps.log('warn', 'Auxiliar de procesos no disponible hasta reiniciar Mage', { failures: this.failures, reason: message });
    }
    this.rejectPending(new Error(message));
  }

  private stop(): void {
    this.clearIdleTimer();
    this.clearReplyTimer();
    const child = this.child;
    this.child = null;
    if (child !== null) this.deps.killTree(child);
  }

  private rejectPending(error: Error): void {
    for (const waiting of this.pending.splice(0)) waiting.reject(error);
  }

  private armReplyTimer(): void {
    this.clearReplyTimer();
    const child = this.child;
    this.replyTimer = setTimeout(() => {
      if (child !== null) this.onFailure(child, `el auxiliar no respondio en ${PROCESS_HELPER_REPLY_TIMEOUT_MS} ms`);
    }, PROCESS_HELPER_REPLY_TIMEOUT_MS);
  }

  private armIdleTimer(): void {
    this.clearReplyTimer();
    this.idleTimer = setTimeout(() => this.stop(), PROCESS_HELPER_IDLE_MS);
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) clearTimeout(this.idleTimer);
    this.idleTimer = null;
  }

  private clearReplyTimer(): void {
    if (this.replyTimer !== null) clearTimeout(this.replyTimer);
    this.replyTimer = null;
  }
}

export function createWindowsSource(helper: WindowsProcessHelper): ProcessSource {
  return {
    snapshot: async () => expectReply(await helper.request('snap'), 'snap').table,
    metrics: async (pids) => {
      if (pids.length === 0) return new Map();
      const { metrics } = expectReply(await helper.request(`stat ${pids.join(',')}`), 'stat');
      return new Map(metrics.map((m) => [m.pid, m]));
    },
    dispose: () => helper.dispose(),
  };
}

function expectReply<K extends 'snap' | 'stat'>(line: string, kind: K): Extract<ReturnType<typeof parseHelperLine>, { kind: K }> {
  const reply = parseHelperLine(line);
  if (reply.kind === 'error') throw new Error(`El auxiliar de procesos fallo: ${reply.message}`);
  if (reply.kind !== kind) throw new Error(`El auxiliar de procesos contesto ${reply.kind} a ${kind}`);
  return reply as Extract<ReturnType<typeof parseHelperLine>, { kind: K }>;
}

export interface PlatformSourceDeps {
  readonly linux: LinuxSourceDeps;
  readonly mac: MacSourceDeps;
  readonly windows: WindowsHelperDeps;
}

// La fuente de este SO. En uno sin lector, la muestra sale «no disponible» con el motivo.
export function createProcessSource(platform: NodeJS.Platform, deps: PlatformSourceDeps): ProcessSource {
  if (platform === 'win32') return createWindowsSource(new WindowsProcessHelper(deps.windows));
  if (platform === 'darwin') return createMacSource(deps.mac);
  if (platform === 'linux') return createLinuxSource(deps.linux);
  const unsupported = (): Promise<never> => Promise.reject(new Error(`Sin lector de procesos para ${platform}`));
  return { snapshot: unsupported, metrics: unsupported, dispose: () => undefined };
}

// --- Instantánea compartida y monitor ------------------------------------------------------------------------------

// Reutiliza la instantánea si se tomó hace menos de `reuseMs` y comparte la que está en curso.
export function createSnapshotCache(load: () => Promise<ProcessTable>, now: () => number, reuseMs = PROCESS_SNAPSHOT_REUSE_MS): () => Promise<ProcessTable> {
  let last: { readonly atMs: number; readonly table: ProcessTable } | null = null;
  let inFlight: Promise<ProcessTable> | null = null;
  return () => {
    if (last !== null && now() - last.atMs < reuseMs) return Promise.resolve(last.table);
    if (inFlight !== null) return inFlight;
    const loading = load().then((table) => {
      last = { atMs: now(), table };
      return table;
    });
    inFlight = loading.finally(() => { inFlight = null; });
    return inFlight;
  };
}

export interface ProcessUsageMonitorDeps {
  readonly source: ProcessSource;
  readonly now: () => number; // reloj monótono en ms
  readonly cores: number;
  readonly log: LogFn;
}

// Consumo de un árbol de procesos por su raíz. Guarda la muestra anterior de cada raíz para la CPU y olvida las de raíces
// que ya no existen.
export class ProcessUsageMonitor {
  private readonly previous = new Map<number, PreviousSample>();
  private readonly snapshot: () => Promise<ProcessTable>;
  private lastFailure: string | null = null;

  constructor(private readonly deps: ProcessUsageMonitorDeps) {
    if (!Number.isInteger(deps.cores) || deps.cores < 1) throw new Error(`Numero de nucleos invalido: ${String(deps.cores)}`);
    this.snapshot = createSnapshotCache(() => deps.source.snapshot(), deps.now);
  }

  async usageOf(rootPid: number): Promise<ProcessUsage> {
    try {
      const usage = await this.measure(rootPid);
      this.lastFailure = null;
      return usage;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (reason !== this.lastFailure) this.deps.log('warn', 'No se pudo medir el consumo de una conversacion', { rootPid, reason });
      this.lastFailure = reason;
      return { status: 'unavailable', reason };
    }
  }

  dispose(): void {
    this.deps.source.dispose();
    this.previous.clear();
  }

  private async measure(rootPid: number): Promise<ProcessUsage> {
    const table = await this.snapshot();
    this.forgetGoneRoots(table);
    const root = table.find((entry) => entry.pid === rootPid);
    if (root === undefined) return { status: 'no-process', reason: 'not-running' };
    const candidates = [root, ...descendantsOf(table, rootPid)];
    const metrics = await this.deps.source.metrics(candidates.map((entry) => entry.pid));
    const enriched = withStartTimes(table, metrics);
    const tree = [withStartTimes([root], metrics)[0] ?? root, ...descendantsOf(enriched, rootPid)];
    const { usage, sample } = aggregateUsage({ rootPid, tree, metrics, previous: this.previous.get(rootPid) ?? null, nowMs: this.deps.now(), cores: this.deps.cores });
    this.previous.set(rootPid, sample);
    return usage;
  }

  private forgetGoneRoots(table: ProcessTable): void {
    if (this.previous.size === 0) return;
    const alive = new Set(table.map((entry) => entry.pid));
    for (const pid of this.previous.keys()) if (!alive.has(pid)) this.previous.delete(pid);
  }
}

// Las dependencias reales. El auxiliar de Windows se lanza como el de la consola de agy (sin perfil, sin preguntar, sin
// ventana) y con el script codificado (`-EncodedCommand`): así sus comillas y barras no pasan por el parser de la línea
// de comandos.
export function createDefaultProcessUsageMonitor(log: LogFn): ProcessUsageMonitor {
  const deps: PlatformSourceDeps = {
    linux: { readdir: (path) => readdir(path), readFile: (path) => readFile(path, 'utf8') },
    mac: {
      execFile: (command, args) => new Promise((resolve, reject) => {
        execFile(command, [...args], { windowsHide: true, maxBuffer: PS_MAX_BUFFER_BYTES }, (error, stdout) => (error === null ? resolve(stdout) : reject(error)));
      }),
    },
    windows: {
      spawnHelper: (script) => spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }),
      killTree: (child) => { killProcessTree(child, defaultKillTreeDeps()); },
      log,
    },
  };
  return new ProcessUsageMonitor({ source: createProcessSource(process.platform, deps), now: () => Math.round(performance.now()), cores: availableParallelism(), log });
}

// La salida de `ps` de todos los procesos: holgada (≈100 bytes por proceso).
const PS_MAX_BUFFER_BYTES = 16 * 1024 * 1024;

// La instantánea con el inicio que dieron las métricas (Windows y macOS no lo traen en la instantánea).
function withStartTimes(table: ProcessTable, metrics: ReadonlyMap<number, ProcessMetrics>): ProcessTable {
  return table.map((entry) => {
    const startMs = metrics.get(entry.pid)?.startMs ?? null;
    return entry.startMs === null && startMs !== null ? { ...entry, startMs } : entry;
  });
}
