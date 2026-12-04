import { useEffect, useState } from 'react';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import type { AgentRow, AgentRunState } from '../agentRows';
import { Icon } from './Icon';

// Piezas que comparten el panel de subagentes y la lista de tareas en segundo plano.
const TICK_MS = 1000;

export const AGENT_STATE_DOT: Readonly<Record<AgentRunState, string>> = {
  running: 'bg-mg-activity mg-pulse',
  done: 'bg-mg-diff-add',
  error: 'bg-mg-danger',
  stopped: 'bg-mg-muted',
};

// «Parar» de un subagente en marcha: `stop_task` con su `agentId`, que es el
// `task_id` del CLI (medido en 2.1.285). Sin `agentId` (aun no ha llegado el lanzamiento) no hay a quien
// parar y se deja el hueco, para que la fila no baile.
export function StopSubagentButton({ tabId, row, className }: { readonly tabId: string; readonly row: AgentRow; readonly className: string }): React.JSX.Element {
  const t = useT();
  const stopSubagent = useWorkbenchStore((s) => s.stopSubagent);
  const agentId = row.agentId;
  if (agentId === null) return <span aria-hidden="true" className={`${className} w-[18px] flex-none`} />;
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        stopSubagent(tabId, agentId);
      }}
      data-agents-stop="true"
      aria-label={t('chat.agents.stopAria', { name: row.description ?? row.name })}
      data-tip={t('chat.agents.stopTip')}
      className={`${className} flex h-[18px] w-[18px] flex-none items-center justify-center rounded-[4px] text-mg-muted hover:bg-mg-danger-bg hover:text-mg-danger`}
    >
      <Icon name="stop" size={10} />
    </button>
  );
}

// Cuándo se vio cada subagente por primera vez: el bloque no trae hora de inicio (solo la duración al acabar) y
// para el tiempo de uno en marcha basta esta aproximación. No se vacía nunca (un número por subagente visto en la
// sesión de Mage).
const FIRST_SEEN_MS = new Map<string, number>();

// Tiempo de cada fila: el del CLI si ya paro; si no, desde que Mage lo vio. Tic de un segundo solo
// mientras quede alguno en marcha.
export function useAgentElapsed(rows: readonly AgentRow[]): (row: AgentRow) => number {
  const now = useNow(rows.some((r) => r.state === 'running'));
  for (const row of rows) if (!FIRST_SEEN_MS.has(row.toolUseId)) FIRST_SEEN_MS.set(row.toolUseId, now);
  return (row) => row.elapsedMs ?? Math.max(0, now - (FIRST_SEEN_MS.get(row.toolUseId) ?? now));
}

export function useNow(ticking: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    const id = setInterval(() => setNow(Date.now()), TICK_MS);
    return () => clearInterval(id);
  }, [ticking]);
  return now;
}
