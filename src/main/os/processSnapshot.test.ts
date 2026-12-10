import { EventEmitter } from 'node:events';
import { spawn } from 'node:child_process';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PROCESS_HELPER_IDLE_MS,
  PROCESS_HELPER_MAX_FAILURES,
  ProcessUsageMonitor,
  WindowsProcessHelper,
  createLinuxSource,
  createSnapshotCache,
  createWindowsSource,
  type HelperProcess,
  type ProcessSource,
} from './processSnapshot';
import { defaultKillTreeDeps, killProcessTree } from './processTree';
import { parseHelperLine } from './processUsage';

const STAT_LINE = (pid: number, ppid: number): string => `${pid} (node) S ${ppid} 1 1 0 -1 0 0 0 0 0 5 5 0 0 20 0 1 0 100 1 1`;

function enoent(): NodeJS.ErrnoException {
  return Object.assign(new Error('ENOENT: no such file or directory'), { code: 'ENOENT' });
}

// Doble del PowerShell auxiliar: contesta cada línea con `reply`, o no contesta si devuelve null.
class FakeHelper extends EventEmitter implements HelperProcess {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  readonly received: string[] = [];
  readonly stdin = {
    write: (text: string): boolean => {
      this.received.push(text.trim());
      const out = this.reply(text.trim());
      if (out !== null) queueMicrotask(() => this.stdout.emit('data', `${out}\n`));
      return true;
    },
    on: (): unknown => undefined,
  };
  constructor(private readonly reply: (line: string) => string | null) {
    super();
  }
  kill(): boolean {
    return true;
  }
}

function helperWith(factory: () => FakeHelper): { helper: WindowsProcessHelper; spawned: FakeHelper[]; killed: HelperProcess[]; log: ReturnType<typeof vi.fn> } {
  const spawned: FakeHelper[] = [];
  const killed: HelperProcess[] = [];
  const log = vi.fn();
  const helper = new WindowsProcessHelper({
    spawnHelper: () => {
      const child = factory();
      spawned.push(child);
      return child;
    },
    killTree: (child) => killed.push(child),
    log,
  });
  return { helper, spawned, killed, log };
}

afterEach(() => {
  vi.useRealTimers();
});

describe('createLinuxSource', () => {
  it('linuxSource_pidQueDesapareceEntreLecturas_seIgnora', async () => {
    const source = createLinuxSource({
      readdir: () => Promise.resolve(['1', '42', '43', 'self', 'cpuinfo']),
      readFile: (path) => {
        if (path === '/proc/43/stat') return Promise.reject(enoent());
        const pid = Number(path.split('/')[2]);
        return Promise.resolve(STAT_LINE(pid, pid === 1 ? 0 : 1));
      },
    });

    const table = await source.snapshot();

    expect(table.map((entry) => entry.pid)).toEqual([1, 42]);
  });

  it('linuxSource_errorQueNoEsDesaparecer_sube', async () => {
    const denied = Object.assign(new Error('EACCES'), { code: 'EACCES' });
    const source = createLinuxSource({ readdir: () => Promise.resolve(['7']), readFile: () => Promise.reject(denied) });

    await expect(source.snapshot()).rejects.toThrow('EACCES');
  });

  it('linuxSource_metricas_cpuYMemoriaDeLosQueSiguen', async () => {
    const source = createLinuxSource({
      readdir: () => Promise.resolve([]),
      readFile: (path) => {
        if (path.startsWith('/proc/9/')) return Promise.reject(enoent());
        return Promise.resolve(path.endsWith('/status') ? 'Name:\tnode\nVmRSS:\t  10 kB\n' : STAT_LINE(8, 1));
      },
    });

    const metrics = await source.metrics([8, 9]);

    expect([...metrics.values()]).toEqual([{ pid: 8, startMs: 1000, cpuMs: 100, memoryBytes: 10 * 1024 }]);
  });
});

