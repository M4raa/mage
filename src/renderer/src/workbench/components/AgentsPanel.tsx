import { useEffect, useMemo, useState } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { useSubagentDrillStore } from '../subagentDrillStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import type { SubagentInvocation } from '../subagentView';
import { conversationAgentRows, type AgentRow } from '../agentRows';
import { formatElapsed } from '../thinkingStatus';
import { SubagentTranscriptView } from './SubagentTranscriptView';
import { AGENT_STATE_DOT, StopSubagentButton, useAgentElapsed } from './AgentRunParts';
import { Hint } from './TranscriptHint';
import type { SubagentInfo } from '@shared/events';
import type { Block } from '../types';
import { conversationIdOfTab } from '../conversationId';
import { formatInteger } from '../../i18n/format';
import { ExpandableDescriptionRow, toggleInSet } from './ExpandableDescriptionRow';

// Dos mitades: arriba, los subagentes que el CLI declara en su `initialize`; abajo, las invocaciones de esta
// conversación, con su drill-down a la transcripción del subagente. Salen de los bloques en vivo (la transcripción
// en disco no sabe de segundo plano y pintaría «async_launched»), con estado, tipo, tarea, tiempo, tokens,
// herramientas y modelo. Al reabrir, la hidratación da los mismos bloques.
const NO_AGENTS: readonly SubagentInfo[] = [];
const NO_BLOCKS: readonly Block[] = [];
const MISSING = '—';

// Etiqueta de cada estado: guarda la CLAVE y se traduce al pintar la fila.
const STATE_LABEL_KEY = {
  running: 'chat.agents.stateRunning',
  done: 'chat.agents.stateDone',
  error: 'chat.agents.stateError',
  stopped: 'chat.agents.stateStopped',
} as const satisfies Readonly<Record<AgentRow['state'], string>>;

export function AgentsPanel(): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const declared = useWorkbenchStore((s) => s.subagentsByChat[tabId] ?? NO_AGENTS);
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const sessionId = useWorkbenchStore((s) => {
    const found = s.tabs.find((t) => t.id === tabId);
    return found === undefined ? undefined : conversationIdOfTab(found, s.sessionIdByChat[tabId]);
  });
  // Los paneles globales siguen a la pestaña activa (`usePaneTabId` devuelve la activa fuera del centro).
  const blocks = useWorkbenchStore((s) => s.blocksByChat[tabId] ?? NO_BLOCKS);
  const invocations = useMemo(() => conversationAgentRows(blocks, t), [blocks, t]);
  const elapsedOf = useAgentElapsed(invocations);
  const [drilled, setDrilled] = useState<SubagentInvocation | null>(null);
  const [expandedAgents, setExpandedAgents] = useState<ReadonlySet<string>>(new Set());
  const drillRequest = useSubagentDrillStore((s) => s.request);

  // La pestaña de un subagente pide su detalle; sin `agentId` (aún no hay transcripción) se queda en la lista.
  useEffect(() => {
    if (drillRequest === null || drillRequest.tabId !== tabId) return;
    const invocation = invocationOf(invocations.find((row) => row.toolUseId === drillRequest.toolUseId));
    if (invocation !== null) setDrilled(invocation);
    useSubagentDrillStore.getState().clearRequest();
  }, [drillRequest, tabId, invocations]);

  if (tab === undefined) return <Hint text={t('chat.agents.noConversation')} />;
  const accountDir = tab.resolvedConfigDir ?? tab.accountId;

  // Con un subagente abierto se pinta SOLO su transcripcion, en una caja `relative h-full`: la capa es
  // `absolute inset-0` y, dentro del scroller de la lista, se desplazaba con el contenido.
  if (drilled !== null && sessionId !== undefined) {
    return (
      <div className="relative h-full min-h-0">
        <SubagentTranscriptView accountDir={accountDir} cwd={tab.cwd} sessionId={sessionId} subagent={drilled} onClose={() => setDrilled(null)} />
      </div>
    );
  }

  return (
    <div data-agents-panel="true" className="flex min-h-0 flex-col gap-[10px] overflow-y-auto p-[10px_12px]">
      <section className="flex flex-col gap-[4px]">
        <div className="text-ui-2xs font-medium text-mg-ter">{t('chat.agents.declaredTitle', { count: declared.length })}</div>
        {declared.length === 0 ? (
          <div className="text-ui-md text-mg-muted">{t('chat.agents.noneDeclared')}</div>
        ) : (
          declared.map((agent) => (
            <ExpandableDescriptionRow
              key={agent.name}
              description={agent.description}
              expanded={expandedAgents.has(agent.name)}
              onToggle={() => setExpandedAgents((set) => toggleInSet(set, agent.name))}
            >
              <span className="flex items-baseline gap-[7px]">
                <span className="text-ui-md font-bold text-mg-body">{agent.name}</span>
                {agent.model !== null && <span className="font-mono text-ui-xs text-mg-muted">{agent.model}</span>}
              </span>
            </ExpandableDescriptionRow>
          ))
        )}
      </section>

      <section className="flex flex-col gap-[4px] border-t border-mg-border-subtle pt-[8px]">
        <div className="text-ui-2xs font-medium text-mg-ter">
          {t('chat.agents.inConversationTitle', { count: invocations.length })}
        </div>
        {invocations.length === 0 ? (
          <div className="text-ui-md text-mg-muted">{t('chat.agents.noneYet')}</div>
        ) : (
          <ul className="flex flex-col gap-[2px] text-ui-sm">
            {invocations.map((row) => (
              <SubagentRow key={row.toolUseId} tabId={tabId} row={row} elapsedMs={elapsedOf(row)} onDrill={setDrilled} />
            ))}
          </ul>
        )}
      </section>

    </div>
  );
}

