import { Icon } from '../components/Icon';
import { useT } from '../../i18n/uiLanguage';
import type { DictationState } from './useDictation';

export interface MicButtonProps {
  readonly state: DictationState;
  // Atajo efectivo para el tooltip (null si el usuario dejó la acción sin atajo).
  readonly keys: string | null;
  readonly disabled: boolean;
  readonly onToggle: () => void;
}

const BASE_CLASS = 'flex h-[28px] w-[28px] shrink-0 cursor-pointer items-center justify-center self-end rounded-mg-ctl border transition-colors duration-90 ease-out disabled:cursor-default disabled:opacity-60';
const IDLE_CLASS = 'border-transparent text-mg-sec hover:bg-mg-hover hover:text-mg-body';
const ACTIVE_CLASS = 'border-mg-danger-border bg-mg-danger-bg text-mg-danger';

// Botón del micrófono: pulsar empieza a dictar y volver a pulsar termina. Mientras se abre o se cierra no hace nada
// (el controlador ignora el clic), pero sigue enfocable para que Escape llegue sin perder el foco.
export function MicButton({ state, keys, disabled, onToggle }: MicButtonProps): React.JSX.Element {
  const t = useT();
  const listening = state === 'listening';
  const label = listening ? t('prompt.dictate.stop') : t('prompt.dictate.start');
  const tip = keys === null ? label : listening ? t('prompt.dictate.tipStop', { keys }) : t('prompt.dictate.tipStart', { keys });
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled && state === 'idle'}
      aria-label={label}
      aria-pressed={listening}
      data-tip={tip}
      data-dictation-button="true"
      data-dictation-state={state}
      className={`${BASE_CLASS} ${state === 'idle' ? IDLE_CLASS : ACTIVE_CLASS}`}
    >
      <Icon name="mic" size={15} />
    </button>
  );
}
