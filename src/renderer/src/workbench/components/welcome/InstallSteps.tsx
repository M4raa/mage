import { useCallback, useEffect, useRef, useState } from 'react';
import { installTasksFor, type InstallOption, type InstallOptionId, type InstallOptionsInfo, type InstallTask, type InstallTaskResult } from '@shared/installOptions';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import { preparingRows, type PreparingRow } from '../../onboarding';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';
import { settingsRoute } from '../settings/settingsSections';
import { Icon } from '../Icon';
import { ActionBar, PRIMARY_BUTTON_CLASS, QUIET_BUTTON_CLASS, StepBody } from './welcomeLayout';

// «Opciones» y «Preparando»: lo que antes preguntaba el asistente NSIS. Las opciones las ofrece y aplica main
// (`InstallOptionsGet`/`InstallOptionsApply`); aquí solo se eligen y se enseña cómo va cada tarea.

type StepPosition = { readonly current: number; readonly total: number };

const OPTION_LABELS = {
  path: 'welcome.options.path.label',
  desktopShortcut: 'welcome.options.desktopShortcut.label',
  openAtLogin: 'welcome.options.openAtLogin.label',
} as const satisfies Readonly<Record<InstallOptionId, MessageKey>>;

// Con inicio con sesión, Windows arranca en la bandeja (`--hidden`); macOS abre la ventana.
type OptionHintKey = 'welcome.options.path.hint' | 'welcome.options.desktopShortcut.hint' | 'welcome.options.openAtLogin.hintTray' | 'welcome.options.openAtLogin.hint';

function optionHint(id: InstallOptionId, platform: string): OptionHintKey {
  if (id === 'path') return 'welcome.options.path.hint';
  if (id === 'desktopShortcut') return 'welcome.options.desktopShortcut.hint';
  return platform.startsWith('Win') ? 'welcome.options.openAtLogin.hintTray' : 'welcome.options.openAtLogin.hint';
}

const TASK_LABELS = {
  path: { on: 'welcome.preparing.task.pathOn', off: 'welcome.preparing.task.pathOff' },
  desktopShortcut: { on: 'welcome.options.desktopShortcut.label', off: 'welcome.preparing.task.desktopShortcutOff' },
  openAtLogin: { on: 'welcome.preparing.task.openAtLoginOn', off: 'welcome.preparing.task.openAtLoginOff' },
} as const satisfies Readonly<Record<InstallOptionId, { readonly on: MessageKey; readonly off: MessageKey }>>;

const MS_PER_SECOND = 1000;

const NO_TASKS: readonly InstallTask[] = [];

export interface InstallOptionsState {
  readonly info: InstallOptionsInfo | null; // null = aún sin contestar main
  readonly choices: readonly InstallOption[];
  readonly tasks: readonly InstallTask[];
  readonly results: readonly InstallTaskResult[];
  readonly toggle: (id: InstallOptionId) => void;
  readonly freezeTasks: () => void;
  readonly addResult: (result: InstallTaskResult) => void;
}

// Lo que se ofrece, lo elegido y lo hecho, para toda la bienvenida (los pasos se montan y desmontan).
export function useInstallOptions(enabled: boolean): InstallOptionsState {
  const [info, setInfo] = useState<InstallOptionsInfo | null>(null);
  const [choices, setChoices] = useState<readonly InstallOption[]>([]);
  const [tasks, setTasks] = useState<readonly InstallTask[] | null>(null);
  const [results, setResults] = useState<readonly InstallTaskResult[]>([]);
  useEffect(() => {
    if (!enabled) return;
    window.mage.getInstallOptions().then(
      (loaded) => {
        setInfo(loaded);
        setChoices(loaded.options);
      },
      (err: unknown) => {
        console.warn('No se pudieron leer las opciones de instalación:', describeError(err));
        setInfo({ folder: '', options: [] });
      },
    );
  }, [enabled]);
  const toggle = useCallback((id: InstallOptionId) => setChoices((prev) => prev.map((choice) => (choice.id === id ? { ...choice, checked: !choice.checked } : choice))), []);
  const freezeTasks = useCallback(() => setTasks((prev) => prev ?? installTasksFor(choices)), [choices]);
  const addResult = useCallback((result: InstallTaskResult) => setResults((prev) => [...prev, result]), []);
  return { info, choices, tasks: tasks ?? NO_TASKS, results, toggle, freezeTasks, addResult };
}

