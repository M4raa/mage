import { createContext, forwardRef, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Virtuoso, type Components, type ScrollerProps, type VirtuosoHandle } from 'react-virtuoso';
import { AnimatePresence, motion } from 'motion/react';
import { CopyButton } from './CopyButton';
import { firstImageOf } from '../clipboardContent';
import { withImagePaths } from '@shared/imageRefs';
import { Icon, type IconName } from './Icon';
import { ToolRunDetail } from './ToolDetail';
import { RotatingChevron } from './AnimatedIcon';
import { JumpToEndButton } from './JumpToEndButton';
import { RewindDialog } from './RewindDialog';
import { lastUserMessageId, offeredRewindActions } from '../rewindActions';
import type { RewindAction } from '@shared/ipc';
import { AGY_PROVIDER_ID } from '@shared/providers';
import { useWorkbenchStore } from '../workbenchStore';
import { SPARKLE_WAIST_RATIO } from '../brandMark';
import { useThinkingStore } from '../thinkingStore';
import { transcriptToBlocks } from '../transcriptToBlocks';
import { computeThinkingStatus, formatElapsed, parseSpinnerVerbs } from '../thinkingStatus';
import { commandOutputLayout, currentTurnCapability, hasVisibleContent, isSubagentRunning, pendingToolName, type TurnCapability } from '../engineBlocks';
import { isSlashCommandText } from '../conversationTitle';
import { formatMessageTime } from '../messageTime';
import { providerLabel } from '../accountView';
import { PROVIDER_GLYPH_COLOR_CLASS, PROVIDER_GLYPH_SIZE_PX, ProviderGlyph } from './ProviderLogo';
import { answeringProvider } from '../answeredBy';
import { SessionResultHeader } from './SessionResultParts';
import { canChangeCwd, shortenPath } from '../cwdChange';
import { isInside } from '../chatInfoView';
import { isWindowsPlatform } from '../keybindings/platform';
import { Markdown, ReferenceContext, type ReferenceLinks } from './Markdown';
import { useReferenceIndex } from '../useReferenceIndex';
import { resolveReference } from '../planReferences';
import { PermissionCard } from './PermissionCard';
import { usePanelLayoutStore } from '../panelLayoutStore';
import { ArtifactCard } from './ArtifactCard';
import { artifactCardFrom } from '../artifactView';
import { delegationCardFrom } from '../delegationView';
import { DelegationCard } from './DelegationCard';
import { fileCardFrom } from '../fileCardView';
import { ChatMedia } from './ChatMedia';
import { FileCard } from './FileCard';
import { SentAttachmentCards } from './SentAttachmentCards';
import { SentQuoteCards } from './QuoteChips';
import { splitQuotes } from '../quotedMessage';
import { splitSentAttachments } from '../sentAttachments';
import { chatRows, currentTurnSummary, runsText, stickResetKey, type ChatRow } from '../chatVisibility';
import { currentThinkingTurn, liveThinkingKey, thinkingElapsedMs, type ThinkingBlock } from '../threadThinking';import { usePaneTabId, usePaneTranscriptStore } from '../paneContext';
import type { Block, BlockDocument, ImageAttachment } from '../types';
import { DOCUMENT_KIND_ICON } from './DocumentChips';
import { classifySystemWrapper } from '@shared/systemWrappers';
import { firstVisibleRow, restoreLocation, type ChatScrollSpot, type RestoreLocation } from '../chatScrollMemory';
import { anchorAt, anchorIncludingRow, anchorOneTramoUp, chatWindowStart, type ChatWindowAnchor } from '../chatWindow';
import { useChatSearch, type ChatSearch } from '../useChatSearch';
import { clearChatSearchHighlights, highlightChatSearch, revealRange } from '../chatSearchHighlight';
import { wholeConversationLoaded } from '../chatSearch';
import { ChatSearchBar } from './ChatSearchBar';
import { AT_BOTTOM_PX, INITIAL_ANCHOR, appendedTailKeys, holdAtMatch, keepRowAfterPrepend, nextListAnchor, resetAway, settleAtBottom, watchChatBottom, whenRowsVisible, type AwayState, type FrameApi, type ListAnchor, type RowPositions } from '../chatListAnchor';
import { DISCLOSURE_VARIANTS, MOTION_S } from '../motionPresets';
import { RecentProjects } from './RecentProjects';
import { newConversationInProject } from '../chatProjects';
import type { ChatProject } from '@shared/settings';
import { reportActionError } from '../notificationStore';
import { usableConversationFolder } from '../folderExistence';
import { conversationIdOfTab } from '../conversationId';
import { useT } from '../../i18n/uiLanguage';
import { DIALOG_BUTTON_BASE_CLASS } from './dialogSkin';
import type { Translate } from '@shared/i18n/translator';

// Referencia ESTABLE para el caso "todavia no hay pensamientos de esta sesion": un `[]` nuevo en cada
// render haria que el efecto de hidratacion se disparase en bucle.
const EMPTY_THINKING: readonly string[] = [];

export function BlockChat(): React.JSX.Element {
  // La pestaña de este panel del centro: con el workspace dividido no tiene por qué ser la activa global.
  // Sin división, `usePaneTabId` devuelve exactamente `activeTabId`.
  const activeTabId = usePaneTabId();
  // Una conversación reabierta sin bloques todavía está leyendo su transcripción: se dice.
  const resumed = useWorkbenchStore((s) => s.tabs.find((tab) => tab.id === activeTabId)?.resumeSessionId !== undefined);
  const useTranscript = usePaneTranscriptStore();
  const transcriptFinal = useTranscript((s) => s.isFinal);
  const transcriptError = useTranscript((s) => s.errorMessage);
  const continueEarlier = useTranscript((s) => s.continueEarlier);
  const missingProvider = useWorkbenchStore((s) => s.missingConversationByChat[activeTabId]);
  const allBlocks = useWorkbenchStore((s) => s.blocksByChat[activeTabId] ?? EMPTY);
  useHydrateFromTranscript();
  const accent = useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === activeTabId);
    return s.accounts.find((a) => a.id === tab?.accountId)?.accent.base ?? 'var(--color-mg-fill)';
  });
  // Los bloques sin contenido no se pintan: dejan rayas sueltas que parecen separadores entre mensajes.
  const blocks = useMemo(() => allBlocks.filter(hasVisibleContent), [allBlocks]);
  // Chat limpio: lo que se dice y lo que pide respuesta. Herramientas, pensamiento, subagentes y permisos
  // resueltos van al panel de Actividad; aquí queda, como mucho, una línea que lleva a él (una herramienta
  // que falló, los subagentes lanzados). Una pasada O(n).
  const status = useWorkbenchStore((s) => s.statusByChat[activeTabId] ?? 'idle');
  // La línea de estado se ve todo el turno: con las herramientas fuera del hilo, es lo único que dice que el
  // agente sigue trabajando.
  const turnLive = status === 'streaming' || status === 'needs_permission';
  const allRows = useMemo(() => chatRows(blocks, turnLive), [blocks, turnLive]);
  const chatWindow = useChatWindow(activeTabId, allRows);
  const { rows, loadEarlier } = chatWindow;
  const liveThinking = useMemo(() => currentThinkingTurn(allBlocks), [allBlocks]);
  const turnSummary = useMemo(() => currentTurnSummary(allBlocks), [allBlocks]);
  // Tool en curso: el indicador dice QUE esta haciendo ("Ejecutando Write…") en vez de un generico.
  const runningTool = useMemo(() => pendingToolName(allBlocks), [allBlocks]);
  const capability = useMemo(() => currentTurnCapability(allBlocks), [allBlocks]);
  // El texto en streaming crece DENTRO del ultimo bloque (no cambia el numero de bloques): el tamaño
  // de la cola es lo que hace que el auto-scroll siga el typing.
  const tailSize = useMemo(() => tailContentSize(rows), [rows]);
  const t = useT();
  const referenceLinks = useChatReferenceLinks(activeTabId);
  const anchor = useListAnchor(activeTabId, rows);
  const mountKey = `${activeTabId}:${anchor.generation}`;
  const enteringKeys = useEnteringRowKeys(mountKey, rows);
  const expandedRows = useExpandedRowsStore(activeTabId);
  const restore = useRestoreLocation(mountKey, activeTabId, rows);
  const { virtuosoRef, onScrollerRef, followOutput, away, jumpToEnd, scroller, revealRow, stuckRef } = useChatAutoScroll({
    tabId: activeTabId,
    restoring: restore !== null,
    tailSize,
    turnLive,
    resetKey: stickResetKey(activeTabId, blocks),
  });
  const wholeLoaded = useTranscript((s) => wholeConversationLoaded({ isFinal: s.isFinal, tailOnly: s.tailOnly, reading: s.lastParams !== null, rows: allRows.length }));
  const { search, refreshHighlights, goingToMatch } = useThreadSearch({ tabId: activeTabId, allRows, wholeLoaded }, chatWindow, { scroller, revealRow });
  const onStartReached = useKeepRowAfterPrepend({ scroller, stuckRef, firstIndex: anchor.firstIndex, goingToMatch }, loadEarlier);
  const tailOnly = useTranscript((s) => s.tailOnly);
  const continueWhenVisible = useContinueEarlierWhenVisible(scroller, tailOnly, continueEarlier);
  const focusPrompt = useWorkbenchStore((s) => s.focusPrompt);
  const closeSearch = useCallback(() => {
    search.close();
    focusPrompt();
  }, [search, focusPrompt]);
  const onItemsRendered = useCallback((items: readonly unknown[]) => {
    if (items.length === 0) return;
    continueWhenVisible();
    refreshHighlights();
  }, [continueWhenVisible, refreshHighlights]);
  const lastRow = rows[rows.length - 1];
  const lastRowKey = lastRow === undefined ? null : rowKey(lastRow);
  const footerContext = useMemo<ChatListContext>(
    () => ({ accent, lastRowKey, enteringKeys, turnLive, runningTool, capability, steps: turnSummary.steps, errors: turnSummary.errors, liveThinking }),
    [accent, lastRowKey, enteringKeys, turnLive, runningTool, capability, turnSummary.steps, turnSummary.errors, liveThinking],
  );

  if (blocks.length === 0 && !turnLive) {
    if (activeTabId.length === 0) return <NoConversationState />;
    if (missingProvider !== undefined) return <ConversationLoadState text={missingConversationText(t, missingProvider)} />;
    if (resumed && transcriptError !== null) return <ConversationLoadState text={t('chat.load.failed', { error: transcriptError })} />;
    if (resumed && !transcriptFinal) return <ConversationLoadState text={t('chat.load.loading')} loading />;
    return <EmptyConversation />;
  }

  return (
    // `data-chat-rows`: filas de la ventana pintada; el harness lo lee para ver que subir carga un tramo más.
    <div className="relative flex min-h-0 flex-1 flex-col" data-chat-rows={rows.length}>
      {/* Región viva (solo lectores): anuncia el cambio de estado del turno, no cada delta. Va fuera del
          scroller de la lista virtual. */}
      <div className="sr-only" role="status" aria-live="polite">
        {statusAnnouncement(t, status)}
      </div>
      <ReferenceContext.Provider value={referenceLinks}>
      <ExpandedRowsContext.Provider value={expandedRows}>
        <Virtuoso<ChatRow, ChatListContext>
          key={mountKey}
          ref={virtuosoRef}
          className="min-h-0 flex-1"
          data={rows}
          computeItemKey={(_, row) => rowKey(row)}
          firstItemIndex={anchor.firstIndex}
          initialTopMostItemIndex={restore ?? LAST_ROW_LOCATION}
          increaseViewportBy={{ top: VIEWPORT_OVERSCAN_PX, bottom: VIEWPORT_OVERSCAN_PX }}
          // Medido (verify:gui instrumentado): con 80 px Virtuoso se creía «al final» a 40 px tras un golpe de rueda y
          // se mantenía ahí al crecer la lista aunque `followOutput` dijera que no. El margen de 80 px lo lleva `watchChatBottom`.
          atBottomThreshold={AT_BOTTOM_PX}
          // Con una función, Virtuoso también baja al final por su cuenta, sin llamarla, al dejar el final porque la lista
          // creció justo después de cambiar el número de filas o porque la vista encogió: solo mira que no sea `false`
          // (react-virtuoso 4.18.20). Abriendo en una coincidencia con el renderer lento, el salto ERA ese dejar el final.
          followOutput={goingToMatch ? false : followOutput}
          startReached={onStartReached}
          itemsRendered={onItemsRendered}
          scrollerRef={onScrollerRef}
          components={CHAT_LIST_COMPONENTS}
          context={footerContext}
          itemContent={renderChatItem}
        />
      </ExpandedRowsContext.Provider>
      {/* Subido a leer, un botón en el centro, justo encima del input, lleva al final y vuelve a seguirlo. */}
      {away && <JumpToEndButton onClick={jumpToEnd} />}
      {search.open && (
        <ChatSearchBar query={search.query} current={search.current} total={search.total} focusToken={search.focusToken} onQueryChange={search.setQuery} onStep={search.step} onClose={closeSearch} />
      )}
      </ReferenceContext.Provider>
    </div>
  );
}

