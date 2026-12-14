import { useRef, useState } from 'react';
import type { SplitPath } from '../splitLayout';
import { useWorkbenchStore } from '../workbenchStore';
import { PaneTabProvider } from '../paneContext';
import { useTranscriptLifecycle } from '../useTranscriptLifecycle';
import { isFileDrag, TAB_DRAG_MIME, TAB_DRAG_ORIGIN_MIME } from '../tabActions';
import { zoneFromPoint, type DropZone } from '../splitLayout';
import { shouldFocusPromptOnClick } from '../promptFocus';
import { BlockChat } from './BlockChat';
import { PromptBar } from './PromptBar';
import { RateLimitBanner } from './RateLimitBanner';
import { TaskStrip } from '../tasks/TaskStrip';
import { QuestionDock } from './QuestionDock';
import { ElicitationDock } from './ElicitationDock';
import { QueuedMessagesDock } from './QueuedMessagesDock';
import { ClaudeCliNotice } from './ClaudeCliNotice';
import { QuoteSelectionLayer } from './QuoteSelectionLayer';

// Resalta la zona bajo el puntero al arrastrar una pestaña: la mitad del panel hacia ese borde o un recuadro
// central («mover aquí sin dividir»). `zoneFromPoint` decide cuál.
const ZONE_RECT_CLASS: Readonly<Record<DropZone, string>> = {
  left: 'inset-y-0 left-0 w-1/2',
  right: 'inset-y-0 right-0 w-1/2',
  top: 'inset-x-0 top-0 h-1/2',
  bottom: 'inset-x-0 bottom-0 h-1/2',
  center: 'inset-[18%] rounded-mg-ctl',
};

