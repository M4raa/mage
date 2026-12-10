import { describe, expect, it } from 'vitest';
import {
  aggregateUsage,
  cpuPercent,
  descendantsOf,
  parseHelperLine,
  parseLinuxStat,
  parseLinuxStatusRss,
  parsePsLine,
  type ProcessEntry,
  type ProcessMetrics,
} from './processUsage';

function proc(pid: number, parentPid: number, startMs: number | null = null, name = `p${pid}`): ProcessEntry {
  return { pid, parentPid, name, startMs };
}

function metrics(list: readonly ProcessMetrics[]): ReadonlyMap<number, ProcessMetrics> {
  return new Map(list.map((m) => [m.pid, m]));
}

// Línea real (Ubuntu en WSL): un script llamado «a b)», con espacio y paréntesis en el nombre. Solo `utime` y `stime`
// (campos 14 y 15) se cambiaron de 0 a 7 y 3, para que la CPU no salga 0.
const REAL_STAT_LINE =
  '574 (a b)) S 571 571 571 34816 571 4194304 119 0 0 0 7 3 0 0 20 0 1 0 1910 2957312 471 18446744073709551615 95347613720576 95347613806253 140734652756480 0 0 0 0 6 65536 1 0 0 17 2 0 0 0 0 0 95347613830608 95347613835808 95348269195264 140734652765118 140734652765151 140734652765151 140734652768223 0';

describe('descendantsOf', () => {
  it('descendantsOf_arbolDeTresNiveles_todosLosDescendientes', () => {
    const table = [proc(1, 0), proc(10, 1), proc(11, 10), proc(12, 10), proc(13, 11), proc(20, 1)];

    const pids = descendantsOf(table, 10).map((p) => p.pid).sort((a, b) => a - b);

    expect(pids).toEqual([11, 12, 13]);
  });

  it('descendantsOf_hijoMasViejoQueSuPadre_seDescarta', () => {
    // El 30 conserva el PID de un padre muerto (el 10 de ahora es otro proceso, más nuevo) y arrastra a su hijo.
    const table = [proc(10, 1, 5000), proc(11, 10, 6000), proc(30, 10, 1000), proc(31, 30, 7000)];

    const pids = descendantsOf(table, 10).map((p) => p.pid);

    expect(pids).toEqual([11]);
  });

  it('descendantsOf_raizInexistente_vacio', () => {
    expect(descendantsOf([proc(1, 0), proc(2, 1)], 99)).toEqual([]);
  });

  it('descendantsOf_cicloEnLaTabla_noSeCuelga', () => {
    const table = [proc(10, 12), proc(11, 10), proc(12, 11), proc(13, 13)];

    const pids = descendantsOf(table, 10).map((p) => p.pid).sort((a, b) => a - b);

    expect(pids).toEqual([11, 12]);
  });
});

describe('cpuPercent', () => {
  it('cpuPercent_unNucleoAlCienPorCienEnDieciseis_seisComaDos', () => {
    expect(cpuPercent(2000, 7000, 5000, 16)).toBeCloseTo(6.25, 5);
  });

  it('cpuPercent_tiempoQueBaja_null', () => {
    expect(cpuPercent(5000, 100, 5000, 4)).toBeNull();
  });

  it('cpuPercent_elapsedCero_lanzaConElValor', () => {
    expect(() => cpuPercent(0, 10, 0, 4)).toThrow(/0 ms/);
  });

  it('cpuPercent_nucleosCero_lanzaConElValor', () => {
    expect(() => cpuPercent(0, 10, 1000, 0)).toThrow(/nucleos invalido: 0/);
  });

  it('cpuPercent_masDelCien_acotaACien', () => {
    expect(cpuPercent(0, 50_000, 1000, 2)).toBe(100);
  });
});

