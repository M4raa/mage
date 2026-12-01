// Modelo PURO del panel «Tareas programadas» (lista compacta bajo Conversaciones): una fila por tarea, con su estado y el orden
// en que se enseñan. Sin React ni store.
import type { TaskRecord } from '@shared/tasks';
import { taskDisplayName } from './taskView';

// scheduled: tiene próxima ejecución · paused: la programación está desactivada · ended: programada y activa pero sin próxima
// (una sola vez ya ejecutada) · unscheduled: sin horario, se ejecuta a mano.
export type TaskPanelState = 'scheduled' | 'paused' | 'ended' | 'unscheduled';

export interface TaskPanelRow {
  readonly id: string;
  readonly name: string;
  readonly state: TaskPanelState;
  readonly nextRunAtMs: number | null;
}

const STATE_ORDER: Readonly<Record<TaskPanelState, number>> = { scheduled: 0, paused: 1, ended: 2, unscheduled: 3 };

function stateOf(task: TaskRecord): TaskPanelState {
  if (task.schedule === null) return 'unscheduled';
  if (!task.enabled) return 'paused';
  return task.nextRunAtMs === null ? 'ended' : 'scheduled';
}

function compareRows(a: TaskPanelRow, b: TaskPanelRow): number {
  const byState = STATE_ORDER[a.state] - STATE_ORDER[b.state];
  if (byState !== 0) return byState;
  const byNext = (a.nextRunAtMs ?? 0) - (b.nextRunAtMs ?? 0);
  return byNext !== 0 ? byNext : a.name.localeCompare(b.name);
}

// Las tareas listas para pintar: primero las programadas (la que toca antes, arriba), luego las en pausa, las terminadas y las manuales.
export function taskPanelRows(tasks: readonly TaskRecord[]): readonly TaskPanelRow[] {
  return tasks
    .map((task): TaskPanelRow => ({ id: task.id, name: taskDisplayName(task), state: stateOf(task), nextRunAtMs: task.schedule === null || !task.enabled ? null : task.nextRunAtMs }))
    .sort(compareRows);
}
