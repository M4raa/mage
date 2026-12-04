import type { Block } from './types';
import { isSubagentRunning, SUBAGENT_STATUS } from './engineBlocks';
import { t } from '../i18n/uiLanguage';
import type { Translate } from '@shared/i18n/translator';

// Las invocaciones de subagentes de una conversación para el panel «Subagentes». Salen de los bloques del store y no
// de las definiciones que declara el CLI. PURO.

type SubagentBlock = Extract<Block, { kind: 'subagent' }>;

export type AgentRunState = 'running' | 'done' | 'error' | 'stopped';

export interface AgentRow {
  readonly toolUseId: string;
  readonly name: string;
  readonly description: string | null;
  readonly state: AgentRunState;
  readonly elapsedMs: number | null; // solo al terminar; en marcha lo mide el componente
  // Con qué abrir su transcripcion, y lo que cuenta el CLI.
  readonly agentId: string | null;
  readonly tokens: number | null;
  readonly toolUses: number | null;
  readonly model: string | null;
}

// TODOS los subagentes de la conversación, en orden de lanzamiento. Tras la hidratación dice lo mismo que en vivo.
// `translate` se inyecta para que quien memoriza el resultado lo rehaga al cambiar el idioma; por defecto, el activo.
export function conversationAgentRows(blocks: readonly Block[], translate: Translate = t): readonly AgentRow[] {
  return blocks.flatMap((block) => (block.kind === 'subagent' ? [toRow(block, translate)] : []));
}

function toRow(sub: SubagentBlock, translate: Translate): AgentRow {
  return {
    toolUseId: sub.toolUseId,
    name: sub.agentType ?? translate('chat.activity.subagentFallback'),
    description: sub.description,
    state: runStateOf(sub),
    elapsedMs: sub.elapsedMs,
    agentId: sub.agentId,
    tokens: sub.tokens,
    toolUses: sub.toolUses,
    model: sub.model,
  };
}

function runStateOf(block: SubagentBlock): AgentRunState {
  if (isSubagentRunning(block)) return 'running';
  if (block.status === SUBAGENT_STATUS.error) return 'error';
  return block.status === SUBAGENT_STATUS.stopped ? 'stopped' : 'done';
}