export interface OptionsStepProps {
  readonly position: StepPosition;
  readonly info: InstallOptionsInfo | null;
  readonly choices: readonly InstallOption[];
  readonly onToggle: (id: InstallOptionId) => void;
  readonly onBack: () => void;
  readonly onNext: () => void;
}

export function OptionsStep({ position, info, choices, onToggle, onBack, onNext }: OptionsStepProps): React.JSX.Element {
  const t = useT();
  return (
    <>
      <StepBody eyebrow={t('welcome.stepOf', position)} title={t('welcome.options.title')}>
        <div className="flex flex-col gap-[4px] rounded-mg-card border border-mg-border-subtle bg-mg-block p-[9px_12px]">
          <span className="text-ui-sm font-semibold text-mg-ter">{t('welcome.options.folder')}</span>
          <span data-welcome-folder="" className="break-all font-mono text-ui-md text-mg-body">
            {info?.folder ?? '…'}
          </span>
        </div>
        {info !== null && choices.length === 0 && (
          <p data-welcome-options-empty="" className="text-ui-lg leading-[1.5] text-mg-ter">
            {t('welcome.options.installedOnly')}
          </p>
        )}
        <div className="flex flex-col gap-[8px]">
          {choices.map((choice) => (
            <OptionRow key={choice.id} choice={choice} onToggle={() => onToggle(choice.id)} />
          ))}
        </div>
        <p className="mt-auto text-ui-md text-mg-ter">{t('welcome.options.reopen', { route: settingsRoute(t, 'about') })}</p>
      </StepBody>
      <ActionBar>
        <button type="button" onClick={onBack} className={QUIET_BUTTON_CLASS}>
          {t('welcome.back')}
        </button>
        <button type="button" data-welcome-action="next" aria-disabled={info === null} onClick={info === null ? undefined : onNext} className={`ml-auto ${PRIMARY_BUTTON_CLASS}`}>
          {t('welcome.next')}
        </button>
      </ActionBar>
    </>
  );
}

function OptionRow({ choice, onToggle }: { readonly choice: InstallOption; readonly onToggle: () => void }): React.JSX.Element {
  const t = useT();
  return (
    <label data-welcome-option={choice.id} className="flex cursor-pointer gap-[10px] rounded-mg-card border border-mg-border-subtle bg-mg-block p-[9px_12px]">
      <input type="checkbox" checked={choice.checked} onChange={onToggle} className="mt-[3px] size-[14px] flex-none accent-mg-primary" />
      <span className="flex flex-col">
        <span className="text-ui-lg font-semibold text-mg-text">{t(OPTION_LABELS[choice.id])}</span>
        <span className="text-ui-md text-mg-ter">{t(optionHint(choice.id, navigator.platform))}</span>
      </span>
    </label>
  );
}

export interface PreparingStepProps {
  readonly position: StepPosition;
  readonly tasks: readonly InstallTask[];
  readonly results: readonly InstallTaskResult[];
  readonly onResult: (result: InstallTaskResult) => void;
  readonly onNext: () => void;
}

