import { useMcpStore } from '../../mcpStore';
import { authMessagesOf, mcpAuthKey } from '../../mcpView';
import { useWorkbenchStore } from '../../workbenchStore';
import { Icon } from '../Icon';
import { t, useT } from '../../../i18n/uiLanguage';
import { MCP_BUTTON_CLASS as BUTTON_CLASS } from './mcpStyles';

// El alias de una cuenta por su configDir (o el propio configDir si ya no existe).
export function useAliasOf(): (accountDir: string) => string {
  const accounts = useWorkbenchStore((s) => s.accounts);
  return (accountDir) => accounts.find((account) => account.id === accountDir)?.alias ?? accountDir;
}

// «Autenticar» (punto 18): OAuth del PROPIO servidor MCP (no el login de Claude) con el CLI de esa
// cuenta, que guarda el token en su config dir. Un boton por cuenta que lo pide: el token es por cuenta,
// asi que no hay una eleccion que adivinar. Uno a la vez: mientras uno espera al navegador, los demas
// se deshabilitan. Tambien lo usa el Inspector › MCP y la pestaña Conectores.
export function McpAuthActions({
  serverName,
  accountDirs,
  label,
}: {
  readonly serverName: string;
  readonly accountDirs: readonly string[];
  readonly label?: string;
}): React.JSX.Element | null {
  const authenticating = useMcpStore((s) => s.authenticating);
  const messages = useMcpStore((s) => s.authMessages);
  const authenticate = useMcpStore((s) => s.authenticate);
  const aliasOf = useAliasOf();
  const t = useT();
  const buttonLabel = label ?? t('mcp.auth.button');
  const results = authMessagesOf(messages, serverName);
  if (accountDirs.length === 0 && results.length === 0) return null;
  return (
    <div data-mcp-auth="true" className="mt-[4px] flex flex-col items-start gap-[3px]">
      {accountDirs.map((accountDir) => {
        const alias = aliasOf(accountDir);
        const running = authenticating === mcpAuthKey(accountDir, serverName);
        return (
          <button
            key={accountDir}
            type="button"
            onClick={() => void authenticate(accountDir, serverName)}
            disabled={authenticating !== null}
            aria-label={t('mcp.auth.buttonAria', { server: serverName, account: alias })}
            data-tip={t('mcp.auth.tip')}
            className={BUTTON_CLASS}
          >
            <Icon name="external" />
            {running ? t('mcp.auth.running') : buttonText(buttonLabel, alias, accountDirs.length)}
          </button>
        );
      })}
      {results.map(([key, message]) => (
        <span key={key} role={message.ok ? 'status' : 'alert'} data-mcp-auth-message="true" className={`max-w-[260px] text-[10px] ${message.ok ? 'text-mg-sec' : 'text-mg-danger'}`}>
          {message.text}
        </span>
      ))}
    </div>
  );
}

function buttonText(label: string, alias: string, accounts: number): string {
  return accounts > 1 ? t('mcp.auth.buttonForAccount', { label, account: alias }) : label;
}
