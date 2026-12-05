import { useEffect, useState } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { Markdown } from './Markdown';
import { Hint } from './TranscriptHint';
import type { InstructionsFile } from '@shared/ipc';
import { AGY_PROVIDER_ID } from '@shared/providers';
import { describeError } from '../describeError';

// El `CLAUDE.md` del usuario y el del proyecto (en el orden en que los carga el CLI, que decide main), que son las
// instrucciones que el CLI aplica a esta conversación. Es
// un panel y no una sección de Ajustes porque es por proyecto y por cuenta (cambia con la pestaña); una sección de
// Ajustes es global y modal. El `CLAUDE.md` lo lee el CLI, no Mage. En una pestaña de codex o agy son los que Mage
// le puentea como su `AGENTS.md` o `GEMINI.md`, y cada uno dice si se le pasa o si el CLI usa el suyo. En una de
// Claude con una cuenta alternativa se suma el global de la cuenta principal, que Mage añade al prompt de sistema.
// Etiqueta de cada ámbito: guarda la CLAVE y se traduce al pintar.
const SCOPE_LABEL_KEY = {
  project: 'chat.instructions.scopeProject',
  user: 'chat.instructions.scopeUser',
  global: 'chat.instructions.scopeGlobal',
} as const satisfies Readonly<Record<InstructionsFile['scope'], string>>;

export function InstructionsPanel(): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const cwd = tab?.cwd;
  const accountDir = tab === undefined ? undefined : (tab.resolvedConfigDir ?? tab.accountId);
  const provider = tab?.provider;
  const [files, setFiles] = useState<readonly InstructionsFile[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cwd === undefined || accountDir === undefined) return;
    let cancelled = false;
    setFiles(null);
    setError(null);
    void window.mage
      .readInstructions({ cwd, accountDir, ...(provider === undefined ? {} : { provider }) })
      .then((result) => {
        if (!cancelled) setFiles(result);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? describeError(err) : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [cwd, accountDir, provider]);

  if (tab === undefined) return <Hint text={t('chat.instructions.noConversation')} />;
  if (error !== null) {
    return (
      <div role="alert" className="p-[14px] text-ui-lg text-mg-danger">
        {error}
      </div>
    );
  }
  if (files === null) return <Hint text={t('chat.instructions.loading')} />;

  return (
    <div className="flex min-h-0 flex-col gap-[12px] overflow-y-auto p-[12px_14px]">
      {files.map((file) => (
        <section key={file.scope} data-instructions-scope={file.scope} className="flex flex-col gap-[6px]">
          <header className="flex items-baseline gap-[8px]">
            <span className="text-ui-2xs font-medium text-mg-ter">{t(SCOPE_LABEL_KEY[file.scope])}</span>
            <span className="truncate font-mono text-ui-xs text-mg-muted" title={file.path}>
              {file.path}
            </span>
            {file.content !== null && (
              <button
                onClick={() => void window.mage.openPath(file.path).catch(() => undefined)}
                className="ml-auto flex-none rounded-[5px] border border-mg-border-ctrl px-[7px] py-[1px] text-ui-xs text-mg-body2 hover:bg-mg-hover"
              >
                {t('chat.instructions.open')}
              </button>
            )}
          </header>
          {file.bridge !== undefined && file.content !== null && <BridgeNote bridge={file.bridge} provider={provider ?? ''} />}
          {file.scope === 'global' && <div data-instructions-global-added className="text-ui-sm text-mg-sec">{t('chat.instructions.globalAdded')}</div>}
          {file.content === null ? (
            // Ausente NO es un error: la mayoria de los proyectos no tienen CLAUDE.md.
            <div className="text-ui-md text-mg-muted">{t('chat.instructions.noFile')}</div>
          ) : file.content.trim().length === 0 ? (
            <div className="text-ui-md text-mg-muted">{t('chat.instructions.emptyFile')}</div>
          ) : (
            <div className="text-ui-lg leading-[1.55] text-mg-body">
              <Markdown text={file.content} />
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

// Una linea por fichero en codex/agy: si esta conversacion lo recibe como instrucciones y como que.
function BridgeNote({ bridge, provider }: { readonly bridge: NonNullable<InstructionsFile['bridge']>; readonly provider: string }): React.JSX.Element {
  const t = useT();
  const cli = provider === AGY_PROVIDER_ID ? 'agy' : 'Codex';
  if (bridge.ownFile !== null) {
    return (
      <div className="text-ui-sm text-mg-muted" title={bridge.ownFile}>
        {t('chat.instructions.bridgeOwnFile', { cli })}
      </div>
    );
  }
  return (
    <div data-instructions-bridge={bridge.target} className="text-ui-sm text-mg-sec">
      {t('chat.instructions.bridgeUsed', { cli, target: bridge.target })}
    </div>
  );
}
