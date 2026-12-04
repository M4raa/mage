import { useT } from '../../i18n/uiLanguage';
import { paceNote, timelineAxisLabels, weeklyThresholds, windowTimeline, type WindowKind } from '../usageAccountModel';
import { windowMeter, type Meter } from '../usageCharts';
import { FIVE_HOUR_WINDOW_MS, SEVEN_DAY_WINDOW_MS, type UsageSeverity } from '../usageView';
import { SeverityNote } from './UsageBreakdowns';

// Una ventana del plan como línea de tiempo: el ancho de la pista es la duración de la ventana, el relleno lo gastado, la
// raya «ahora» lo que lleva pasado y, en la semanal, la raya discontinua del tope de aviso de la cuenta. La reutiliza el panel Uso.

const WINDOW_MS: Readonly<Record<WindowKind, number>> = { fiveHour: FIVE_HOUR_WINDOW_MS, weekly: SEVEN_DAY_WINDOW_MS };
const LABEL_KEY = { fiveHour: 'accountsUsage.timeline.fiveHour', weekly: 'accountsUsage.timeline.weekly' } as const;
const ACCENT_SHARE_PCT = 78;
const SEVERITY_FILL: Readonly<Record<Exclude<UsageSeverity, 'ok'>, string>> = { warn: 'var(--mg-warn)', critical: 'var(--mg-crit)' };

export interface WindowTimelineProps {
  readonly kind: WindowKind;
  readonly pct: number;
  readonly resetsAt: number | null;
  readonly now: number;
  // Color de la cuenta: el relleno cuando no hay nada que avisar.
  readonly accent: string;
  // Tope de aviso de la cuenta; solo tiene sentido en la semanal.
  readonly capPct?: number;
}

export function WindowTimeline({ kind, pct, resetsAt, now, accent, capPct }: WindowTimelineProps): React.JSX.Element {
  const t = useT();
  const cap = kind === 'weekly' ? capPct : undefined;
  const meter = windowMeter({ utilization: pct, resetsAt }, cap === undefined ? undefined : weeklyThresholds(cap));
  const timeline = windowTimeline({ pct, resetsAt, windowMs: WINDOW_MS[kind], now });
  const axis = timelineAxisLabels(timeline.startsAt, timeline.resetsAt, kind);
  const label = t(LABEL_KEY[kind]);
  return (
    <div data-window-timeline={kind} data-used={meter.usedPct} data-remaining={meter.remainingPct} data-severity={meter.severity} className="flex min-w-0 flex-col gap-[7px]">
      <TimelineHeader label={label} cap={cap} usedPct={meter.usedPct} />
      <TimelineTrack label={label} meter={meter} elapsedPct={timeline.elapsedPct === null ? null : Math.round(timeline.elapsedPct)} cap={cap} accent={accent} />
      <div className="flex justify-between font-mono text-ui-xs tabular-nums text-mg-muted">
        <span>{axis.from}</span>
        <span>{axis.to}</span>
      </div>
      <p data-pace-note="true" className="text-ui-md leading-[1.45] text-mg-body2">{paceNote(timeline, now, kind === 'weekly')}</p>
      <SeverityNote severity={meter.severity} />
    </div>
  );
}

function TimelineHeader({ label, cap, usedPct }: { readonly label: string; readonly cap: number | undefined; readonly usedPct: number }): React.JSX.Element {
  const t = useT();
  return (
    // `flex-wrap` y textos sin partir: en el panel Uso (≈250 px) el porcentaje baja a su línea en vez de partir las palabras.
    <div className="mb-[12px] flex flex-wrap items-baseline gap-x-[8px] gap-y-[2px]">
      <span className="whitespace-nowrap text-ui-md text-mg-sec">{label}</span>
      {cap !== undefined && (
        <span className="flex items-center gap-[5px] whitespace-nowrap text-ui-sm text-mg-warn-text">
          <i aria-hidden="true" className="h-[10px] w-0 border-l-2 border-dashed border-mg-text" />
          {t('accountsUsage.timeline.cap', { pct: cap })}
        </span>
      )}
      <span className="ml-auto whitespace-nowrap text-ui-title font-semibold tabular-nums text-mg-text">{t('accountsUsage.remaining.used', { pct: usedPct })}</span>
    </div>
  );
}

interface TimelineTrackProps {
  readonly label: string;
  readonly meter: Meter;
  readonly elapsedPct: number | null;
  readonly cap: number | undefined;
  readonly accent: string;
}

function TimelineTrack({ label, meter, elapsedPct, cap, accent }: TimelineTrackProps): React.JSX.Element {
  const t = useT();
  const used = elapsedPct === null ? t('accountsUsage.remaining.used', { pct: meter.usedPct }) : t('accountsUsage.timeline.aria', { used: meter.usedPct, elapsed: elapsedPct });
  const valueText = used + (cap === undefined ? '' : t('accountsUsage.timeline.ariaCap', { pct: cap }));
  const fill = meter.severity === 'ok' ? `color-mix(in srgb, ${accent} ${ACCENT_SHARE_PCT}%, transparent)` : SEVERITY_FILL[meter.severity];
  return (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={meter.usedPct} aria-valuetext={valueText} className="relative h-[30px] rounded-mg-ctl bg-mg-track">
      <div className="absolute inset-y-0 left-0 rounded-mg-ctl" style={{ width: `${meter.usedPct}%`, background: fill }} />
      {cap !== undefined && <span data-cap-pct={cap} title={t('accountsUsage.timeline.capTip', { pct: cap })} className="absolute inset-y-0 border-l-2 border-dashed border-mg-text" style={{ left: `${cap}%` }} />}
      {elapsedPct !== null && (
        <span data-now-pct={elapsedPct} className="absolute -inset-y-[5px] -ml-px w-[2px] rounded-[1px] bg-mg-text" style={{ left: `${elapsedPct}%` }}>
          <span className="absolute bottom-[calc(100%+2px)] left-1/2 -translate-x-1/2 whitespace-nowrap text-ui-2xs font-semibold text-mg-text">{t('accountsUsage.timeline.now')}</span>
        </span>
      )}
    </div>
  );
}
