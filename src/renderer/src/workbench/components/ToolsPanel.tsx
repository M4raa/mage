import { useMemo, useState } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { BUILTIN_GROUP, filterTools, groupToolsByOrigin } from '../toolsView';
import { Hint } from './TranscriptHint';
import type { SessionExtensions } from '../types';

// Panel "Herramientas": lo que la sesion REALMENTE puede usar, agrupado por origen (nativas y luego un
// grupo por servidor MCP).
//
// El dato ya llegaba: el CLI manda la lista completa en el `session_init` y Mage se quedaba solo con el
// numero — que ademas no leia nadie. Es la misma clase de dato que el panel de MCP y el de comandos:
// la sesion es la unica fuente fiable de lo que se cargo de verdad, porque ni el modelo ni la
// configuracion en disco saben lo que acabo entrando.
const EMPTY: readonly string[] = [];

export function ToolsPanel(): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const tools = useWorkbenchStore((s) => s.toolsByChat[tabId] ?? EMPTY);
  const extensions = useWorkbenchStore((s) => s.extensionsByChat[tabId]);
  const [query, setQuery] = useState('');

  const groups = useMemo(() => groupToolsByOrigin(filterTools(tools, query)), [tools, query]);

  // Sin cache en disco, al reves que el catalogo de comandos: las herramientas dependen de los
  // servidores MCP que arrancaran en ESTA sesion, asi que una lista de la sesion anterior podria
  // mentir. Antes de arrancar se dice que no se sabe, que es la verdad.
  if (tools.length === 0) {
    return <Hint text={t('chat.tools.notKnownYet')} />;
  }

  return (
    <div className="flex min-h-0 flex-col">
      <div className="flex shrink-0 items-center gap-[8px] border-b border-mg-border-subtle p-[8px_10px]">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label={t('chat.tools.searchAria')}
          placeholder={t('chat.tools.searchPlaceholder')}
          className="min-w-0 flex-1 rounded-mg-ctl border border-mg-border-ctrl bg-mg-code p-[4px_8px] text-[11px] text-mg-text placeholder:text-mg-muted"
        />
        <span className="flex-none text-[10px] text-mg-muted">{tools.length}</span>
      </div>
      <div className="flex min-h-0 flex-col gap-[10px] overflow-y-auto p-[10px]">
        {groups.length === 0 ? (
          <div className="text-[11px] text-mg-muted">{t('chat.tools.noMatch', { query })}</div>
        ) : (
          groups.map((group) => (
            <section key={group.origin} className="flex flex-col gap-[2px]">
              <div className="text-[9.5px] font-bold uppercase tracking-[.07em] text-mg-ter">
                {group.origin === BUILTIN_GROUP ? t('chat.tools.builtinGroup') : group.origin} ({group.tools.length})
              </div>
              {group.tools.map((tool) => (
                // `title` con el nombre COMPLETO: dentro de un grupo de MCP se pinta el corto, y el
                // largo es el que hace falta para una regla de permisos o un `--allowedTools`.
                <div key={tool.name} title={tool.name} className="rounded-mg-ctl p-[3px_6px] font-mono text-[11px] text-mg-body hover:bg-mg-hover">
                  {tool.label}
                </div>
              ))}
            </section>
          ))
        )}
        {extensions !== undefined && <ExtensionsSection extensions={extensions} />}
      </div>
    </div>
  );
}

// Plugins y skills que cargo ESTA sesion (P-026 2.6). Mismo motivo que las herramientas: la sesion es la
// unica fuente fiable, y es lo que permite ver que una conversacion privada no traia las skills de los
// plugins de la cuenta. Plegados: son listas largas (155 skills en la cuenta del usuario, medido).
function ExtensionsSection({ extensions }: { readonly extensions: SessionExtensions }): React.JSX.Element {
  const t = useT();
  return (
    <section data-session-extensions="true" className="flex flex-col gap-[6px] border-t border-mg-border-subtle pt-[8px]">
      {extensions.pluginErrors.length > 0 && (
        <div role="alert" className="rounded-mg-ctl border border-mg-danger-border bg-mg-danger-bg p-[6px_8px] text-[10.5px] text-mg-danger">
          {extensions.pluginErrors.map((error) => (
            <div key={error}>{error}</div>
          ))}
        </div>
      )}
      <ExtensionList id="Plugins" title={t('chat.tools.plugins')} items={extensions.plugins.map((plugin) => ({ key: plugin.source ?? plugin.name, label: plugin.name, tip: plugin.source ?? plugin.name }))} />
      <ExtensionList id="Skills" title={t('chat.tools.skills')} items={extensions.skills.map((skill) => ({ key: skill, label: skill, tip: skill }))} />
    </section>
  );
}

function ExtensionList({
  id,
  title,
  items,
}: {
  // Identificador estable para `data-extension-list`; `title` es el texto traducido que se ve.
  readonly id: string;
  readonly title: string;
  readonly items: readonly { readonly key: string; readonly label: string; readonly tip: string }[];
}): React.JSX.Element {
  return (
    <details data-extension-list={id}>
      <summary className="cursor-pointer text-[9.5px] font-bold uppercase tracking-[.07em] text-mg-ter">
        {title} ({items.length})
      </summary>
      <div className="mt-[3px] flex flex-col gap-[2px]">
        {items.map((item) => (
          <div key={item.key} title={item.tip} className="truncate rounded-mg-ctl p-[2px_6px] font-mono text-[11px] text-mg-body">
            {item.label}
          </div>
        ))}
      </div>
    </details>
  );
}
