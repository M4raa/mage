import { useT } from '../../i18n/uiLanguage';
import { severityForPct, type UsageSeverity, type UsageThresholds } from '../usageView';

// Una ventana del plan en pequeño: nombre, lo gastado y una barra con la raya del tope de aviso (solo la semanal la lleva).
// Es la de las superficies compactas (emergente de la barra de estado y menú del avatar); la página de una cuenta y el panel
// Uso dibujan la línea de tiempo entera.

const FULL_PCT = 100;
const SEVERITY_FILL: Readonly<Record<UsageSeverity, string | undefined>> = { ok: undefined, warn: 'var(--mg-warn)', critical: 'var(--mg-crit)' };

export interface UsageBarProps {
  // Marca de la ventana en el DOM: `5h` o `7d`.
  readonly windowId: '5h' | '7d';
  readonly label: string;
  readonly pct: number;
  // Lo que se lee a la derecha del nombre («45 %», «45 % · reset 14:32»).
  readonly value: string;
  readonly accent: string;
  readonly thresholds?: UsageThresholds;
  // Tope de aviso: pinta su raya y marca la barra con `data-weekly-cap`.
  readonly cap?: number;
  // Una sola fila: etiqueta, barra y valor a la derecha. Sin ella, nombre y valor arriba y la barra debajo.
  readonly inline?: boolean;
}

export function UsageBar({ windowId, label, pct, value, accent, thresholds, cap, inline = false }: UsageBarProps): React.JSX.Element {
  const t = useT();
  const shown = Number.isFinite(pct) ? Math.max(0, Math.min(FULL_PCT, Math.round(pct))) : 0;
  const severity = severityForPct(shown, thresholds);
  const meter = (
    <div role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={FULL_PCT} aria-valuenow={shown} aria-valuetext={t('accountsUsage.remaining.used', { pct: shown })} className={`relative h-[5px] rounded-full bg-mg-track ${inline ? 'min-w-0 flex-1' : ''}`}>
      <div className="h-full min-w-[2px] rounded-full" style={{ width: `${shown}%`, background: SEVERITY_FILL[severity] ?? accent }} />
      {cap !== undefined && <span aria-hidden="true" title={t('accountsUsage.ledger.cap', { pct: cap })} className="absolute -bottom-[3px] -top-[3px] w-[2px] -translate-x-1/2 rounded-[1px] bg-mg-text" style={{ left: `${cap}%` }} />}
    </div>
  );
  if (inline) {
    return (
      <div data-usage-window={windowId} data-usage-severity={severity} data-weekly-cap={cap} className="flex min-w-0 items-center gap-[8px] text-ui-sm">
        <span data-usage-label="true" className="w-[18px] shrink-0 tabular-nums text-mg-muted">{label}</span>
        {meter}
        <span data-usage-value="true" className="shrink-0 tabular-nums text-mg-text">{value}</span>
      </div>
    );
  }
  return (
    <div data-usage-window={windowId} data-usage-severity={severity} data-weekly-cap={cap} className="flex min-w-0 flex-col gap-[5px]">
      <div className="flex items-baseline gap-[6px] text-ui-sm">
        <span data-usage-label="true" className="text-mg-muted">{label}</span>
        <span data-usage-value="true" className="ml-auto truncate tabular-nums text-mg-text">{value}</span>
      </div>
      {meter}
    </div>
  );
}
