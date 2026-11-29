import { describe, expect, it } from 'vitest';
import type { TaskRecord } from '@shared/tasks';
import type { TaskSchedule } from '@shared/taskSchedule';
import { taskPanelRows } from './tasksPanelModel';

const DAILY: TaskSchedule = { kind: 'daily', time: { hour: 9, minute: 0 }, timeZone: 'UTC' };

const task = (over: Partial<TaskRecord> = {}): TaskRecord => ({
  id: 't1',
  name: 'Informe',
  schedule: DAILY,
  goal: 'Hacer el informe',
  language: 'es',
  provider: 'claude',
  accountDir: 'acc-a',
  folders: ['C:\\p'],
  documents: [],
  capabilities: [],
  enabled: true,
  nextRunAtMs: 1000,
  lastRun: null,
  createdAtMs: 0,
  sessionId: null,
  conversationId: null,
  deliverables: [],
  verifiedAtMs: null,
  verdict: 'pending',
  ...over,
});

describe('taskPanelRows', () => {
  it('taskPanelRows_sinTareas_devuelveVacio', () => {
    expect(taskPanelRows([])).toEqual([]);
  });

  it('taskPanelRows_programadas_ordenaPorLaProximaEjecucion', () => {
    const rows = taskPanelRows([task({ id: 'tarde', nextRunAtMs: 3000 }), task({ id: 'pronto', nextRunAtMs: 1000 }), task({ id: 'medio', nextRunAtMs: 2000 })]);

    expect(rows.map((row) => row.id)).toEqual(['pronto', 'medio', 'tarde']);
    expect(rows.every((row) => row.state === 'scheduled')).toBe(true);
  });

  it('taskPanelRows_desactivada_estaEnPausaYVaDespuesDeLasProgramadas', () => {
    const rows = taskPanelRows([task({ id: 'pausa', enabled: false, nextRunAtMs: null }), task({ id: 'viva', nextRunAtMs: 5000 })]);

    expect(rows.map((row) => [row.id, row.state])).toEqual([['viva', 'scheduled'], ['pausa', 'paused']]);
  });

  it('taskPanelRows_desactivadaConProximaGuardada_siguePausada', () => {
    const [row] = taskPanelRows([task({ enabled: false, nextRunAtMs: 1000 })]);

    expect(row?.state).toBe('paused');
  });

  it('taskPanelRows_sinHorario_esManualYVaAlFinal', () => {
    const rows = taskPanelRows([task({ id: 'manual', schedule: null, nextRunAtMs: null }), task({ id: 'pausa', enabled: false }), task({ id: 'viva' })]);

    expect(rows.map((row) => [row.id, row.state])).toEqual([['viva', 'scheduled'], ['pausa', 'paused'], ['manual', 'unscheduled']]);
  });

  it('taskPanelRows_activaSinProximaEjecucion_estaTerminada', () => {
    const [row] = taskPanelRows([task({ nextRunAtMs: null })]);

    expect(row?.state).toBe('ended');
  });

  it('taskPanelRows_mismoEstado_desempataPorNombre', () => {
    const rows = taskPanelRows([task({ id: 'b', name: 'Beta', nextRunAtMs: 1000 }), task({ id: 'a', name: 'Alfa', nextRunAtMs: 1000 })]);

    expect(rows.map((row) => row.id)).toEqual(['a', 'b']);
  });

  it('taskPanelRows_registroAntiguoSinNombre_usaLaPrimeraLineaDelObjetivo', () => {
    const [row] = taskPanelRows([task({ name: '', goal: '  Revisar facturas\nsegunda línea' })]);

    expect(row?.name).toBe('Revisar facturas');
  });

  it('taskPanelRows_noMutaLaEntrada', () => {
    const input = [task({ id: 'b', nextRunAtMs: 2000 }), task({ id: 'a', nextRunAtMs: 1000 })];

    taskPanelRows(input);

    expect(input.map((t) => t.id)).toEqual(['b', 'a']);
  });
});
