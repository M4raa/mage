import { formatTokensShort, occupiedCategories } from '../contextView';
import { useT } from '../../i18n/uiLanguage';
import type { ContextUsage } from '@shared/events';
import type { ContextInfo } from '../types';

// Uso / ventana, barra y categorías ocupadas: lo pinta el panel de Contexto. Los nombres de categoría son tal cual
// los da el CLI, sin traducir: coinciden con `/context`.
export function ContextBreakdown({
  usage,
  context,
  estimated = false,
  noBreakdownNote,
}: {
  readonly usage: ContextUsage | undefined;
  readonly context: ContextInfo;
  readonly estimated?: boolean;
  // Texto cuando el CLI no da desglose por categorías (Codex): sustituye al genérico.
  readonly noBreakdownNote?: string;
}): React.JSX.Element {
  const t = useT();
  const categories = usage === undefined ? [] : occupiedCategories(usage);
  return (
    <div data-context-breakdown={estimated ? 'estimado' : 'cli'} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-[8px] text-mg-body2">
        <span>
          {t('chat.context.used')}
          {estimated && <span className="pl-[6px] text-mg-muted">{t('chat.context.estimatedTag')}</span>}
        </span>
        <span className="text-mg-ter" style={{ fontVariantNumeric: 'tabular-nums' }}>
          <span data-context-figure className="text-ui-hero font-semibold leading-none tracking-[-.02em] text-mg-text">{context.usedTokens}</span>
          {` / ${context.maxTokens} · `}
          {context.compactWindow === undefined ? `${context.usedPct}%` : <span data-context-compact={context.compactWindow}>{t('chat.context.untilCompact', { pct: context.usedPct, window: context.compactWindow })}</span>}
        </span>
      </div>
      <div className="h-[3px] rounded-[2px] bg-mg-track">
        <div className="h-full rounded-[2px] bg-mg-fill" style={{ width: `${context.usedPct}%` }} />
      </div>
      {categories.length === 0 ? (
        <div className="text-mg-ter">{noBreakdownNote ?? (estimated ? t('chat.context.noBreakdownNoSession') : t('chat.context.noBreakdownYet'))}</div>
      ) : (
        <div className="flex flex-col gap-[4px] border-t border-mg-border-subtle pt-[7px]">
          {categories.map((category) => (
            <div key={category.name} data-context-category={category.name} className="flex justify-between">
              <span className="truncate text-mg-body2">{category.name}</span>
              <span className="flex-none pl-[8px] text-mg-ter">{formatTokensShort(category.tokens)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
