import type { CloseBehavior } from '@shared/settings';
import { useT } from '../../../i18n/uiLanguage';
import { useWidgetPrefs } from '../../../widget/useWidgetPrefs';
import { usePanelLayoutStore } from '../../panelLayoutStore';
import { useWorkbenchStore } from '../../workbenchStore';
import {
  BUTTON_CLASS,
  SegmentedField,
  SettingsField,
  SettingsGroup,
  SettingsPage,
  SwitchField,
  toSegmentedOptions,
  type OptionDef,
} from './SettingsKit';

const CLOSE_BEHAVIOR_OPTIONS = [
  { value: 'ask', label: 'settings.storage.closeBehavior.ask', hint: 'settings.storage.closeBehavior.askHint' },
  { value: 'background', label: 'settings.storage.closeBehavior.background', hint: 'settings.storage.closeBehavior.backgroundHint' },
  { value: 'quit', label: 'settings.storage.closeBehavior.quit', hint: 'settings.storage.closeBehavior.quitHint' },
] as const satisfies readonly OptionDef<CloseBehavior>[];

// Qué hace Mage con su ventana y el widget flotante. Todo se aplica al momento: no hay Guardar.
export function WindowSection(): React.JSX.Element {
  return (
    <SettingsPage>
      <WindowGroup />
      <WidgetGroup />
    </SettingsPage>
  );
}

// Qué hace la X de la ventana (es el sitio para deshacer el «Recordar mi decisión» del diálogo de cierre) y devolver
// los paneles a su disposición de fábrica. En macOS la X no sale de Mage: allí el botón rojo siempre oculta y Cmd+Q sale.
function WindowGroup(): React.JSX.Element {
  const t = useT();
  const behavior = useWorkbenchStore((s) => s.settings.closeBehavior);
  const setBehavior = useWorkbenchStore((s) => s.setCloseBehavior);
  const resetPanelLayout = usePanelLayoutStore((s) => s.resetLayout);
  return (
    <SettingsGroup title={t('settings.window.group.window')}>
      <SettingsField labelKey="settings.storage.closeBehavior.label" setting="close-behavior">
        <SegmentedField
          value={behavior}
          options={toSegmentedOptions(CLOSE_BEHAVIOR_OPTIONS, t)}
          onChange={setBehavior}
          ariaLabel={t('settings.storage.closeBehavior.label')}
        />
      </SettingsField>
      <SettingsField labelKey="settings.appearance.panelLayoutLabel" hint={t('settings.appearance.panelLayoutHint')}>
        <button type="button" onClick={resetPanelLayout} className={BUTTON_CLASS}>
          {t('settings.appearance.panelLayoutReset')}
        </button>
      </SettingsField>
    </SettingsGroup>
  );
}

// Widget flotante: un interruptor que abre o cierra la ventana siempre visible y persiste la preferencia (se reabre
// al arrancar si queda activo), más «No molestar», que no tiene sentido con el widget apagado.
function WidgetGroup(): React.JSX.Element {
  const t = useT();
  const enabled = useWorkbenchStore((s) => s.settings.widgetEnabled);
  const setEnabled = useWorkbenchStore((s) => s.setWidgetEnabled);
  const { prefs, update } = useWidgetPrefs(window.mage);
  return (
    <SettingsGroup title={t('settings.window.group.widget')}>
      <SettingsField labelKey="settings.widget.toggle" hint={t('settings.widget.descriptionCompanion')}>
        <SwitchField checked={enabled} onChange={setEnabled} ariaLabel={t('settings.widget.toggle')} />
      </SettingsField>
      <SettingsField labelKey="settings.widget.doNotDisturb" hint={t('settings.widget.doNotDisturbHint')} disabled={!enabled}>
        <SwitchField
          checked={prefs?.doNotDisturb ?? false}
          onChange={(doNotDisturb) => update({ doNotDisturb })}
          ariaLabel={t('settings.widget.doNotDisturb')}
          disabled={prefs === null || !enabled}
          data={{ 'data-widget-settings-dnd': true }}
        />
      </SettingsField>
    </SettingsGroup>
  );
}
