import type { Block } from './types';

// El pensamiento del agente en el HILO. Actividad sigue teniendo cada bloque como un paso; aquí se agrupan por
// turno para poder desplegarlos desde la línea de «trabajando» (turno vivo) o desde la línea plegada «Pensó N s»
// (turno acabado). PURO: sin estado; el de despliegue vive en las filas plegables del chat (`ExpandedRows`).

export type ThinkingBlock = Extract<Block, { kind: 'thinking' }>;

export interface ThinkingTurn {
  // Mismo criterio de turnos que `activityTurns`: 0 = antes del primer mensaje del usuario.
  readonly turnIndex: number;
  // Clave estable de la línea plegada del turno: sale del primer bloque, que no cambia al llegar los siguientes.
  readonly id: string;
  readonly blocks: readonly ThinkingBlock[];
  readonly elapsedMs: number | null;
}

const THINKING_ID_PREFIX = 'thinking-';

export function thinkingTurnId(first: ThinkingBlock): string {
  return `${THINKING_ID_PREFIX}${first.id}`;
}

// Duración total: suma de los bloques que la conocen; null si ninguno la sabe (una conversación reanudada).
export function thinkingElapsedMs(blocks: readonly ThinkingBlock[]): number | null {
  let total: number | null = null;
  for (const block of blocks) {
    if (block.elapsedMs !== null) total = (total ?? 0) + block.elapsedMs;
  }
  return total;
}

// ¿Hay algo que enseñar? El CLI persiste los pensamientos vacíos: sin texto, la línea plegada no abriría nada.
export function hasThinkingText(blocks: readonly ThinkingBlock[]): boolean {
  return blocks.some((block) => block.runs.some((run) => run.text.length > 0));
}

// Turnos con pensamiento, en orden. Una pasada; un turno sin bloques de pensamiento no sale.
export function thinkingTurns(blocks: readonly Block[]): readonly ThinkingTurn[] {
  const turns: ThinkingTurn[] = [];
  let turnIndex = 0;
  let group: ThinkingBlock[] = [];
  const flush = (): void => {
    const first = group[0];
    if (first !== undefined) turns.push({ turnIndex, id: thinkingTurnId(first), blocks: group, elapsedMs: thinkingElapsedMs(group) });
    group = [];
  };
  for (const block of blocks) {
    if (block.kind === 'user') {
      flush();
      turnIndex += 1;
    } else if (block.kind === 'thinking') {
      group.push(block);
    }
  }
  flush();
  return turns;
}

// El turno EN CURSO (desde el último mensaje del usuario), con o sin pensamiento todavía: la línea de «trabajando»
// necesita su índice aunque aún no haya nada que desplegar.
export function currentThinkingTurn(blocks: readonly Block[]): { readonly turnIndex: number; readonly blocks: readonly ThinkingBlock[] } {
  const turnIndex = blocks.filter((block) => block.kind === 'user').length;
  const last = thinkingTurns(blocks).at(-1);
  return { turnIndex, blocks: last?.turnIndex === turnIndex ? last.blocks : [] };
}

// Clave del despliegue de un turno VIVO. Es distinta de la línea plegada del mismo turno (`thinkingTurnId`): al
// acabar el turno el despliegue en vivo deja de leerse y la línea plegada nace plegada, sin que nadie tenga que cerrarlo.
export function liveThinkingKey(turnIndex: number): string {
  return `thinking-live:${turnIndex}`;
}
