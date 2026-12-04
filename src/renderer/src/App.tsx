import { lazy, Suspense, useEffect, useRef } from 'react';
import type { SplitLayout } from '@shared/state';
import { MIN_PANE_FRACTION, MIN_PANE_PX, type SplitPath } from './workbench/splitLayout';
import { TitleBar } from './workbench/components/TitleBar';
import { SplitPaneResizeHandle, SPLIT_A_VAR, SPLIT_B_VAR, splitRatioVars } from './workbench/components/SplitPaneResizeHandle';
import { AccountRail } from './workbench/components/AccountRail';
import { LeftDock } from './workbench/components/LeftDock';
import { TabBar } from './workbench/components/TabBar';
import { ChatPane } from './workbench/components/ChatPane';
import { RightDock, RightDockPanes } from './workbench/components/RightDock';
import { BottomDock } from './workbench/components/BottomDock';
import { StatusBar } from './workbench/components/StatusBar';
import { NotificationToasts } from './workbench/components/NotificationToasts';
import { TooltipLayer } from './workbench/components/TooltipLayer';
// El de confianza NO va perezoso, al reves que los demas dialogos: es lo que se interpone entre abrir
// una carpeta y ejecutar su codigo, y bloquea el arranque de la sesion. Cargarlo bajo demanda pondria
// una descarga de chunk en el camino critico de una frontera de seguridad.
import { TrustFolderDialog } from './workbench/components/TrustFolderDialog';
// El de cierre tampoco: main espera su respuesta para cerrar, y un chunk que no cargara dejaria la X
// sin efecto hasta recargar.
import { CloseMageDialog } from './workbench/components/CloseMageDialog';
import { HostPairDialog } from './workbench/components/HostPairDialog';
import { CloseRunningTabDialog } from './workbench/components/CloseRunningTabDialog';

// Los cuatro dialogos van en DIFERIDO (P15). Ya devolvian `null` cerrados, asi que la puerta de
// RENDER estaba bien; lo que faltaba era la de BUNDLE: `SettingsView` pasa de 1.400 lineas y arrastra
// `vscodeTheme`, `themeMarket`, `KEYBINDING_ACTIONS` y `HooksPermissionsSection` al chunk de
// arranque, para algo que el usuario abre de higos a brevas. Mismo patron que `PromptBar` ya usaba
// para CodeMirror. El `fallback` es `null` a proposito: un dialogo cerrado no pinta nada, asi que un
// spinner mientras carga el chunk seria un parpadeo donde antes no habia nada.
const NewTabDialog = lazy(() => import('./workbench/components/NewTabDialog').then((m) => ({ default: m.NewTabDialog })));
const AccountSwitchDialog = lazy(() => import('./workbench/components/AccountSwitchDialog').then((m) => ({ default: m.AccountSwitchDialog })));
import { OnboardingWizard } from './workbench/components/OnboardingWizard';

const SettingsView = lazy(() => import('./workbench/components/SettingsView').then((m) => ({ default: m.SettingsView })));
const AccountsUsagePane = lazy(() => import('./workbench/components/AccountsUsageView').then((m) => ({ default: m.AccountsUsagePane })));
const ArtifactsLibraryPane = lazy(() => import('./workbench/components/ArtifactsLibraryView').then((m) => ({ default: m.ArtifactsLibraryPane })));
const ScheduledTasksPane = lazy(() => import('./workbench/tasks/ScheduledTasksView').then((m) => ({ default: m.ScheduledTasksPane })));
// Novedades, tambien en diferido: arrastra el changelog entero y casi nunca se abre.
// El de «actualización lista», en diferido: sale una vez por version.
const UpdateReadyDialog = lazy(() => import('./workbench/components/UpdateReadyDialog').then((m) => ({ default: m.UpdateReadyDialog })));
const ReleaseNotesPane = lazy(() => import('./workbench/components/ReleaseNotesPane').then((m) => ({ default: m.ReleaseNotesPane })));

