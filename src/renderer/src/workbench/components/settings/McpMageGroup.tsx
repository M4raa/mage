import { DELEGATION_DEPTH_MAX, DELEGATION_DEPTH_MIN } from '@shared/settings';
import { useT } from '../../../i18n/uiLanguage';
import { useWorkbenchStore } from '../../workbenchStore';
import { useMcpRegistration } from './useMcpRegistration';
import { BUTTON_CLASS, Note, NumberField, SettingsField, SettingsGroup, SwitchField } from './SettingsKit';

// El servidor MCP de Mage, arriba de «MCP y conectores»: el interruptor que decide si las conversaciones lo cargan, hasta
// dónde pueden delegar y en qué cuentas está registrado para usarlo desde una terminal.

const DEPTH_LIMITS = { min: DELEGATION_DEPTH_MIN, max: DELEGATION_DEPTH_MAX } as const;
const PROVIDER_LABEL = { claude: 'Claude', codex: 'Codex' } as const;

export function McpMageGroup(): React.JSX.Element {
  const t = useT();
  const enabled = useWorkbenchStore((s) => s.settings.mageMcpEnabled);
  const setEnabled = useWorkbenchStore((s) => s.setMageMcpEnabled);
  const depth = useWorkbenchStore((s) => s.settings.delegation.maxDepth);
  const setDelegationDepth = useWorkbenchStore((s) => s.setDelegationDepth);
  return (
    <SettingsGroup title={t('settings.sections.mcpServer.title')} setting="mage-mcp-enabled" footer={<Note kind="info">{t('mcp.mage.terminalHelp')}</Note>}>
      <SettingsField labelKey="settings.mcpServer.delegateLabel" hint={t('settings.mcpServer.enabledHelp')}>
        <SwitchField checked={enabled} onChange={setEnabled} ariaLabel={t('settings.mcpServer.enabledLabel')} />
      </SettingsField>
      <SettingsField labelKey="settings.mcpServer.depthLabel" hint={t('settings.mcpServer.depthHelp')} disabled={!enabled}>
        <NumberField value={depth} limits={DEPTH_LIMITS} unit={t('settings.mcpServer.depthUnit')} onCommit={setDelegationDepth} ariaLabel={t('settings.mcpServer.depthLabel')} disabled={!enabled} />
      </SettingsField>
      <RegistrationField />
    </SettingsGroup>
  );
}

// Dónde está registrado el MCP de Mage para el CLI en una terminal (no depende del interruptor de arriba: las
// conversaciones de Mage ya lo tienen con él). Registrar y quitar actúan sobre todas las cuentas.
function RegistrationField(): React.JSX.Element {
  const t = useT();
  const { result, busy, unavailable, register, unregister } = useMcpRegistration();
  const accountNames = new Map((result?.entries ?? []).map((entry) => [entry.accountId, entry.accountName]));
  return (
    <SettingsField labelKey="settings.mcpServer.registeredIn">
      <ul role="status" className="flex flex-col items-end gap-[2px] text-[11.5px] text-mg-body2">
        {unavailable && <li>{t('settings.mcpServer.statusUnavailable')}</li>}
        {result?.entries.map((entry) => (
          <li key={entry.accountId}>
            {entry.accountName} ({PROVIDER_LABEL[entry.provider]}): {t(entry.registered ? 'settings.mcpServer.registered' : 'settings.mcpServer.notRegistered')}
          </li>
        ))}
        {result?.failures.map((failure) => (
          <li key={failure.accountId} className="text-mg-danger">
            {t('settings.mcpServer.failed', { account: accountNames.get(failure.accountId) ?? failure.accountId, detail: failure.message })}
          </li>
        ))}
      </ul>
      <div className="mt-[8px] flex gap-[8px]">
        <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={register}>
          {t('settings.mcpServer.registerAll')}
        </button>
        <button type="button" className={BUTTON_CLASS} disabled={busy} onClick={unregister}>
          {t('settings.mcpServer.unregisterAll')}
        </button>
      </div>
    </SettingsField>
  );
}
