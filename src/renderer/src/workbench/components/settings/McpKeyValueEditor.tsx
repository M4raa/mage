import type { McpKeyValueDraft } from '@shared/mcp';
import { useT } from '../../../i18n/uiLanguage';
import { Icon } from '../Icon';
import { BUTTON_CLASS, TextField } from './SettingsKit';

// Una fila por clave (variable de entorno o cabecera). Un valor guardado sin revelar se ve vacío con «(guardado)»;
// escribir lo sustituye. Los valores solo llegan al renderer tras «Mostrar valores».
interface Props {
  readonly title: string;
  readonly entries: readonly McpKeyValueDraft[];
  readonly revealed: boolean;
  readonly onChange: (entries: readonly McpKeyValueDraft[]) => void;
}

export function McpKeyValueEditor({ title, entries, revealed, onChange }: Props): React.JSX.Element {
  const t = useT();
  const update = (index: number, change: Partial<McpKeyValueDraft>): void => onChange(entries.map((entry, i) => (i === index ? { ...entry, ...change } : entry)));
  return (
    <div className="flex flex-col gap-[6px]" data-mcp-kv={title}>
      {entries.map((entry, index) => (
        <div key={index} className="flex items-center gap-[6px]">
          <div className="w-[38%] flex-none">
            <TextField value={entry.key} onChange={(key) => update(index, { key })} placeholder={t('mcp.serverDialog.keyPlaceholder')} ariaLabel={t('mcp.serverDialog.keyAria', { index: index + 1, title })} mono />
          </div>
          <div className="min-w-0 flex-1">
            <TextField
              value={entry.value ?? ''}
              onChange={(value) => update(index, { value })}
              placeholder={entry.value === null ? t('mcp.common.maskedPlaceholder') : t('mcp.serverDialog.valuePlaceholder')}
              ariaLabel={t('mcp.serverDialog.valueAria', { index: index + 1, title })}
              secret={!revealed}
              mono
            />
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