import { useWorkbenchStore } from './workbench/workbenchStore';
import { notify, reportActionError } from './workbench/notificationStore';
import { showStartupWarnings } from './workbench/startupWarnings';
import { startConversationLockSync } from './workbench/conversationLockSync';
import { ACCOUNTS_USAGE_TAB_ID, ARTIFACTS_LIBRARY_TAB_ID, isViewTab, SCHEDULED_TASKS_TAB_ID } from './workbench/viewTabs';
import { RELEASE_NOTES_TAB_ID } from './workbench/releaseNotes';
import { usePanelLayoutStore } from './workbench/panelLayoutStore';
import { useDockDefaults } from './workbench/dockDefaults';
import { useGlobalKeybindings } from './workbench/keybindings/useGlobalKeybindings';
import { useT } from './i18n/uiLanguage';
import { realScheduledRunsDeps } from './workbench/tasks/taskActions';
import { startScheduledRuns } from './workbench/tasks/taskRunner';
import { startIdleSessionCloser } from './workbench/idleSessionCloser';
import { useTaskStore } from './workbench/tasks/taskStore';
import { startTaskWatcher } from './workbench/tasks/taskWatcher';

// Asidero de desarrollo para `pnpm verify:gui` (deja hidratar el chat sin gastar un turno real). El
// import es DINAMICO y bajo `import.meta.env.DEV`, que Vite reemplaza por `false` al construir: la rama
// —y con ella el modulo— desaparecen del bundle de produccion.
if (import.meta.env.DEV) void import('./workbench/devBridge');

// Periodicidad del polling lento de uso/estado (ms). Alineado con la caché de main (>=180 s): pedir
// mas a menudo devolveria caché, no datos frescos (el endpoint de uso es grueso y con lag).
const USAGE_POLL_MS = 180_000;

// Periodicidad del refresco del HISTORIAL de conversaciones. Hasta el 2026-09-18 la lista solo se
// refrescaba ante eventos de ESTA ventana (terminar un turno, cambiar de cuenta, cerrar una pestaña,
// arrancar), asi que no se enteraba de nada escrito por fuera: otra ventana de Mage —que ahora las
// hay— o el propio CLI en una terminal. Se reconstruye leyendo el directorio de la cuenta activa, o
// sea disco: 30 s es suficiente para que se note vivo sin estar paseando por el FS sin parar, y solo
// corre con la ventana VISIBLE.
const HISTORY_POLL_MS = 30_000;

// Nombre de la marca de arranque. Lo lee `scripts/verify-gui.mjs`; si cambia aqui, cambia alli.
export const WORKBENCH_MOUNTED_MARK = 'mage:workbench-mounted';

// Centro del workbench: uno o N paneles de conversacion (Ronda 3 item 13, generalizado a un arbol de
// divisiones binarias en I11). La barra de pestañas es una sola y comun a todos (la pestaña activa de
// la barra es la del panel ENFOCADO); lo que se divide es el area de chat+prompt, que es donde el
// usuario queria ver varias conversaciones a la vez.
function SplitCenter(): React.JSX.Element {
  const splitLayout = useWorkbenchStore((s) => s.splitLayout);
  const activeTabId = useWorkbenchStore((s) => s.activeTabId);
  return <SplitLayoutView layout={splitLayout} path={[]} activeTabId={activeTabId} hasSplit={splitLayout.kind !== 'leaf'} />;
}

// El panel de una vista del centro. Cada una va en diferido: arrastra su contenido (el changelog, las metricas) y
// casi nunca esta abierta, asi que no viaja en el arranque.
interface ViewPaneProps {
  readonly focused: boolean;
  readonly split: boolean;
}

const VIEW_PANES: Readonly<Record<string, React.ComponentType<ViewPaneProps>>> = {
  [RELEASE_NOTES_TAB_ID]: ReleaseNotesPane,
  [ACCOUNTS_USAGE_TAB_ID]: AccountsUsagePane,
  [SCHEDULED_TASKS_TAB_ID]: ScheduledTasksPane,
  [ARTIFACTS_LIBRARY_TAB_ID]: ArtifactsLibraryPane,
};

function ViewPane({ tabId, focused, split }: ViewPaneProps & { readonly tabId: string }): React.JSX.Element {
  const Pane = VIEW_PANES[tabId];
  if (Pane === undefined) throw new Error(`Vista sin panel: ${JSON.stringify(tabId)}`);
  return (
    <Suspense fallback={null}>
      <Pane focused={focused} split={split} />
    </Suspense>
  );
}