// Referencias del hilo: resuelven contra el índice de la pestaña y abren el punto en Ficheros.
function useChatReferenceLinks(tabId: string): ReferenceLinks {
  const index = useReferenceIndex(tabId);
  const openDocumentAnchor = useWorkbenchStore((s) => s.openDocumentAnchor);
  return useMemo(
    () => ({ resolve: (key) => resolveReference(index, key), open: (anchor) => openDocumentAnchor(tabId, anchor) }),
    [index, openDocumentAnchor, tabId],
  );
}

// Filas que Virtuoso mantiene montadas por encima y por debajo de lo visible.
const VIEWPORT_OVERSCAN_PX = 600;

// Cada fila y el pie ocupan todo el ancho del hilo, con el mismo margen lateral que el prompt (`PromptBar`).
// Constante entera, no un fragmento: el escáner de Tailwind necesita ver las clases completas.
const CHAT_COLUMN = 'w-full px-[22px]';

// Contexto que Virtuoso pasa al pie y a cada fila (referencia estable mientras no cambien sus valores).
interface ChatListContext {
  readonly accent: string;
  readonly lastRowKey: string | null;
  // Filas recién llegadas EN VIVO: llevan `mg-enter` el tiempo que dura la animación.
  readonly enteringKeys: ReadonlySet<string>;
  readonly turnLive: boolean;
  readonly runningTool: string | null;
  readonly capability: TurnCapability | null;
  readonly steps: number;
  readonly errors: number;
  // El pensamiento del turno en curso, que la línea de «trabajando» despliega justo encima de ella.
  readonly liveThinking: ReturnType<typeof currentThinkingTurn>;
}

// `data-last-row` es el ancla del harness para saber que la ultima fila ya esta pintada; `data-row-key`, para
// seguir una fila concreta al anteponer historial.
function renderChatItem(_index: number, row: ChatRow, context: ChatListContext): React.JSX.Element {
  const key = rowKey(row);
  return (
    // La clase no va pegada a `${`: el escáner de Tailwind leía `pb-[14px]${…` como un solo candidato y no
    // generaba `pb-[14px]` (el hilo se quedaba sin aire entre mensajes).
    <div data-chat-row="true" data-row-key={key} {...(key === context.lastRowKey ? { 'data-last-row': 'true' } : {})} className={`${CHAT_COLUMN} pb-[14px] ${context.enteringKeys.has(key) ? 'mg-enter' : ''}`}>
      <ChatRowView row={row} />
    </div>
  );
}

// A nivel de modulo: Virtuoso remonta la lista si la referencia de `components` cambia.
const CHAT_LIST_COMPONENTS: Components<ChatRow, ChatListContext> = {
  // La clase `overflow-y-auto` la buscan las comprobaciones de verify:gui.
  Scroller: forwardRef<HTMLDivElement, ScrollerProps>(function ChatScroller(props, ref) {
    return <div {...props} ref={ref} data-chat-scroller="true" className="overflow-y-auto" />;
  }),
  Header: () => <div className="h-[16px]" />,
  Footer: ({ context }) => <ChatFooter context={context} />,
};

// Pie de la lista: la línea de «trabajando». Sus cambios de alto los sigue `watchChatBottom` (observa los hijos del viewport).
function ChatFooter({ context }: { readonly context: ChatListContext }): React.JSX.Element {
  return (
    <div data-chat-footer="true" className={`${CHAT_COLUMN} pb-[16px]`}>
      {context.turnLive && (
        <ThinkingIndicator accent={context.accent} tool={context.runningTool} capability={context.capability} steps={context.steps} errors={context.errors} thinking={context.liveThinking} />
      )}
    </div>
  );
}

// Primera fila pintada de cada pestaña, por clave (ver `chatWindow.ts`). Solo en memoria, como `scrollSpotByTab`: al
// volver a una pestaña en la que se subió, la ventana sigue abierta hasta donde se dejó.
const windowAnchorByTab = new Map<string, ChatWindowAnchor>();

interface ChatWindow {
  readonly rows: readonly ChatRow[];
  // Índice en `allRows` de la primera fila pintada.
  readonly start: number;
  readonly loadEarlier: () => void;
  // Abre la ventana hasta la fila `index` de `allRows` (saltar a una coincidencia de la búsqueda).
  readonly includeRow: (index: number) => void;
}

// Las filas que se pintan: el último tramo y, cada vez que la lista llega arriba, uno más.
function useChatWindow(tabId: string, allRows: readonly ChatRow[]): ChatWindow {
  const [, setWidened] = useState(0);
  const keys = useMemo(() => allRows.map(rowKey), [allRows]);
  const start = chatWindowStart(keys, windowAnchorByTab.get(tabId) ?? null);
  // Se fija el ancla: lo que llegue después (detrás o delante) no mueve la ventana.
  const anchor = anchorAt(keys, start);
  if (anchor !== null) windowAnchorByTab.set(tabId, anchor);
  const rows = useMemo(() => (start === 0 ? allRows : allRows.slice(start)), [allRows, start]);
  const widenTo = useCallback((anchor: ChatWindowAnchor | null) => {
    if (anchor === null || anchor.key === keys[start]) return;
    windowAnchorByTab.set(tabId, anchor);
    setWidened((n) => n + 1);
  }, [keys, start, tabId]);
  const loadEarlier = useCallback(() => widenTo(anchorOneTramoUp(keys, start)), [widenTo, keys, start]);
  const includeRow = useCallback((index: number) => widenTo(anchorIncludingRow(keys, start, index)), [widenTo, keys, start]);
  return { rows, start, loadEarlier, includeRow };
}

// Fotogramas que se espera a que la fila de una coincidencia aparezca tras saltar a ella.
const REVEAL_RETRY_FRAMES = 30;

// La búsqueda (Ctrl+F) conectada al hilo: saltar a una coincidencia abre primero la ventana hasta su fila y, con ella
// pintada, la lleva a la vista; el resaltado se recalcula sobre lo pintado (también al desplazarse, vía `itemsRendered`).
function useThreadSearch(
  thread: { readonly tabId: string; readonly allRows: readonly ChatRow[]; readonly wholeLoaded: boolean },
  chatWindow: ChatWindow,
  scroll: { readonly scroller: HTMLElement | null; readonly revealRow: (index: number) => void },
): { readonly search: ChatSearch; readonly refreshHighlights: () => void; readonly goingToMatch: boolean } {
  const search = useChatSearch(thread.tabId, thread.allRows, rowKey, thread.wholeLoaded);
  const owner = useId();
  // Fila (de `allRows`) del salto en curso, hasta que su coincidencia sale resaltada; y el inicio actual de la ventana.
  const revealTargetRef = useRef<number | null>(null);
  const startRef = useRef(chatWindow.start);
  startRef.current = chatWindow.start;
  const [pendingRow, setPendingRow] = useState<number | null>(null);
  const { open, query, hit, revealToken } = search;
  const matchHold = useMatchHold(open);
  const { rowRef: heldRowRef, hold: holdRow, drop } = matchHold;
  const { start, includeRow } = chatWindow;
  const { scroller, revealRow } = scroll;
  // Solo al pedir un salto (escribir, Intro, Mayús+Intro), no cada vez que el turno en vivo cambia las filas.
  // Un salto nuevo sustituye a la intención del anterior (sin coincidencias, no queda ninguna).
  useEffect(() => {
    if (!open || hit === null) {
      drop();
      return;
    }
    matchHold.request();
    setPendingRow(hit.rowIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `revealToken` es el disparador; `hit` es el de ese mismo render
  }, [revealToken]);
  useEffect(() => {
    if (pendingRow === null) return undefined;
    if (pendingRow < start) {
      includeRow(pendingRow);
      return undefined;
    }
    revealTargetRef.current = pendingRow;
    // Un fotograma después: si la ventana acaba de abrirse, Virtuoso aún no ha aplicado sus filas nuevas.
    const frame = requestAnimationFrame(() => {
      setPendingRow(null);
      holdRow(pendingRow);
      revealRow(pendingRow - start);
    });
    return () => cancelAnimationFrame(frame);
  }, [pendingRow, start, includeRow, revealRow, holdRow]);
  const refreshHighlights = useCallback((): boolean => {
    if (!open || scroller === null) {
      clearChatSearchHighlights(owner);
      return false;
    }
    const range = highlightChatSearch(owner, scroller, query, hit === null ? null : { rowKey: hit.rowKey, occurrence: hit.occurrence });
    if (range === null || (revealTargetRef.current === null && heldRowRef.current === null)) return range !== null;
    revealTargetRef.current = null;
    revealRange(scroller, range);
    return true;
  }, [open, scroller, query, hit, owner, heldRowRef]);
  useEffect(() => {
    refreshHighlights();
  }, [refreshHighlights]);
  // Con su fila pintada, la coincidencia vuelve a la vista en el mismo scroll que la sacó (antes de pintarse); si no, se
  // vuelve a saltar a la fila.
  const keepMatchInView = useCallback((row: number): void => {
    if (refreshHighlights() || row < startRef.current) return;
    revealRow(row - startRef.current);
  }, [refreshHighlights, revealRow]);
  useLayoutEffect(
    () => (scroller === null ? undefined : holdAtMatch(scroller, heldRowRef, { reveal: keepMatchInView, released: drop }, (onResize) => new ResizeObserver(onResize))),
    [scroller, heldRowRef, keepMatchInView, drop],
  );
  // Tras un salto, hasta que la fila de la coincidencia está montada, se reintenta por fotograma, con tope: el resaltado
  // (Virtuoso la pinta en los fotogramas siguientes e `itemsRendered` no avisa si las filas montadas no cambian) y el salto
  // mismo (una lista recién remontada, como al llegar la rama entera de una conversación grande, aplica su posición inicial
  // al final unos fotogramas después y lo pisa).
  useEffect(() => {
    if (!open || hit === null) return undefined;
    let frames = REVEAL_RETRY_FRAMES;
    let frame = 0;
    const retry = (): void => {
      const target = revealTargetRef.current;
      if (target === null || refreshHighlights() || --frames <= 0) return;
      if (target >= startRef.current) revealRow(target - startRef.current);
      frame = requestAnimationFrame(retry);
    };
    frame = requestAnimationFrame(retry);
    return () => cancelAnimationFrame(frame);
  }, [open, hit, revealToken, refreshHighlights, revealRow]);
  useEffect(() => () => clearChatSearchHighlights(owner), [owner]);
  return { search, refreshHighlights, goingToMatch: search.awaitingFirst || matchHold.active };
}

interface MatchHold {
  // Fila del salto hecho, o null (ver `holdAtMatch`).
  readonly rowRef: { current: number | null };
  // Hay intención, también con el salto pedido y aún sin hacer.
  readonly active: boolean;
  readonly request: () => void;
  readonly hold: (row: number) => void;
  readonly drop: () => void;
}

// Intención «ir a la coincidencia»: nace al pedir un salto y dura hasta que el usuario mueve el hilo o cierra la búsqueda.
// Mientras dura gana a todo lo que mueve la vista sin él.
function useMatchHold(open: boolean): MatchHold {
  const rowRef = useRef<number | null>(null);
  const [active, setActive] = useState(false);
  const request = useCallback(() => {
    rowRef.current = null;
    setActive(true);
  }, []);
  const hold = useCallback((row: number) => {
    rowRef.current = row;
  }, []);
  const drop = useCallback(() => {
    rowRef.current = null;
    setActive(false);
  }, []);
  // Antes de pintar: un scroll ajeno justo después de cerrar no debe volver a la coincidencia.
  useLayoutEffect(() => {
    if (!open) drop();
  }, [open, drop]);
  return useMemo(() => ({ rowRef, active, request, hold, drop }), [active, request, hold, drop]);
}

// Con la cola de una conversación grande ya A LA VISTA, lo anterior puede cruzar el IPC. Pedido en cuanto Virtuoso anunciaba
// las filas, su lote se deserializaba con la lista aún oculta y el primer pintado esperaba a la conversación entera
// (medido en calma: ~400 ms). Devuelve lo que se llama con cada `itemsRendered`: vuelve a empezar la espera.
function useContinueEarlierWhenVisible(scroller: HTMLElement | null, tailOnly: boolean, continueEarlier: () => void): () => void {
  const cancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelRef.current?.(), []);
  return useCallback(() => {
    cancelRef.current?.();
    cancelRef.current = null;
    if (!tailOnly || scroller === null) return;
    cancelRef.current = whenRowsVisible(() => hasVisibleRow(scroller), continueEarlier, BROWSER_FRAMES);
  }, [tailOnly, scroller, continueEarlier]);
}

