import { useState } from 'react';
import { AGY_DEFAULT_LINKED_PATHS, validateAgyLinkPath } from '@shared/agyRules';
import { renderLocalized } from '@shared/i18n/localizedText';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import { useT } from '../../../i18n/uiLanguage';
import { BUTTON_CLASS, FormField } from './SettingsKit';

const CHIP_CLASS = 'inline-flex items-center gap-[5px] rounded-full border px-[10px] py-[3px] text-[11.5px]';

// Carpetas de tu casa que agy ve desde su perfil de Mage. agy corre con un perfil propio para que las reglas de Mage no
// toquen tu configuración; lo que vive en tu casa y agy necesita (su config con MCP y skills, las claves SSH, las de tus
// herramientas) se le enlaza. Solo carpetas. Las fijas llevan candado: Mage las enlaza siempre; las tuyas se quitan.
export function AgyProfileLinks(): React.JSX.Element {
  const extra = useWorkbenchStore((s) => s.settings.agyLinkedPaths);
  const setPaths = useWorkbenchStore((s) => s.setAgyLinkedPaths);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const t = useT();

  const add = (): void => {
    const checked = validateAgyLinkPath(draft);
    if (!checked.ok) {
      setError(renderLocalized(t, checked.message));
      return;
    }
    if (![...AGY_DEFAULT_LINKED_PATHS, ...extra].includes(checked.path)) setPaths([...extra, checked.path]);
    setDraft('');
    setError(null);
  };

  return (
    <div data-agy-profile-links="true">
      <FormField labelKey="settings.agyLinks.title" hint={t('settings.agyLinks.hint')}>
        <ul className="flex flex-wrap gap-[6px]">
          {AGY_DEFAULT_LINKED_PATHS.map((path) => (
            <li key={path} className={`${CHIP_CLASS} border-dashed border-mg-border-ctrl text-mg-ter`}>
              <Icon name="lock" />
              <code>~/{path}</code>
            </li>
          ))}
          {extra.map((path) => (
            <li key={path} className={`${CHIP_CLASS} border-mg-border-ctrl bg-mg-window text-mg-body`}>
              <code>~/{path}</code>
              <button type="button" onClick={() => setPaths(extra.filter((entry) => entry !== path))} aria-label={t('settings.agyLinks.unlinkAria', { path })} className="text-mg-muted hover:text-mg-danger">
                <Icon name="trash" size={10} />
              </button>
            </li>
          ))}
        </ul>
        <div className="flex items-center gap-[6px]">
          <input
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return;
              e.preventDefault();
              add();
            }}
            aria-label={t('settings.agyLinks.inputAria')}
            placeholder=".aws"
            className="w-[180px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-window px-[8px] py-[5px] font-mono text-[11.5px] text-mg-text outline-none placeholder:text-mg-muted"
          />
          <button type="button" onClick={add} className={BUTTON_CLASS}>
            {t('settings.agyLinks.link')}
          </button>
          {error !== null && (
            <span role="alert" className="text-[11px] text-mg-danger">
              {error}
            </span>
          )}
        </div>
      </FormField>
    </div>
  );
}