// Minimo de un panel EN EL EJE DE LA DIVISION, impuesto por el LAYOUT y no solo por el arrastre.
// `clampRatioForSize` (splitLayout.ts) solo entra al mover el divisor; al encoger la VENTANA nadie
// re-acotaba nada y los paneles llevaban `min-w-0`, que es literalmente "puedes encogerte a cero".
//
// El `min()` de CSS es lo que evita el otro extremo: exigir 320 px siempre haria que dos paneles
// pidieran 640 px en una ventana de 500 y el contenedor desbordaria (scroll horizontal de TODA la app,
// que es peor que lo que se venia a arreglar). Con `min(320px, 25%)` el minimo absoluto manda mientras
// quepa —a partir de un contenedor de 1280 px— y por debajo cede al mismo suelo PROPORCIONAL que usa
// `clampRatioForSize` (`MIN_PANE_FRACTION`), que nunca puede desbordar (dos paneles = 50%).
const PANE_MIN_CSS = `min(${MIN_PANE_PX}px, ${MIN_PANE_FRACTION * 100}%)`;

// Un nodo del arbol: una hoja es un `ChatPane`; una division renderiza sus dos lados con el reparto
// (`ratio`) actual y un divisor arrastrable entre medias. `path` es el camino desde la raiz — lo que
// `resizeSplitAt`/las acciones del store necesitan para tocar SOLO este nodo (I11).
function SplitLayoutView({
  layout,
  path,
  activeTabId,
  hasSplit,
}: {
  readonly layout: SplitLayout;
  readonly path: SplitPath;
  readonly activeTabId: string;
  readonly hasSplit: boolean;
}): React.JSX.Element {
  const t = useT();
  const resizeSplitAt = useWorkbenchStore((s) => s.resizeSplitAt);
  const containerRef = useRef<HTMLDivElement>(null);

  if (layout.kind === 'leaf') {
    // Cada hoja es un GRUPO: su propia barra de pestañas encima de su panel. Antes la barra era una
    // sola y comun, asi que al dividir los dos paneles obedecian a la misma lista — que es justo lo
    // que el usuario pidio arreglar ("cada espacio reacciona a su barra de pestañas").
    // El recorte vive AQUI y no en el contenedor del centro: cada espacio de trabajo (su barra de
    // pestañas y su chat) es una hoja con su propia caja. En la Hoja continua las hojas se tocan, sin
    // radio ni hueco (`--mg-radius-island` y `--mg-shell-gap`); al dividir, las separa la divisoria de
    // 1 px de `SplitPaneResizeHandle`, asi que la hoja no lleva borde propio.
    return (
      <div
        // Ancla del harness: medir "la ventana de este panel" por el padre de su barra de pestañas
        // acababa midiendo el scroller de la barra (medido: radio 0 y una caja que no era la del panel).
        data-workspace="pane"
        className="mg-island flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-mg-window"
      >
        <TabBar tabIds={layout.tabIds} paneActiveTabId={layout.activeTabId} path={path} />
        {/* Las vistas (novedades, cuentas y consumo, tareas, artifacts) no son una conversacion: su panel no lleva chat ni prompt. */}
        {isViewTab(layout.activeTabId) ? (
          <ViewPane tabId={layout.activeTabId} focused={layout.activeTabId === activeTabId} split={hasSplit} />
        ) : (
          <ChatPane tabId={layout.activeTabId} focused={layout.activeTabId === activeTabId} split={hasSplit} path={path} />
        )}
      </div>
    );
  }
  // El `min-w-0`/`min-h-0` se conserva en el eje TRANSVERSAL (ahi sigue estando por lo que estaba: que
  // el contenido no desborde); en el eje de la division lo sustituye el minimo REAL en pixeles.
  const paneClass = layout.direction === 'row' ? 'flex min-h-0' : 'flex min-w-0';
  const paneMin: React.CSSProperties = layout.direction === 'row' ? { minWidth: PANE_MIN_CSS } : { minHeight: PANE_MIN_CSS };
  return (
    // El reparto viaja por variables CSS (`splitRatioVars`) en vez de por dos numeros inline: asi el
    // arrastre puede moverlo en vivo sobre este nodo sin pasar por el store (ver SplitPaneResizeHandle).
    // Cada division declara las suyas, de modo que una anidada sombrea a la de arriba por herencia.
    <div
      ref={containerRef}
      style={splitRatioVars(layout.ratio)}
      // El mismo hueco de la cascara (`--mg-shell-gap`, hoy 0): las dos hojas quedan pegadas a la
      // divisoria de 1 px.
      className={`flex min-h-0 min-w-0 flex-1 gap-[var(--mg-shell-gap)] ${layout.direction === 'row' ? 'flex-row' : 'flex-col'}`}
    >
      <div className={paneClass} style={{ ...paneMin, flexGrow: `var(${SPLIT_A_VAR})`, flexBasis: 0 }}>
        <SplitLayoutView layout={layout.a} path={[...path, 'a']} activeTabId={activeTabId} hasSplit={hasSplit} />
      </div>
      <SplitPaneResizeHandle
        direction={layout.direction}
        ratio={layout.ratio}
        containerRef={containerRef}
        onCommit={(ratio) => {
          const caja = containerRef.current?.getBoundingClientRect();
          const total = caja === undefined ? 0 : layout.direction === 'row' ? caja.width : caja.height;
          resizeSplitAt(path, ratio, total);
        }}
        ariaLabel={t('app.splitLayout.resizeHandleLabel')}
      />
      <div className={paneClass} style={{ ...paneMin, flexGrow: `var(${SPLIT_B_VAR})`, flexBasis: 0 }}>
        <SplitLayoutView layout={layout.b} path={[...path, 'b']} activeTabId={activeTabId} hasSplit={hasSplit} />
      </div>
    </div>
  );
}