function hasVisibleRow(scroller: HTMLElement): boolean {
  return scroller.querySelector<HTMLElement>('[data-chat-row]')?.checkVisibility({ visibilityProperty: true }) === true;
}

// Al anteponer un tramo por llegar arriba subiendo (no al abrir la ventana hasta una coincidencia, que ya sujeta la
// búsqueda), la fila de arriba se queda en su sitio mientras se miden las antepuestas. Devuelve el `startReached` de la lista.
function useKeepRowAfterPrepend(
  thread: { readonly scroller: HTMLElement | null; readonly stuckRef: { readonly current: boolean }; readonly firstIndex: number; readonly goingToMatch: boolean },
  loadEarlier: () => void,
): () => void {
  const { scroller, stuckRef, firstIndex, goingToMatch } = thread;
  const armedRef = useRef(false);
  const firstIndexRef = useRef(firstIndex);
  const onStartReached = useCallback(() => {
    armedRef.current = true;
    loadEarlier();
  }, [loadEarlier]);
  useLayoutEffect(() => {
    const prepended = firstIndex < firstIndexRef.current;
    firstIndexRef.current = firstIndex;
    if (!prepended || !armedRef.current || scroller === null || goingToMatch) return undefined;
    armedRef.current = false;
    return keepRowAfterPrepend(scroller, domRowPositions(scroller), stuckRef, (onResize) => new ResizeObserver(onResize));
  }, [firstIndex, scroller, goingToMatch, stuckRef]);
  return onStartReached;
}

function domRowPositions(scroller: HTMLElement): RowPositions {
  return {
    firstVisibleKey: () => {
      const spot = currentScrollSpot(scroller, false);
      return spot?.kind === 'row' ? spot.rowKey : null;
    },
    topOf: (key) => {
      const row = scroller.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(key)}"]`);
      return row === null ? null : row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    },
  };
}

// Ancla de la lista: sube `firstItemIndex` al anteponer historial y cuenta una «generacion» cuando el
// contenido se sustituye (la lista se remonta). Cambiar de pestaña la reinicia.
function useListAnchor(activeTabId: string, rows: readonly ChatRow[]): ListAnchor {
  const anchorRef = useRef<ListAnchor>(INITIAL_ANCHOR);
  const tabRef = useRef(activeTabId);
  return useMemo(() => {
    if (tabRef.current !== activeTabId) {
      tabRef.current = activeTabId;
      anchorRef.current = INITIAL_ANCHOR;
    }
    anchorRef.current = nextListAnchor(anchorRef.current, rows, rowKey);
    return anchorRef.current;
  }, [activeTabId, rows]);
}

// Margen sobre la animación CSS (`--mg-dur-base`) antes de quitar la clase de entrada.
const ENTER_CLEAR_MS = MOTION_S.base * 1000 + 40;
const NO_KEYS: ReadonlySet<string> = new Set();

// Claves de las filas que acaban de llegar al final EN VIVO. El primer pintado de una pestaña (o de una
// generación del ancla) fija la referencia y nunca anima; la hidratación y el scroll de la lista virtual
// tampoco pasan por aquí. Se calcula antes de pintar (layout effect) para que no haya un fotograma visible.
function useEnteringRowKeys(resetKey: string, rows: readonly ChatRow[]): ReadonlySet<string> {
  const [entering, setEntering] = useState<ReadonlySet<string>>(NO_KEYS);
  const prevRef = useRef<{ readonly length: number; readonly lastKey: string | null }>({ length: 0, lastKey: null });
  const resetRef = useRef(resetKey);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keys = useMemo(() => rows.map(rowKey), [rows]);
  useLayoutEffect(() => {
    const reset = resetRef.current !== resetKey;
    resetRef.current = resetKey;
    const added = reset ? [] : appendedTailKeys(prevRef.current, keys);
    prevRef.current = { length: keys.length, lastKey: keys[keys.length - 1] ?? null };
    if (added.length === 0) return;
    setEntering((prev) => new Set([...prev, ...added]));
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setEntering(NO_KEYS), ENTER_CLEAR_MS);
  }, [keys, resetKey]);
  useEffect(() => () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
  }, []);
  return entering;
}

// Seguir el final: `followOutput` ve filas nuevas, pero el texto en streaming crece DENTRO de la ultima
// fila; ese caso (y enviar un mensaje, que vuelve al final aunque se hubiera subido a leer) se resuelve aqui.
// «Pegado» lo decide el listener de scroll propio (Virtuoso puede declararse fuera del final al encoger la vista antes de que nadie re-ancle).
function useChatAutoScroll({ tabId, restoring, tailSize, turnLive, resetKey }: {
  readonly tabId: string;
  // El hilo se montó en una fila guardada (no en el final): al volver a la pestaña no se baja.
  readonly restoring: boolean;
  readonly tailSize: number;
  readonly turnLive: boolean;
  readonly resetKey: string;
}): {
  readonly virtuosoRef: React.RefObject<VirtuosoHandle | null>;
  readonly onScrollerRef: (ref: HTMLElement | Window | null) => void;
  readonly followOutput: () => 'auto' | false;
  // El usuario subió a propósito (rueda, teclas, barra): se enseña «ir al final».
  readonly away: boolean;
  readonly jumpToEnd: () => void;
  readonly scroller: HTMLElement | null;
  // Lleva la fila `index` (de las pintadas) al centro y deja de seguir el final, como si el usuario hubiera subido.
  readonly revealRow: (index: number) => void;
  readonly stuckRef: { readonly current: boolean };
} {
  const virtuosoRef = useRef<VirtuosoHandle>(null);
  const stuckRef = useRef(true);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const onScrollerRef = useCallback((ref: HTMLElement | Window | null): void => setScroller(ref instanceof HTMLElement ? ref : null), []);
  // Pegado al final real: listener de scroll propio y ResizeObserver del scroller y su contenido.
  const awayRef = useRef<AwayState>({ away: false, downIntent: false });
  useLayoutEffect(() => (scroller === null ? undefined : watchChatBottom(scroller, stuckRef, (onResize) => new ResizeObserver(onResize), awayRef.current)), [scroller]);
  // Detrás del vigilante (se registra después): lee el «se fue» ya actualizado por el mismo scroll.
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (scroller === null) return undefined;
    const sync = (): void => setAway(awayRef.current.away);
    scroller.addEventListener('scroll', sync, { passive: true });
    return () => scroller.removeEventListener('scroll', sync);
  }, [scroller]);
  useSaveScrollSpot(scroller, tabId, stuckRef);
  // Va ANTES del efecto de la cola: al volver a una pestaña con la lista montada en su fila guardada, suelta el
  // «pegado» de la pestaña anterior para que ese efecto no la baje al final.
  const shownTabRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const tabChanged = shownTabRef.current !== tabId;
    shownTabRef.current = tabId;
    if (tabChanged && restoring) {
      stuckRef.current = false;
      awayRef.current.away = true;
      awayRef.current.downIntent = false;
      setAway(true);
      return;
    }
    stuckRef.current = true;
    resetAway(awayRef.current);
    setAway(false);
    scrollToLastRow(virtuosoRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo reinicia cuando cambia `resetKey` (que ya incluye la pestaña)
  }, [resetKey]);
  useLayoutEffect(() => {
    if (stuckRef.current) scrollToLastRow(virtuosoRef.current);
  }, [tailSize, turnLive]);
  // Tras cada salto al final (filas nuevas, texto en streaming, cambio de contenido o scroller recién montado), unos
  // frames más pegado al final real: Virtuoso puede reajustar después sin que cambie ningún tamaño observado.
  useLayoutEffect(() => {
    if (scroller === null || !stuckRef.current) return undefined;
    return settleAtBottom(scroller, stuckRef, BROWSER_FRAMES);
  }, [scroller, tailSize, turnLive, resetKey]);
  // Virtuoso sigue las filas nuevas con su margen de 80 px; aquí manda el «pegado» propio, que la rueda hacia
  // arriba suelta en el acto.
  const followOutput = useCallback((): 'auto' | false => (stuckRef.current ? 'auto' : false), []);
  const jumpToEnd = useCallback((): void => {
    stuckRef.current = true;
    resetAway(awayRef.current);
    setAway(false);
    scrollToLastRow(virtuosoRef.current);
    if (scroller !== null) settleAtBottom(scroller, stuckRef, BROWSER_FRAMES);
  }, [scroller]);
  const revealRow = useCallback((index: number): void => {
    stuckRef.current = false;
    awayRef.current.away = true;
    awayRef.current.downIntent = false;
    setAway(true);
    virtuosoRef.current?.scrollToIndex({ index, align: 'center', behavior: 'auto' });
  }, []);
  return { virtuosoRef, onScrollerRef, followOutput, away, jumpToEnd, scroller, revealRow, stuckRef };
}

