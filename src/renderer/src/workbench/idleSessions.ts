import type { MageApi } from '@shared/ipc';
import type { WorkbenchState } from './workbenchStore';
import { visibleTabIds } from './splitLayout';
import { conversationIdOfTab } from './conversationId';
import { isSubagentRunning } from './engineBlocks';

// Si se suelta el PROCESO de una pestaña inactiva (nunca la pestaña). Las decisiones son PURAS: el barrido y el envío
// las ejecutan.
export const IDLE_SWEEP_INTERVAL_MS = 60_000;
const MS_PER_MINUTE = 60_000;

export interface IdleTabFacts {
  readonly visible: boolean;
  readonly status: string;
  readonly hasConversation: boolean;
  readonly pending: number;
  readonly queued: number;
  readonly backgroundWork: boolean;
  readonly idleSinceMs: number;
}

export type IdleSkipReason = 'disabled' | 'visible' | 'busy' | 'no_conversation' | 'pending' | 'queue' | 'background' | 'recent';
export type IdleDecision = { readonly kind: 'close' } | { readonly kind: 'skip'; readonly reason: IdleSkipReason };

export type IdleStateSlice = Pick<WorkbenchState, 'tabs' | 'activeTabId' | 'splitLayout' | 'sessionIdByChat' | 'statusByChat' | 'pendingByChat' | 'elicitationsByChat' | 'queuedByChat' | 'backgroundTasksByChat' | 'blocksByChat' | 'lastActivityByChat'>;

const skip = (reason: IdleSkipReason): IdleDecision => ({ kind: 'skip', reason });

const CLOSE: IdleDecision = { kind: 'close' };

// Lo que impide soltar el proceso sin perder nada (turno, permisos abiertos, cola o trabajo en segundo plano), o null.
function blockingWork(facts: IdleTabFacts): IdleDecision | null {
  if (facts.status !== 'idle') return skip('busy');
  if (!facts.hasConversation) return skip('no_conversation');
  if (facts.pending > 0) return skip('pending');
  if (facts.queued > 0) return skip('queue');
  if (facts.backgroundWork) return skip('background');
  return null;
}

// Primera condición que lo impide, en orden; si ninguna, se suelta.
export function decideIdleClose(facts: IdleTabFacts, idleCloseMinutes: number, nowMs: number): IdleDecision {
  if (idleCloseMinutes === 0) return skip('disabled');
  if (facts.visible) return skip('visible');
  const blocked = blockingWork(facts);
  if (blocked !== null) return blocked;
  if (nowMs - facts.idleSinceMs < idleCloseMinutes * MS_PER_MINUTE) return skip('recent');
  return CLOSE;
}

// Si se suelta, antes de enviar, un proceso que arrancó al otro lado de «Omitir permisos» (el envío lo relanza con
// las reglas que tocan). A diferencia del barrido, la pestaña visible sí: es la que escribe.
export function decideStaleLaunchRelease(facts: IdleTabFacts): IdleDecision {
  return blockingWork(facts) ?? CLOSE;
}

// Lo que solo sabe main: un keep-alive u otro cliente atado a la sesión impiden soltarla. Sin respuesta de main no se
// suelta nada: se traza y se deja como está.
export async function mainAllowsRelease(mage: Pick<MageApi, 'getSessionIdleState'>, sessionId: string): Promise<boolean> {
  try {
    const idle = await mage.getSessionIdleState(sessionId);
    return !idle.keepAliveActive && idle.otherClients === 0;
  } catch (err) {
    console.warn(`Inactividad: no se pudo leer el estado de ${sessionId}; no se suelta`, err);
    return false;
  }
}

// Los hechos de una pestaña, leídos del store. `firstSeenMs` mide una sesión que aún no tuvo ninguna actividad.
export function idleFactsOf(state: IdleStateSlice, tabId: string, firstSeenMs: number): IdleTabFacts {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  const blocks = state.blocksByChat[tabId] ?? [];
  const runningSubagent = blocks.some((block) => block.kind === 'subagent' && isSubagentRunning(block));
  return {
    visible: tabId === state.activeTabId || visibleTabIds(state.splitLayout).includes(tabId),
    status: state.statusByChat[tabId] ?? 'idle',
    hasConversation: tab !== undefined && conversationIdOfTab(tab, state.sessionIdByChat[tabId]) !== undefined,
    pending: (state.pendingByChat[tabId]?.length ?? 0) + (state.elicitationsByChat[tabId]?.filter((entry) => entry.state === 'pending').length ?? 0),
    queued: state.queuedByChat[tabId]?.length ?? 0,
    backgroundWork: (state.backgroundTasksByChat[tabId]?.length ?? 0) > 0 || runningSubagent,
    idleSinceMs: state.lastActivityByChat[tabId] ?? firstSeenMs,
  };
}
