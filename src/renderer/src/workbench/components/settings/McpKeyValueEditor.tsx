import type { McpKeyValueDraft } from '@shared/mcp';
import { useT } from '../../../i18n/uiLanguage';
import { Icon } from '../Icon';
import { BUTTON_CLASS, TextField } from './SettingsKit';

// Una fila por clave (variable de entorno o cabecera). Un valor guardado (`value: null`) nunca llega al renderer: se ve
// como «••••» con «Cambiar», que abre el campo para escribir uno nuevo. Si no se toca, o se deja vacío, main conserva
// el guardado: para quitarlo se quita la variable.
interface Props {
  readonly title: string;
  readonly entries: readonly McpKeyValueDraft[];
  readonly onChange: (entries: readonly McpKeyValueDraft[]) => void;
}

const STORED_MASK = '••••';

export function McpKeyValueEditor({ title, entries, onChange }: Props): React.JSX.Element {
  const t = useT();
  const update = (index: number, change: Partial<McpKeyValueDraft>): void => onChange(entries.map((entry, i) => (i === index ? { ...entry, ...change } : entry)));
  return (
    <div className="flex flex-col gap-[6px]" data-mcp-kv={title}>
      {entries.map((entry, index) => (
        <div key={index} className="flex items-center gap-[6px]">
          <div className="w-[38%] flex-none">
            <TextField value={entry.key} onChange={(key) => update(index, { key })} placeholder={t('mcp.serverDialog.keyPlaceholder')} ariaLabel={t('mcp.serverDialog.keyAria', { index: index + 1, title })} mono />
          </div>
          <div className="flex min-w-0 flex-1 items-center gap-[6px]">
            {entry.value === null ? (
              <>
                <span data-mcp-stored-value="true" aria-label={t('mcp.serverDialog.storedAria', { index: index + 1, title })} className="min-w-0 flex-1 font-mono text-ui-base text-mg-muted">
                  {STORED_MASK}
                </span>
                <button type="button" onClick={() => update(index, { value: '' })} aria-label={t('mcp.serverDialog.changeAria', { index: index + 1, title })} className={BUTTON_CLASS}>
                  {t('mcp.serverDialog.change')}
                </button>
              </>
            ) : (
              <TextField value={entry.value} onChange={(value) => update(index, { value })} placeholder={t('mcp.serverDialog.valuePlaceholder')} ariaLabel={t('mcp.serverDialog.valueAria', { index: index + 1, title })} secret mono />
            )}
          </div>
          <button type="button" onClick={() => onChange(entries.filter((_, i) => i !== index))} aria-label={t('mcp.serverDialog.removeKeyAria', { index: index + 1, title })} className="rounded-[5px] p-[4px] text-mg-muted hover:bg-mg-hover">
            <Icon name="close" />
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...entries, { key: '', value: '' }])} className={`${BUTTON_CLASS} flex w-fit items-center gap-[5px]`}>
        <Icon name="plus" />
        {t('mcp.common.add')}
      </button>
    </div>
  );
}