// Dónde estaba el hilo de cada pestaña al irse. Solo en memoria (no se persiste ni va al store); no se borra al
// cerrar la pestaña (unas decenas de bytes por pestaña).
const scrollSpotByTab = new Map<string, ChatScrollSpot>();
const BOTTOM_SPOT: ChatScrollSpot = { kind: 'bottom' };
const LAST_ROW_LOCATION = { index: 'LAST', align: 'end' } as const;

// Dónde montar la lista: se calcula UNA vez por montaje (cada valor de `mountKey`), con lo guardado y las filas de ese momento.
function useRestoreLocation(mountKey: string, tabId: string, rows: readonly ChatRow[]): RestoreLocation | null {
  const computed = useRef<{ readonly key: string; readonly location: RestoreLocation | null } | null>(null);
  if (computed.current === null || computed.current.key !== mountKey) {
    computed.current = { key: mountKey, location: restoreLocation(scrollSpotByTab.get(tabId), rows.map(rowKey)) };
  }
  return computed.current.location;
}

// La primera fila visible del scroller (por DOM) y su desplazamiento, o el final si sigue pegado.
function currentScrollSpot(scroller: HTMLElement, stuck: boolean): ChatScrollSpot | null {
  if (stuck) return BOTTOM_SPOT;
  const measured = Array.from(scroller.querySelectorAll<HTMLElement>('[data-chat-row]'), (element) => {
    const box = element.getBoundingClientRect();
    return { key: element.dataset.rowKey ?? '', top: box.top, bottom: box.bottom };
  });
  const found = firstVisibleRow(measured, scroller.getBoundingClientRect().top);
  return found === null ? null : { kind: 'row', ...found };
}

// Guarda el sitio del hilo bajo la pestaña con la que se montó ese scroller, a lo sumo una vez por fotograma.
function useSaveScrollSpot(scroller: HTMLElement | null, tabId: string, stuckRef: { readonly current: boolean }): void {
  useEffect(() => {
    if (scroller === null) return undefined;
    let pending: number | null = null;
    const save = (): void => {
      pending = null;
      if (!scroller.isConnected) return;
      const spot = currentScrollSpot(scroller, stuckRef.current);
      if (spot !== null) scrollSpotByTab.set(tabId, spot);
    };
    const onScroll = (): void => {
      pending ??= BROWSER_FRAMES.request(save);
    };
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (pending !== null) BROWSER_FRAMES.cancel(pending);
    };
  }, [scroller, tabId, stuckRef]);
}

const BROWSER_FRAMES: FrameApi ={ request: (callback) => requestAnimationFrame(callback), cancel: (id) => cancelAnimationFrame(id) };

function scrollToLastRow(handle: VirtuosoHandle | null): void {
  handle?.scrollToIndex({ index: 'LAST', align: 'end', behavior: 'auto' });
}

// Estado «desplegado» de los plegados del hilo. Con la lista virtual una fila sale del DOM al alejarse, asi
// que ese estado no puede vivir en el componente: vive aqui, por pestaña y clave de fila.
interface ExpandedRows {
  isExpanded(key: string): boolean;
  setExpanded(key: string, value: boolean): void;
}

const ExpandedRowsContext = createContext<ExpandedRows | null>(null);

function useExpandedRows(): ExpandedRows {
  const value = useContext(ExpandedRowsContext);
  if (value === null) throw new Error('useExpandedRows se uso fuera de ExpandedRowsContext.Provider');
  return value;
}

function useExpandedRowsStore(tabId: string): ExpandedRows {
  const expandedRef = useRef(new Set<string>());
  const [version, setVersion] = useState(0);
  // `version` fuerza un valor nuevo del contexto para que los plegados se repinten al cambiar el conjunto.
  return useMemo<ExpandedRows>(() => {
    const scoped = (key: string): string => `${tabId}\u0000${key}`;
    return {
      isExpanded: (key) => expandedRef.current.has(scoped(key)),
      setExpanded: (key, value) => {
        if (expandedRef.current.has(scoped(key)) === value) return;
        if (value) expandedRef.current.add(scoped(key));
        else expandedRef.current.delete(scoped(key));
        setVersion((v) => v + 1);
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `version` es el disparador del repintado
  }, [tabId, version]);
}

// Aviso de una pestaña restaurada cuya conversación no existe en su cuenta. El primer turno abre una nueva.
function missingConversationText(t: Translate, provider: string): string {
  return t('chat.load.missing', { provider: provider === AGY_PROVIDER_ID ? 'agy' : 'Codex' });
}

// Tamaño del contenido de la última fila del hilo (caracteres). Cambia con cada delta de streaming y sirve como
// dependencia del auto-scroll. Un permiso, un artifact o una línea de fallo no crecen: cambian de identidad, y
// eso ya cambia `rows`.
function tailContentSize(rows: readonly ChatRow[]): number {
  const last = rows[rows.length - 1];
  if (last === undefined || last.kind !== 'block') return 0;
  const block = last.block;
  if (block.kind === 'agent') return block.runs.reduce((total, run) => total + run.text.length, 0);
  if (block.kind === 'user' || block.kind === 'system' || block.kind === 'command-output') return block.text.length;
  if (block.kind === 'error') return block.message.length;
  return 0;
}

function statusAnnouncement(t: Translate, status: string): string {
  switch (status) {
    case 'streaming':
      return t('chat.status.streaming');
    case 'needs_permission':
      return t('chat.status.needsPermission');
    case 'error':
      return t('chat.status.error');
    default:
      return t('chat.status.done');
  }
}

// Reconstruye los bloques de una conversación reanudada desde su transcripción, reutilizando la que ya carga el
// transcriptStore. Solo hidrata cuando ya se tiene el final de la lectura (completa o solo su cola) y trae entradas, y la transcripción
// cargada es la de esa sesión (no la de un subagente ni una apertura vieja). `hydrateBlocks` es idempotente:
// un envío del usuario a mitad no se pisa.
function useHydrateFromTranscript(): void {
  const activeTabId = usePaneTabId();
  const sessionId = useWorkbenchStore((s) => {
    const tab = s.tabs.find((t) => t.id === activeTabId);
    return tab === undefined ? undefined : conversationIdOfTab(tab, s.sessionIdByChat[activeTabId]);
  });
  const hydrateBlocks = useWorkbenchStore((s) => s.hydrateBlocks);
  // El store de la pestaña de este panel: con el global, en un split el panel no enfocado leía
  // `lastParams.sessionId` del enfocado, nunca coincidía con el suyo y no hidrataba.
  const useTranscriptStore = usePaneTranscriptStore();
  const entries = useTranscriptStore((s) => s.entries);
  // Con el final ya leído se pinta: una conversación grande llega primero por su cola y después entera.
  const endLoaded = useTranscriptStore((s) => s.isFinal || s.tailOnly);
  const loadedSessionId = useTranscriptStore((s) => s.lastParams?.sessionId);
  const loadedAgentId = useTranscriptStore((s) => s.lastParams?.agentId);
  // Los pensamientos que guarda Mage (el CLI los persiste vacios). Si aun no han llegado, la
  // hidratacion vuelve a correr cuando lleguen: `hydrateBlocks` es idempotente.
  const thinkingTexts = useThinkingStore((s) => (sessionId === undefined ? EMPTY_THINKING : (s.textsBySession[sessionId] ?? EMPTY_THINKING)));

  useEffect(() => {
    // No se exige que el chat esté vacío: si el usuario se adelantó a escribir, el historial se antepone a su
    // mensaje en vez de perderse. Volver a entrar aquí no duplica nada.
    if (!endLoaded || entries.length === 0) return;
    if (activeTabId.length === 0 || sessionId === undefined) return;
    // La transcripcion cargada debe ser la de la sesion de la pestana activa (y no la de un subagente).
    if (loadedAgentId !== undefined || loadedSessionId !== sessionId) return;
    hydrateBlocks(activeTabId, transcriptToBlocks(entries, thinkingTexts));
  }, [endLoaded, entries, thinkingTexts, activeTabId, sessionId, loadedSessionId, loadedAgentId, hydrateBlocks]);
}

// Estrella de cuatro puntas de la marca, parametrizada por centro y radio. La «cintura» sale medida del arte de
// origen y vive en `brandMark.ts`: con otra proporción deja de ser la forma del icono.

function sparklePath(cx: number, cy: number, r: number): string {
  const w = r * SPARKLE_WAIST_RATIO;
  return `M${cx} ${cy - r} L${cx + w} ${cy - w} L${cx + r} ${cy} L${cx + w} ${cy + w} L${cx} ${cy + r} L${cx - w} ${cy + w} L${cx - r} ${cy} L${cx - w} ${cy - w}Z`;
}

// Constelación del estado vacío, en el viewBox de 80x80 del símbolo. Posiciones y desfases fijos a propósito:
// un patrón estable se reconoce como marca, uno aleatorio se lee como ruido.
const EMPTY_SPARKLES = [
  { cx: 38, cy: 33, r: 16, delayS: 0 },
  { cx: 60, cy: 53, r: 8.5, delayS: 0.5 },
  { cx: 20, cy: 51, r: 6, delayS: 1 },
  { cx: 58, cy: 19, r: 4.5, delayS: 1.5 },
  { cx: 25, cy: 21, r: 3.5, delayS: 2 },
] as const;

// Caja de las dos pantallas vacias. `min-h-0` + scroll propio: con el `min-height: auto` de flex no
// encogia por debajo de su contenido y, cuando la barra del prompt crecia (el aviso de coste pasando a dos
// lineas), la columna desbordaba y empujaba la fila de controles hacia abajo (medido: 5,5 px). `safe
// center` para que, si no cabe, se corte por abajo y se pueda desplazar, no por arriba.
const EMPTY_STATE_CLASS = 'flex min-h-0 flex-1 flex-col items-center gap-[20px] overflow-y-auto text-center [justify-content:safe_center]';

// La estrella de cuatro puntas del símbolo de marca (resources/brand/symbol.svg) en cinco tamaños que titilan
// desfasados. Monocroma vía `currentColor`, así conmuta con el tema. La comparten las dos pantallas vacías.
function BrandConstellation(): React.JSX.Element {
  return (
    <div aria-hidden="true" className="h-[80px] w-[80px] text-mg-sec">
      <svg width="80" height="80" viewBox="0 0 80 80" fill="currentColor">
        {EMPTY_SPARKLES.map((sparkle) => (
          <path
            key={`${sparkle.cx}-${sparkle.cy}`}
            className="mg-sparkle"
            style={{ '--mg-twinkle-delay': `${sparkle.delayS}s` } as React.CSSProperties}
            d={sparklePath(sparkle.cx, sparkle.cy, sparkle.r)}
          />
        ))}
      </svg>
    </div>
  );
}

// Estado de lectura de una conversación reabierta: nunca una superficie muda mientras carga o si falla.
function ConversationLoadState({ text, loading = false }: { readonly text: string; readonly loading?: boolean }): React.JSX.Element {
  return (
    <div role="status" className="flex flex-1 items-center justify-center gap-2 p-[16px_22px] text-center text-mg-muted">
      {loading && (
        // Caja cuadrada del tamaño del icono: con la altura de línea medía 16×19 y el giro, alrededor de su centro, lo
        // desplazaba.
        <span aria-hidden="true" className="flex size-[16px] shrink-0 items-center justify-center animate-spin motion-reduce:animate-none">
          <Icon name="refresh" size={16} />
        </span>
      )}
      {text}
    </div>
  );
}

// Estado vacío de una conversación ya abierta: la constelación de la marca. Con prefers-reduced-motion pierde la
// escala y se queda en el latido de opacidad.
function EmptyConversation(): React.JSX.Element {
  const t = useT();
  return (
    <div className={EMPTY_STATE_CLASS}>
      <BrandConstellation />
      <div className="flex w-full flex-col items-center gap-[12px]">
        <div className="text-ui-xl font-semibold text-mg-text">{t('chat.empty.title')}</div>
        <WorkingFolder />
        <div className="flex items-center gap-[7px] text-ui-lg text-mg-ter">
          <Kbd>/</Kbd>
          <span>{t('chat.empty.hintCommands')}</span>
          <span className="opacity-50">·</span>
          <Kbd>Shift+Tab</Kbd>
          <span>{t('chat.empty.hintMode')}</span>
        </div>
      </div>
    </div>
  );
}

// Carpeta de trabajo de la conversación: el botón primario «Elegir carpeta…», con la ruta debajo y, mientras la
// carpeta se pueda cambiar, las tarjetas de proyectos recientes. Se deshabilita (con el motivo en el tooltip)
// cuando cambiarla ya no es seguro: la regla es `canChangeCwd`, el mismo módulo puro que guarda la acción del
// store. Actúa sobre la pestaña de este panel (con el workspace dividido no es por fuerza la activa).
function WorkingFolder(): React.JSX.Element | null {
  const activeTabId = usePaneTabId();
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === activeTabId));
  const hasLiveSession = useWorkbenchStore((s) => s.sessionIdByChat[activeTabId] !== undefined);
  const setActiveCwd = useWorkbenchStore((s) => s.setActiveCwd);
  const assignChatProject = useWorkbenchStore((s) => s.assignChatProject);
  const resetActiveCwdToScratch = useWorkbenchStore((s) => s.resetActiveCwdToScratch);
  const scratchRoots = useWorkbenchStore((s) => s.scratchRoots);
  const ensureScratchDir = useWorkbenchStore((s) => s.ensureScratchDir);
  const t = useT();
  // Sin las raíces del scratchpad no se sabe si la carpeta es temporal: el botón de volver espera a tenerlas.
  useEffect(() => void ensureScratchDir(), [ensureScratchDir]);

  if (activeTabId.length === 0 || tab === undefined) return null;
  const verdict = canChangeCwd({ hasLiveSession, hasResumeTarget: tab.resumeSessionId !== undefined });
  const chosenFolder = scratchRoots.length > 0 && !scratchRoots.some((root) => isInside(tab.cwd, root, isWindowsPlatform()));
  const backToScratch = (): void => {
    void resetActiveCwdToScratch(activeTabId).catch((err: unknown) => reportActionError(t('chat.project.backToScratchFailed'), err, 'chat'));
  };
  // Una carpeta no mete la conversación en ningún proyecto: suelta el que tuviera.
  const pickFolder = (cwd: string): void => {
    if (tab.projectId !== undefined) assignChatProject(undefined, activeTabId, null);
    setActiveCwd(cwd, activeTabId);
  };
  // Un proyecto: la conversación pasa a ser suya, en su carpeta si la tiene y existe y, si no, en el scratchpad.
  const pickProject = (project: ChatProject): void => {
    assignChatProject(undefined, activeTabId, project.id);
    const projectCwd = project.cwd;
    if (projectCwd === null) {
      backToScratch();
      return;
    }
    void usableConversationFolder(projectCwd, (paths) => window.mage.existsDirs(paths)).then((usable) => (usable ? setActiveCwd(projectCwd, activeTabId) : backToScratch()));
  };
  return (
    <ProjectPicker
      cwd={tab.cwd}
      projectId={tab.projectId}
      allowed={verdict.allowed}
      reason={verdict.allowed ? undefined : verdict.reason}
      onPick={pickFolder}
      onPickProject={pickProject}
      onClear={chosenFolder && verdict.allowed ? backToScratch : undefined}
    />
  );
}

