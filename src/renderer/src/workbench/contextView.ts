import type { ContextCategory, ContextUsage } from '@shared/events';
import type { ProviderUsageTotals } from '@shared/providerUsage';
import type { TranscriptEntry } from '@shared/transcripts';
import type { ContextInfo } from './types';
import { formatDecimal } from '../i18n/format';

// Mapeo PURO del historial de tokens (TranscriptEntry[]) a las dos vistas de la pestana "Contexto":
// (a) atribucion por categorias (cuanto se gasto en input/output/cache) y (b) evolucion del tamano
// de contexto turno a turno con las compactaciones que registra el CLI. Sin efectos ni dependencia de reloj/red:
// opera sobre los datos ya cargados por el transcriptStore.

// ---------------------------------------------------------------------------------------------
// (a) Atribucion por categorias
// ---------------------------------------------------------------------------------------------

export interface TokenCategoryTotals {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheCreationInputTokens: number;
  readonly cacheReadInputTokens: number;
  readonly totalTokens: number; // suma de las cuatro categorias
}

// Suma el uso de tokens de todas las entradas assistant con `tokenUsage`. Las entradas sin uso
// (user/system/metadata/assistant sin usage) se ignoran sin lanzar. Todo entero (se conserva porque
// el saneado ya ocurrio en extractTokenUsage).
export function aggregateTokenUsage(entries: readonly TranscriptEntry[]): TokenCategoryTotals {
  let inputTokens = 0;
  let outputTokens = 0;
  let cacheCreationInputTokens = 0;
  let cacheReadInputTokens = 0;

  for (const entry of entries) {
    const usage = entry.tokenUsage;
    if (usage === null) continue;
    inputTokens += usage.inputTokens;
    outputTokens += usage.outputTokens;
    cacheCreationInputTokens += usage.cacheCreationInputTokens;
    cacheReadInputTokens += usage.cacheReadInputTokens;
  }

  return {
    inputTokens,
    outputTokens,
    cacheCreationInputTokens,
    cacheReadInputTokens,
    totalTokens: inputTokens + outputTokens + cacheCreationInputTokens + cacheReadInputTokens,
  };
}

// Las cuatro categorías EXCLUYENTES del uso de Codex o agy (como las de Claude, que suman el total): entrada sin caché,
// salida, escritura de caché (estos CLI no la informan) y lectura de caché.
export function providerUsageCategoryTotals(totals: ProviderUsageTotals): TokenCategoryTotals {
  const freshInput = totals.inputTokens - totals.cachedTokens;
  return {
    inputTokens: freshInput,
    outputTokens: totals.outputTokens,
    cacheCreationInputTokens: 0,
    cacheReadInputTokens: totals.cachedTokens,
    totalTokens: freshInput + totals.outputTokens + totals.cachedTokens,
  };
}

// Clave estable de categoria (para asignar color/orden fijo en la UI, nunca por rango).
export type TokenCategoryKey = 'input' | 'output' | 'cacheCreation' | 'cacheRead';

export interface TokenCategoryShare {
  readonly key: TokenCategoryKey;
  readonly tokens: number;
  readonly pct: number; // % entero [0,100] sobre el total; 0 en todas si el total es 0
}

// Etiqueta de cada categoría: guarda la CLAVE y se traduce donde se pinta (la barra de la categoría).
export const CATEGORY_LABEL_KEY = {
  input: 'chat.context.categoryInput',
  output: 'chat.context.categoryOutput',
  cacheCreation: 'chat.context.categoryCacheCreation',
  cacheRead: 'chat.context.categoryCacheRead',
} as const satisfies Readonly<Record<TokenCategoryKey, string>>;

// Convierte los totales en 4 barras (orden fijo: input, output, cacheCreation, cacheRead). Si el
// total es 0, todas devuelven pct 0 (evita division por 0; nunca NaN).
export function toTokenCategoryShares(totals: TokenCategoryTotals): readonly TokenCategoryShare[] {
  const rows: readonly { readonly key: TokenCategoryKey; readonly tokens: number }[] = [
    { key: 'input', tokens: totals.inputTokens },
    { key: 'output', tokens: totals.outputTokens },
    { key: 'cacheCreation', tokens: totals.cacheCreationInputTokens },
    { key: 'cacheRead', tokens: totals.cacheReadInputTokens },
  ];
  return rows.map(({ key, tokens }) => ({
    key,
    tokens,
    pct: totals.totalTokens === 0 ? 0 : Math.round((tokens / totals.totalTokens) * 100),
  }));
}

