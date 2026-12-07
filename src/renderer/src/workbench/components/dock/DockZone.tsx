import { useRef } from 'react';
import type { Anchor, PanelId, StripeState, ZoneKey } from '@shared/panelLayout';
import { resolvePanelDefinitions } from '../../panels/panelRegistry';
import { usePanelLayoutStore } from '../../panelLayoutStore';
import { ZonePane } from './ZonePane';
import { DOCK_SPLIT_SIZE_VAR, DOCK_ZONE_SIZE_VAR, ZoneResizeHandle } from './ZoneResizeHandle';

export interface DockZoneProps {
  readonly anchor: Anchor;
  readonly zone: ZoneKey;
  readonly panelIds: readonly PanelId[];
  readonly activePanelId: PanelId | null;
  readonly sizePx: number;
  // Nodo que hospeda la variable CSS del tamaño (la raíz de SplitZones, común a las dos zonas del borde).
  readonly sizeHostRef: React.RefObject<HTMLElement | null>;
  readonly borderClassName: string;
  readonly resizeAriaLabel: string;
}

// Pane + divisor de una zona, orientados según el borde: el divisor va siempre en el lado que mira al centro,
// el único que tiene sentido redimensionar. `null` si la zona está cerrada: no ocupa hueco.
export function DockZone({ anchor, zone, panelIds, activePanelId, sizePx, sizeHostRef, borderClassName, resizeAriaLabel }: DockZoneProps): React.JSX.Element | null {
  const zoneRef = useRef<HTMLDivElement>(null);
  const resizeZone = usePanelLayoutStore((s) => s.resizeZone);
  if (activePanelId === null) return null;

  const pane = (
    <ZonePane
      zoneRef={zoneRef}
      anchor={anchor}
      zone={zone}
      panels={resolvePanelDefinitions(panelIds)}
      activePanelId={activePanelId}
      sizePx={sizePx}
      borderClassName={borderClassName}
    />
  );
  const handle = (
    <ZoneResizeHandle anchor={anchor} sizePx={sizePx} paneRef={sizeHostRef} onCommit={(px) => resizeZone(anchor, px)} ariaLabel={resizeAriaLabel} />
  );

  const containerAxis = anchor === 'bottom' ? 'flex-col' : 'flex-row';
  const handleFirst = anchor !== 'left'; // left: pane luego handle; right/bottom: handle luego pane
  // `flex-1`: sin él la zona solo mide su contenido, el pane no llega al suelo y el divisor se queda igual de
  // corto. El eje que crece lo decide el padre (columna en left/right, fila en bottom).
  return (
    <div className={`flex min-h-0 min-w-0 flex-1 ${containerAxis}`}>
      {handleFirst ? (
        <>
          {handle}
          {pane}
        </>
      ) : (
        <>
          {pane}
          {handle}
        </>
      )}
    </div>
  );
}

export interface SplitZonesProps {
  readonly anchor: Anchor;
  readonly stripe: StripeState;
  readonly borderClassNameA: string;
  readonly borderClassNameB: string;
  readonly resizeAriaLabelA: string;
  readonly resizeAriaLabelB: string;
  readonly splitAriaLabel: string;
  // `flex-1` hace crecer las zonas en el eje libre de su contenedor. LeftDock no lo pide (su columna manda
  // el alto); BottomDock (eje libre: el ancho) y RightDock (comparte flex-col con ContextFooterConnected y
  // se reparte el hueco del footer) sí. Vacío por defecto.
  readonly className?: string;
}

// Las dos zonas de una stripe y el divisor de reparto entre ellas. La zona `a` vive en un envoltorio de tamaño
// fijo (`stripe.splitPx`; alto en left/right, ancho en bottom) solo mientras `b` también está abierta; con `b`
// cerrada ocupa todo el hueco. Está aquí y no en cada dock para no triplicar la lógica.
export function SplitZones({ anchor, stripe, borderClassNameA, borderClassNameB, resizeAriaLabelA, resizeAriaLabelB, splitAriaLabel, className = '' }: SplitZonesProps): React.JSX.Element {
  const resizeSplit = usePanelLayoutStore((s) => s.resizeSplit);
  const splitRef = useRef<HTMLDivElement>(null);
  // La variable del tamaño vive aquí, en la raíz común de las dos zonas, no en cada pane: con un único valor
  // por borde crecen las dos a la vez (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
  const sizeHostRef = useRef<HTMLDivElement>(null);
  const aOpen = stripe.a.activePanelId !== null;
  const bothOpen = aOpen && stripe.b.activePanelId !== null;
  const axisClass = anchor === 'bottom' ? 'flex-row' : 'flex-col';
  // Con 'a' cerrada manda el tamaño de 'b'. Los dos valores persistidos se igualan en el primer
  // resize (ver resizeZone en panelLayoutStore); mientras tanto, uno de los dos es el que se aplica.
  const sizePx = aOpen ? stripe.a.sizePx : stripe.b.sizePx;
  // `0 1` y no `0 0`: `a` no crece (su tamaño lo manda `splitPx`) pero sí puede encoger. Con shrink 0, un
  // `splitPx` guardado con la ventana grande desbordaba al encogerla y ampliaba el área desplazable del
  // documento (ver docs/arquitectura/interfaz.md#invariantes-y-trampas). `splitPx` no se toca: al agrandar la
  // ventana, `a` recupera el reparto que dejó el usuario.
  const aWrapperStyle: React.CSSProperties = bothOpen
    ? { flex: `0 1 var(${DOCK_SPLIT_SIZE_VAR}, ${stripe.splitPx}px)`, [DOCK_SPLIT_SIZE_VAR as string]: `${stripe.splitPx}px` }
    : { flex: '1 1 0%' };

  return (
    <div
      ref={sizeHostRef}
      style={{ [DOCK_ZONE_SIZE_VAR as string]: `${sizePx}px` } as React.CSSProperties}
      className={`flex min-h-0 min-w-0 ${axisClass} ${className}`}
    >
      {aOpen && (
        <div ref={splitRef} className={`flex min-h-0 min-w-0 ${axisClass}`} style={aWrapperStyle}>
          <DockZone anchor={anchor} zone="a" panelIds={stripe.a.panelIds} activePanelId={stripe.a.activePanelId} sizePx={sizePx} sizeHostRef={sizeHostRef} borderClassName={borderClassNameA} resizeAriaLabel={resizeAriaLabelA} />
        </div>
      )}
      {bothOpen && (
        <ZoneResizeHandle
          anchor={anchor}
          axis="split"
          hairline
          sizeVar={DOCK_SPLIT_SIZE_VAR}
          sizePx={stripe.splitPx}
          paneRef={splitRef}
          onCommit={(px) => resizeSplit(anchor, px)}
          ariaLabel={splitAriaLabel}
        />
      )}
      <DockZone anchor={anchor} zone="b" panelIds={stripe.b.panelIds} activePanelId={stripe.b.activePanelId} sizePx={sizePx} sizeHostRef={sizeHostRef} borderClassName={borderClassNameB} resizeAriaLabel={resizeAriaLabelB} />
    </div>
  );
}