// Lo visual de elegir proyecto. Qué se hace con la carpeta lo decide quien lo usa: la conversación vacía cambia
// su cwd; la pantalla sin pestañas crea una conversación en ella.
function ProjectPicker({
  cwd,
  projectId,
  allowed,
  reason,
  onPick,
  onPickProject,
  onClear,
}: {
  readonly cwd?: string;
  readonly projectId?: string | undefined;
  readonly allowed: boolean;
  readonly reason?: string;
  // Una carpeta (reciente o elegida en el diálogo del SO): fija la carpeta sin meter la conversación en ningún proyecto.
  readonly onPick: (cwd: string) => void;
  // Un proyecto de los creados a mano: la conversación pasa a ser suya.
  readonly onPickProject: (project: ChatProject) => void;
  // Quita la carpeta elegida y vuelve al scratchpad; sin él (la carpeta ya es temporal) no hay botón.
  readonly onClear?: () => void;
}): React.JSX.Element {
  const t = useT();
  const pickFolder = (): void => {
    void window.mage
      .pickDirectory()
      .then((picked) => {
        if (picked === null) return; // el usuario cancelo el dialogo del SO
        onPick(picked);
      })
      .catch((err: unknown) => reportActionError(t('chat.project.pickFailed'), err, 'chat'));
  };

  return (
    <div className="flex w-full flex-col items-center gap-[16px]">
      <div className="flex max-w-[420px] flex-col items-center gap-[6px]">
        <button
          onClick={pickFolder}
          disabled={!allowed}
          data-tip={allowed ? t('chat.project.pickTip') : reason}
          aria-label={t('chat.project.pickAria')}
          className="flex items-center gap-[7px] rounded-mg-card bg-mg-primary px-[16px] py-[8px] text-ui-base font-semibold text-mg-primary-ink disabled:cursor-default disabled:opacity-40"
        >
          <Icon name="folderOpen" />
          {t('chat.project.pick')}
        </button>
        {/* La ruta completa en el title: lo que se pinta va acortado para no romper el centrado. */}
        {cwd !== undefined && (
          <span data-working-folder="true" className="flex max-w-full items-center gap-[6px] text-ui-sm text-mg-muted" title={cwd}>
            <Icon name="folder" />
            <span className="truncate font-mono text-mg-sec">{shortenPath(cwd)}</span>
            {onClear !== undefined && (
              <button
                type="button"
                onClick={onClear}
                data-clear-working-folder="true"
                data-tip={t('chat.project.backToScratch')}
                aria-label={t('chat.project.backToScratch')}
                className="flex h-[18px] w-[18px] flex-none items-center justify-center rounded-mg-ctl text-mg-muted hover:bg-mg-hover hover:text-mg-body"
              >
                <Icon name="close" size={10} />
              </button>
            )}
          </span>
        )}
      </div>
      {allowed && <RecentProjects currentCwd={cwd ?? ''} currentProjectId={projectId} onPick={onPick} onPickProject={onPickProject} />}
    </div>
  );
}

function Kbd({ children }: { readonly children: React.ReactNode }): React.JSX.Element {
  return (
    <span className="inline-flex h-[18px] items-center justify-center rounded-[5px] border border-mg-border-emph bg-mg-track px-[6px] font-mono text-ui-xs text-mg-sec">
      {children}
    </span>
  );
}

// Sin ninguna conversación abierta: la misma pantalla que la de un chat nuevo, pero elegir un proyecto crea la
// conversación en esa carpeta. Los dos botones de debajo crean siempre en una carpeta temporal, diga lo que diga
// el ajuste «carpeta de los chats nuevos». La cuenta es la activa del raíl.
function NoConversationState(): React.JSX.Element {
  const t = useT();
  const createConversation = useWorkbenchStore((s) => s.createConversation);
  const hasAccount = useWorkbenchStore((s) => s.activeAccountId.length > 0);
  return (
    <div data-no-conversation="true" className={EMPTY_STATE_CLASS}>
      <BrandConstellation />
      <div className="flex w-full flex-col items-center gap-[12px]">
        <div className="text-ui-xl font-semibold text-mg-text">{t('chat.noConversation.title')}</div>
        <ProjectPicker
          allowed={hasAccount}
          reason={t('chat.noConversation.noAccount')}
          onPick={(cwd) => void createConversation({ cwd })}
          onPickProject={(project) => void createConversation(newConversationInProject(project))}
        />
        <div className="flex gap-[10px]">
          <button
            onClick={() => void createConversation({ scratch: true })}
            disabled={!hasAccount}
            className={`${DIALOG_BUTTON_BASE_CLASS} border border-mg-border-emph text-mg-body2 hover:bg-mg-hover disabled:opacity-40`}
          >
            {t('chat.noConversation.newChat')}
          </button>
        </div>
      </div>
    </div>
  );
}

// Indicador de actividad: palabra cambiante, tiempo del turno y aviso si el motor lleva rato sin dar señales
// (posible cuelgue). Tictac local cada segundo; los tiempos base vienen del store (inicio y última actividad).
function ThinkingIndicator({
  accent,
  tool,
  capability,
  steps,
  errors,
  thinking,
}: {
  readonly accent: string;
  readonly tool: string | null;
  readonly capability: TurnCapability | null;
  readonly steps: number;
  readonly errors: number;
  readonly thinking: ReturnType<typeof currentThinkingTurn>;
}): React.JSX.Element {
  const paneTabId = usePaneTabId();
  const openActivity = useWorkbenchStore((s) => s.openActivity);
  const { isExpanded, setExpanded } = useExpandedRows();
  const thinkingKey = liveThinkingKey(thinking.turnIndex);
  const open = isExpanded(thinkingKey);
  const turnStart = useWorkbenchStore((s) => s.turnStartByChat[paneTabId]);
  const lastActivity = useWorkbenchStore((s) => s.lastActivityByChat[paneTabId]);
  const t = useT();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const verbs = useMemo(() => parseSpinnerVerbs(t('chat.thinking.verbs')), [t]);
  const status = computeThinkingStatus(turnStart === undefined ? null : now - turnStart, now - (lastActivity ?? now), turnStart ?? 0, verbs);
  // Con una tool en curso se dice QUE esta haciendo; si no, el verbo del turno (uno fijo, como el CLI).
  const label = tool === null ? status.label : t('chat.thinking.runningTool', { tool });
  // Es un CONMUTADOR: despliega encima de la línea el pensamiento del turno. Actividad, donde está cada paso, queda en el botón de icono.
  return (
    <div data-turn-thinking="true">
      <ThinkingBody id="live" blocks={thinking.blocks} open={open} />
      <div className="flex w-fit items-center gap-[2px]">
        <button
          onClick={() => setExpanded(thinkingKey, !open)}
          data-turn-status="true"
          aria-expanded={open}
          aria-label={t('chat.thinking.aria', { label, steps, errors })}
          className="flex w-fit items-center gap-[9px] rounded-mg-ctl px-[4px] py-[2px] text-left text-ui-base text-mg-ter hover:bg-mg-hover hover:text-mg-body2"
        >
          <TurnStatusSummary accent={accent} label={label} steps={steps} errors={errors} capability={capability} status={status} />
          <span aria-hidden="true" className="text-mg-muted"><RotatingChevron open={open} size={10} /></span>
        </button>
        <button
          onClick={() => openActivity(paneTabId, null)}
          data-turn-activity="true"
          aria-label={t('chat.thinking.openActivity')}
          data-tip={t('chat.thinking.openActivity')}
          className="flex items-center rounded-[5px] p-[4px] text-mg-muted hover:bg-mg-hover hover:text-mg-body2"
        >
          <Icon name="external" size={12} />
        </button>
      </div>
    </div>
  );
}

