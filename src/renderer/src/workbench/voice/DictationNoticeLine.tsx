import { Icon } from '../components/Icon';
import { useT } from '../../i18n/uiLanguage';
import { renderLocalized } from '@shared/i18n/localizedText';
import type { DictationNotice } from './useDictation';

export interface DictationNoticeLineProps {
  readonly notice: DictationNotice;
  readonly onDismiss: () => void;
}

const ERROR_CLASS = 'mb-[6px] flex items-center gap-[8px] text-[10.5px] text-mg-danger';
const WARNING_CLASS = 'mb-[6px] flex items-center gap-[8px] rounded-mg-ctl border border-mg-warn-border bg-mg-warn-bg px-[10px] py-[5px] text-[11px] text-mg-warn-text';

// El aviso del dictado junto al prompt: un error (`alert`, como la línea de errores del prompt) o un aviso no fatal
// (`status`, como el aviso de adjuntos), por ejemplo «la transcripción puede estar incompleta», con el texto ya insertado.
export function DictationNoticeLine({ notice, onDismiss }: DictationNoticeLineProps): React.JSX.Element {
  const t = useT();
  const isError = notice.severity === 'error';
  return (
    <div role={isError ? 'alert' : 'status'} data-dictation-notice={notice.severity} className={isError ? ERROR_CLASS : WARNING_CLASS}>
      <span className="min-w-0 flex-1">{renderLocalized(t, notice.message)}</span>
      <button type="button" onClick={onDismiss} aria-label={t('prompt.error.close')} className="shrink-0 opacity-70 hover:opacity-100">
        <Icon name="close" size={11} label={t('prompt.error.close')} />
      </button>
    </div>
  );
}