describe('WindowsProcessHelper', () => {
  it('windowsSource_auxiliarCaidoTresVeces_noDisponibleConMotivo', async () => {
    const { helper, spawned, log } = helperWith(() => {
      const child = new FakeHelper(() => null);
      queueMicrotask(() => {
        child.stderr.emit('data', 'Add-Type : no se pudo compilar\n');
        child.emit('exit', 1);
      });
      return child;
    });
    const source = createWindowsSource(helper);

    for (let attempt = 0; attempt < PROCESS_HELPER_MAX_FAILURES; attempt++) await expect(source.snapshot()).rejects.toThrow(/codigo 1: Add-Type/);
    const after = source.snapshot();

    await expect(after).rejects.toThrow(/codigo 1: Add-Type : no se pudo compilar/);
    expect(spawned).toHaveLength(PROCESS_HELPER_MAX_FAILURES);
    expect(log).toHaveBeenCalledWith('warn', expect.stringContaining('no disponible'), expect.objectContaining({ failures: PROCESS_HELPER_MAX_FAILURES }));
  });

  it('windowsSource_unaCaidaYDespuesBien_seRelanzaYCuentaDeCero', async () => {
    let calls = 0;
    const { helper, spawned } = helperWith(() => {
      calls += 1;
      const child = new FakeHelper(() => (calls === 1 ? null : '{"snap":[[4,0,"System"]]}'));
      if (calls === 1) queueMicrotask(() => child.emit('exit', 1));
      return child;
    });
    const source = createWindowsSource(helper);

    await expect(source.snapshot()).rejects.toThrow();
    const table = await source.snapshot();

    expect(table).toEqual([{ pid: 4, parentPid: 0, name: 'System', startMs: null }]);
    expect(spawned).toHaveLength(2);
  });

  it('windowsSource_sinPeticionesTreintaSegundos_paraElAuxiliar', async () => {
    vi.useFakeTimers();
    const { helper, spawned, killed } = helperWith(() => new FakeHelper(() => '{"snap":[]}'));
    const source = createWindowsSource(helper);
    await source.snapshot();

    vi.advanceTimersByTime(PROCESS_HELPER_IDLE_MS - 1);
    const runningBefore = helper.isRunning();
    vi.advanceTimersByTime(1);

    expect(runningBefore).toBe(true);
    expect(helper.isRunning()).toBe(false);
    expect(killed).toEqual(spawned);
  });

  it('windowsSource_pararPorInactividad_noCuentaComoFallo', async () => {
    vi.useFakeTimers();
    const { helper, spawned } = helperWith(() => new FakeHelper(() => '{"snap":[]}'));
    const source = createWindowsSource(helper);
    for (let round = 0; round < PROCESS_HELPER_MAX_FAILURES + 1; round++) {
      await source.snapshot();
      vi.advanceTimersByTime(PROCESS_HELPER_IDLE_MS);
      spawned.at(-1)?.emit('exit', 1); // el exit del parado a propósito llega tarde
    }

    await expect(source.snapshot()).resolves.toEqual([]);
  });
});

describe('createSnapshotCache', () => {
  it('snapshotCache_dosPeticionesEnUnSegundo_unaSolaInstantanea', async () => {
    let clock = 0;
    const load = vi.fn(() => Promise.resolve([{ pid: 1, parentPid: 0, name: 'init', startMs: null }]));
    const snapshot = createSnapshotCache(load, () => clock);

    await Promise.all([snapshot(), snapshot()]);
    clock = 999;
    await snapshot();
    const beforeExpiry = load.mock.calls.length;
    clock = 1000;
    await snapshot();

    expect(beforeExpiry).toBe(1);
    expect(load).toHaveBeenCalledTimes(2);
  });
});

describe('ProcessUsageMonitor', () => {
  function sourceOf(table: Awaited<ReturnType<ProcessSource['snapshot']>>): ProcessSource {
    return {
      snapshot: () => Promise.resolve(table),
      metrics: (pids) => Promise.resolve(new Map(pids.map((pid) => [pid, { pid, startMs: pid, cpuMs: 0, memoryBytes: 1024 }]))),
      dispose: () => undefined,
    };
  }

  it('usageOf_raizQueNoEsta_notRunning', async () => {
    const monitor = new ProcessUsageMonitor({ source: sourceOf([]), now: () => 0, cores: 4, log: vi.fn() });

    await expect(monitor.usageOf(10)).resolves.toEqual({ status: 'no-process', reason: 'not-running' });
  });

  it('usageOf_fuenteQueFalla_noDisponibleConMotivo', async () => {
    const failing: ProcessSource = { snapshot: () => Promise.reject(new Error('ps fallo')), metrics: () => Promise.resolve(new Map()), dispose: () => undefined };
    const monitor = new ProcessUsageMonitor({ source: failing, now: () => 0, cores: 4, log: vi.fn() });

    await expect(monitor.usageOf(10)).resolves.toEqual({ status: 'unavailable', reason: 'ps fallo' });
  });

  it('usageOf_arbol_sumaRaizEHijos', async () => {
    const table = [{ pid: 10, parentPid: 1, name: 'codex', startMs: null }, { pid: 11, parentPid: 10, name: 'mcp', startMs: null }];
    const monitor = new ProcessUsageMonitor({ source: sourceOf(table), now: () => 0, cores: 4, log: vi.fn() });

    const usage = await monitor.usageOf(10);

    expect(usage).toMatchObject({ status: 'ok', cpuPct: null, memoryBytes: 2048 });
  });
});

// Con el PowerShell de verdad: el proceso de Vitest se ve con su padre y su memoria.
describe.runIf(process.platform === 'win32')('auxiliar de Windows (integración)', () => {
  it('helper_real_snapYStatDelPropioProceso', async () => {
    const helper = new WindowsProcessHelper({
      spawnHelper: (script) => spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }),
      killTree: (child) => { killProcessTree(child, defaultKillTreeDeps()); },
      log: vi.fn(),
    });
    try {
      const snap = parseHelperLine(await helper.request('snap'));
      const stat = parseHelperLine(await helper.request(`stat ${process.pid}`));

      const self = snap.kind === 'snap' ? snap.table.find((entry) => entry.pid === process.pid) : undefined;
      expect(self?.parentPid).toBe(process.ppid);
      expect(stat.kind === 'stat' ? stat.metrics[0]?.memoryBytes : 0).toBeGreaterThan(0);
    } finally {
      helper.dispose();
    }
  }, 60_000);
});
