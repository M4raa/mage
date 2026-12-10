import { useT } from '../../i18n/uiLanguage';
import { contextInfoFromUsage, contextPctOf, ringDashFor, ringToneFor, type RingTone } from '../contextView';
import { usePaneTabId } from '../paneContext';
import { useWorkbenchStore } from '../workbenchStore';

// Anillo de 16 px: radio y trazo en unidades del viewBox (el lado). El trazo cabe entero: RADIUS + STROKE / 2 = 8.
const RING_SIZE = 16;
const RING_STROKE = 2;
const RING_RADIUS = 7;

// Color de la parte llena por nivel; el hueco va siempre en el gris de los bordes de control.
const TONE_STROKE: Record<RingTone, string> = {
  normal: 'stroke-mg-body2',
  warn: 'stroke-mg-warn',
  danger: 'stroke-mg-danger',
};

// % de la ventana de contexto de la conversación de este panel, a la derecha del modelo en la línea de debajo del
// input, como un anillo que se llena. El número va en el tooltip y en el nombre accesible; si el CLI compacta antes de
// llenar la ventana del modelo, el tooltip dice las dos.
// Sin dato del CLI todavía, no se pinta.
export function ChatContextIndicator(): React.JSX.Element | null {
  const tabId = usePaneTabId();
  const usage = useWorkbenchStore((s) => s.contextUsageByChat[tabId]);
  const model = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === tabId)?.model ?? '');
  const t = useT();
  const pct = contextPctOf(usage);
  if (pct === null || usage === undefined) return null;
  const { circumference, filled } = ringDashFor(pct, RING_RADIUS);
  const label = t('tabs.subline.context', { pct });
  const info = contextInfoFromUsage(usage, 0, model);
  const detail = info.compactWindow === undefined ? label : `${info.usedTokens} / ${info.maxTokens} · ${t('chat.context.untilCompact', { pct, window: info.compactWindow })}`;
  const ring = { cx: RING_SIZE / 2, cy: RING_SIZE / 2, r: RING_RADIUS, fill: 'none', strokeWidth: RING_STROKE };
  return (
    <span data-chat-context={pct} role="img" aria-label={label} data-tip={`${detail} — ${t('tabs.subline.contextTip')}`} className="inline-flex h-[24px] w-[26px] cursor-help items-center justify-center rounded-mg-ctl transition-colors duration-90 ease-out hover:bg-mg-sel">
      <svg width={RING_SIZE} height={RING_SIZE} viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`} aria-hidden="true" className="-rotate-90">
        <circle {...ring} className="stroke-mg-border-ctrl" />
        <circle {...ring} strokeDasharray={`${filled} ${circumference}`} className={TONE_STROKE[ringToneFor(pct)]} />
      </svg>
    </span>
  );
}