// Lo que abre el detalle de una invocación; sin `agentId` no hay transcripción que abrir.
function invocationOf(row: AgentRow | undefined): SubagentInvocation | null {
  if (row === undefined || row.agentId === null) return null;
  return { toolUseId: row.toolUseId, entryIndex: -1, agentType: row.name, description: row.description, agentId: row.agentId, status: row.state };
}

// Una invocacion. Con `agentId` es clicable (hay fichero que abrir); sin el, se ve pero no se abre: su
// transcripcion puede no existir todavia. Tokens «—» hasta que el CLI los cuente.
function SubagentRow({
  tabId,
  row,
  elapsedMs,
  onDrill,
}: {
  readonly tabId: string;
  readonly row: AgentRow;
  readonly elapsedMs: number;
  readonly onDrill: (subagent: SubagentInvocation) => void;
}): React.JSX.Element {
  const t = useT();
  const content = (
    <>
      <span className="flex w-full items-baseline gap-[6px]">
        <span aria-hidden="true" className={`h-[7px] w-[7px] flex-none self-center rounded-full ${AGENT_STATE_DOT[row.state]}`} />
        <span className="min-w-0 truncate font-semibold text-mg-body2">{row.description ?? t('chat.agents.noDescription')}</span>
        <span className="shrink-0 rounded-[4px] bg-mg-sel px-[5px] py-[1px] text-ui-3xs text-mg-sel-ink">{row.name}</span>
        <span className="ml-auto shrink-0 text-mg-muted">{t(STATE_LABEL_KEY[row.state])}</span>
      </span>
      <span className="flex w-full gap-[10px] pl-[13px] font-mono text-ui-xs text-mg-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
        <span>{formatElapsed(elapsedMs)}</span>
        <span>{t('chat.agents.tokensCount', { count: row.tokens === null ? MISSING : formatInteger(row.tokens) })}</span>
        <span>{t('chat.agents.toolsCount', { count: row.toolUses === null ? MISSING : String(row.toolUses) })}</span>
        <span className="truncate">{row.model ?? MISSING}</span>
      </span>
    </>
  );
  const invocation = invocationOf(row);
  if (invocation === null) {
    return <li data-agents-panel-row={row.state} className="flex flex-col gap-[1px] rounded-[4px] p-[3px_4px] opacity-70">{content}</li>;
  }
  // En marcha, «Parar» a la derecha: hermano del botón de la fila, no dentro.
  return (
    <li data-agents-panel-row={row.state} className="flex items-start gap-[2px]">
      <button
        onClick={() => onDrill(invocation)}
        data-tip={t('chat.agents.viewTranscript')}
        className="flex min-w-0 flex-1 flex-col gap-[1px] rounded-[4px] p-[3px_4px] text-left hover:bg-mg-hover"
      >
        {content}
      </button>
      {row.state === 'running' && <StopSubagentButton tabId={tabId} row={row} className="mt-[2px]" />}
    </li>
  );
}
