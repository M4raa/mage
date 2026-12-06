import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { SettingsField, SwitchField } from './SettingsKit';

// El MCP de Mage en una línea: su interruptor y, en el tooltip del icono, qué hace.
export function McpMageGroup(): React.JSX.Element {
  const t = useT();
  const enabled = useWorkbenchStore((s) => s.settings.mageMcpEnabled);
  const setEnabled = useWorkbenchStore((s) => s.setMageMcpEnabled);
  return (
    <SettingsField labelKey="settings.mcpServer.mageLabel" info={t('settings.mcpServer.info')} setting="mage-mcp-enabled">
      <SwitchField checked={enabled} onChange={setEnabled} ariaLabel={t('settings.mcpServer.enabledLabel')} />
    </SettingsField>
  );
}
