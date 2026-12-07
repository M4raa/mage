import { useState } from 'react';
import { useT } from '../../i18n/uiLanguage';
import { AnimatePresence } from 'motion/react';
import { headPermission, useWorkbenchStore } from '../workbenchStore';
import { allAssignedPanelIds, type MoveDestination } from '../panels/panelLayoutOps';
import { findPanelDefinition, PANEL_REGISTRY, resolvePanelDefinitions } from '../panels/panelRegistry';
import { usePanelLayoutStore } from '../panelLayoutStore';
import { Stripe } from './dock/Stripe';
import { SplitZones } from './dock/DockZone';
import { PanelMoveMenu } from './dock/PanelMoveMenu';
import { AddPanelMenu } from './dock/AddPanelMenu';
import type { Anchor, PanelId, ZoneKey } from '@shared/panelLayout';

// Ver LeftDock.tsx: sin `border-t` en la zona 'b'; el divisor de split ya pinta esa línea.
const BORDER = 'border-l border-mg-border';
const RIGHT_ANCHOR: Anchor = 'right';
const BOTTOM_ANCHOR: Anchor = 'bottom';

// Los panes del borde derecho, separados de su stripe de iconos: en el marco continuo no viven en la misma caja.
// Separarlos no cuesta estado: `SplitZones` lo lee todo del store, no de `RightDock`. Ver
// docs/arquitectura/interfaz.md#invariantes-y-trampas
export function RightDockPanes(): React.JSX.Element {
  const t = useT();
  const stripe = usePanelLayoutStore((s) => s.layout.stripes.right);

  return (
    <div className="flex min-h-0 min-w-0 flex-col">
      <SplitZones
        anchor="right"
        stripe={stripe}
        borderClassNameA={BORDER}
        borderClassNameB={BORDER}
        resizeAriaLabelA={t('menu.dock.resizeRightTop')}
        resizeAriaLabelB={t('menu.dock.resizeRightMiddle')}
        splitAriaLabel={t('menu.dock.resizeSplitRight')}
        className="flex-1"
      />
    </div>
  );
}

// Borde derecho: stripe vertical y un pane por zona abierta, sin pestañas propias (ver ZonePane.tsx), más dos piezas
// que no son de un panel concreto: el punto de «permiso pendiente», una marca sobre el icono del panel, dondequiera
// que esté; y la posición «abajo» (tercer grupo de `Stripe`): icono en este borde y panel en el compartido de abajo
// (bottom/b). `BottomDock` no pinta stripe propia: sus iconos viven aquí y en AccountRail (bottom/a).
export function RightDock(): React.JSX.Element {
  const t = useT();
  const layout = usePanelLayoutStore((s) => s.layout);
  const stripe = layout.stripes.right;
  const bottomStripe = layout.stripes.bottom;
  const togglePanel = usePanelLayoutStore((s) => s.togglePanel);
  const movePanel = usePanelLayoutStore((s) => s.movePanel);
  const hidePanel = usePanelLayoutStore((s) => s.hidePanel);
  const destinationsFor = usePanelLayoutStore((s) => s.destinationsFor);
  const stepPanel = usePanelLayoutStore((s) => s.stepPanel);
  const stepOptions = usePanelLayoutStore((s) => s.stepOptions);
  // Cualquier pestaña esperando permiso (no solo la activa): el icono avisa aunque el dock esté cerrado.
  const permissionPending = useWorkbenchStore((s) => headPermission(s, s.activeTabId) !== null || s.tabs.some((tab) => s.statusByChat[tab.id] === 'needs_permission'));
  const [moveMenu, setMoveMenu] = useState<{ readonly panelId: PanelId; readonly x: number; readonly y: number } | null>(null);
  const [addMenu, setAddMenu] = useState<{ readonly x: number; readonly y: number } | null>(null);

  const badgedPanelIds = permissionPending ? new Set<PanelId>(['permissions']) : undefined;

  // Ver AccountRail.tsx: el conjunto de asignados es GLOBAL (las 6 zonas), no solo las de este borde.
  const assignedIds = allAssignedPanelIds(layout);
  const addablePanels = PANEL_REGISTRY.filter((p) => !assignedIds.has(p.id));

  const onRequestMove = (_zone: ZoneKey, panelId: PanelId, x: number, y: number): void => setMoveMenu({ panelId, x, y });
  const onSelectDestination = (destination: MoveDestination): void => {
    if (moveMenu === null) return;
    movePanel(moveMenu.panelId, destination.anchor, destination.zone);
  };

  return (
    <>
      <Stripe
        ariaLabel={t('menu.dock.rightStripeLabel')}
        zoneAPanels={resolvePanelDefinitions(stripe.a.panelIds)}
        zoneAActiveId={stripe.a.activePanelId}
        zoneBPanels={resolvePanelDefinitions(stripe.b.panelIds)}
        zoneBActiveId={stripe.b.activePanelId}
        onToggle={(zone, panelId) => togglePanel('right', zone, panelId)}
        onRequestMove={onRequestMove}
        onDropPanel={(zone, panelId, beforeId) => movePanel(panelId, 'right', zone, beforeId)}
        addablePanels={addablePanels}
        onRequestAdd={(x, y) => setAddMenu({ x, y })}
        badgedPanelIds={badgedPanelIds}
        className={BORDER}
        thirdPanels={resolvePanelDefinitions(bottomStripe.b.panelIds)}
        thirdActiveId={bottomStripe.b.activePanelId}
        onToggleThird={(panelId) => togglePanel(BOTTOM_ANCHOR, 'b', panelId)}
        onRequestMoveThird={(panelId, x, y) => setMoveMenu({ panelId, x, y })}
        onDropThird={(panelId, beforeId) => movePanel(panelId, BOTTOM_ANCHOR, 'b', beforeId)}
      />
      <AnimatePresence>
        {moveMenu !== null && (
          <PanelMoveMenu
            key="panel-move-menu"
            panelTitle={findPanelDefinition(moveMenu.panelId)?.title ?? moveMenu.panelId}
            destinations={destinationsFor(moveMenu.panelId)}
            x={moveMenu.x}
            y={moveMenu.y}
            onClose={() => setMoveMenu(null)}
            onSelect={onSelectDestination}
            onHide={() => hidePanel(moveMenu.panelId)}
            stepOptions={stepOptions(moveMenu.panelId)}
            onStep={(direction) => stepPanel(moveMenu.panelId, direction)}
          />
        )}
      </AnimatePresence>
      <AnimatePresence>
        {addMenu !== null && (
          <AddPanelMenu
            key="add-panel-menu"
            panels={addablePanels}
            x={addMenu.x}
            y={addMenu.y}
            onClose={() => setAddMenu(null)}
            onSelect={(id) => movePanel(id, RIGHT_ANCHOR, 'a')}
          />
        )}
      </AnimatePresence>
    </>
  );
}