// Ventana principal de Mage — Workbench (handoff 3a). Columna de alto completo: fila principal
// (rail · sidebar · centro · inspector) + barra de estado.
export function App(): React.JSX.Element {
  const t = useT();
  const init = useWorkbenchStore((s) => s.init);
  const initPanelLayout = usePanelLayoutStore((s) => s.init);
  const themePref = useWorkbenchStore((s) => s.settings.theme);
  // Marca de arranque para `pnpm verify:gui` (fase 0.2 de la auditoria): deja medir cuanto tarda el
  // workbench en montar sin instrumentar el harness por fuera. `performance.mark` es API estandar del
  // navegador y cuesta microsegundos, asi que se deja tambien en produccion: sin ella, una regresion
  // de arranque solo se nota a ojo. Se compara contra `navigationStart` (entrada de tipo navigation).
  useEffect(() => {
    performance.mark(WORKBENCH_MOUNTED_MARK);
  }, []);
  // Al montar: suscribe el store al stream del motor y carga las cuentas reales (una vez).
  useEffect(() => init(), [init]);
  // Tareas: vigilante de entregables y primera carga de la lista (las ve la pantalla «Tareas programadas»).
  useEffect(() => {
    startTaskWatcher();
    void useTaskStore.getState().load().catch((err: unknown) => reportActionError(t('tasks.error.verifyFailed'), err, 'tasks'));
  }, [t]);
  // Tareas programadas: con el espacio de trabajo ya restaurado, recoge y lanza las que main marca como pendientes.
  const workspaceReady = useWorkbenchStore((s) => s.workspaceReady);
  useEffect(() => (workspaceReady ? startScheduledRuns(realScheduledRunsDeps()) : undefined), [workspaceReady]);
  // Punto 23 (D2): suelta el proceso de las pestañas inactivas fuera de la vista de ESTA ventana.
  useEffect(() => (workspaceReady ? startIdleSessionCloser() : undefined), [workspaceReady]);
  // Layout de paneles acoplables (F6 Fase 4): carga async por IPC: NUNCA roba el foco al hidratar
  // (§6) — el store ya pinta con los defaults sincronos del registro hasta que esto resuelva.
  useEffect(() => initPanelLayout(), [initPanelLayout]);
  // Defaults del dock (el derecho nace cerrado): una vez por perfil, cuando ajustes y layout ya están cargados.
  useDockDefaults();
  // Atajos de teclado de scope 'global' (D5): funcionan sin importar donde este el foco.
  useGlobalKeybindings();
  // Con preferencia 'system', seguir al SO en caliente: al cambiar prefers-color-scheme, re-resolver y
  // re-aplicar via setTheme('system'). Solo se suscribe mientras la preferencia sea 'system'.
  useEffect(() => {
    if (themePref !== 'system') return;
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (): void => useWorkbenchStore.getState().setTheme('system');
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, [themePref]);
  // Avisos de inicio de main (F2.6): hoy, Linux arrancado sin el sandbox de Chromium. Una vez por ventana.
  useEffect(() => {
    void showStartupWarnings({ fetchWarnings: () => window.mage.getStartupWarnings(), notify, reportError: reportActionError });
  }, []);
  // Bloqueo entre instancias (#55, F2.8): cada pestaña con conversación la pide a main; la que tiene otra instancia
  // de Mage queda en solo lectura.
  useEffect(() => startConversationLockSync({ store: useWorkbenchStore, mage: window.mage, reportError: (title, err) => reportActionError(title, err, 'conversation-lock') }), []);
  // Al recuperar el foco (p.ej. tras el login en la terminal externa), re-descubre las cuentas para
  // reflejar el nuevo estado de login sin pulsar Refrescar, y refresca uso/estado. getState evita
  // re-suscribir el listener.
  useEffect(() => {
    const onFocus = (): void => {
      const store = useWorkbenchStore.getState();
      void store.refreshAccounts().then(() => store.refreshActiveUsage());
      void store.refreshStatus();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
  // Polling lento (>= caché de main) del uso de la cuenta activa y del estado, solo con la ventana
  // visible. El main cachea >=180 s, asi que este intervalo no golpea la red de mas.
  useEffect(() => {
    const tick = (): void => {
      if (document.visibilityState !== 'visible') return;
      const store = useWorkbenchStore.getState();
      void store.refreshActiveUsage();
      void store.refreshStatus();
    };
    const id = window.setInterval(tick, USAGE_POLL_MS);
    return () => window.clearInterval(id);
  }, []);

  // El historial, por su cuenta y mas a menudo: cambia por cosas que pasan FUERA de esta ventana.
  // Mismo guard de visibilidad — una ventana en segundo plano no tiene por que tocar el disco.
  useEffect(() => {
    const tick = (): void => {
      if (document.visibilityState !== 'visible') return;
      void useWorkbenchStore.getState().loadConversationHistory();
    };
    const id = window.setInterval(tick, HISTORY_POLL_MS);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="flex h-full flex-col bg-mg-window text-mg-body">
      <TitleBar />
      {/* HOJA CONTINUA: la cabecera, las tiras de iconos, las zonas, el centro y la barra de estado se
          tocan, sin islas ni hueco entre ellas, y cada una se separa de la vecina por una linea de 1 px
          (`--color-mg-border`). El hueco (`--mg-shell-gap`) y el radio (`--mg-radius-island`) son tokens
          y hoy valen 0. Las tiras de iconos forman con la cabecera y la barra de estado un marco de una
          pieza: por eso esta fila no lleva padding y tocan arriba, abajo y su borde de la ventana. */}
      <div className="flex min-h-0 flex-1">
        <AccountRail />
        {/* Columna de contenido: lo que queda DENTRO del marco. El borde compartido de abajo vive aqui
            dentro, asi que abarca el ancho util entre las dos tiras en vez de pasar por debajo de
            ellas. */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex min-h-0 flex-1 gap-[var(--mg-shell-gap)] p-[var(--mg-shell-gap)]">
            <LeftDock />
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-mg-window">
              <SplitCenter />
            </div>
            <RightDockPanes />
          </div>
          {/* El borde inferior es otra zona de la cascara: con el mismo hueco a los lados y abajo. */}
          <div className="flex shrink-0 px-[var(--mg-shell-gap)] pb-[var(--mg-shell-gap)]" data-bottom-dock>
            <BottomDock />
          </div>
        </div>
        <RightDock />
      </div>
      <StatusBar />
      {/* Detras de la barra de estado en el orden de Tab: se llega a los toasts sin atajo propio. */}
      <NotificationToasts />
      <Suspense fallback={null}>
        <NewTabDialog />
        <AccountSwitchDialog />
        <SettingsView />
        <UpdateReadyDialog />
      </Suspense>
      <TrustFolderDialog />
      {/* Asistente de primer arranque: se monta SIEMPRE y el decide si hay algo que enseñar (solo
          mientras `onboardingCompletedVersion` este por detras de la version del asistente). Va por
          encima del resto de dialogos: es lo primero que ve alguien con una instalacion limpia. */}
      <OnboardingWizard />
      <CloseMageDialog />
      <CloseRunningTabDialog />
      <HostPairDialog />
      <TooltipLayer />
    </div>
  );
}