function TurnStatusSummary({
  accent,
  label,
  steps,
  errors,
  capability,
  status,
}: {
  readonly accent: string;
  readonly label: string;
  readonly steps: number;
  readonly errors: number;
  readonly capability: TurnCapability | null;
  readonly status: ReturnType<typeof computeThinkingStatus>;
}): React.JSX.Element {
  const t = useT();
  return (
    <>
      <span className="h-[7px] w-[7px] flex-none rounded-full mg-pulse" style={{ background: accent }} />
      <span>{label}…</span>
      <span className="text-ui-sm text-mg-muted">· {t('chat.thinking.steps', { count: steps })}</span>
      {status.elapsedText !== null && (
        <span data-turn-elapsed="true" className="font-mono text-ui-sm text-mg-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
          · {status.elapsedText}
        </span>
      )}
      {capability !== null && <TurnCapabilityChip capability={capability} />}
      {errors > 0 && <span className="text-ui-sm font-semibold text-mg-danger">· {t('chat.thinking.errors', { count: errors })}</span>}
      {status.stalled && <span className="text-ui-sm text-mg-warn-text">· {t('chat.thinking.stalled', { since: status.sinceActivityText })}</span>}
    </>
  );
}

// Los bloques de pensamiento de un turno, difuminados y en cursiva, que empujan al resto del hilo al desplegarse
// (la altura se anima con el preset de desplegables; con movimiento reducido solo funde).
function ThinkingBody({ id, blocks, open }: { readonly id: string; readonly blocks: readonly ThinkingBlock[]; readonly open: boolean }): React.JSX.Element {
  const shown = blocks.filter((block) => block.runs.length > 0);
  return (
    <AnimatePresence initial={false}>
      {open && (
        <motion.div key={id} variants={DISCLOSURE_VARIANTS} initial="initial" animate="animate" exit="exit" className="overflow-hidden">
          {/* Filete a la izquierda; los bloques viejos se atenúan (el último, el que se está escribiendo, no). */}
          <div data-thinking-body={id} className="ml-[4px] flex flex-col gap-[6px] border-l-[1.5px] border-mg-border-ctrl pb-[6px] pl-[10px] pr-[4px] pt-[2px] text-ui-base italic leading-[1.55] text-mg-ter">
            {shown.map((block, index) => (
              <p key={block.id} data-thinking-block="true" className={`whitespace-pre-wrap break-words transition-[opacity,filter] duration-300 motion-reduce:transition-none ${index < shown.length - 1 ? 'opacity-60 blur-[0.35px]' : ''}`}>{runsText(block.runs)}</p>
            ))}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// La línea plegada que deja un turno con pensamiento, donde estaba (antes de su respuesta): «Pensó 12 s ›».
function ThoughtLine({ id, blocks }: { readonly id: string; readonly blocks: readonly ThinkingBlock[] }): React.JSX.Element {
  const t = useT();
  const { isExpanded, setExpanded } = useExpandedRows();
  const open = isExpanded(id);
  const elapsedMs = thinkingElapsedMs(blocks);
  return (
    <div className="shrink-0" data-thought-line={id}>
      <button
        type="button"
        onClick={() => setExpanded(id, !open)}
        data-thought-toggle="true"
        aria-expanded={open}
        className="flex items-center gap-[5px] rounded-mg-ctl px-[4px] py-[2px] text-ui-lg text-mg-ter hover:bg-mg-hover hover:text-mg-body2"
      >
        <span>{elapsedMs === null ? t('chat.activity.thinking') : t('chat.thinking.thought', { elapsed: formatElapsed(elapsedMs) })}</span>
        <span aria-hidden="true" className="text-mg-icon"><RotatingChevron open={open} size={10} /></span>
      </button>
      <ThinkingBody id={id} blocks={blocks} open={open} />
    </div>
  );
}

// Skill o servidor MCP que usa el turno, como chip junto a los pasos.
function TurnCapabilityChip({ capability }: { readonly capability: TurnCapability }): React.JSX.Element {
  const t = useT();
  const text = capability.kind === 'skill' ? t('chat.thinking.skill', { name: capability.name }) : t('chat.thinking.mcp', { server: capability.server, tool: capability.tool });
  return (
    <span data-turn-capability={capability.kind} className="rounded-[4px] border border-mg-border-ctrl px-[5px] text-ui-xs text-mg-sec">
      {text}
    </span>
  );
}

const EMPTY: readonly Block[] = [];

function rowKey(row: ChatRow): string {
  return row.kind === 'subagents' || row.kind === 'thinking' ? row.id : row.block.id;
}

// Una fila del hilo: un bloque, la línea de una herramienta que falló o la de los subagentes de un turno. Las
// dos líneas llevan al panel de Actividad.
function ChatRowView({ row }: { readonly row: ChatRow }): React.JSX.Element {
  if (row.kind === 'block') return <BlockView block={row.block} repeat={row.repeat ?? 1} />;
  if (row.kind === 'tool-failed') return <ToolFailedLine block={row.block} />;
  if (row.kind === 'thinking') return <ThoughtLine id={row.id} blocks={row.blocks} />;
  return <SubagentsLine blocks={row.blocks} />;
}

// Alto del fallo desplegado en el hilo: una salida larga hace scroll dentro y no empuja media conversación.
const TOOL_FAILURE_DETAIL_MAX_PX = 320;

// «Bash falló ›»: conmuta debajo el comando y su salida, como los pensamientos; el icono de al lado abre Actividad. El
// detalle va fuera del botón: un bloque dentro de un `<button>` no es HTML válido y no deja seleccionar la salida.
function ToolFailedLine({ block }: { readonly block: Extract<Block, { kind: 'tool' }> }): React.JSX.Element {
  const paneTabId = usePaneTabId();
  const openActivity = useWorkbenchStore((s) => s.openActivity);
  const { isExpanded, setExpanded } = useExpandedRows();
  const open = isExpanded(block.id);
  const t = useT();
  return (
    <div className="shrink-0" data-block="tool-failed">
      <div className="flex w-fit items-center gap-[2px]">
        <button
          type="button"
          onClick={() => setExpanded(block.id, !open)}
          data-tool-failed-toggle="true"
          aria-expanded={open}
          className="flex items-center gap-[6px] rounded-mg-ctl px-[4px] py-[2px] text-ui-lg text-mg-danger hover:bg-mg-hover"
        >
          <Icon name="warning" size={12} />
          <span>{t('chat.toolFailed.line', { tool: block.tool })}</span>
          <span aria-hidden="true" className="text-mg-icon"><RotatingChevron open={open} size={10} /></span>
        </button>
        <button
          type="button"
          onClick={() => openActivity(paneTabId, null)}
          data-tool-failed-activity="true"
          aria-label={t('chat.thinking.openActivity')}
          data-tip={t('chat.thinking.openActivity')}
          className="flex items-center rounded-[5px] p-[4px] text-mg-muted hover:bg-mg-hover hover:text-mg-body2"
        >
          <Icon name="external" size={12} />
        </button>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div key={block.id} variants={DISCLOSURE_VARIANTS} initial="initial" animate="animate" exit="exit" className="overflow-hidden">
            <div
              data-tool-failed-body={block.id}
              className="ml-[4px] overflow-auto border-l-[1.5px] border-mg-border-ctrl pb-[6px] pl-[10px] pr-[4px] pt-[2px]"
              style={{ maxHeight: TOOL_FAILURE_DETAIL_MAX_PX }}
            >
              <ToolRunDetail block={block} />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// «Lanzó 4 subagentes» mientras trabajan; «4 terminados · 2 m 31 s» al acabar todos (el tiempo del mas
// lento: van en paralelo), con los que fallaron en rojo.
function SubagentsLine({ blocks }: { readonly blocks: readonly Extract<Block, { kind: 'subagent' }>[] }): React.JSX.Element {
  const paneTabId = usePaneTabId();
  const openActivity = useWorkbenchStore((s) => s.openActivity);
  const running = blocks.some(isSubagentRunning);
  const failed = blocks.filter((b) => b.status === 'error').length;
  const slowest = Math.max(0, ...blocks.map((b) => b.elapsedMs ?? 0));
  const t = useT();
  const text = subagentsLineText(t, { running, count: blocks.length, slowest });
  return (
    <div className="shrink-0" data-block="subagents">
      <button
        onClick={() => openActivity(paneTabId, null)}
        className="flex items-center gap-[7px] rounded-mg-ctl px-[4px] py-[2px] text-ui-lg text-mg-ter hover:bg-mg-hover hover:text-mg-body2"
      >
        <span aria-hidden="true">⇲</span>
        <span>{text}</span>
        {failed > 0 && <span className="font-semibold text-mg-danger">· {t('chat.subagents.failed', { count: failed })}</span>}
      </button>
    </div>
  );
}

function subagentsLineText(t: Translate, line: { readonly running: boolean; readonly count: number; readonly slowest: number }): string {
  if (line.running) return t('chat.subagents.launched', { count: line.count });
  if (line.slowest > 0) return t('chat.subagents.doneElapsed', { count: line.count, elapsed: formatElapsed(line.slowest) });
  return t('chat.subagents.done', { count: line.count });
}

// `memo` es la optimización del streaming: cada delta produce un array `blocks` nuevo, pero `appendDelta`
// conserva la identidad de los bloques que no toca; sin memo, un delta repinta el hilo entero (con 60 bloques y
// ~30 deltas/s son miles de renders por segundo).
// Envoltorio de cada bloque del hilo. `shrink-0` evita un fallo medido: el contenedor es `flex-col` y un item
// con `overflow-hidden` (`ToolBlock`) recibe mínimo automático 0, así que al desbordar el alto disponible el
// navegador lo encogía hasta 2 px. Va aquí y no en `ToolBlock` para que otro bloque con `overflow-hidden` no lo
// reproduzca. `data-block` es el ancla de `pnpm verify:gui`: sin él, medir los hijos del contenedor scrollable
// incluye la región aria-live de 1 px y da un falso negativo.
const BlockView = memo(function BlockView({ block, repeat = 1 }: { readonly block: Block; readonly repeat?: number }): React.JSX.Element {
  return (
    <div className="shrink-0" data-block={block.kind}>
      <BlockBody block={block} repeat={repeat} />
    </div>
  );
});

function BlockBody({ block, repeat }: { readonly block: Block; readonly repeat: number }): React.JSX.Element | null {
  if (block.kind === 'user') return <UserBlock block={block} />;
  if (block.kind === 'agent') return <AgentBlock block={block} />;
  if (block.kind === 'tool') return <ToolBlock block={block} />;
  if (block.kind === 'error') return <ErrorBlock block={block} repeat={repeat} />;
  if (block.kind === 'system') return <SystemBlock block={block} />;
  if (block.kind === 'command-output') return <CommandOutputBlock block={block} />;
  if (block.kind === 'permission') return <PermissionCard block={block} />;
  // Pensamiento, subagentes y preguntas no llegan aquí: `chatRows` los manda al panel de Actividad o al dock de
  // preguntas.
  return null;
}

// Marcador de sistema: línea tenue centrada (p. ej. «🗜 Contexto compactado (manual)».
function SystemBlock({ block }: { readonly block: Extract<Block, { kind: 'system' }> }): React.JSX.Element {
  return <SystemLine text={block.text} {...(block.tip === undefined ? {} : { tip: block.tip })} />;
}

// `tip`: texto secundario en el tooltip (el aviso del CLI tras la línea de límite de Mage). El texto encoge y
// parte por donde haga falta (rutas sin espacios incluidas) y se lee entero; las rayas conservan un mínimo para
// que siga pareciendo una línea de sistema.
function SystemLine({ text, tip }: { readonly text: string; readonly tip?: string }): React.JSX.Element {
  return (
    <div className="flex min-w-0 items-center gap-[10px] px-[4px] text-ui-sm text-mg-muted">
      <span className="h-px min-w-[16px] flex-1 bg-mg-border-subtle" />
      <span className="min-w-0 text-center [overflow-wrap:anywhere]" {...(tip === undefined ? {} : { 'data-tip': tip })}>
        {text}
      </span>
      <span className="h-px min-w-[16px] flex-1 bg-mg-border-subtle" />
    </div>
  );
}

// Salida de un comando local: una línea es una línea de sistema («Session renamed to: X»); varias van en
// tarjeta con el comando en la cabecera, plegada si es larga.
const COMMAND_OUTPUT_MAX_HEIGHT_PX = 320;

function CommandOutputBlock({ block }: { readonly block: Extract<Block, { kind: 'command-output' }> }): React.JSX.Element {
  const layout = useMemo(() => commandOutputLayout(block.text), [block.text]);
  const t = useT();
  if (layout === 'line') return <div data-command-output="line"><SystemLine text={block.text} /></div>;
  return (
    <div data-command-output={layout} className="min-w-0 rounded-mg-card border border-mg-border-subtle bg-mg-block p-[8px_12px] text-ui-base">
      {block.command !== null && <div className="mb-[6px] font-mono text-ui-md text-mg-sec">/{block.command}</div>}
      <Collapsible stateKey={block.id} maxHeightPx={COMMAND_OUTPUT_MAX_HEIGHT_PX} expandLabel={t('chat.collapsible.showFullResult')}>
        {layout === 'markdown' ? (
          <div className="min-w-0 text-mg-text">
            <Markdown text={block.text} />
          </div>
        ) : (
          <pre className="overflow-x-auto whitespace-pre font-mono text-ui-lg leading-[1.5] text-mg-text">{block.text}</pre>
        )}
      </Collapsible>
    </div>
  );
}

// Tarjeta de error: la causa tal cual la dio el motor, `×N` si el mismo fallo llegó N veces seguidas y «Ver en Logs».
function ErrorBlock({ block, repeat }: { readonly block: Extract<Block, { kind: 'error' }>; readonly repeat: number }): React.JSX.Element {
  const t = useT();
  const revealPanel = usePanelLayoutStore((s) => s.revealPanelById);
  return (
    <div
      role="alert"
      data-error-card="true"
      className="rounded-mg-card border border-mg-danger-border bg-mg-danger-bg p-[10px_14px] text-ui-base leading-[1.55] text-mg-danger"
    >
      <div className="text-ui-md font-semibold">
        {t('chat.error.title')}
        {repeat > 1 && <span data-error-repeat={repeat}> {t('chat.error.repeat', { count: repeat })}</span>}
      </div>
      <div>{block.message}</div>
      <div className="mt-[6px] flex flex-wrap items-center gap-[10px]">
        <button
          onClick={() => revealPanel('logs')}
          data-error-open-logs="true"
          className="text-ui-md underline-offset-2 hover:underline"
        >
          {t('chat.error.openLogs')}
        </button>
      </div>
    </div>
  );
}

// Hora del mensaje, en pequeño y con el color terciario de la piel. Sin marca de tiempo no pinta nada.
function MessageTime({ atMs, className }: { readonly atMs: number | undefined; readonly className: string }): React.JSX.Element | null {
  const label = formatMessageTime(atMs, Date.now());
  if (label === null || atMs === undefined) return null;
  return (
    <time data-message-time dateTime={new Date(atMs).toISOString()} className={`block select-none text-ui-2xs leading-none text-mg-ter ${className}`}>
      {label}
    </time>
  );
}

// Mensaje del usuario: burbuja a la derecha, más estrecha y con fondo propio; la asimetría frente a la del agente
// (izquierda, sin caja) hace la conversación legible de un vistazo. Un prompt largo se pliega a una altura máxima
// con un botón de desplegar: si no, un solo mensaje empuja la respuesta fuera de la pantalla.
function UserBlock({ block }: { readonly block: Extract<Block, { kind: 'user' }> }): React.JSX.Element {
  // Envoltorios de sistema que el CLI guarda como mensaje del usuario: un comando local (`/rename X`) es un chip y
  // una tarea programada una tarjeta con el cuerpo plegado, en vez de la burbuja con el XML crudo. Los avisos que no
  // se pintan ya los quita `transcriptToBlocks`.
  const wrapper = useMemo(() => classifySystemWrapper(block.text), [block.text]);
  const sent = useMemo(() => splitSentAttachments(block.text), [block.text]);
  const quoted = useMemo(() => splitQuotes(sent.body), [sent.body]);
  const t = useT();
  const tabId = usePaneTabId();
  const rewindActions = useRewindOffer(tabId, block);
  const [rewindAction, setRewindAction] = useState<RewindAction | null>(null);
  // Un mensaje con citas es siempre una burbuja: su texto puede empezar por `/comando`, pero lo que se ve es el mensaje.
  const hasQuotes = quoted.quotes.length > 0;
  if (!hasQuotes && wrapper.kind === 'command' && block.attachments.length === 0) return <CommandChip command={wrapper.command} />;
  // En directo el comando llega tal cual se tecleó: mismo chip que al reabrir.
  if (!hasQuotes && block.attachments.length === 0 && isSlashCommandText(block.text)) return <CommandChip command={block.text.trim()} />;
  if (wrapper.kind === 'scheduled-task') return <ScheduledTaskCard id={block.id} name={wrapper.name} body={wrapper.body} />;
  if (wrapper.kind === 'mage-session-result') return <SessionResultCard id={block.id} name={wrapper.name} conversationId={wrapper.conversationId} body={wrapper.body} />;
  const copiedImage = firstImageOf(block.attachments);
  return (
    <div className="flex justify-end">
      <div className="group relative flex max-w-[82%] min-w-0 flex-col gap-[3px] rounded-mg-card bg-mg-sel p-[9px_14px] leading-[1.55] text-mg-text ring-1 ring-mg-border">
        <div className="absolute right-[4px] top-[-10px] z-[1] flex items-center gap-[2px] opacity-0 focus-within:opacity-100 group-hover:opacity-100">
          <CopyButton text={withImagePaths(block.text, block.attachmentPaths ?? [])} image={copiedImage} label={t('chat.copy.userMessage')} className="border border-mg-border-subtle bg-mg-block" />
          {rewindActions.length > 0 && <BubbleActions actions={rewindActions} onPick={setRewindAction} />}
        </div>
        {rewindAction !== null && <RewindDialog tabId={tabId} blockId={block.id} action={rewindAction} onClose={() => setRewindAction(null)} />}
        {/* Sin cabecera «TU»: el lado, el ancho y el fondo ya dicen de quién es la burbuja. */}
        {/* El mensaje del usuario también es Markdown, con el mismo render que el del agente; `Markdown`
            conserva los saltos de línea dentro del párrafo. */}
        {hasQuotes && <SentQuoteCards quotes={quoted.quotes} />}
        {(!hasQuotes || quoted.body.trim().length > 0) && (
          <Collapsible stateKey={block.id} maxHeightPx={USER_MESSAGE_MAX_HEIGHT_PX} expandLabel={t('chat.collapsible.showFullMessage')}>
            <div data-quotable="user" className="min-w-0 break-words text-mg-text">
              <Markdown text={quoted.body} />
            </div>
          </Collapsible>
        )}
        {sent.files.length > 0 && <SentAttachmentCards files={sent.files} />}
        {block.attachments.length > 0 && <UserAttachments attachments={block.attachments} />}
        {block.documents !== undefined && block.documents.length > 0 && <UserDocuments documents={block.documents} />}
        <MessageTime atMs={block.atMs} className="self-end" />
      </div>
    </div>
  );
}

// Qué acciones ofrece esta burbuja entre Reintentar, Divergir y Rebobinar: las que admite su pestaña (ver
// `offeredRewindActions`). Las burbujas que son envoltorios (chip de comando, tarea programada) salen antes de llegar
// a pintar los botones.
function useRewindOffer(tabId: string, block: Extract<Block, { kind: 'user' }>): readonly RewindAction[] {
  return useWorkbenchStore((s) => {
    const tab = s.tabs.find((candidate) => candidate.id === tabId);
    if (tab === undefined) return NO_REWIND_ACTIONS;
    const lock = s.lockByChat[tabId];
    return offeredRewindActions({
      provider: tab.provider,
      hasLiveSession: s.sessionIdByChat[tabId] !== undefined,
      readOnly: lock !== undefined && !lock.owner,
      isWrapper: false,
      nativeIdKnown: typeof block.nativeId === 'string',
      // Solo agy lo mira (su Divergir es de la conversación entera): a los demás no se les recorren los bloques.
      isLastUserMessage: tab.provider === AGY_PROVIDER_ID && lastUserMessageId(s.blocksByChat[tabId] ?? EMPTY) === block.id,
    });
  });
}

const NO_REWIND_ACTIONS: readonly RewindAction[] = [];

// Los botones de icono de la burbuja, con el mismo aspecto que «Copiar». No hay icono de deshacer en el
// set de Mage: Rebobinar usa la flecha hacia arriba (lo anterior queda arriba).
function BubbleActions({ actions, onPick }: { readonly actions: readonly RewindAction[]; readonly onPick: (action: RewindAction) => void }): React.JSX.Element {
  const t = useT();
  return (
    <>
      {actions.includes('retry') && <BubbleButton icon="refresh" label={t('chat.retry.action')} dataAttr="data-bubble-retry" onClick={() => onPick('retry')} />}
      {actions.includes('diverge') && <BubbleButton icon="branch" label={t('chat.diverge.action')} dataAttr="data-bubble-diverge" onClick={() => onPick('diverge')} />}
      {actions.includes('rewind') && <BubbleButton icon="arrowUp" label={t('chat.rewind.action')} dataAttr="data-bubble-rewind" onClick={() => onPick('rewind')} />}
    </>
  );
}

function BubbleButton({ icon, label, dataAttr, onClick }: {
  readonly icon: IconName;
  readonly label: string;
  readonly dataAttr: 'data-bubble-retry' | 'data-bubble-diverge' | 'data-bubble-rewind';
  readonly onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      {...{ [dataAttr]: 'true' }}
      onClick={onClick}
      title={label}
      aria-label={label}
      className="flex cursor-pointer items-center rounded-[5px] border border-mg-border-subtle bg-mg-block p-[4px] text-mg-muted hover:bg-mg-hover hover:text-mg-body2"
    >
      <Icon name={icon} size={12} />
    </button>
  );
}

function CommandChip({ command }: { readonly command: string }): React.JSX.Element {
  return (
    <div className="flex justify-end">
      <span
        data-command-chip="true"
        className="max-w-[80%] truncate rounded-full border border-mg-border-subtle bg-mg-block px-[9px] py-[2px] font-mono text-ui-md text-mg-sec"
      >
        {command}
      </span>
    </div>
  );
}

// `<details>` nativo: el cuerpo de una tarea programada es el prompt de la tarea, largo y repetido en
// cada ejecucion, asi que va plegado.
function ScheduledTaskCard({ id, name, body }: { readonly id: string; readonly name: string; readonly body: string }): React.JSX.Element {
  const t = useT();
  const { isExpanded, setExpanded } = useExpandedRows();
  return (
    <div className="flex justify-end">
      <details
        data-scheduled-task="true"
        open={isExpanded(`${id}:task`)}
        onToggle={(event) => setExpanded(`${id}:task`, event.currentTarget.open)}
        className="max-w-[80%] min-w-0 rounded-mg-card border border-mg-border bg-mg-block px-[12px] pb-[8px] text-ui-lg">
        <summary className="h-[36px] cursor-pointer leading-[36px] text-mg-sec">
          {t('chat.scheduledTask.label')} <span className="font-semibold text-mg-text">{name.length > 0 ? name : t('chat.scheduledTask.unnamed')}</span>
        </summary>
        <p className="text-mg-sec">
          {t('chat.scheduledTask.note')}
        </p>
        <div className="mt-[6px] whitespace-pre-wrap break-words text-mg-muted">{body}</div>
      </details>
    </div>
  );
}

// La respuesta de una subsesión creada con mage_create_session, que Mage entrega a esta conversación como mensaje. No
// la escribió el usuario: ficha a la izquierda, como lo que llega, con el proveedor, el título (que abre la subsesión)
// y su estado; una respuesta larga se pliega.
function SessionResultCard({ id, name, conversationId, body }: { readonly id: string; readonly name: string; readonly conversationId: string; readonly body: string }): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex justify-start">
      <div data-session-result="true" className="flex min-w-0 max-w-[82%] flex-col gap-[4px] rounded-mg-card border border-mg-border bg-mg-block p-[8px_12px] text-ui-lg">
        <SessionResultHeader name={name} conversationId={conversationId} />
        {body.length > 0 && (
          <Collapsible stateKey={`${id}:result`} maxHeightPx={USER_MESSAGE_MAX_HEIGHT_PX} expandLabel={t('chat.collapsible.showFullMessage')}>
            <div className="min-w-0 break-words text-mg-body2">
              <Markdown text={body} />
            </div>
          </Collapsible>
        )}
      </div>
    </div>
  );
}

// Imágenes que el usuario mandó en el mensaje. Van fuera del `Collapsible` a propósito: la miniatura identifica
// el mensaje de un vistazo. `data:` inline: la CSP de Mage declara `img-src 'self' data:` en desarrollo y en
// producción (medido).
function UserAttachments({ attachments }: { readonly attachments: readonly ImageAttachment[] }): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex flex-wrap gap-[6px] pt-[2px]">
      {attachments.map((attachment, index) =>
        attachment.mediaType.startsWith('image/') ? (
          <img
            key={index}
            src={`data:${attachment.mediaType};base64,${attachment.data}`}
            alt={t('chat.user.imageAlt')}
            className="max-h-[220px] max-w-full rounded-mg-card"
          />
        ) : (
          <span key={index} data-attachment-document="true" className="inline-flex items-center gap-[6px] rounded-mg-card border border-mg-border-subtle px-[8px] py-[4px] text-ui-base">
            <Icon name="file" size={14} />
            {t('chat.user.pdfAttachment')}
          </span>
        ),
      )}
    </div>
  );
}

// Documentos que el usuario mando por ruta (fichas de PDF, Office o texto): su nombre, con el icono de su clase. Los PDF
// que vuelven de la transcripcion no pasan por aqui: son adjuntos y siguen con la ficha generica de `UserAttachments`.
function UserDocuments({ documents }: { readonly documents: readonly BlockDocument[] }): React.JSX.Element {
  return (
    <div className="flex flex-wrap gap-[6px] pt-[2px]">
      {documents.map((document, index) => (
        <span key={index} data-user-document={document.name} className="inline-flex items-center gap-[6px] rounded-mg-card border border-mg-border-subtle px-[8px] py-[4px] text-ui-base">
          <Icon name={DOCUMENT_KIND_ICON[document.kind]} size={14} />
          <span className="font-mono">{document.name}</span>
        </span>
      ))}
    </div>
  );
}

// Altura máxima (px) de un mensaje del usuario plegado: ~9 líneas, suficiente para reconocer el prompt.
const USER_MESSAGE_MAX_HEIGHT_PX = 160;

// Contenedor que PLIEGA su contenido a una altura maxima y ofrece «Ver … completo» (`expandLabel`, ya
// traducido) si no cabe. El boton solo aparece cuando de verdad hay contenido recortado (se mide el alto
// real del contenido y se re-mide si cambia el ancho, p.ej. al abrir/cerrar paneles laterales).
function Collapsible({
  stateKey,
  maxHeightPx,
  expandLabel,
  children,
}: {
  readonly stateKey: string;
  readonly maxHeightPx: number;
  readonly expandLabel: string;
  readonly children: React.ReactNode;
}): React.JSX.Element {
  const t = useT();
  const { isExpanded, setExpanded } = useExpandedRows();
  const expanded = isExpanded(stateKey);
  const [overflowing, setOverflowing] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  // Medida del alto real del contenido: con `overflow:hidden`, scrollHeight es el alto sin recortar.
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (element === null) return;
    const measure = (): void => setOverflowing(element.scrollHeight > maxHeightPx + OVERFLOW_TOLERANCE_PX);
    measure();
    // El texto se reflowa al cambiar el ancho disponible -> lo que antes no sobraba puede sobrar.
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
    // Deps sin `children`: es un elemento React nuevo en cada render y remontaría el ResizeObserver (forzando un
    // `scrollHeight` en fase de layout) en cada delta del stream. El propio observer ya cubre el reflujo.
  }, [maxHeightPx]);

  const collapsed = overflowing && !expanded;
  return (
    <>
      <div
        ref={contentRef}
        style={collapsed ? { maxHeight: `${maxHeightPx}px` } : undefined}
        // El degradado inferior (mask) avisa de que hay mas texto debajo sin meter otro borde.
        className={`min-w-0 overflow-hidden ${collapsed ? 'mg-fade-bottom' : ''}`}
      >
        {children}
      </div>
      {overflowing && (
        <button
          onClick={() => setExpanded(stateKey, !expanded)}
          aria-expanded={expanded}
          className="mt-[2px] self-start text-ui-sm text-mg-icon underline underline-offset-2 hover:text-mg-body"
        >
          {expanded ? t('chat.collapsible.showLess') : expandLabel}
        </button>
      )}
    </>
  );
}

