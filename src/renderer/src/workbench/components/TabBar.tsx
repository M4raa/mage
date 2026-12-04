import { useEffect, useMemo, useRef, useState } from 'react';
import { t, useT } from '../../i18n/uiLanguage';
import { displayTitle } from '../conversationTitle';
import type { SplitPath, TabDropSide } from '../splitLayout';
import { Icon, type IconName } from './Icon';
import type { PlainKey } from './settings/SettingsKit';
import { AnimatePresence, motion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { isArrowNavKey, nextIndexForArrow } from '../a11y/keyboardNav';
import { TAB_INDICATOR_TRANSITION } from '../motionPresets';
import { orderTabsForDisplay, TAB_DRAG_MIME, TAB_DRAG_ORIGIN_MIME, tabColorVar, tabDropSide, tabsToCloseAll, tabsToCloseInactive } from '../tabActions';
import { tabMoveBlockedReason } from '../backgroundWork';
import { TabContextMenu } from './TabContextMenu';
import { apiBilledLabel, providerLabel } from '../accountView';
import { providerMonogram } from '../sidebarModel';
import type { Tab as TabModel } from '../types';
import { RELEASE_NOTES_TAB_ID } from '../releaseNotes';
import { ACCOUNTS_USAGE_TAB_ID, ARTIFACTS_LIBRARY_TAB_ID, isViewTab, SCHEDULED_TASKS_TAB_ID } from '../viewTabs';
import { reportActionError } from '../notificationStore';

// Id compartido del indicador de pestaña activa (elemento compartido de motion). Solo la pestaña activa lo
// renderiza; motion detecta que «el mismo» elemento cambió de padre y anima la transición (FLIP).
const ACTIVE_TAB_INDICATOR_ID = 'active-tab-indicator';

// Cada pestaña conserva el acento de su cuenta de origen (border-top y chip) aunque cambies de cuenta activa en el
// raíl. Patrón ARIA tablist: cada pestaña es `role="tab"` con roving tabindex; las flechas mueven foco y
// selección, Enter y Espacio activan.
export function TabBar({
  tabIds,
  paneActiveTabId,
  path,
}: {
  // Pestañas de este panel, en el orden del grupo.
  readonly tabIds: readonly string[];
  // La que enseña este panel. Es independiente del foco global: dos paneles tienen dos activas.
  readonly paneActiveTabId: string;
  // Camino del panel en el arbol: lo necesitan "pestaña nueva aqui" y el destino de un arrastre.
  readonly path: SplitPath;
}): React.JSX.Element {
  const translate = useT();
  const tabs = useWorkbenchStore((s) => s.tabs);
  const accounts = useWorkbenchStore((s) => s.accounts);
  const activeTabId = useWorkbenchStore((s) => s.activeTabId);
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  const focusPrompt = useWorkbenchStore((s) => s.focusPrompt);
  const closeTab = useWorkbenchStore((s) => s.closeTab);
  const requestCloseTab = useWorkbenchStore((s) => s.requestCloseTab);
  const addTabToPane = useWorkbenchStore((s) => s.addTabToPane);
  const openNewTabDialog = useWorkbenchStore((s) => s.openNewTabDialog);
  const openInNewWindow = useWorkbenchStore((s) => s.openInNewWindow);
  const moveTabToWindow = useWorkbenchStore((s) => s.moveTabToWindow);
  const dropTabOutside = useWorkbenchStore((s) => s.dropTabOutside);
  // Otras ventanas abiertas. Se piden al ABRIR el menu y no en cada render: es IPC, y entre que se
  // abre el menu y se elige no da tiempo a que la lista cambie de forma que importe.
  const [otherWindows, setOtherWindows] = useState<readonly { readonly windowId: string }[]>([]);
  const statusByChat = useWorkbenchStore((s) => s.statusByChat);
  const closeAllTabs = useWorkbenchStore((s) => s.closeAllTabs);
  const closeInactiveTabs = useWorkbenchStore((s) => s.closeInactiveTabs);
  const toggleTabPinned = useWorkbenchStore((s) => s.toggleTabPinned);
  const setTabColor = useWorkbenchStore((s) => s.setTabColor);

  const movePaneTab = useWorkbenchStore((s) => s.movePaneTab);
  const tabDrop = useTabDrop(useWorkbenchStore((s) => s.dropTabOnTab));
  const listRef = useRef<HTMLDivElement>(null);
  // Menú contextual: pestaña objetivo y posición del clic; null cuando está cerrado.
  const [menu, setMenu] = useState<{ readonly tab: TabModel; readonly x: number; readonly y: number } | null>(null);

  // `visibleIds` decide la marca «en otro panel» de cada pestaña y con qué pestañas tiene sentido «Dividir a…»
  // del menú contextual (dividir el panel enfocado con la misma pestaña que ya muestra no significa nada).


  // Las ancladas van primero. useMemo sobre estado bruto: nunca un selector de Zustand que devuelva un
  // array nuevo por render (bucle infinito en v5).
  // Solo las de ESTE panel, respetando el orden del grupo; dentro, las ancladas primero.
  const orderedTabs = useMemo(() => {
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    const mine = tabIds.map((id) => byId.get(id)).filter((tab): tab is TabModel => tab !== undefined);
    return orderTabsForDisplay(mine);
  }, [tabs, tabIds]);

  const accentOf = (accountId: string): string =>
    accounts.find((a) => a.id === accountId)?.accent.base ?? 'transparent';
  // La pestaña de una cuenta que factura la API lo dice con texto fijo.
  const apiBilledOf = (accountId: string): boolean => accounts.find((a) => a.id === accountId)?.apiBilled === true;

  // Navegacion roving: flechas/Home/End mueven la seleccion y el foco a la pestana correspondiente.
  const onListKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (!isArrowNavKey(e.key)) return;
    e.preventDefault();
    const currentIndex = Math.max(0, orderedTabs.findIndex((t) => t.id === paneActiveTabId));
    const nextIndex = nextIndexForArrow(orderedTabs.length, currentIndex, e.key);
    const nextTab = orderedTabs[nextIndex];
    if (nextTab === undefined) return;
    setActiveTab(nextTab.id);
    listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[nextIndex]?.focus();
  };

  // La pestaña activa se trae a la vista al cambiar. `nearest` no mueve nada si ya se ve.
  useEffect(() => {
    const index = orderedTabs.findIndex((t) => t.id === paneActiveTabId);
    if (index < 0) return;
    const element = listRef.current?.querySelectorAll<HTMLElement>('[role="tab"]')[index];
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [paneActiveTabId, orderedTabs]);

  // La rueda del ratón scrollea la barra en horizontal. Listener nativo no pasivo: React registra `onWheel` como
  // pasivo y ahí `preventDefault` no surte efecto (el gesto se iría al contenedor de la app).
  useEffect(() => {
    const element = listRef.current;
    if (element === null) return;
    const onWheel = (e: WheelEvent): void => {
      if (element.scrollWidth <= element.clientWidth) return;
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      if (delta === 0) return;
      e.preventDefault();
      element.scrollLeft += delta;
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, []);

  // La lista de pestañas scrollea aquí dentro (overflow-x y min-w-0) si no caben: si no, empujaría el ancho y
  // aparecería un scroll horizontal de toda la ventana. El botón ＋ queda fijo.
  return (
    <div className="flex min-w-0 border-b border-mg-border bg-mg-panel text-ui-lg">
      <div
        ref={listRef}
        role="tablist"
        // Con el workspace dividido hay VARIAS barras a la vez: dos listas de pestañas con el mismo
        // nombre accesible son indistinguibles para un lector de pantalla. El camino del panel es
        // estable y corto, y sirve de desambiguador.
        aria-label={path.length === 0 ? translate('tabs.bar.listLabel') : translate('tabs.bar.listPaneLabel', { path: path.join('') })}
        onKeyDown={onListKeyDown}
        onDragOver={tabDrop.onDragOver}
        onDragLeave={tabDrop.onDragLeave}
        onDrop={tabDrop.onDrop}
        className="mg-tabscroll flex min-w-0 flex-1 overflow-x-auto"
      >
        {orderedTabs.map((tab) => (
          <Tab
            key={tab.id}
            tab={tab}
            accent={tabColorVar(tab.colorIndex, accentOf(tab.accountId))}
            apiBilled={apiBilledOf(tab.accountId)}
            active={tab.id === paneActiveTabId}
            // Activa de un panel que no tiene el foco: encendida pero atenuada. Con el workspace dividido hay
            // varias activas a la vez y solo una manda.
            unfocusedPane={tab.id === paneActiveTabId && tab.id !== activeTabId}
            // Elegir una pestaña (clic, o Enter/Espacio sobre ella) SI deja el cursor listo para
            // escribir; recorrerlas con las flechas no, para que el tablist siga siendo navegable.
            onSelect={() => {
              setActiveTab(tab.id);
              focusPrompt();
            }}
            onClose={() => requestCloseTab(tab.id)}
            moveBlockedReason={tabMoveBlockedReason(statusByChat[tab.id])}
            dropSide={tabDrop.target?.tabId === tab.id ? tabDrop.target.side : null}
            onDragOutOfWindow={() => void dropTabOutside(tab.id).catch(reportMoveError)}
            onContextMenu={(x, y) => {
              setMenu({ tab, x, y });
              void window.mage
                .listWindows()
                .then((all) => setOtherWindows(all.filter((w) => !w.isCurrent)))
                .catch(() => setOtherWindows([]));
            }}
          />
        ))}
        {tabIds.filter(isViewTab).map((viewId) => (
          <ViewTabButton
            key={viewId}
            viewId={viewId}
            active={paneActiveTabId === viewId}
            unfocusedPane={paneActiveTabId === viewId && activeTabId !== viewId}
            onSelect={() => setActiveTab(viewId)}
            onClose={() => void closeTab(viewId)}
          />
        ))}
      </div>
      <button
        onClick={() => void addTabToPane(path)}
        // Clic derecho = el camino largo (diálogo con carpeta, proveedor y modelo). El clic normal abre ya, en
        // carpeta temporal y con los valores por defecto.
        onContextMenu={(e) => {
          e.preventDefault();
          openNewTabDialog(path);
        }}
        disabled={activeAccountId.length === 0}
        className="flex-none p-[8px_12px] text-mg-icon disabled:opacity-40"
        data-tip={translate('tabs.bar.newTip')}
        aria-label={translate('tabs.bar.newLabel')}
      >
        ＋
      </button>
      <AnimatePresence>
        {menu !== null && (
          <TabContextMenu
            key="tab-context-menu"
            title={displayTitle(menu.tab.title, translate)}
            pinned={menu.tab.pinned === true}
            colorIndex={menu.tab.colorIndex}
            closableCount={tabsToCloseAll(tabs).length}
            inactiveCount={tabsToCloseInactive(tabs, statusByChat).length}
            // «Dividir a…» mueve esta pestaña a un panel nuevo junto al enfocado. Sin sentido si ya es la
            // enfocada: se deshabilita en vez de esconderse (un menú que cambia de tamaño según el estado desorienta).
            canSplit={menu.tab.id !== activeTabId}
            x={menu.x}
            y={menu.y}
            onClose={() => setMenu(null)}
            onCloseTab={() => requestCloseTab(menu.tab.id)}
            onCloseAll={closeAllTabs}
            onCloseInactive={closeInactiveTabs}
            onTogglePinned={() => toggleTabPinned(menu.tab.id)}
            onPickColor={(colorIndex) => setTabColor(menu.tab.id, colorIndex)}
            onSplit={(zone) => movePaneTab(menu.tab.id, path, zone)}
            windows={otherWindows}
            moveBlockedReason={tabMoveBlockedReason(statusByChat[menu.tab.id])}
            onMoveToNewWindow={() => void openInNewWindow(menu.tab.id).catch(reportMoveError)}
            onMoveToWindow={(windowId) => void moveTabToWindow(menu.tab.id, windowId).catch(reportMoveError)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// Un movimiento a otra ventana que falla (la ventana destino se cerro, main rechazo la pestaña) se
// avisa: la pestaña sigue aqui, que es el lado seguro, pero no en silencio.
function reportMoveError(err: unknown): void {
  reportActionError(t('tabs.bar.moveError'), err, 'window');
}

interface ViewTabMeta {
  readonly titleKey: PlainKey;
  readonly closeLabelKey: PlainKey;
  readonly icon: IconName;
}

const VIEW_TAB_META: Readonly<Record<string, ViewTabMeta>> = {
  [RELEASE_NOTES_TAB_ID]: { titleKey: 'tabs.releaseNotes.title', closeLabelKey: 'tabs.releaseNotes.closeLabel', icon: 'sparkles' },
  [ACCOUNTS_USAGE_TAB_ID]: { titleKey: 'tabs.accountsUsage.title', closeLabelKey: 'tabs.accountsUsage.closeLabel', icon: 'panelUsage' },
  [SCHEDULED_TASKS_TAB_ID]: { titleKey: 'tabs.scheduledTasks.title', closeLabelKey: 'tabs.scheduledTasks.closeLabel', icon: 'panelTasks' },
  [ARTIFACTS_LIBRARY_TAB_ID]: { titleKey: 'tabs.artifactsLibrary.title', closeLabelKey: 'tabs.artifactsLibrary.closeLabel', icon: 'panelArtifacts' },
};

// La pseudo-pestaña de una vista (novedades, cuentas y consumo, tareas, artifacts: no son una conversacion, no estan en `tabs`). Van
// siempre al final de su barra y son mas simples que `Tab`: sin cuenta, sin menu contextual y sin arrastre (moverlas a otra
// ventana necesitaria una `PersistedTab`, y no la tienen).
function ViewTabButton({
  viewId,
  active,
  unfocusedPane,
  onSelect,
  onClose,
}: {
  readonly viewId: string;
  readonly active: boolean;
  readonly unfocusedPane: boolean;
  readonly onSelect: () => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const translate = useT();
  const meta = VIEW_TAB_META[viewId];
  if (meta === undefined) throw new Error(`Vista sin metadatos de pestaña: ${JSON.stringify(viewId)}`);
  return (
    <div
      role="tab"
      aria-selected={active}
      data-tab-id={viewId}
      tabIndex={active ? 0 : -1}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onSelect();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) onClose();
      }}
      className={`relative flex flex-none cursor-pointer items-center gap-[7px] border-r border-mg-border p-[8px_14px] transition-colors duration-90 ease-out ${
        active && !unfocusedPane ? 'bg-mg-window text-mg-text' : unfocusedPane ? 'bg-mg-window/60 text-mg-body2' : 'text-mg-sec hover:bg-mg-hover'
      }`}
    >
      {active && (
        <motion.span
          layoutId={ACTIVE_TAB_INDICATOR_ID}
          transition={TAB_INDICATOR_TRANSITION}
          className="absolute inset-x-0 bottom-0 h-[2px] bg-mg-focus"
        />
      )}
      <Icon name={meta.icon} size={12} className="flex-none text-mg-focus" />
      <span className="max-w-[220px] truncate">{translate(meta.titleKey)}</span>
      {active && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onClose();
          }}
          className="text-mg-muted transition-colors duration-90 ease-out hover:text-mg-body"
          data-tip={translate('tabs.close.tip')}
          aria-label={translate(meta.closeLabelKey)}
        >
          ✕
        </button>
      )}
    </div>
  );
}

function Tab({
  tab,
  accent,
  apiBilled,
  active,
  unfocusedPane,
  moveBlockedReason,
  onSelect,
  onClose,
  onContextMenu,
  onDragOutOfWindow,
  dropSide,
}: {
  readonly tab: TabModel;
  readonly accent: string;
  readonly apiBilled: boolean;
  readonly active: boolean;
  // Se está viendo en otro panel del centro: también está a la vista, aunque el foco no esté en él, y conviene
  // que la barra lo diga.
  readonly unfocusedPane: boolean;
  // Motivo por el que no se puede sacar a otra ventana (turno en marcha), o null. Con motivo, el
  // arrastre sigue sirviendo para dividir DENTRO de la ventana, pero soltarla fuera no hace nada.
  readonly moveBlockedReason: string | null;
  readonly onSelect: () => void;
  readonly onClose: () => void;
  readonly onContextMenu: (x: number, y: number) => void;
  // Se solto la pestaña fuera de la ventana: sale a una ventana nueva.
  readonly onDragOutOfWindow: () => void;
  // Otra pestaña se va a soltar delante o detrás de esta (la marca el borde).
  readonly dropSide: TabDropSide | null;
}): React.JSX.Element {
  const translate = useT();
  const accountAlias = tab.accountAlias;
  // Sin proveedor guardado (pestañas antiguas) la pestaña es de Claude, como en `providerLabel`.
  const monogram = providerMonogram(tab.provider.length === 0 ? 'claude' : tab.provider);
  // role="tab" sobre un div (no <button>) para poder anidar el boton ✕ sin HTML invalido. Enter/Espacio
  // activan; el roving (tabIndex 0 en la activa, -1 en el resto) y las flechas los gestiona el tablist.
  // Shift+F10 / tecla de menu abren el contextual sin raton (mismo contrato que los iconos del dock).
  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>): void => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect();
      return;
    }
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault();
    const rect = e.currentTarget.getBoundingClientRect();
    onContextMenu(rect.left, rect.bottom);
  };
  return (
    <div
      role="tab"
      aria-selected={active}
      // Ancla ESTABLE para `pnpm verify:gui` (arrastrar una pestaña concreta por id). No la usa
      // ningun otro codigo de produccion.
      data-tab-id={tab.id}
      tabIndex={active ? 0 : -1}
      onClick={onSelect}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => {
        e.preventDefault();
        onContextMenu(e.clientX, e.clientY);
      }}
      // Boton central del raton cierra la pestana (comportamiento estandar de pestanas).
      onMouseDown={(e) => {
        if (e.button === 1) e.preventDefault();
      }}
      onAuxClick={(e) => {
        if (e.button === 1) onClose();
      }}
      // Arrastrar esta pestaña a un panel del centro lo divide o lo mueve ahí (arrastre nativo, como los iconos de
      // dock/Stripe.tsx). Solo el id viaja en el `dataTransfer`: quien recibe (ChatPane) resuelve el resto contra el store.
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(TAB_DRAG_MIME, tab.id);
        e.dataTransfer.setData(TAB_DRAG_ORIGIN_MIME, tab.id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      // Soltada donde nadie la aceptó (fuera de la ventana, o sobre otra ventana de Mage).
      // Esc con el cursor fuera tambien da 'none': main mira el cursor y, dentro, no hace nada.
      onDragEnd={(e) => {
        if (e.dataTransfer.dropEffect !== 'none' || moveBlockedReason !== null) return;
        onDragOutOfWindow();
      }}
      data-tip={moveBlockedReason ?? undefined}
      data-drop-side={dropSide ?? undefined}
      style={dropSide === null ? undefined : { boxShadow: `inset ${dropSide === 'before' ? 2 : -2}px 0 0 var(--color-mg-focus)` }}
      className={`group relative flex flex-none cursor-pointer items-center gap-[7px] border-r border-mg-border p-[8px_14px] transition-colors duration-90 ease-out ${
        active && !unfocusedPane
          ? 'bg-mg-window text-mg-text'
          : unfocusedPane
            ? 'bg-mg-window/60 text-mg-body2'
            : 'text-mg-sec hover:bg-mg-hover'
      }`}
    >
      {active && (
        <motion.span
          layoutId={ACTIVE_TAB_INDICATOR_ID}
          transition={TAB_INDICATOR_TRANSITION}
          className="absolute inset-x-0 bottom-0 h-[2px]"
          style={{ background: accent }}
        />
      )}
      {/* Marca de la pestaña: la letra del proveedor (C/X/A/R) sobre el color de la cuenta (o el elegido a mano en
          el menú contextual). La cuenta exacta va en el tooltip y en la sublínea. */}
      <span
        aria-hidden="true"
        data-tab-monogram={monogram}
        data-tip={translate('tabs.monogram.tip', { provider: providerLabel(tab.provider), account: accountAlias })}
        className="flex h-[14px] w-[14px] flex-none items-center justify-center rounded-[4px] text-ui-3xs font-bold leading-none text-mg-window"
        style={{ background: accent }}
      >
        {monogram}
      </span>
      {apiBilled && (
        <span data-tab-api-billed="true" className="flex-none rounded-[4px] bg-mg-sel px-[4px] text-ui-3xs leading-[13px] text-mg-body">
          {apiBilledLabel()}
        </span>
      )}
      {tab.pinned === true && <Icon name="pin" size={10} className="flex-none text-mg-ter" />}

      <span className="max-w-[220px] truncate" title={displayTitle(tab.title, translate)}>{displayTitle(tab.title, translate)}</span>
      {/* El ✕ ocupa su hueco en TODAS las pestañas (la no activa lo lleva invisible hasta el hover o el foco): la
          pestaña no cambia de ancho al activarse. */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className={`text-mg-muted transition-colors duration-90 ease-out hover:text-mg-body ${active ? '' : 'invisible group-hover:visible focus-visible:visible'}`}
        data-tip={translate('tabs.close.tip')}
        aria-label={translate('tabs.close.label', { alias: accountAlias, title: displayTitle(tab.title, translate) })}
      >
        ✕
      </button>
    </div>
  );
}

// La barra acepta pestañas de esta ventana (mismo filtro de origen que ChatPane). Soltar sobre
// una pestaña la pone delante o detras segun la mitad; en otra barra la mueve alli (reunir paneles). Si
// la barra no aceptara, el arrastre terminaba en `dropEffect === 'none'` y se trataba como «fuera».
interface TabDropTarget {
  readonly tabId: string;
  readonly side: TabDropSide;
}

function useTabDrop(drop: (draggedTabId: string, targetTabId: string, side: TabDropSide) => void): {
  readonly target: TabDropTarget | null;
  readonly onDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
  readonly onDragLeave: () => void;
  readonly onDrop: (e: React.DragEvent<HTMLDivElement>) => void;
} {
  const [target, setTarget] = useState<TabDropTarget | null>(null);
  const targetFromEvent = (e: React.DragEvent<HTMLDivElement>): TabDropTarget | null => {
    const element = e.target instanceof Element ? e.target.closest<HTMLElement>('[role="tab"][data-tab-id]') : null;
    const tabId = element?.dataset.tabId;
    if (element === null || element === undefined || tabId === undefined) return null;
    const rect = element.getBoundingClientRect();
    return { tabId, side: tabDropSide(rect.left, rect.width, e.clientX) };
  };
  const accepts = (e: React.DragEvent<HTMLDivElement>): boolean =>
    e.dataTransfer.types.includes(TAB_DRAG_MIME) && e.dataTransfer.types.includes(TAB_DRAG_ORIGIN_MIME);
  const onDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    if (!accepts(e)) return;
    const next = targetFromEvent(e);
    if (next === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (target?.tabId !== next.tabId || target.side !== next.side) setTarget(next);
  };
  const onDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    setTarget(null);
    const next = targetFromEvent(e);
    const dragged = e.dataTransfer.getData(TAB_DRAG_MIME);
    if (next === null || dragged.length === 0) return;
    e.preventDefault();
    e.stopPropagation();
    drop(dragged, next.tabId, next.side);
  };
  return { target, onDragOver, onDragLeave: () => setTarget(null), onDrop };
}
