import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import type { BackgroundTaskRow } from '../backgroundTasks';
import { formatElapsed } from '../thinkingStatus';
import { Icon } from './Icon';
import { useNow } from './AgentRunParts';

// Las tareas en segundo plano de la conversación (un Bash con `run_in_background`, un monitor…), una fila por tarea
// con su tiempo y su «Parar». Se despliega bajo el chip de tareas de encima del input.
export function BackgroundTasksList({ tabId, tasks }: { readonly tabId: string; readonly tasks: readonly BackgroundTaskRow[] }): React.JSX.Element {
  const t = useT();
  const now = useNow(true);
  return (
    <div data-tasks-list="true" role="group" aria-label={t('chat.tasks.ariaLabel')} className="mt-[6px] overflow-hidden rounded-mg-card border border-mg-border bg-mg-panel">
      {tasks.map((task, index) => (
        <TaskRow key={task.taskId} tabId={tabId} task={task} elapsedMs={now - task.sinceMs} first={index === 0} />
      ))}
    </div>
  );
}

function TaskRow({ tabId, task, elapsedMs, first }: { readonly tabId: string; readonly task: BackgroundTaskRow; readonly elapsedMs: number; readonly first: boolean }): React.JSX.Element {
  const t = useT();
  const stopTask = useWorkbenchStore((s) => s.stopSubagent);
  return (
    <div data-tasks-list-row={task.taskId} className={`flex h-[26px] items-center gap-[8px] pl-[10px] pr-[6px] text-ui-md ${first ? '' : 'border-t border-mg-border-subtle'}`}>
      <Icon name="toolBash" size={11} className="flex-none text-mg-sec" />
      <span className="min-w-0 flex-1 truncate text-mg-body2" title={task.description}>{task.description}</span>
      <span className="flex-none font-mono text-ui-xs text-mg-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
        {formatElapsed(elapsedMs)}
      </span>
      {/* `stop_task` es el mismo control del CLI que para un subagente: vale para cualquier `task_id`. */}
      <button
        onClick={() => stopTask(tabId, task.taskId)}
        data-tasks-stop="true"
        aria-label={t('chat.tasks.stopAria', { name: task.description })}
        data-tip={t('chat.tasks.stopTip')}
        className="flex h-[18px] w-[18px] flex-none items-center justify-center rounded-[4px] text-mg-muted hover:bg-mg-danger-bg hover:text-mg-danger"
      >
        <Icon name="stop" size={10} />
      </button>
    </div>
  );
}
