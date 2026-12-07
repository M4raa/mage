import { resolvePanelDefinitions } from '../panels/panelRegistry';
import { usePanelLayoutStore } from '../panelLayoutStore';
import { useT } from '../../i18n/uiLanguage';
import { SplitZones } from './dock/DockZone';

const BORDER = 'border-t border-mg-border';

// Borde inferior compartido: `a` = mitad izquierda, `b` = mitad derecha, lado a lado si ambas tienen algo abierto,
// con divisor de reparto (ver SplitZones). Sin stripe propia: el icono vive en las barras laterales (AccountRail
// para `a`, RightDock para `b`) y el panel aquí. Ningún panel del catálogo tiene `defaultAnchor: 'bottom'`, así que
// en una instalación nueva el borde no se pinta hasta que se mueve un panel aquí con el menú de mover panel.
export function BottomDock(): React.JSX.Element | null {
  const t = useT();
  const stripe = usePanelLayoutStore((s) => s.layout.stripes.bottom);

  const zoneAPanels = resolvePanelDefinitions(stripe.a.panelIds);
  const zoneBPanels = resolvePanelDefinitions(stripe.b.panelIds);
  if (zoneAPanels.length === 0 && zoneBPanels.length === 0) return null; // ningun pane que pintar

  return (
    <SplitZones
      anchor="bottom"
      stripe={stripe}
      borderClassNameA={BORDER}
      borderClassNameB={BORDER}
      resizeAriaLabelA={t('menu.dock.resizeBottomLeft')}
      resizeAriaLabelB={t('menu.dock.resizeBottomRight')}
      splitAriaLabel={t('menu.dock.resizeSplitBottom')}
      className="flex-1"
    />
  );
}
