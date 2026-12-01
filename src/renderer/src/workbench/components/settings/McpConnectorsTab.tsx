import { useMemo } from 'react';
import type { CodexAccountMetadata, McpStatusByAccount } from '@shared/mcp';
import type { Translate } from '@shared/i18n/translator';
import { codexAppsErrorText, useCodexAppsStore } from '../../codexAppsStore';
import { useMcpStore } from '../../mcpStore';
import { buildClaudeConnectorGroups, CLAUDE_AI_CONNECTORS_URL, connectorColumns, describeCheckedAt, type McpConnectorGroup, type McpConnectorRow, type McpTone } from '../../mcpView';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import { McpAuthActions } from './McpAuthActions';
import { BUTTON_CLASS, Note, SettingsField, SettingsGroup, SwitchField } from './SettingsKit';
import { useT } from '../../../i18n/uiLanguage';

// Pestaña «Conectores»: lo que puede usar cada proveedor y cuenta, venga de donde venga. Un grupo por cuenta de Claude
// (sus conectores de claude.ai, plugins, extensiones y «Claude in Chrome»), las Apps de ChatGPT de las cuentas de Codex
// y una nota de agy, que no expone ninguno.

const TONE_DOT: Readonly<Record<McpTone, string>> = {
  ok: 'bg-mg-diff-add',
  attention: 'bg-mg-warn',
  error: 'bg-mg-danger',
  idle: 'bg-mg-muted',
};
const TONE_TEXT: Readonly<Record<McpTone, string>> = {
  ok: 'text-mg-diff-add',
  attention: 'text-mg-warn-text',
  error: 'text-mg-danger',
  idle: 'text-mg-ter',
};
const CHIP_LABELS = { custom: 'capabilities.connectors.chip.custom', included: 'capabilities.connectors.chip.included' } as const;

export function McpConnectorsTab({ statuses }: { readonly statuses: McpStatusByAccount }): React.JSX.Element {
  const accounts = useWorkbenchStore((s) => s.accounts);
  const claudeAiOff = useWorkbenchStore((s) => s.settings.claudeAiConnectorsOff);
  const cache = useMcpStore((s) => s.cache);
  const extensions = useMcpStore((s) => s.extensions?.extensions);
  const groups = useMemo(
    () => buildClaudeConnectorGroups({ accountIds: accounts.map((a) => a.id), statuses, cache, extensions: extensions ?? [], claudeAiOff }),
    [accounts, statuses, cache, extensions, claudeAiOff],
  );
  const t = useT();
  return (
    <div className="flex flex-col gap-[24px]" data-mcp-connectors="true">
      <div className="flex flex-col gap-[16px]">
        <div className="flex flex-wrap items-center gap-[8px]">
          <h3 className="flex-1 text-[12px] font-medium text-mg-ter">Claude</h3>
          <button type="button" onClick={() => void window.mage.openExternal(CLAUDE_AI_CONNECTORS_URL)} className={BUTTON_CLASS} data-tip={t('mcp.connectors.manageTip')}>
            <Icon name="external" className="mr-[5px] inline" />
            {t('mcp.connectors.manage')}
          </button>
          <ProbeButton />
        </div>
        {groups.length === 0 && <p className="text-[11.5px] text-mg-ter">{t('mcp.connectors.noClaudeAccounts')}</p>}
        {groups.map((group) => (
          <ClaudeAccountGroup key={group.accountId} group={group} />
        ))}
      </div>
      <CodexApps />
      <Note kind="info">{t('mcp.connectors.agyNone')}</Note>
    </div>
  );
}

function ProbeButton(): React.JSX.Element {
  const probing = useMcpStore((s) => s.probing);
  const probeStatus = useMcpStore((s) => s.probeStatus);
  const t = useT();
  return (
    <button type="button" onClick={() => void probeStatus()} disabled={probing} className={BUTTON_CLASS} data-tip={t('mcp.connectors.probeTip')}>
      <Icon name="refresh" className="mr-[5px] inline" />
      {probing ? t('mcp.probe.running') : t('mcp.probe.button')}
    </button>
  );
}

function ClaudeAccountGroup({ group }: { readonly group: McpConnectorGroup }): React.JSX.Element {
  const alias = useWorkbenchStore((s) => s.accounts.find((a) => a.id === group.accountId)?.alias ?? group.accountId);
  const setEnabled = useWorkbenchStore((s) => s.setClaudeAiConnectorsEnabled);
  const t = useT();
  const checkedAt = <span data-mcp-checked-at="true">{describeCheckedAt(group.checkedAt, new Date())}</span>;
  return (
    <div data-mcp-connector-group={group.accountId} role="group" aria-label={t('mcp.connectors.groupAria', { account: alias })}>
      <SettingsGroup title={t('mcp.connectors.accountTitle', { account: alias })} footer={checkedAt}>
        <SettingsField labelKey="mcp.connectors.claudeAiToggle" hint={t('mcp.connectors.claudeAiToggleTip')}>
          <SwitchField checked={group.claudeAiEnabled} onChange={(on) => setEnabled(group.accountId, on)} ariaLabel={t('mcp.connectors.claudeAiToggleAria', { account: alias })} />
        </SettingsField>
        {group.rows.map((row) => (
          <ConnectorField key={row.key} row={row} accountId={group.accountId} />
        ))}
      </SettingsGroup>
    </div>
  );
}

