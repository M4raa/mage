import { usePanelLayoutStore } from '../panelLayoutStore';
import { useT } from '../../i18n/uiLanguage';
import { SplitZones } from './dock/DockZone';

// La separación entre «arriba» y «medio» la da el divisor de split de SplitZones (línea de 1 px, ver
// ZoneResizeHandle): un `border-t` en la zona `b` pintaría una segunda línea pegada a la primera.
const BORDER = 'border-r border-mg-border';

// Borde izquierdo: un pane por zona abierta (`a` = arriba, hoy `conversations`; `b` = medio, hoy `usage`), con
// divisor de reparto ajustable entre ambas (ver SplitZones). Su stripe de iconos no vive aquí: se pinta dentro de
// `AccountRail`, fundida en una sola columna con el selector de cuentas (incluida la posición «abajo», que apunta
// al panel compartido de abajo).
export function LeftDock(): React.JSX.Element {
  const t = useT();
  const stripe = usePanelLayoutStore((s) => s.layout.stripes.left);

  return (
    <SplitZones
      anchor="left"
      stripe={stripe}
      borderClassNameA={BORDER}
      borderClassNameB={BORDER}
      resizeAriaLabelA={t('menu.dock.resizeLeftTop')}
      resizeAriaLabelB={t('menu.dock.resizeLeftMiddle')}
      splitAriaLabel={t('menu.dock.resizeSplitLeft')}
    />
  );
}
