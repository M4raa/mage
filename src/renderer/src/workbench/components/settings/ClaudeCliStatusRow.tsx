import { useEffect } from 'react';
import { useT } from '../../../i18n/uiLanguage';
import { claudeCliRowText, useClaudeCliStore } from '../../claudeCliNotice';
import { reportActionError } from '../../notificationStore';
import { ClaudeCliRecheckButton } from '../ClaudeCliNotice';
import { SettingsField } from './SettingsKit';

// Qué Claude Code usa Mage: ruta, versión y origen, con «Volver a comprobar».
export function ClaudeCliStatusRow(): React.JSX.Element {
  const status = useClaudeCliStore((s) => s.status);
  const load = useClaudeCliStore((s) => s.load);
  const t = useT();

  useEffect(() => {
    load().catch((err: unknown) => reportActionError(t('chat.claudeCli.checkFailed'), err, 'settings'));
  }, [load, t]);

  return (
    <SettingsField
      label={t('settings.accounts.claudeCli.label')}
      hint={status === null ? t('chat.claudeCli.checking') : <span className="break-all font-mono">{claudeCliRowText(status, t)}</span>}
      data={{ 'data-claude-cli-row': status?.state ?? 'pending' }}
    >
      <ClaudeCliRecheckButton />
    </SettingsField>
  );
}