// Un conector: nombre, tipo (y su marca de Escritorio o la autorización individual) a la izquierda; a la derecha, su
// estado y, si pide autorizar, «Conectar». Conserva los atributos que mide verify:gui.
function ConnectorField({ row, accountId }: { readonly row: McpConnectorRow; readonly accountId: string }): React.JSX.Element {
  const t = useT();
  const { chip, individualAuth } = connectorColumns(row.kind);
  const parts = [row.typeLabel, chip === null ? null : t(CHIP_LABELS[chip]), individualAuth ? t('capabilities.connectors.auth.individual') : null];
  return (
    <SettingsField label={row.name} hint={parts.filter((part) => part !== null).join(' · ')} data={{ 'data-mcp-connector': row.name, 'data-mcp-connector-kind': row.kind, 'data-mcp-tone': row.tone }}>
      <div className="flex flex-col items-end gap-[3px] text-[11.5px]">
        <span className="flex items-center gap-[6px]">
          <span aria-hidden="true" className={`h-[8px] w-[8px] shrink-0 rounded-full ${TONE_DOT[row.tone]}`} />
          <span data-mcp-status="true" className={TONE_TEXT[row.tone]}>
            {row.statusLabel}
          </span>
        </span>
        {row.cliName !== null && <McpAuthActions serverName={row.cliName} accountDirs={row.needsAuth ? [accountId] : []} label={t('mcp.connectors.connect')} />}
      </div>
    </SettingsField>
  );
}

// Las Apps de ChatGPT de cada cuenta de suscripción de Codex: lo que devuelve su app-server al consultar. Una cuenta de
// clave de API no las tiene.
function CodexApps(): React.JSX.Element {
  const accounts = useWorkbenchStore((s) => s.accounts);
  const results = useCodexAppsStore((state) => state.results);
  const loading = useCodexAppsStore((state) => state.loading);
  const refresh = useCodexAppsStore((state) => state.refresh);
  const t = useT();
  const subscriptions = accounts.filter((account) => account.providerId === 'codex' && !account.apiBilled);
  const button = (
    <button type="button" className={BUTTON_CLASS} disabled={loading || subscriptions.length === 0} onClick={() => void refresh(subscriptions.map((account) => account.id))}>
      <Icon name="refresh" className="mr-[5px] inline" />
      {loading ? t('mcp.codexApps.loading') : t('mcp.codexApps.refresh')}
    </button>
  );
  return (
    <div data-mcp-codex-apps="true">
      <SettingsGroup title={`Codex · ${t('mcp.codexApps.title')}`} note={subscriptions.length === 0 ? t('mcp.codexApps.noSubscription') : undefined} footer={button}>
        {subscriptions.map((account) => (
          <div key={account.id} data-codex-app-account={account.id}>
            <CodexAccountApps alias={account.alias} result={results[account.id]} />
          </div>
        ))}
      </SettingsGroup>
    </div>
  );
}

function CodexAccountApps({ alias, result }: { readonly alias: string; readonly result: CodexAccountMetadata | undefined }): React.JSX.Element {
  const t = useT();
  const apps = result?.error === null && result.authenticated === true ? (result.apps ?? []) : [];
  return (
    <>
      <SettingsField label={alias} hint={<CodexAppsState result={result} />}>
        <span />
      </SettingsField>
      {apps.map((app) => (
        <SettingsField key={app.id} label={app.name} hint="ChatGPT">
          <span className={`text-[11.5px] ${app.accessible && app.enabled ? TONE_TEXT.ok : TONE_TEXT.idle}`}>{codexAppStatus(app, t)}</span>
        </SettingsField>
      ))}
    </>
  );
}

// La frase de una cuenta: sin consultar, el error (que se anuncia), sin sesión o sin Apps. Un error de la consulta NO se
// confunde con una lista vacía.
function CodexAppsState({ result }: { readonly result: CodexAccountMetadata | undefined }): React.JSX.Element {
  const t = useT();
  if (result === undefined) return <>{t('mcp.codexApps.notChecked')}</>;
  if (result.error !== null) return <span role="status">{codexAppsErrorText(result.error, t)}</span>;
  if (result.authenticated !== true) return <>{t('mcp.codexApps.signIn')}</>;
  if (result.apps?.length === 0) return <>{t('mcp.codexApps.empty')}</>;
  return <></>;
}

function codexAppStatus(app: { readonly accessible: boolean; readonly enabled: boolean }, t: Translate): string {
  if (!app.accessible) return t('mcp.codexApps.status.noAccess');
  return app.enabled ? t('mcp.codexApps.status.available') : t('mcp.codexApps.status.disabled');
}
