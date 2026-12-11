import type { ContextUsage, TurnUsage } from './events';

// Uso de una conversación de Codex o agy, a partir de sus eventos de uso: la ocupación del contexto (`context_usage`) y
// el `usage` de cada `result`. Estos CLI no lo guardan en su historial (ni dan desglose del contexto), así que el panel
// de Contexto lo lee de lo que Mage ha visto: el renderer lo acumula en vivo y main lo guarda con la conversación para
// enseñarlo al reabrirla. Una sola regla para los dos, aquí.
//
// La entrada de Codex y de agy YA incluye la caché (`total` = entrada + salida): aquí se guarda tal cual y se separa
// al pintar las categorías.

export interface ProviderUsageTotals {
  readonly turns: number;
  // Todo lo enviado al modelo, caché incluida.
  readonly inputTokens: number;
  readonly cachedTokens: number;
  readonly outputTokens: number;
  readonly thinkingTokens: number;
  // Entrada del ÚLTIMO turno: lo que ocupaba el contexto en esa llamada.
  readonly lastInputTokens: number;
}

// Lo que Mage guarda con una conversación de Codex o agy: la última ocupación, el acumulado y el último turno.
export interface SavedProviderUsage {
  readonly context?: ContextUsage;
  readonly totals?: ProviderUsageTotals;
  readonly lastTurn?: TurnUsage;
}

// Un evento de uso de la conversación, tal como lo guarda main.
export type ProviderUsageUpdate =
  | { readonly kind: 'context'; readonly usage: ContextUsage }
  | { readonly kind: 'turn'; readonly usage: TurnUsage };

const EMPTY: ProviderUsageTotals = { turns: 0, inputTokens: 0, cachedTokens: 0, outputTokens: 0, thinkingTokens: 0, lastInputTokens: 0 };

function counter(value: number | null): number {
  if (value === null) return 0;
  if (!Number.isInteger(value) || value < 0) throw new Error(`Contador de tokens invalido al acumular el uso: ${JSON.stringify(value)}`);
  return value;
}

// Suma un turno. Un turno que no trae ni entrada ni salida no cuenta (el proveedor no reportó uso).
export function accumulateProviderUsage(previous: ProviderUsageTotals | undefined, usage: TurnUsage): ProviderUsageTotals | null {
  if (usage.inputTokens === null && usage.outputTokens === null) return null;
  const base = previous ?? EMPTY;
  const input = counter(usage.inputTokens);
  return {
    turns: base.turns + 1,
    inputTokens: base.inputTokens + input,
    cachedTokens: base.cachedTokens + Math.min(counter(usage.cacheReadTokens), input),
    outputTokens: base.outputTokens + counter(usage.outputTokens),
    thinkingTokens: base.thinkingTokens + counter(usage.thinkingTokens),
    lastInputTokens: input,
  };
}

// Un `result` sin tokens (comando local, directo absorbido) no es el último turno: se conserva el anterior.
export function countsAsLastTurn(usage: TurnUsage): boolean {
  return usage.totalTokens !== 0;
}

// Lo guardado tras un evento de uso, o null si el evento no cambia nada.
export function nextSavedProviderUsage(previous: SavedProviderUsage | undefined, update: ProviderUsageUpdate): SavedProviderUsage | null {
  if (update.kind === 'context') return { ...previous, context: update.usage };
  const totals = accumulateProviderUsage(previous?.totals, update.usage);
  const lastTurn = countsAsLastTurn(update.usage) ? update.usage : undefined;
  if (totals === null && lastTurn === undefined) return null;
  return { ...previous, ...(totals === null ? {} : { totals }), ...(lastTurn === undefined ? {} : { lastTurn }) };
}