describe('aggregateUsage', () => {
  const tree = [proc(10, 1), proc(11, 10), proc(12, 10)];

  it('aggregateUsage_primeraMuestra_cpuNull', () => {
    const result = aggregateUsage({
      rootPid: 10, tree, previous: null, nowMs: 1000, cores: 4,
      metrics: metrics([{ pid: 10, startMs: 1, cpuMs: 500, memoryBytes: 100 }]),
    });

    expect(result.usage.cpuPct).toBeNull();
    expect(result.usage.processes.every((p) => p.cpuPct === null)).toBe(true);
    expect(result.sample.byPid.get(10)).toEqual({ startMs: 1, cpuMs: 500 });
  });

  it('aggregateUsage_sumaMemoriaDeTodos', () => {
    const result = aggregateUsage({
      rootPid: 10, tree, previous: null, nowMs: 1000, cores: 4,
      metrics: metrics([
        { pid: 10, startMs: 1, cpuMs: 0, memoryBytes: 100 },
        { pid: 11, startMs: 2, cpuMs: 0, memoryBytes: 300 },
        { pid: 12, startMs: 3, cpuMs: 0, memoryBytes: 50 },
      ]),
    });

    expect(result.usage.memoryBytes).toBe(450);
    expect(result.usage.processes.map((p) => p.pid)).toEqual([10, 11, 12]);
  });

  it('aggregateUsage_segundaMuestra_sumaLaCpuDeLosQueYaEstabanYDescartaElReutilizado', () => {
    const previous = { atMs: 1000, byPid: new Map([[10, { startMs: 1, cpuMs: 1000 }], [11, { startMs: 2, cpuMs: 0 }], [12, { startMs: 3, cpuMs: 0 }]]) };

    const result = aggregateUsage({
      rootPid: 10, tree, previous, nowMs: 2000, cores: 4,
      metrics: metrics([
        { pid: 10, startMs: 1, cpuMs: 1400, memoryBytes: 10 },
        { pid: 11, startMs: 2, cpuMs: 400, memoryBytes: 900 },
        { pid: 12, startMs: 99, cpuMs: 4000, memoryBytes: null }, // otro proceso con el mismo PID
      ]),
    });

    expect(result.usage.cpuPct).toBeCloseTo(20, 5); // 800 ms en 1 s sobre 4 núcleos
    expect(result.usage.processes.map((p) => [p.pid, p.cpuPct])).toEqual([[10, 10], [11, 10], [12, null]]);
  });
});

describe('parseadores', () => {
  it('parseLinuxStat_nombreConEspaciosYParentesis_cortaEnElUltimo', () => {
    expect(parseLinuxStat(REAL_STAT_LINE)).toEqual({ pid: 574, parentPid: 571, name: 'a b)', cpuMs: 100, startMs: 19100 });
  });

  it('parseLinuxStat_lineaTruncada_lanzaConLaLinea', () => {
    expect(() => parseLinuxStat('574 (a b)) S 571 571')).toThrow(/574 \(a b\)\) S 571 571/);
  });

  it('parseLinuxStatusRss_conVmRss_enBytes', () => {
    expect(parseLinuxStatusRss('Name:\ta b)\nPPid:\t571\nVmRSS:\t    2056 kB\n')).toBe(2056 * 1024);
  });

  it('parseLinuxStatusRss_sinVmRss_null', () => {
    expect(parseLinuxStatusRss('Name:\tkthreadd\nPPid:\t0\n')).toBeNull();
  });

  it('parsePsLine_tiempoConHorasYCentesimas_enMs', () => {
    expect(parsePsLine('  412     1  20480 1:02:03.45 /Applications/Codex.app/Contents/MacOS/codex app')).toEqual({
      pid: 412, parentPid: 1, memoryBytes: 20480 * 1024, cpuMs: 3_723_450, name: '/Applications/Codex.app/Contents/MacOS/codex app',
    });
  });

  it('parsePsLine_tiempoConDias_enMs', () => {
    expect(parsePsLine('7 1 1 2-00:00:01 node').cpuMs).toBe(172_801_000);
  });

  it('parsePsLine_soloMinutosYSegundos_enMs', () => {
    expect(parsePsLine('7 1 1 0:05.5 node').cpuMs).toBe(5500);
  });

  it('parsePsLine_lineaRota_lanzaConLaLinea', () => {
    expect(() => parsePsLine('cabecera sin numeros')).toThrow(/cabecera sin numeros/);
  });

  it('parseHelperLine_jsonRoto_lanzaConElTexto', () => {
    expect(() => parseHelperLine('{"snap":[')).toThrow(/\{\\"snap\\":\[/);
  });

  it('parseHelperLine_snapYStat_tablasConTipos', () => {
    expect(parseHelperLine('{"snap":[[4,0,"System"],[100,4,"a\\"b"]]}')).toEqual({
      kind: 'snap', table: [{ pid: 4, parentPid: 0, name: 'System', startMs: null }, { pid: 100, parentPid: 4, name: 'a"b', startMs: null }],
    });
    expect(parseHelperLine('{"stat":[[100,1796846499510,640,85274624]]}')).toEqual({
      kind: 'stat', metrics: [{ pid: 100, startMs: 1796846499510, cpuMs: 640, memoryBytes: 85274624 }],
    });
  });

  it('parseHelperLine_error_loDevuelveComoError', () => {
    expect(parseHelperLine('{"error":"CreateToolhelp32Snapshot 5"}')).toEqual({ kind: 'error', message: 'CreateToolhelp32Snapshot 5' });
  });
});
