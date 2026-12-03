import { Icon } from '../components/Icon';
import { useT } from '../../i18n/uiLanguage';
import type { DictationView } from './useDictation';

export interface DictationPreviewProps {
  readonly view: DictationView;
  readonly onCancel: () => void;
}

// Tira sobre el editor con lo que se va dictando: el texto ya confirmado y, atenuado, el parcial que aún puede cambiar.
// No se inserta nada en el prompt hasta terminar. Sin texto todavía, dice en qué punto está el dictado.
export function DictationPreview({ view, onCancel }: DictationPreviewProps): React.JSX.Element | null {
  const t = useT();
  if (view.state === 'idle') return null;
  const empty = view.text.length === 0 && view.interim.length === 0;
  const status = { starting: t('prompt.dictate.starting'), listening: t('prompt.dictate.listening'), stopping: t('prompt.dictate.stopping') }[view.state];
  return (
    <div
      role="status"
      aria-label={t('prompt.dictate.previewLabel')}
      data-dictation-preview="true"
      data-dictation-state={view.state}
      className="mb-[6px] flex items-center gap-[8px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-panel px-[10px] py-[5px] text-[11px] text-mg-body2"
    >
      <span className="min-w-0 flex-1 break-words">
        {empty && <span className="text-mg-muted">{status}</span>}
        {view.text.length > 0 && <span data-dictation-text="true">{view.text}</span>}
        {view.text.length > 0 && view.interim.length > 0 && ' '}
        {view.interim.length > 0 && (
          <span data-dictation-interim="true" className="text-mg-muted">
            {view.interim}
          </span>
        )}
      </span>
      <button type="button" onClick={onCancel} data-dictation-cancel="true" aria-label={t('prompt.dictate.cancel')} className="shrink-0 opacity-70 hover:opacity-100">
        <Icon name="close" size={11} label={t('prompt.dictate.cancel')} />
      </button>
    </div>
  );
}
