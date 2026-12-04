import type { Block } from './types';
import type { BackgroundSession } from './backgroundWork';
import { conversationIdOfTab } from './conversationId';
import { isSubagentRunning } from './engineBlocks';
import type { WorkbenchState } from './workbenchStore';

// Indicadores de encima del input: una fila de chips, cada uno con su icono y su contador, que solo sale si hay algo
// de su tipo (subagentes en marcha, subsesiones vivas que creó esta conversación, tareas en segundo plano). PURO.

export type ComposerChipKind = 'subagents' | 'subsessions' | 'tasks';

export interface ComposerChip {
  readonly kind: ComposerChipKind;
  readonly count: number;
}

export type ComposerChipCounts = Readonly<Record<ComposerChipKind, number>>;

// Una subsesión viva de esta conversación: con pestaña (`tabId`) o sin ella, como entrada de segundo plano.
export interface SubsessionRef {
  readonly sessionId: string;
  readonly conversationId: string | undefined;
  readonly title: string;
  readonly tabId: string | null;
}

type SubsessionState = Pick<WorkbenchState, 'tabs' | 'sessionIdByChat'> & { readonly backgroundSessions: Readonly<Record<string, BackgroundSession>> };

// Orden fijo de la fila, sea cual sea el orden en que lleguen los contadores.
const CHIP_ORDER: readonly ComposerChipKind[] = ['subagents', 'subsessions', 'tasks'];

export function composerChips(counts: ComposerChipCounts): readonly ComposerChip[] {
  for (const kind of CHIP_ORDER) {
    if (!Number.isInteger(counts[kind]) || counts[kind] < 0) throw new Error(`Contador de «${kind}» no válido: ${counts[kind]}`);
  }
  return CHIP_ORDER.filter((kind) => counts[kind] > 0).map((kind) => ({ kind, count: counts[kind] }));
}

// Subagentes que siguen en marcha, también los de segundo plano que lanzó un turno anterior.
export function runningSubagentCount(blocks: readonly Block[]): number {
  return blocks.filter((block) => block.kind === 'subagent' && isSubagentRunning(block)).length;
}

// Subsesiones que creó la conversación de `tabId` y siguen vivas: las pestañas hijas con sesión (una cerrada por Mage
// queda reanudable pero sin nada vivo detrás) y las que aún no tienen pestaña. Sin sesión viva la creadora no tiene hijas:
// el vínculo es el id de su sesión VIVA.
export function liveSubsessionsOf(state: SubsessionState, tabId: string): readonly SubsessionRef[] {
  const creatorSessionId = state.sessionIdByChat[tabId];
  if (creatorSessionId === undefined) return [];
  const withTab = state.tabs.flatMap((tab): SubsessionRef[] => {
    const sessionId = state.sessionIdByChat[tab.id];
    if (sessionId === undefined || tab.createdBy?.sessionId !== creatorSessionId) return [];
    return [{ sessionId, conversationId: conversationIdOfTab(tab, sessionId), title: tab.title, tabId: tab.id }];
  });
  const withoutTab = Object.values(state.backgroundSessions)
    .filter((entry) => entry.hostSession?.createdBy?.sessionId === creatorSessionId)
    .map((entry): SubsessionRef => ({ sessionId: entry.sessionId, conversationId: entry.conversationId, title: entry.title, tabId: null }));
  return [...withTab, ...withoutTab];
}
