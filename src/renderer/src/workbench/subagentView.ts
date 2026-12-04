// Lo que necesita el detalle de la transcripción de un subagente (`subagents/agent-<agentId>.jsonl`). El panel de
// agentes sale de los bloques en vivo (`conversationAgentRows`), no de la transcripción en disco.
export interface SubagentInvocation {
  readonly toolUseId: string;
  readonly entryIndex: number; // index de la linea assistant que lo invoco; -1 si viene de los bloques
  readonly agentType: string | null; // input.subagent_type
  readonly description: string | null; // input.description
  readonly agentId: string | null; // toolUseResult.agentId; null si aun sin resultado
  readonly status: string | null;
}
