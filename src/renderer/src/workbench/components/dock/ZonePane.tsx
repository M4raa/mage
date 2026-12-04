import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { isStackedZone, type Anchor, type PanelId, type ZoneKey } from '@shared/panelLayout';
import type { PanelDefinition } from '../../panels/panelRegistry';
import { focusFirst, useDialogA11y } from '../../a11y/useDialogA11y';
import { usePanelLayoutStore } from '../../panelLayoutStore';
import { PANEL_CONTENT_VARIANTS } from '../../motionPresets';
import { DOCK_ZONE_SIZE_VAR } from './ZoneResizeHandle';
import { Icon } from '../Icon';
import { PANEL_ICON_PX } from './Stripe';
import { StackedPanels } from './StackedPanels';

// Cabecera de una zona con varios paneles: 42 px con el título en grande. Abajo mide 36 px y el título va como
// la pestaña activa (sin pestañas propias: el icono de la barra lateral sigue siendo el selector).
const ZONE_HEADER_CLASS = 'h-[42px]';
const ZONE_TITLE_CLASS = 'truncate text-ui-xl font-semibold text-mg-text';
const BOTTOM_HEADER_CLASS = 'h-[36px]';
const BOTTOM_TITLE_CLASS = 'truncate rounded-mg-ctl bg-mg-sel px-[10px] py-[3px] text-ui-lg font-medium text-mg-text';

export interface ZonePaneProps {
  readonly zoneRef: React.RefObject<HTMLDivElement | null>;
  readonly anchor: Anchor;
  readonly zone: ZoneKey;
  readonly panels: readonly PanelDefinition[]; // ya resueltos, en el orden de panelIds de la zona
  readonly activePanelId: PanelId;
  readonly sizePx: number;
  readonly borderClassName: string;
}

// Sin pestañas propias: cambiar de panel activo es cosa del icono de la stripe; la cabecera solo muestra el
// título del activo. Dos mecanismos de foco:
// 1) Escape dentro del pane cierra la zona y devuelve el foco al icono que la abrió (useDialogA11y, sin robar el
//    foco al montar ni atrapar Tab: un panel de dock no es modal).
// 2) El foco entra al primer elemento focusable solo si `activePanelId` coincide con el `pendingFocusPanelId`
//    del store (acción explícita). Se ata a `activePanelId` y no al montaje porque cambiar de panel activo en
//    una zona abierta no remonta el componente.
export function ZonePane({ zoneRef, anchor, zone, panels, activePanelId, sizePx, borderClassName }: ZonePaneProps): React.JSX.Element {
  const togglePanel = usePanelLayoutStore((s) => s.togglePanel);
  const consumePendingFocus = usePanelLayoutStore((s) => s.consumePendingFocus);

  const closeZone = (): void => togglePanel(anchor, zone, activePanelId);
  const dialogRef = useDialogA11y({ onClose: closeZone, stealFocusOnMount: false, trapTab: false });

  useEffect(() => {
    if (!consumePendingFocus(activePanelId)) return;
    const node = zoneRef.current;
    if (node !== null) focusFirst(node);
    // consumePendingFocus es estable (accion de Zustand); solo debe re-evaluarse si cambia el panel activo.
  }, [activePanelId]);

  const activeDef = panels.find((p) => p.id === activePanelId);
  const dimension = anchor === 'bottom' ? 'height' : 'width';
  const stacked = isStackedZone(anchor, zone);

  return (
    <div
      ref={(node) => {
        zoneRef.current = node;
        dialogRef.current = node;
      }}
      // Anclas estables para `pnpm verify:gui`: con varias zonas abiertas ningún selector de rol o texto
      // identifica el pane que muestra este panel. Ningún otro código de producción las usa.
      data-zone-pane={`${anchor}-${zone}`}
      data-active-panel={activePanelId}
      // Solo lee la variable; la define la raíz de SplitZones, común a las dos zonas del borde.
      style={{ [dimension]: `var(${DOCK_ZONE_SIZE_VAR}, ${sizePx}px)` } as React.CSSProperties}
      className={`mg-island flex min-h-0 min-w-0 flex-col overflow-hidden bg-mg-panel ${borderClassName}`}
    >
      {/* Solo con más de un panel en la zona: con uno solo, su propio contenido ya dice de qué va. */}
      {!stacked && panels.length > 1 && activeDef !== undefined && (
        <div className={`flex shrink-0 items-center gap-[8px] border-b border-mg-border px-[14px] ${anchor === 'bottom' ? BOTTOM_HEADER_CLASS : ZONE_HEADER_CLASS}`}>
          <Icon name={activeDef.icon} size={PANEL_ICON_PX} className="text-mg-ter" />
          <span className={anchor === 'bottom' ? BOTTOM_TITLE_CLASS : ZONE_TITLE_CLASS}>{activeDef.title}</span>
        </div>
      )}
      {/* El ancho o alto de la zona (DOCK_ZONE_SIZE_VAR) no se anima: toca la matemática flex de
          SplitZones/DockZone y podría descuadrar el resize. Se anima el contenido: `key={activePanelId}` hace
          que AnimatePresence trate el cambio de panel como «entra uno, sale otro». */}
      <div className="relative min-h-0 flex-1 overflow-hidden">
        {stacked ? (
          <StackedPanels panels={panels} />
        ) : (
          <AnimatePresence mode="popLayout">
            <motion.div
              key={activePanelId}
              variants={PANEL_CONTENT_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
              className="absolute inset-0 overflow-y-auto"
            >
              {activeDef?.render()}
            </motion.div>
          </AnimatePresence>
        )}
      </div>
    </div>
  );
}