// ---------------------------------------------------------------------------------------------
// (b) Evolucion del contexto + compactaciones (marcador compact_boundary del CLI)
// ---------------------------------------------------------------------------------------------

export interface ContextSizePoint {
  readonly entryIndex: number; // index del TranscriptEntry (posicion en el archivo)
  readonly timestampMs: number | null;
  // input+cacheCreation+cacheRead: magnitud del contexto vivo para el eje del grafico. NO incluye
  // output (los tokens generados no forman parte del contexto de entrada del siguiente turno).
  readonly contextTokens: number;
  readonly isCompaction: boolean;
}

// El CLI deja en la transcripcion una linea {"type":"system","subtype":"compact_boundary",...} cada vez que compacta
// (auto o manual). Es la UNICA fuente: una caida de cache_read no lo es (una cache caducada tras una pausa de horas
// cae igual y no compacta nada; medido: 7 "compactaciones" falsas y 0 reales en una conversacion real).
export function isCompactBoundary(entry: TranscriptEntry): boolean {
  if (entry.kind !== 'system') return false;
  const raw = entry.raw;
  return typeof raw === 'object' && raw !== null && (raw as { subtype?: unknown }).subtype === 'compact_boundary';
}

export function countCompactBoundaries(entries: readonly TranscriptEntry[]): number {
  return entries.filter(isCompactBoundary).length;
}

// Construye la serie de tamano de contexto (un punto por entrada con usage). El primer punto tras un marcador
// compact_boundary es la compactacion. Orden preservado (el archivo ya viene en orden cronologico).
export function buildContextSizeSeries(entries: readonly TranscriptEntry[]): readonly ContextSizePoint[] {
  const points: ContextSizePoint[] = [];
  let pendingCompaction = false;
  for (const entry of entries) {
    if (isCompactBoundary(entry)) {
      pendingCompaction = true;
      continue;
    }
    if (entry.tokenUsage === null) continue;
    points.push({
      entryIndex: entry.index,
      timestampMs: entry.timestampMs,
      contextTokens: entry.tokenUsage.inputTokens + entry.tokenUsage.cacheCreationInputTokens + entry.tokenUsage.cacheReadInputTokens,
      isCompaction: pendingCompaction,
    });
    pendingCompaction = false;
  }
  return points;
}

// ---------------------------------------------------------------------------------------------
// (c) Asistente de ventana de contexto: aviso por umbral, NO invasivo
// ---------------------------------------------------------------------------------------------

// Ventana de contexto por defecto (Claude, 200k). Base para el % de ocupacion del ultimo turno.
export const DEFAULT_CONTEXT_WINDOW_TOKENS = 200_000;
// Modelos con ventana de 1M de contexto: sufijo `[1m]` (p.ej. `opus[1m]`, `sonnet[1m]`).
export const MILLION_CONTEXT_WINDOW_TOKENS = 1_000_000;

// Ventana de contexto del modelo, solo de RESPALDO: con sesion viva manda el desglose del CLI, que da la
// efectiva. Los modelos grandes de Claude traen 1M sin sufijo (el `[1m]` dejo de distinguir nada) y Haiku 5 o
// posterior tambien (medido con el CLI 2.1.337); Haiku anterior y lo desconocido se quedan en 200k.
const MILLION_CONTEXT_MODEL = /\[1m\]|opus|sonnet|fable|haiku-[5-9]/i;

export function contextWindowForModel(model: string): number {
  return MILLION_CONTEXT_MODEL.test(model) ? MILLION_CONTEXT_WINDOW_TOKENS : DEFAULT_CONTEXT_WINDOW_TOKENS;
}

// Formato compacto de tokens (es): <1000 tal cual; miles -> "12,3k"; millones -> "1,2M".
export function formatTokensShort(tokens: number): string {
  const safe = tokens > 0 ? Math.round(tokens) : 0;
  if (safe < 1000) return String(safe);
  if (safe < MILLION_CONTEXT_WINDOW_TOKENS) return `${formatDecimal(safe / 1000, 1)}k`;
  return `${formatDecimal(safe / MILLION_CONTEXT_WINDOW_TOKENS, 1)}M`;
}