// Holgura (px) al comparar alturas: evita que un redondeo de subpixel marque como recortado un
// contenido que en realidad cabe justo.
const OVERFLOW_TOLERANCE_PX = 4;

// Una herramienta solo llega al hilo si publicó un artifact: se pinta como tarjeta. El resto vive en el panel de Actividad.
function ToolBlock({ block }: { readonly block: Extract<Block, { kind: 'tool' }> }): React.JSX.Element | null {
  const card = artifactCardFrom(block);
  if (card !== null) return <ArtifactCard card={card} />;
  const delegation = delegationCardFrom(block);
  if (delegation !== null) return <DelegationCard card={delegation} />;
  const file = fileCardFrom(block);
  if (file !== null) return <FileCard card={file} />;
  return null;
}

// Proveedor que respondió el mensaje y su nombre (el del usuario, si lo es), para su icono: en una conversación migrada,
// el de su tramo; si no, el de la pestaña.
function useAnsweringProvider(atMs: number | undefined): { readonly id: string; readonly label: string } {
  const tabId = usePaneTabId();
  const provider = useWorkbenchStore((s) => {
    const tab = s.tabs.find((candidate) => candidate.id === tabId);
    return tab === undefined ? '' : answeringProvider(tab.answeredBy, atMs, tab.provider);
  });
  const customProviders = useWorkbenchStore((s) => s.settings.customProviders);
  const label = customProviders.find((custom) => custom.id === provider)?.label ?? providerLabel(provider);
  return { id: provider, label };
}

