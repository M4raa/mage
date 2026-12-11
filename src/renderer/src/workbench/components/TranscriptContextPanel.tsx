import { useMemo } from 'react';
import { Icon } from './Icon';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import type { Translate } from '@shared/i18n/translator';
import { usePaneTranscriptStore } from '../paneContext';
import { useActiveTranscriptSessionId } from '../useActiveTranscript';
import {
  CATEGORY_LABEL_KEY,
  aggregateTokenUsage,
  buildContextSizeSeries,
  countCompactBoundaries,
  currentContextTokens,
  providerUsageCategoryTotals,
  resolveContext,
  toTokenCategoryShares,
  type ContextUsageAdvice,
  type TokenCategoryKey,
  type TokenCategoryShare,
} from '../contextView';
import { ContextEvolutionChart } from './ContextEvolutionChart';
import { ContextBreakdown } from './ContextBreakdown';
import { Hint } from './TranscriptHint';
import { AGY_PROVIDER_ID, CODEX_PROVIDER_ID } from '@shared/providers';
import { formatDecimal, formatInteger } from '../../i18n/format';
import { turnUsageCounters } from '../engineBlocks';
import type { ProcessUsage } from '@shared/ipc';
import { useProcessUsage } from '../useProcessUsage';
import { PROCESS_USAGE_POLL_MS, cpuFractionDigits } from '../processUsageView';
import { formatSize } from '../conversationList';

// Color fijo por categoría (orden fijo, nunca por rango). Tokens `dataviz` slots 1-4 como variables CSS del tema
// (conmutan claro/oscuro): cada barra además lleva su etiqueta, así que la identidad nunca es solo el color.
const CATEGORY_COLOR: Readonly<Record<TokenCategoryKey, string>> = {
  input: 'var(--mg-chart-1)', // slot 1 blue
  output: 'var(--mg-chart-2)', // slot 2 green
  cacheCreation: 'var(--mg-chart-3)', // slot 3 magenta
  cacheRead: 'var(--mg-chart-4)', // slot 4 yellow
};

// Sobre los `entries` ya cargados por el transcriptStore muestra la atribución de tokens por categoría y la
// evolución del tamaño de contexto con marca de compactación. Presentación pura: no dispara ninguna lectura.
export function TranscriptContextPanel(): React.JSX.Element {
  const t = useT();
  // La sesión a mostrar, no la viva: al abrir una conversación del historial no hay proceso del CLI todavía
  // (arranca perezoso al primer mensaje) y el panel diría «Sin conversación activa» sobre una conversación llena.
  // Ver `useActiveTranscript.ts`.
  const shownSessionId = useActiveTranscriptSessionId();
  const hasSession = shownSessionId !== undefined;
  // Compactar SI necesita sesion viva: es una accion sobre el proceso, no sobre el fichero.
  const hasLiveSession = useWorkbenchStore((s) => s.sessionIdByChat[s.activeTabId] !== undefined);
  const isClaude = useWorkbenchStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.provider === 'claude');
  const compactActiveSession = useWorkbenchStore((s) => s.compactActiveSession);
  // El store de la pestaña activa: este panel vive fuera del centro, así que `usePaneTabId` devuelve la activa
  // (los paneles globales siguen a la pestaña activa).
  const useTranscriptStore = usePaneTranscriptStore();
  const entries = useTranscriptStore((s) => s.entries);
  const errorMessage = useTranscriptStore((s) => s.errorMessage);
  const isFinal = useTranscriptStore((s) => s.isFinal);
  const refresh = useTranscriptStore((s) => s.refresh);

  // La ocupación de la ventana: el desglose que reporta el CLI, el mismo de la barra de estado; sin sesión viva, la
  // estimación de la transcripción marcada como tal.
  const usage = useWorkbenchStore((s) => s.contextUsageByChat[s.activeTabId]);
  const model = useWorkbenchStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.model ?? '');
  const totals = useMemo(() => aggregateTokenUsage(entries), [entries]);
  const shares = useMemo(() => toTokenCategoryShares(totals), [totals]);
  const series = useMemo(() => buildContextSizeSeries(entries), [entries]);
  const context = useMemo(
    () => resolveContext(usage, { contextTokens: currentContextTokens(series), tokensOut: totals.outputTokens, model }),
    [usage, series, totals.outputTokens, model],
  );

  const provider = useWorkbenchStore((s) => s.tabs.find((t) => t.id === s.activeTabId)?.provider);
  // Codex y agy no dejan una transcripción de Claude ni dan el desglose de su contexto: el panel se alimenta del uso
  // que informa cada turno (y, en Codex, del tamaño de su ventana), con o sin sesión abierta.
  if (provider === CODEX_PROVIDER_ID || provider === AGY_PROVIDER_ID) return <ProviderContextPanel provider={provider} />;
  if (!hasSession) {
    return (
      <div className="flex flex-col">
        <Hint text={t('chat.context.emptyHint')} />
        <div className="px-[14px] pb-[14px] text-ui-md">
          <ProcessUsageSection />
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-[16px] p-[14px] text-ui-md">
      <LastTurnUsageRow />
      {context.advice.level !== 'ok' && (
        <ContextAdvisor
          advice={context.advice}
          // Compactar actúa sobre el proceso del CLI, no sobre el fichero: sin sesión viva no hay a quién
          // mandárselo y el botón se va.
          canCompact={isClaude && hasLiveSession}
          onCompact={() => void compactActiveSession()}
        />
      )}
      <section data-context-window="true" className="flex flex-col gap-[8px]">
        <div className="text-ui-2xs font-medium text-mg-ter">{t('chat.context.windowTitle')}</div>
        <ContextBreakdown usage={context.estimated ? undefined : usage} context={context.info} estimated={context.estimated} />
      </section>
      <ProcessUsageSection />
      <ConsumedTokens entries={entries.length} isFinal={isFinal} errorMessage={errorMessage} refresh={refresh} totalTokens={totals.totalTokens}>
        {shares.map((share) => (
          <CategoryBar key={share.key} share={share} />
        ))}
      </ConsumedTokens>
      {totals.totalTokens > 0 && (
        <section className="flex flex-col gap-[8px] border-t border-mg-border-subtle pt-[12px]">
          <div className="text-ui-2xs font-medium text-mg-ter">{t('chat.context.evolutionTitle')}</div>
          <ContextEvolutionChart points={series} />
          <CompactionNote count={countCompactBoundaries(entries)} />
        </section>
      )}
    </div>
  );
}

