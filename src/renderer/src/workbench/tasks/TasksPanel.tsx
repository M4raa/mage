import { useMemo } from 'react';
import { formatDateTime } from '@shared/i18n/format';
import { activeFormatLocale } from '../../i18n/format';
import { useT } from '../../i18n/uiLanguage';
import { Icon } from '../components/Icon';
import { Hint } from '../components/TranscriptHint';
import { useWorkbenchStore } from '../workbenchStore';
import { useTaskStore } from './taskStore';
import { taskPanelRows, type TaskPanelRow } from './tasksPanelModel';

// Panel «Tareas programadas»: lista compacta de las tareas (nombre, próxima ejecución o «en pausa» y un punto de estado) bajo
// Conversaciones. Pulsar una tarea abre su detalle en la pantalla completa; «Ver todas» y «Nueva tarea» abren esa pantalla.
export function TasksPanel(): React.JSX.Element {
  const t = useT();
  const tasks = useTaskStore((s) => s.tasks);
  const rows = useMemo(() => taskPanelRows(tasks), [tasks]);
  const open = useWorkbenchStore((s) => s.openScheduledTasks);
  const action = 'flex items-center gap-[4px] rounded-mg-ctl border border-mg-border-ctrl px-[8px] py-[2px] text-ui-sm text-mg-body2 hover:bg-mg-hover';
  return (
    <div data-tasks-panel="true" className="flex min-h-0 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-[8px] border-b border-mg-border-subtle px-[10px] py-[6px]">
        <button data-tasks-panel-new="true" onClick={() => open({ kind: 'new' })} className={action}>
          <Icon name="plus" size={11} />
          {t('scheduledTasks.new')}
        </button>
        <button data-tasks-panel-open-all="true" onClick={() => open()} className={action}>{t('tasksPanel.viewAll')}</button>
      </div>
      {rows.length === 0 ? (
        <Hint text={t('tasksPanel.empty')} />
      ) : (
        <ul className="flex max-h-[240px] min-h-0 flex-col gap-px overflow-y-auto p-[4px_6px]">
          {rows.map((row) => <TaskRow key={row.id} row={row} onOpen={() => open({ kind: 'task', taskId: row.id })} />)}
        </ul>
      )}
    </div>
  );
}

function statusText(row: TaskPanelRow, translate: ReturnType<typeof useT>): string {
  if (row.state === 'paused') return translate('tasksPanel.paused');
  if (row.state === 'ended') return translate('tasksPanel.ended');
  if (row.state === 'unscheduled' || row.nextRunAtMs === null) return translate('scheduledTasks.unscheduled');
  return translate('scheduledTasks.nextRun', { when: formatDateTime(row.nextRunAtMs, activeFormatLocale()) });
}

function TaskRow({ row, onOpen }: { readonly row: TaskPanelRow; readonly onOpen: () => void }): React.JSX.Element {
  const t = useT();
  const dot = row.state === 'scheduled' ? 'bg-mg-activity' : 'bg-mg-muted';
  const status = statusText(row, t);
  return (
    <li>
      <button
        data-tasks-panel-row={row.id}
        data-task-state={row.state}
        aria-label={t('tasksPanel.open', { name: row.name })}
        onClick={onOpen}
        title={`${row.name} · ${status}`}
        className="flex h-[28px] w-full items-center gap-[9px] rounded-mg-ctl px-[8px] text-left hover:bg-mg-hover"
      >
        <span aria-hidden="true" className={`h-[7px] w-[7px] shrink-0 rounded-full ${dot}`} />
        <span className="min-w-0 flex-1 truncate text-ui-lg text-mg-body">{row.name}</span>
        <span className="max-w-[50%] shrink-0 truncate text-ui-sm text-mg-ter">{status}</span>
      </button>
    </li>
  );
}