function AgentBlock({ block }: { readonly block: Extract<Block, { kind: 'agent' }> }): React.JSX.Element {
  // El texto del agente es Markdown: se une el run unico (siempre es uno, code=false) y se renderiza
  // con el parser propio. El cursor de streaming va al final del ultimo bloque.
  const text = block.runs.map((run) => run.text).join('');
  const t = useT();
  const provider = useAnsweringProvider(block.atMs);
  // Mensaje del AGENTE: SIN caja, texto directo sobre el fondo del hilo (la burbuja con fondo es solo del
  // usuario). Lo abre el icono de su proveedor, que late mientras hay streaming.
  return (
    <div className="flex justify-start">
      <div className="group relative flex w-full min-w-0 gap-[10px] text-chat leading-[1.6]">
        <CopyButton
          text={text}
          label={t('chat.copy.agentReply')}
          // Sin caja, el texto empieza en el borde del bloque: el botón va por ENCIMA de él (no sobre la primera
          // línea) y solo recibe el ratón con el bloque señalado, para no tapar los controles de una tabla.
          className="pointer-events-none absolute right-[4px] top-[-16px] z-[1] border border-mg-border-subtle bg-mg-popover opacity-0 focus-visible:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100"
        />
        <span className={`mt-[4px] flex flex-none ${PROVIDER_GLYPH_COLOR_CLASS} ${block.streaming ? 'mg-pulse' : ''}`}>
          <ProviderGlyph providerId={provider.id} label={provider.label} size={PROVIDER_GLYPH_SIZE_PX} brand />
        </span>
        <div className="min-w-0 flex-1 text-mg-body">
          {/* Solo el texto del mensaje es citable (ver `quoteSelection.ts`): ni el cursor, ni los medios, ni la hora. */}
          <div data-quotable="assistant">
            <Markdown text={text} streaming={block.streaming} />
          </div>
          {block.streaming && (
            <span className="mg-blink ml-[3px] inline-block h-[14px] w-[8px] translate-y-[2px] bg-mg-focus" />
          )}
          {!block.streaming && <ChatMedia text={text} />}
          <MessageTime atMs={block.atMs} className="mt-[2px]" />
        </div>
      </div>
    </div>
  );
}