// «Tokens del último turno». Sin dato del proveedor, no se pinta.
function LastTurnUsageRow(): React.JSX.Element | null {
  const t = useT();
  const usage = useWorkbenchStore((s) => s.lastTurnUsageByChat[s.activeTabId]);
  const counters = usage === undefined ? null : turnUsageCounters(usage);
  if (counters === null) return null;
  return (
    <div data-last-turn-usage="true" className="text-ui-sm text-mg-body2" style={{ fontVariantNumeric: 'tabular-nums' }}>
      {t('chat.context.lastTurnUsage', { counters })}
    </div>
  );
}

// Panel de Contexto de una pestaña de Codex o agy: ocupación de la ventana y tokens acumulados que Mage ha visto de la
// conversación (los guarda con ella; el CLI no los guarda en su historial).
function ProviderContextPanel({ provider }: { readonly provider: string }): React.JSX.Element {
  const t = useT();
  const tabId = useWorkbenchStore((s) => s.activeTabId);
  const usage = useWorkbenchStore((s) => s.contextUsageByChat[tabId]);
  const totals = useWorkbenchStore((s) => s.providerUsageByChat[tabId]);
  const model = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId)?.model ?? '');
  const context = usage !== undefined && usage.maxTokens > 0 ? resolveContext(usage, { contextTokens: 0, tokensOut: totals?.outputTokens ?? 0, model }) : null;
  const shares = totals === undefined ? [] : toTokenCategoryShares(providerUsageCategoryTotals(totals));
  const totalTokens = totals === undefined ? 0 : providerUsageCategoryTotals(totals).totalTokens;
  const name = provider === AGY_PROVIDER_ID ? 'agy' : 'Codex';
  return (
    <div data-provider-context-panel={provider} className="flex flex-col gap-[16px] p-[14px] text-ui-md">
      <LastTurnUsageRow />
      {context !== null && context.advice.level !== 'ok' && (
        <ContextAdvisor advice={context.advice} canCompact={false} onCompact={() => undefined} />
      )}
      <section data-context-window="true" className="flex flex-col gap-[8px]">
        <div className="text-ui-2xs font-medium text-mg-ter">{t('chat.context.windowTitle')}</div>
        {context !== null && <ContextBreakdown usage={usage} context={context.info} noBreakdownNote={t('chat.context.noBreakdown', { name })} />}
        {context === null && totals !== undefined && (
          <div className="text-mg-body2">
            {t('chat.context.lastPrompt')} <span style={{ fontVariantNumeric: 'tabular-nums' }}>{formatInteger(totals.lastInputTokens)}</span>{' '}
            {t('chat.context.windowSizeUnknown', { name })}
          </div>
        )}
        {context === null && totals === undefined && <div className="text-mg-ter">{t('chat.context.noSavedUsageProvider', { name })}</div>}
      </section>
      <ProcessUsageSection />
      <section className="flex flex-col gap-[10px] border-t border-mg-border-subtle pt-[12px]">
        <div className="flex items-center justify-between">
          <span className="text-ui-2xs font-medium text-mg-ter">{t('chat.context.consumedTitle')}</span>
          {totals !== undefined && (
            <span className="text-ui-xs text-mg-body" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {formatInteger(totalTokens)} {t('chat.context.tokensUnit')}
            </span>
          )}
        </div>
        {totals === undefined ? <div className="text-ui-sm text-mg-ter">{t('chat.context.noSavedUsage')}</div> : shares.map((share) => <CategoryBar key={share.key} share={share} />)}
        <div className="text-ui-xs text-mg-muted">{t('chat.context.seenByMage')}</div>
      </section>
    </div>
  );
}

