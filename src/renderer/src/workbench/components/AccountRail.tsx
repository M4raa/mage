import { useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { usePanelLayoutStore } from '../panelLayoutStore';
import { findPanelDefinition, PANEL_REGISTRY, resolvePanelDefinitions } from '../panels/panelRegistry';
import { allAssignedPanelIds, type MoveDestination } from '../panels/panelLayoutOps';
import {
  DockZoneToolbar,
  STRIPE_PAD_CLASS,
  STRIPE_SCROLL_CLASS,
  STRIPE_WIDTH_CLASS,
  StripeSeparator,
  PANEL_ICON_PX,
  StripeZoneButtons,
} from './dock/Stripe';
import { PanelMoveMenu } from './dock/PanelMoveMenu';
import { Icon, type IconName } from './Icon';
import { AccountSwitcher } from './AccountSwitcher';
import { useWorkbenchStore, type ToolDialog } from '../workbenchStore';
import { AddPanelMenu } from './dock/AddPanelMenu';
import type { Anchor, PanelId } from '@shared/panelLayout';
import { useT } from '../../i18n/uiLanguage';

const LEFT_ANCHOR: Anchor = 'left';
const BOTTOM_ANCHOR: Anchor = 'bottom';

interface ToolButtonProps {
  readonly tool: ToolDialog;
  readonly icon: IconName;
  readonly label: string;
  readonly tabIndex: 0 | -1;
  readonly onOpen: () => void;
}

// Botón de una herramienta: mismo aspecto que el icono de un panel, pero abre su ventana en vez de una zona del borde.
function ToolButton({ tool, icon, label, tabIndex, onOpen }: ToolButtonProps): React.JSX.Element {
  return (
    <button
      data-stripe-btn="true"
      data-tool-button={tool}
      tabIndex={tabIndex}
      aria-haspopup="dialog"
      aria-label={label}
      data-tip={label}
      onClick={onOpen}
      className="flex h-7 w-7 shrink-0 items-center justify-center rounded-mg-ctl text-ui-xl text-mg-icon hover:text-mg-body"
    >
      <Icon name={icon} size={PANEL_ICON_PX} />
    </button>
  );
}

// Raíl izquierdo, una sola barra: los iconos de las zonas `a` («arriba») y `b` («medio») del borde izquierdo viven
// dentro de este raíl, junto al selector de cuentas, y comparten su `flex-1`. El tercer grupo, «abajo» (bottom/a),
// tiene su icono aquí y su panel en el borde compartido de abajo. Ver docs/arquitectura/interfaz.md#invariantes-y-trampas
export function AccountRail(): React.JSX.Element {

  const layout = usePanelLayoutStore((s) => s.layout);
  const stripe = layout.stripes.left;
  const bottomStripe = layout.stripes.bottom;
  const togglePanel = usePanelLayoutStore((s) => s.togglePanel);
  const movePanel = usePanelLayoutStore((s) => s.movePanel);
  const hidePanel = usePanelLayoutStore((s) => s.hidePanel);
  const destinationsFor = usePanelLayoutStore((s) => s.destinationsFor);
  const stepPanel = usePanelLayoutStore((s) => s.stepPanel);
  const stepOptions = usePanelLayoutStore((s) => s.stepOptions);
  const [moveMenu, setMoveMenu] = useState<{ readonly panelId: PanelId; readonly x: number; readonly y: number } | null>(null);
  const [addMenu, setAddMenu] = useState<{ readonly x: number; readonly y: number } | null>(null);
  const t = useT();
  const avatarsInRail = useWorkbenchStore((s) => s.settings.accountAvatarsPlacement === 'rail');
  const openScheduledTasks = useWorkbenchStore((s) => s.openScheduledTasks);
  const openArtifactsLibrary = useWorkbenchStore((s) => s.openArtifactsLibrary);

  // Solo es «añadible» un panel que no está abierto en ninguna zona de ningún borde: ofrecer aquí uno que ya vive
  // en el borde derecho lo movería sin aviso al pulsarlo.
  const assignedIds = allAssignedPanelIds(layout);
  const addablePanels = PANEL_REGISTRY.filter((p) => !assignedIds.has(p.id));
  const onSelectDestination = (destination: MoveDestination): void => {
    if (moveMenu === null) return;
    movePanel(moveMenu.panelId, destination.anchor, destination.zone);
  };

  // `min-h-0` en la raíz: sin él, un flex column no baja de la altura de su contenido (el `min-height` por defecto
  // de un flex item es `auto`) y empuja la página entera hasta sacarle scroll, con la barra de estado y el prompt
  // fuera de la vista. Lo que scrollea es la lista de cuentas, no la columna: los iconos de panel de arriba y los
  // controles de abajo se quedan siempre a la vista.
  return (
    <div className={`flex min-h-0 flex-col items-center gap-[2px] border-r border-mg-border bg-mg-rail ${STRIPE_WIDTH_CLASS} ${STRIPE_PAD_CLASS}`}>
      {/* Todos los grupos de iconos van dentro de un contenedor que scrollea y los controles de abajo (añadir
          panel, ajustes) quedan fuera, siempre a la vista; la barra de scroll se oculta a propósito (ver
          docs/arquitectura/interfaz.md#invariantes-y-trampas). */}
      <div data-stripe-scroll="true" className={`flex w-full flex-col items-center gap-[2px] ${STRIPE_SCROLL_CLASS}`}>
      {/* Avatares de cuenta en el lateral: arriba del todo, solo si el ajuste lo pide. */}
      {avatarsInRail && (
        <>
          <AccountSwitcher orientation="vertical" />
          <StripeSeparator />
        </>
      )}
      <DockZoneToolbar ariaLabel={t('accounts.rail.zoneTop')}>
        <StripeZoneButtons
          panels={resolvePanelDefinitions(stripe.a.panelIds)}
          activeId={stripe.a.activePanelId}
          onClick={(id) => togglePanel(LEFT_ANCHOR, 'a', id)}
          onRequestMove={(id, x, y) => setMoveMenu({ panelId: id, x, y })}
          onDrop={(id, beforeId) => movePanel(id, LEFT_ANCHOR, 'a', beforeId)}
        />
      </DockZoneToolbar>

      <StripeSeparator />

      {/* Herramientas: no son paneles, cada una abre su ventana emergente (como Ajustes). */}
      <DockZoneToolbar ariaLabel={t('accounts.rail.tools')}>
        <ToolButton tool="scheduledTasks" icon="panelTasks" label={t('scheduledTasks.title')} tabIndex={0} onOpen={openScheduledTasks} />
        <ToolButton tool="artifacts" icon="panelArtifacts" label={t('artifactsLibrary.title')} tabIndex={-1} onOpen={openArtifactsLibrary} />
      </DockZoneToolbar>

      <DockZoneToolbar ariaLabel={t('accounts.rail.zoneMiddle')}>
        <StripeZoneButtons
          panels={resolvePanelDefinitions(stripe.b.panelIds)}
          activeId={stripe.b.activePanelId}
          onClick={(id) => togglePanel(LEFT_ANCHOR, 'b', id)}
          onRequestMove={(id, x, y) => setMoveMenu({ panelId: id, x, y })}
          onDrop={(id, beforeId) => movePanel(id, LEFT_ANCHOR, 'b', beforeId)}
        />
      </DockZoneToolbar>

      {/* Hueco elástico dentro del contenedor que scrollea: empuja la zona «abajo» al fondo mientras sobra sitio y
          se colapsa a cero cuando no sobra. El overflow es el del contenedor de arriba. */}
      <div className="min-h-0 w-full flex-1" />

      {/* Separador antes de «abajo»: sin él esta zona no se distingue del botón de ajustes ni del hueco elástico. */}
      <StripeSeparator />

      {/* Posición «abajo»: icono aquí, panel en el borde compartido de abajo (bottom/a). Vacía por defecto;
          aparece al mover algo aquí con el menú de mover panel. */}
      <DockZoneToolbar ariaLabel={t('accounts.rail.zoneBottom')}>
        <StripeZoneButtons
          panels={resolvePanelDefinitions(bottomStripe.a.panelIds)}
          activeId={bottomStripe.a.activePanelId}
          onClick={(id) => togglePanel(BOTTOM_ANCHOR, 'a', id)}
          onRequestMove={(id, x, y) => setMoveMenu({ panelId: id, x, y })}
          onDrop={(id, beforeId) => movePanel(id, BOTTOM_ANCHOR, 'a', beforeId)}
        />
      </DockZoneToolbar>
      </div>

      {addablePanels.length > 0 && (
        <button
          onClick={(e) => setAddMenu({ x: e.clientX, y: e.clientY })}
          aria-label={t('accounts.rail.addPanel')}
          data-tip={t('accounts.rail.addPanel')}
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-mg-ctl text-ui-xl text-mg-muted hover:bg-mg-hover hover:text-mg-body"
        >
          <Icon name="ellipsis" size={PANEL_ICON_PX} />
        </button>
      )}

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
            onSelect={(id) => movePanel(id, LEFT_ANCHOR, 'a')}
          />
        )}
      </AnimatePresence>
    </div>
  );
}


