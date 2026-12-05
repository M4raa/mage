import { useEffect, useState } from 'react';
import { renderLocalized } from '@shared/i18n/localizedText';
import { useMcpStore } from '../../mcpStore';
import { BUTTON_CLASS, Note, PRIMARY_BUTTON_CLASS } from './SettingsKit';
import { useT } from '../../../i18n/uiLanguage';
import { describeError } from '../../describeError';

// Las conversaciones de agy reciben los MCP por sesión. Lo que una versión anterior copió al mcp_config.json real de
// agy («Sincronizar con agy») se ofrece quitar una vez; el fichero solo se toca si el usuario lo pide.
export function McpAgyCleanupNotice(): React.JSX.Element | null {
  const cleanup = useMcpStore((s) => s.agyCleanup);
  const loadAgyCleanup = useMcpStore((s) => s.loadAgyCleanup);
  const answerAgyCleanup = useMcpStore((s) => s.answerAgyCleanup);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const t = useT();
  useEffect(() => void loadAgyCleanup().catch((err: unknown) => setError(describe(err))), [loadAgyCleanup]);
  if (cleanup === null && error === null) return null;
  const answer = (remove: boolean): void => {
    setBusy(true);
    setError(null);
    answerAgyCleanup(remove)
      .then((result) => (result.status === 'stale' ? setError(renderLocalized(t, result.message)) : undefined))
      .catch((err: unknown) => setError(describe(err)))
      .finally(() => setBusy(false));
  };
  const actions = cleanup === null ? undefined : (
    <>
      <button type="button" disabled={busy} onClick={() => answer(false)} className={BUTTON_CLASS}>
        {t('mcp.agyCleanup.keep')}
      </button>
      <button type="button" disabled={busy} onClick={() => answer(true)} className={PRIMARY_BUTTON_CLASS}>
        {t('mcp.agyCleanup.remove')}
      </button>
    </>
  );
  return (
    <div data-mcp-agy-cleanup="true">
      <Note kind={error === null ? 'info' : 'warn'} actions={actions}>
        {cleanup !== null && t('mcp.agyCleanup.text', { names: cleanup.names.map((name) => `«${name}»`).join(', ') })}
        {cleanup !== null && <code className="mt-[4px] block text-ui-xs text-mg-sec">{cleanup.path}</code>}
        {error !== null && (
          <span role="alert" className="mt-[4px] block text-mg-danger">
            {error}
          </span>
        )}
      </Note>
    </div>
  );
}

function describe(err: unknown): string {
  return err instanceof Error ? describeError(err) : String(err);
}