export function PreparingStep({ position, tasks, results, onResult, onNext }: PreparingStepProps): React.JSX.Element {
  const t = useT();
  const view = preparingRows(tasks, results);
  useRunTasksOnce(tasks, results.length === 0, onResult);
  const percent = view.total === 0 ? 100 : Math.round((view.done / view.total) * 100);
  return (
    <>
      <StepBody eyebrow={t('welcome.stepOf', position)} title={t('welcome.preparing.title')}>
        {view.nothingToPrepare ? (
          <p data-welcome-nothing="" className="text-ui-lg text-mg-ter">
            {t('welcome.preparing.nothing')}
          </p>
        ) : (
          <>
            <div className="flex items-center gap-[10px]">
              <div role="progressbar" aria-valuemin={0} aria-valuemax={view.total} aria-valuenow={view.done} className="h-[6px] flex-1 overflow-hidden rounded-full bg-mg-hover">
                <div className="h-full bg-mg-primary transition-[width]" style={{ width: `${percent}%` }} />
              </div>
              <span data-welcome-progress="" className="font-mono text-ui-md text-mg-body2">
                {t('welcome.preparing.progress', { done: view.done, total: view.total })}
              </span>
            </div>
            <ul className="flex flex-col gap-[6px]">
              {view.rows.map((row) => (
                <TaskRow key={row.id} row={row} />
              ))}
            </ul>
          </>
        )}
      </StepBody>
      <ActionBar>
        <span className="text-ui-md text-mg-ter">{t('welcome.preparing.noRestart')}</span>
        <button type="button" data-welcome-action="next" aria-disabled={!view.finished} onClick={view.finished ? onNext : undefined} className={`ml-auto ${PRIMARY_BUTTON_CLASS}`}>
          {t('welcome.next')}
        </button>
      </ActionBar>
    </>
  );
}

// Una vez por bienvenida: al volver a este paso desde «Listo» se enseña lo ya hecho, no se repite.
function useRunTasksOnce(tasks: readonly InstallTask[], pending: boolean, onResult: (result: InstallTaskResult) => void): void {
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !pending) return;
    started.current = true;
    void runInstallTasks(tasks, onResult);
  }, [tasks, pending, onResult]);
}

// Una tarea por llamada, para que cada fila cambie en cuanto acaba la suya. Un rechazo de main es un fallo de esa fila.
async function runInstallTasks(tasks: readonly InstallTask[], onResult: (result: InstallTaskResult) => void): Promise<void> {
  for (const task of tasks) {
    const result = await window.mage.applyInstallOptions([task]).then(
      ([answer]) => answer ?? failedTask(task, `sin respuesta para ${task.id}`),
      (err: unknown) => failedTask(task, describeError(err)),
    );
    onResult(result);
  }
}

function failedTask(task: InstallTask, error: string): InstallTaskResult {
  return { ...task, ok: false, ms: 0, error };
}

function TaskRow({ row }: { readonly row: PreparingRow }): React.JSX.Element {
  const t = useT();
  const label = t(row.enable ? TASK_LABELS[row.id].on : TASK_LABELS[row.id].off);
  return (
    <li data-welcome-task={row.id} data-welcome-task-state={row.state} className="flex flex-col gap-[2px] rounded-mg-card border border-mg-border-subtle bg-mg-block p-[8px_12px]">
      <div className="flex items-center gap-[10px] text-ui-lg">
        <TaskMark state={row.state} />
        <span className={`flex-1 ${row.state === 'pending' ? 'text-mg-ter' : 'text-mg-text'}`}>{label}</span>
        {row.ms !== null && <span className="font-mono text-ui-md text-mg-ter">{t('welcome.preparing.seconds', { seconds: toSeconds(row.ms) })}</span>}
      </div>
      {row.error !== null && (
        <span role="alert" className="pl-[24px] text-ui-md text-mg-danger">
          {t('welcome.preparing.failed', { error: row.error })}
        </span>
      )}
    </li>
  );
}

function TaskMark({ state }: { readonly state: PreparingRow['state'] }): React.JSX.Element {
  if (state === 'ok') return <Icon name="check" size={13} className="flex-none text-mg-ok" />;
  if (state === 'failed') return <Icon name="warning" size={13} className="flex-none text-mg-danger" />;
  return <span aria-hidden="true" className={`size-[13px] flex-none rounded-full border border-mg-border-ctrl ${state === 'running' ? 'animate-pulse bg-mg-primary' : ''}`} />;
}

// Segundos con una cifra decimal, como en la maqueta («0,6 s»).
function toSeconds(ms: number): number {
  return Math.round((ms / MS_PER_SECOND) * 10) / 10;
}