// Un panel de conversación del centro. Sin dividir hay uno solo y `tabId` es la pestaña activa; dividido hay
// varios, cada uno con la suya. El panel enfocado es, por invariante del store, el de `activeTabId`: interactuar
// con un panel lo enfoca (captura de mousedown y de focus), y así las acciones «de la pestaña activa» del store
// (enviar, cambiar de modelo, interrumpir, atajos globales) apuntan a este panel sin duplicarlas por panel.
export function ChatPane({
  tabId,
  focused,
  split,
  path,
}: {
  readonly tabId: string;
  readonly focused: boolean;
  // Camino de ESTE panel en el arbol: es lo que identifica al destino de un arrastre, porque un panel
  // puede tener varias pestañas y ya no basta con el tabId que enseña.
  readonly path: SplitPath;
  // Con un solo panel no hay a quien dar el foco ni de quien distinguirse: se pinta sin marco.
  readonly split: boolean;
}): React.JSX.Element {
  // Lectura de la transcripción de la conversación de este panel: vive aquí y no en `App` con la pestaña
  // activa, porque en un split solo se leía la del panel enfocado y el otro se quedaba vacío teniendo historial.
  useTranscriptLifecycle(tabId);
  // `setActiveTab` ya intercambia los dos paneles si `tabId` es el del secundario (ver el store): no
  // hace falta una accion aparte para "enfocar panel".
  const setActiveTab = useWorkbenchStore((s) => s.setActiveTab);
  // Color de la cuenta de la pestaña de ESTE panel: el prompt enfocado lo mezcla en su borde y su halo (`--acct`).
  const accent = useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === tabId);
    return s.accounts.find((a) => a.id === tab?.accountId)?.accent.base ?? 'var(--color-mg-fill)';
  });
  const movePaneTab = useWorkbenchStore((s) => s.movePaneTab);
  const take = (): void => {
    if (!focused) setActiveTab(tabId);
  };

  // Clic en una zona sin nada enfocable del panel: foco al input. `onClick` y no `mousedown`, para no romper la
  // selección por arrastre; `take` (mousedown en captura) ya dejó activa esta pestaña.
  const focusPrompt = useWorkbenchStore((s) => s.focusPrompt);
  const onPaneClick = (e: React.MouseEvent<HTMLDivElement>): void => {
    const target = e.target;
    if (!(target instanceof Element)) return;
    const focus = shouldFocusPromptOnClick({
      button: e.button,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      target,
      currentTarget: e.currentTarget,
      selectionCollapsed: window.getSelection()?.isCollapsed ?? true,
    });
    if (focus) focusPrompt();
  };

  // Arrastrar una pestaña sobre este panel (arrastre nativo, como en dock/Stripe.tsx). `dragover` no deja leer
  // `dataTransfer`, solo `types`: la zona se recalcula en cada evento a partir de la posición del puntero.
  const containerRef = useRef<HTMLDivElement>(null);
  const [dropZone, setDropZone] = useState<DropZone | null>(null);

  const fileDropRef = useRef<((files: readonly File[]) => void) | null>(null);

  const onDragOver = (e: React.DragEvent<HTMLDivElement>): void => {
    // Ficheros del sistema (no una pestaña): se aceptan para adjuntarlos, sin pintar zona de división.
    if (isFileDrag(e.dataTransfer.types)) {
      e.preventDefault();
      e.dataTransfer.dropEffect = 'copy';
      return;
    }
    // Solo pestañas de esta ventana: una de otra ventana de Mage se deja pasar sin aceptar, y su origen la mueve
    // aquí por el cursor.
    if (!e.dataTransfer.types.includes(TAB_DRAG_MIME) || !e.dataTransfer.types.includes(TAB_DRAG_ORIGIN_MIME)) return;
    e.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    setDropZone(zoneFromPoint(rect, e.clientX, e.clientY));
  };
  const onDrop = (e: React.DragEvent<HTMLDivElement>): void => {
    // Ficheros soltados en el chat: a la barra de ESTE panel (las imágenes como imagen, el resto como mención).
    if (isFileDrag(e.dataTransfer.types)) {
      e.preventDefault();
      setDropZone(null);
      fileDropRef.current?.(Array.from(e.dataTransfer.files));
      return;
    }
    const draggedTabId = e.dataTransfer.getData(TAB_DRAG_MIME);
    setDropZone(null);
    if (draggedTabId.length === 0) return;
    const rect = containerRef.current?.getBoundingClientRect();
    if (rect === undefined) return;
    e.preventDefault();
    // Zona recalculada del propio evento de suelta, NUNCA del estado `dropZone` de `onDragOver`: ese
    // estado puede quedarse un evento atras si el navegador despacha `dragover` y `drop` en el mismo
    // lote antes de que React vuelva a renderizar (confirmado con arrastres reales por CDP: el panel
    // resultante no coincidia con la zona del punto de suelta).
    movePaneTab(draggedTabId, path, zoneFromPoint(rect, e.clientX, e.clientY));
  };

  return (
    <PaneTabProvider value={tabId}>
      <div
        ref={containerRef}
        // Ancla ESTABLE para `pnpm verify:gui` (con N paneles, ningun selector de rol/texto identifica
        // a "el panel de esta pestaña en concreto"). No la usa ningun otro codigo de produccion.
        data-pane-tab-id={tabId}
        data-pane-focused={focused}
        style={{ '--acct': accent } as React.CSSProperties}
        // onMouseDownCapture/onFocusCapture (fase de captura): el foco debe cambiar ANTES de que el
        // control pulsado dispare su accion, o esa accion iria a la pestaña del otro panel.
        onMouseDownCapture={take}
        onFocusCapture={take}
        onClick={onPaneClick}
        onDragOver={onDragOver}
        onDragLeave={() => setDropZone(null)}
        onDrop={onDrop}
        className={`group/pane relative flex min-h-0 min-w-0 flex-1 flex-col bg-mg-window ${
          split ? (focused ? 'outline outline-1 -outline-offset-1 outline-mg-border-emph' : 'opacity-80') : ''
        }`}
      >
        <TaskStrip />
        <BlockChat />
        <RateLimitBanner />
        {/* La pregunta pendiente del agente, anclada encima del input. */}
        <QuestionDock />
        <ElicitationDock />
        {/* Lo enviado con el turno en marcha espera aquí, no en el hilo. */}
        <QueuedMessagesDock />
        <ClaudeCliNotice />
        <PromptBar fileDropRef={fileDropRef} />
        {/* Por pestaña (`key`): cambiar de pestaña en el panel quita el botón de la anterior. */}
        <QuoteSelectionLayer key={tabId} tabId={tabId} paneRef={containerRef} />
        {dropZone !== null && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10">
            <div className={`absolute border-2 border-mg-focus bg-mg-focus/20 ${ZONE_RECT_CLASS[dropZone]}`} />
          </div>
        )}
      </div>
    </PaneTabProvider>
  );
}