// Etiqueta de la ventana ("200k" / "1M") para el footer de contexto.
function formatContextWindow(windowTokens: number): string {
  return windowTokens >= MILLION_CONTEXT_WINDOW_TOKENS
    ? `${Math.round(windowTokens / MILLION_CONTEXT_WINDOW_TOKENS)}M`
    : `${Math.round(windowTokens / 1000)}k`;
}

// Construye la ContextInfo del footer del Inspector desde el tamano de contexto vivo y los tokens de
// salida, para el modelo dado (ventana 200k o 1M). usedPct acotado a [0,100].
export function toContextInfo(contextTokens: number, tokensOut: number, model: string): ContextInfo {
  const windowTokens = contextWindowForModel(model);
  const usedPct = windowTokens <= 0 ? 0 : Math.min(100, Math.max(0, Math.round((contextTokens / windowTokens) * 100)));
  return {
    usedTokens: formatTokensShort(contextTokens),
    maxTokens: formatContextWindow(windowTokens),
    usedPct,
    tokensOut: formatTokensShort(tokensOut),
  };
}

// Con esta fuente el `maxTokens` del CLI ya es la ventana del modelo.
const MODEL_DEFAULT_COMPACT_SOURCE = 'model-default';

export interface ContextWindows {
  readonly modelTokens: number;
  readonly compactTokens: number | null; // null = compacta al llenar la del modelo
}

// El `maxTokens` de Claude es la ventana de COMPACTADO: con `CLAUDE_CODE_AUTO_COMPACT_WINDOW` (o la de la cuenta o el
// servidor) es menor que la del modelo. Sin fuente (Codex, agy, el runtime propio) o con `model-default` es la del modelo;
// con otra, la del modelo es la mayor de las dos. `tabModel` solo cuenta si el CLI no dijo con qué modelo midió.
export function contextWindowsOf(usage: ContextUsage, tabModel: string): ContextWindows {
  if (usage.autocompactSource === undefined || usage.autocompactSource === MODEL_DEFAULT_COMPACT_SOURCE) {
    return { modelTokens: usage.maxTokens, compactTokens: null };
  }
  const modelTokens = Math.max(usage.maxTokens, contextWindowForModel(usage.model ?? tabModel));
  return { modelTokens, compactTokens: modelTokens > usage.maxTokens ? usage.maxTokens : null };
}

// Construye la ContextInfo a partir del desglose REAL que reporta el CLI, en vez de derivarla de
// la transcripcion. Diferencias medidas contra una sesion real: el CLI cuenta ademas el system prompt,
// las tools, las skills y la memoria (~39k tokens antes del primer mensaje, que el calculo derivado no
// ve). La ventana que se enseña es la del modelo y, si compacta antes, se dice a cuánto. Se respeta el
// `percentage` del CLI (relativo a su ventana de compactado): avisa antes de que compacte. `tokensOut` no
// viene en el desglose, asi que sigue viniendo de la transcripcion.
export function contextInfoFromUsage(usage: ContextUsage, tokensOut: number, tabModel: string): ContextInfo {
  if (usage.maxTokens <= 0) {
    throw new Error(`Ventana de contexto invalida en el desglose del CLI: ${usage.maxTokens}`);
  }
  const windows = contextWindowsOf(usage, tabModel);
  return {
    usedTokens: formatTokensShort(usage.totalTokens),
    maxTokens: formatContextWindow(windows.modelTokens),
    usedPct: Math.min(100, Math.max(0, Math.round(usage.percentage))),
    tokensOut: formatTokensShort(tokensOut),
    ...(windows.compactTokens === null ? {} : { compactWindow: formatContextWindow(windows.compactTokens) }),
  };
}

// Categorias del desglose que SUMAN contexto ocupado, ordenadas de mayor a menor. Se excluye el espacio
// libre (no es ocupacion) y lo diferido (declarado pero no cargado: contarlo como ocupado enganaria).
const FREE_SPACE_CATEGORY = 'Free space';

export function occupiedCategories(usage: ContextUsage): readonly ContextCategory[] {
  return usage.categories
    .filter((category) => !category.isDeferred && category.name !== FREE_SPACE_CATEGORY && category.tokens > 0)
    .slice()
    .sort((a, b) => b.tokens - a.tokens);
}