// Lo facturado en toda la conversación, que no es la ocupación. Sus estados de lectura no ocultan la ventana de arriba.
function ConsumedTokens({
  entries,
  isFinal,
  errorMessage,
  refresh,
  totalTokens,
  children,
}: {
  readonly entries: number;
  readonly isFinal: boolean;
  readonly errorMessage: string | null;
  readonly refresh: () => void;
  readonly totalTokens: number;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const t = useT();
  const hint = consumedTokensHint(t, { entries, isFinal, errorMessage, totalTokens });
  return (
    <section className="flex flex-col gap-[10px] border-t border-mg-border-subtle pt-[12px]">
      <div className="flex items-center justify-between">
        <span className="text-ui-2xs font-medium text-mg-ter">{t('chat.context.consumedTitle')}</span>
        <div className="flex items-center gap-[8px]">
          {hint === null && (
            <span className="text-ui-xs text-mg-body" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {formatInteger(totalTokens)} {t('chat.context.tokensUnit')}
            </span>
          )}
          <button
            onClick={refresh}
            data-tip={t('chat.transcript.refresh')}
            className="flex h-5 w-5 items-center justify-center rounded-[5px] text-mg-muted hover:bg-mg-hover hover:text-mg-body"
          >
            ⟳
          </button>
        </div>
      </div>
      {hint === null ? children : <div className="text-ui-sm text-mg-ter">{hint}</div>}
    </section>
  );
}

function consumedTokensHint(
  t: Translate,
  state: { readonly entries: number; readonly isFinal: boolean; readonly errorMessage: string | null; readonly totalTokens: number },
): string | null {
  if (state.errorMessage !== null) return t('chat.transcript.readError', { error: state.errorMessage });
  if (!state.isFinal && state.totalTokens === 0) return t('chat.transcript.loading');
  if (state.entries === 0) return t('chat.transcript.empty');
  if (state.totalTokens === 0) return t('chat.context.noUsageData');
  return null;
}

// Aviso de ocupación de la ventana de contexto. No invasivo: informa del % y ofrece
// compactar la sesion (/compact). warn = ambar, high = rojo.
function ContextAdvisor({
  advice,
  canCompact,
  onCompact,
}: {
  readonly advice: ContextUsageAdvice;
  readonly canCompact: boolean;
  readonly onCompact: () => void;
}): React.JSX.Element {
  const t = useT();
  const high = advice.level === 'high';
  const skin = high ? 'border-mg-danger-border bg-mg-danger-bg text-mg-danger' : 'border-mg-warn-border bg-mg-warn-bg text-mg-warn-text';
  return (
    <div className={`flex flex-col gap-[8px] rounded-mg-card border p-[10px_12px] ${skin}`}>
      <div className="text-ui-md leading-[1.5]">
        <span className="font-bold">{t('chat.context.advisorLevel', { pct: advice.pct })}</span>{' '}
        {high ? t('chat.context.advisorHigh') : t('chat.context.advisorWarn')}
      </div>
      {canCompact && (
        <div className="flex items-center gap-[8px]">
          <button
            onClick={onCompact}
            data-tip={t('chat.context.compactTip')}
            className="rounded-mg-ctl border border-mg-border-emph px-[10px] py-[4px] text-ui-sm text-mg-body2 hover:bg-mg-hover"
          >
            <Icon name="compress" size={12} /> {t('chat.context.compactNow')}
          </button>
        </div>
      )}
    </div>
  );
}

function CategoryBar({ share }: { readonly share: TokenCategoryShare }): React.JSX.Element {
  const t = useT();
  const color = CATEGORY_COLOR[share.key];
  return (
    <div className="flex flex-col gap-[5px]">
      <div className="flex items-center justify-between text-ui-sm">
        <span className="flex items-center gap-[6px] truncate text-mg-ter">
          <span className="h-[8px] w-[8px] shrink-0 rounded-[2px]" style={{ background: color }} />
          {t(CATEGORY_LABEL_KEY[share.key])}
        </span>
        <span className="text-mg-body" style={{ fontVariantNumeric: 'tabular-nums' }}>
          {share.pct}% · {formatInteger(share.tokens)}
        </span>
      </div>
      <div className="h-[4px] rounded-[2px] bg-mg-track">
        <div className="h-full rounded-[2px]" style={{ width: `${share.pct}%`, background: color }} />
      </div>
    </div>
  );
}

function CompactionNote({ count }: { readonly count: number }): React.JSX.Element {
  const t = useT();
  if (count === 0) return <div className="text-ui-xs text-mg-muted">{t('chat.context.noCompactions')}</div>;
  return (
    <div className="flex items-center gap-[6px] text-ui-xs text-mg-ter">
      <span style={{ color: 'var(--mg-chart-event)' }}>⟲</span>
      {t('chat.context.compactionsDetected', { count })}
    </div>
  );
}

const NO_VALUE = '—';
const MS_PER_SECOND = 1000;
const NOT_RUNNING: ProcessUsage = { status: 'no-process', reason: 'not-running' };

// CPU y RAM del agente de la pestaña activa y de sus hijos. Se mide solo mientras esta sección está montada (el panel
// se ve) y la ventana está visible; sin sesión viva no hay nada que medir.
function ProcessUsageSection(): React.JSX.Element {
  const t = useT();
  const sessionId = useWorkbenchStore((s) => s.sessionIdByChat[s.activeTabId]);
  const sampled = useProcessUsage(sessionId);
  const usage = sessionId === undefined ? NOT_RUNNING : sampled;
  return (
    <section data-process-usage={usage?.status ?? 'measuring'} className="flex flex-col gap-[8px] border-t border-mg-border-subtle pt-[12px]">
      <div className="text-ui-2xs font-medium text-mg-ter" data-tip={t('chat.context.processUsage.tooltip', { seconds: PROCESS_USAGE_POLL_MS / MS_PER_SECOND })}>
        {t('chat.context.processUsage.title')}
      </div>
      <ProcessUsageBody usage={usage} />
    </section>
  );
}

function ProcessUsageBody({ usage }: { readonly usage: ProcessUsage | null }): React.JSX.Element {
  const t = useT();
  if (usage === null) return <div className="text-ui-sm text-mg-ter">{t('chat.context.processUsage.measuring')}</div>;
  if (usage.status === 'unavailable') return <div className="text-ui-sm text-mg-ter" data-tip={usage.reason}>{t('chat.context.processUsage.unavailable')}</div>;
  if (usage.status === 'no-process') {
    return <div className="text-ui-sm text-mg-ter">{t(usage.reason === 'in-app' ? 'chat.context.processUsage.inApp' : 'chat.context.processUsage.notRunning')}</div>;
  }
  return (
    <div className="flex flex-col gap-[6px] text-ui-sm" style={{ fontVariantNumeric: 'tabular-nums' }}>
      <div className="flex items-center gap-[12px] text-mg-body">
        <span><span className="text-mg-ter">{t('chat.context.processUsage.cpu')}</span> <span data-process-usage-cpu="true">{formatCpu(usage.cpuPct, t)}</span></span>
        <span><span className="text-mg-ter">{t('chat.context.processUsage.memory')}</span> <span data-process-usage-memory="true">{formatSize(usage.memoryBytes)}</span></span>
      </div>
      <details data-process-usage-list="true">
        <summary className="cursor-pointer text-mg-body2" data-process-usage-count={usage.processes.length}>
          {t('chat.context.processUsage.processCount', { count: usage.processes.length })}
        </summary>
        <ul className="mt-[4px] flex flex-col gap-[2px]">
          {usage.processes.map((proc) => (
            <li key={proc.pid} data-process-usage-pid={proc.pid} className="flex items-center gap-[8px] text-ui-xs text-mg-body2">
              <span className="min-w-0 flex-1 truncate" title={`${proc.name} · PID ${proc.pid}`}>{proc.name}</span>
              <span>{formatCpu(proc.cpuPct, t)}</span>
              <span className="w-[64px] text-right">{proc.memoryBytes === null ? NO_VALUE : formatSize(proc.memoryBytes)}</span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function formatCpu(pct: number | null, t: Translate): string {
  if (pct === null) return NO_VALUE;
  return t('chat.context.processUsage.cpuValue', { pct: formatDecimal(pct, cpuFractionDigits(pct)) });
}
