import { useEffect } from 'react';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { useWorkbenchStore } from '../workbenchStore';
import { cliNoticeModel, useClaudeCliStore } from '../claudeCliNotice';
import { reportActionError } from '../notificationStore';
import { CopyButton } from './CopyButton';
import { Icon } from './Icon';

// Claude Code ausente o roto, encima del prompt de una pestaña de Claude: el comando oficial de su SO para copiarlo
// y «Volver a comprobar». Mage no ejecuta el instalador; el usuario lo lanza en su terminal.
export function ClaudeCliNotice(): React.JSX.Element | null {
  const tabId = usePaneTabId();
  const isClaude = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === tabId)?.provider === 'claude');
  const status = useClaudeCliStore((s) => s.status);
  const load = useClaudeCliStore((s) => s.load);
  const t = useT();

  useEffect(() => {
    if (isClaude) load().catch((err: unknown) => reportActionError(t('chat.claudeCli.checkFailed'), err, 'chat'));
  }, [isClaude, load, t]);

  const model = isClaude ? cliNoticeModel(status, navigator.platform, t) : null;
  if (model === null || status === null) return null;
  return (
    <div
      role="alert"
      data-claude-cli-notice={status.state}
      className="mx-[10px] mb-[6px] flex flex-col gap-[6px] rounded-mg-card border border-mg-warn-border bg-mg-warn-bg p-[8px_11px] text-ui-lg text-mg-body"
    >
      <strong className="flex items-center gap-[6px] font-semibold">
        <Icon name="warning" size={12} /> {model.title}
      </strong>
      <span className="text-mg-body2">{model.text}</span>
      <div className="flex flex-wrap items-center gap-[8px]">
        <code data-claude-cli-command="" className="min-w-0 flex-1 select-all break-all rounded-mg-ctl bg-mg-window px-[8px] py-[4px] font-mono text-ui-md">
          {model.command}
        </code>
        <CopyButton text={model.command} label={t('chat.claudeCli.copyCommand')} />
        <ClaudeCliRecheckButton />
      </div>
    </div>
  );
}

// También en Ajustes › Cuentas. Un fallo se ve como notificación, no se traga.
export function ClaudeCliRecheckButton(): React.JSX.Element {
  const checking = useClaudeCliStore((s) => s.checking);
  const recheck = useClaudeCliStore((s) => s.recheck);
  const t = useT();
  return (
    <button
      type="button"
      data-claude-cli-recheck=""
      disabled={checking}
      onClick={() => void recheck().catch((err: unknown) => reportActionError(t('chat.claudeCli.checkFailed'), err, 'chat'))}
      className="rounded-mg-ctl border border-mg-border-emph px-[8px] py-[3px] text-mg-body transition-colors duration-90 ease-out hover:bg-mg-hover disabled:opacity-50"
    >
      {checking ? t('chat.claudeCli.checking') : t('chat.claudeCli.recheck')}
    </button>
  );
}
