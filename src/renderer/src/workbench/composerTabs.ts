import type { Block } from './types';
import type { BackgroundSession } from './backgroundWork';
import type { BackgroundTaskRow } from './backgroundTasks';
import { conversationIdOfTab } from './conversationId';
import { isSubagentRunning } from './engineBlocks';
import type { SubsessionStatus } from './sessionResultView';
import type { WorkbenchState } from './workbenchStore';

// Pestañas de encima del input: una por elemento vivo (cada subagente en marcha, cada subsesión viva que creó esta
// conversación, cada tarea en segundo plano), en orden de llegada, y cuántas caben en el ancho de la caja. PURO.

export type ComposerTabKind = 'subagent' | 'subsession' | 'task';

export interface ComposerTab {
  readonly kind: ComposerTabKind;
  // Único dentro de su tipo: el `toolUseId` del subagente, la sesión de la subsesión, el `taskId` de la tarea.
  readonly id: string;
  readonly name: string;
  readonly arrivedAtMs: number;
  // Testigo de una subsesión; null en subagentes y tareas.
  readonly status: SubsessionStatus | null;
}

export type SubagentBlock = Extract<Block, { kind: 'subagent' }>;

export interface ComposerTabSources {
  readonly subagents: readonly SubagentBlock[];
  readonly subsessions: readonly SubsessionRef[];
  readonly tasks: readonly BackgroundTaskRow[];
}

export interface ComposerTabsContext {
  // Cuándo vio Mage cada pestaña por primera vez, por `composerTabKey`. Una tarea trae su hora; lo nuevo, `nowMs`.
  readonly firstSeen: ReadonlyMap<string, number>;
  readonly nowMs: number;
  // Nombre de un subagente sin descripción ni tipo.
  readonly subagentFallback: string;
  // Estado de cada subsesión (`liveSubsessionStatus` con el estado del store).
  readonly statusOf: (ref: SubsessionRef) => SubsessionStatus;
}

export interface ComposerTabsFitInput {
  // Ancho natural de cada pestaña, en el orden en que se pintan.
  readonly widths: readonly number[];
  readonly available: number;
  // Lo que mide «+N».
  readonly moreWidth: number;
  readonly gap: number;
}

export interface ComposerTabsFit {
  readonly visible: number;
  // Las que van al menú de «+N» (las últimas en llegar).
  readonly overflow: number;
}

// Una subsesión viva de esta conversación: con pestaña (`tabId`) o sin ella, como entrada de segundo plano.
export interface SubsessionRef {
  readonly sessionId: string;
  readonly conversationId: string | undefined;
  readonly title: string;
  readonly tabId: string | null;
}

type SubsessionState = Pick<WorkbenchState, 'tabs' | 'sessionIdByChat'> & { readonly backgroundSessions: Readonly<Record<string, BackgroundSession>> };

// Clave de una pestaña entre todos los tipos.
export function composerTabKey(tab: Pick<ComposerTab, 'kind' | 'id'>): string {
  return `${tab.kind}:${tab.id}`;
}

// Subagentes que siguen en marcha, también los de segundo plano que lanzó un turno anterior.
export function runningSubagents(blocks: readonly Block[]): readonly SubagentBlock[] {
  return blocks.filter((block): block is SubagentBlock => block.kind === 'subagent' && isSubagentRunning(block));
}

// Una pestaña por elemento, en orden de llegada (la más reciente al final); a igual hora, subagentes, subsesiones y
// tareas, cada uno en su orden. Lineal más el orden.
export function composerTabs(sources: ComposerTabSources, context: ComposerTabsContext): readonly ComposerTab[] {
  const arrival = (kind: ComposerTabKind, id: string, known: number = context.nowMs): number => context.firstSeen.get(composerTabKey({ kind, id })) ?? known;
  const tabs: ComposerTab[] = [
    ...sources.subagents.map((block) => ({ kind: 'subagent' as const, id: block.toolUseId, name: block.description ?? block.agentType ?? context.subagentFallback, arrivedAtMs: arrival('subagent', block.toolUseId), status: null })),
    ...sources.subsessions.map((ref) => ({ kind: 'subsession' as const, id: ref.sessionId, name: ref.title, arrivedAtMs: arrival('subsession', ref.sessionId), status: context.statusOf(ref) })),
    ...sources.tasks.map((row) => ({ kind: 'task' as const, id: row.taskId, name: row.description, arrivedAtMs: arrival('task', row.taskId, row.sinceMs), status: null })),
  ];
  const invalid = tabs.find((tab) => !Number.isFinite(tab.arrivedAtMs));
  if (invalid !== undefined) throw new Error(`Hora de llegada no válida de ${composerTabKey(invalid)}: ${invalid.arrivedAtMs}`);
  // `sort` es estable: a igual hora queda el orden de entrada.
  return tabs.sort((a, b) => a.arrivedAtMs - b.arrivedAtMs);
}

function assertWidth(label: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) throw new Error(`${label} no válido: ${value}`);
}

// Cuántas pestañas caben: todas si caben; si no, las primeras que quepan junto a «+N», que se lleva el resto. Lineal.
export function fitComposerTabs(input: ComposerTabsFitInput): ComposerTabsFit {
  assertWidth('Ancho disponible', input.available);
  assertWidth('Ancho de «+N»', input.moreWidth);
  assertWidth('Separación', input.gap);
  input.widths.forEach((width, index) => assertWidth(`Ancho de la pestaña ${index}`, width));
  const count = input.widths.length;
  const total = input.widths.reduce((sum, width) => sum + width, 0) + input.gap * Math.max(0, count - 1);
  if (total <= input.available) return { visible: count, overflow: 0 };
  let used = input.moreWidth;
  let visible = 0;
  for (const width of input.widths) {
    if (used + width + input.gap > input.available) break;
    used += width + input.gap;
    visible += 1;
  }
  return { visible, overflow: count - visible };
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