// Umbrales de aviso (% de la ventana): a partir de warn se sugiere compactar pronto; a partir de high,
// ya. Constantes con nombre (sin magic numbers).
export const CONTEXT_WARN_PCT = 70;
export const CONTEXT_HIGH_PCT = 90;

export type ContextUsageLevel = 'ok' | 'warn' | 'high';

export interface ContextUsageAdvice {
  readonly pct: number; // ocupacion de la ventana [0,100]
  readonly level: ContextUsageLevel;
}

// Consejo de ocupacion de contexto a partir del tamano vivo (contextTokens del ultimo punto) y la
// ventana del modelo. PURO: no toca la sesion (el "compactar" real lo pide el usuario; aqui solo se
// avisa). % acotado a [0,100]; ventana <= 0 -> nivel ok (evita division por 0).
export function contextUsageAdvice(
  contextTokens: number,
  windowTokens: number = DEFAULT_CONTEXT_WINDOW_TOKENS,
): ContextUsageAdvice {
  if (windowTokens <= 0) return { pct: 0, level: 'ok' };
  return adviceFromPct((contextTokens / windowTokens) * 100);
}

function adviceFromPct(rawPct: number): ContextUsageAdvice {
  const pct = Math.min(100, Math.max(0, Math.round(rawPct)));
  if (pct >= CONTEXT_HIGH_PCT) return { pct, level: 'high' };
  return { pct, level: pct >= CONTEXT_WARN_PCT ? 'warn' : 'ok' };
}

// Lo que ENSEÑA el panel de Contexto y la barra de estado: el desglose real del CLI
// si lo hay; si no (conversacion reabierta sin proceso), la estimacion desde la transcripcion con la
// ventana del modelo, MARCADA como estimada. El aviso sale del mismo sitio: el `percentage` del CLI o
// la ventana del modelo — nunca 200k fijo, que con Opus 1M avisaba al 70 % con un 14 % real.
export interface ContextEstimate {
  readonly contextTokens: number;
  readonly tokensOut: number;
  readonly model: string;
}

export interface ResolvedContext {
  readonly info: ContextInfo;
  readonly estimated: boolean;
  readonly advice: ContextUsageAdvice;
}

export function resolveContext(usage: ContextUsage | undefined, estimate: ContextEstimate): ResolvedContext {
  if (usage !== undefined && usage.maxTokens > 0) {
    return { info: contextInfoFromUsage(usage, estimate.tokensOut, estimate.model), estimated: false, advice: adviceFromPct(usage.percentage) };
  }
  return {
    info: toContextInfo(estimate.contextTokens, estimate.tokensOut, estimate.model),
    estimated: true,
    advice: contextUsageAdvice(estimate.contextTokens, contextWindowForModel(estimate.model)),
  };
}

// Tamano de contexto vivo actual = contextTokens del ultimo punto de la serie (0 si no hay puntos).
export function currentContextTokens(points: readonly ContextSizePoint[]): number {
  return points.length === 0 ? 0 : (points[points.length - 1]?.contextTokens ?? 0);
}

// % de la ventana ocupado para la sublínea de la pestaña: entero en [0,100], o null si el CLI aún no
// lo ha dado o no sabe el tamaño de la ventana.
export function contextPctOf(usage: ContextUsage | undefined): number | null {
  if (usage === undefined || usage.maxTokens <= 0 || !Number.isFinite(usage.percentage)) return null;
  return Math.min(100, Math.max(0, Math.round(usage.percentage)));
}

// Umbrales del color del anillo de contexto bajo el prompt: aviso desde el 80 %, peligro desde el 95 %.
export const RING_WARN_PCT = 80;
export const RING_DANGER_PCT = 95;

export type RingTone = 'normal' | 'warn' | 'danger';

export function ringToneFor(pct: number): RingTone {
  if (pct >= RING_DANGER_PCT) return 'danger';
  return pct >= RING_WARN_PCT ? 'warn' : 'normal';
}

// Arco de un anillo SVG de radio `radius` que representa `pct` (acotado a 0–100): longitud de la circunferencia y
// del trozo lleno, para `strokeDasharray`.
export function ringDashFor(pct: number, radius: number): { circumference: number; filled: number } {
  if (!Number.isFinite(pct)) throw new Error(`ringDashFor: porcentaje no finito (${pct})`);
  const circumference = 2 * Math.PI * radius;
  return { circumference, filled: (circumference * Math.min(100, Math.max(0, pct))) / 100 };
}
