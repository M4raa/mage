import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { menuVariantsFor } from '../motionPresets';
import { useLocalPopover } from '../localPopovers';
import { usePointMenuPlacement } from '../menuPlacement';
import { reportActionError } from '../notificationStore';
import type { BackgroundTaskRow } from '../backgroundTasks';
import { composerTabKey, composerTabs, fitComposerTabs, liveSubsessionsOf, runningSubagents, type ComposerTab, type ComposerTabKind, type ComposerTabSources, type SubsessionRef } from '../composerTabs';
import { liveSubsessionStatus, SUBSESSION_STATUS_LABEL, type SubsessionStatus } from '../sessionResultView';
import { notifySubsessionMissing, openSubsessionByConversation } from '../useOpenSubsession';
import { useSubagentDrillStore } from '../subagentDrillStore';
import type { Block } from '../types';
import { Icon } from './Icon';
import { BackgroundTaskLine } from './BackgroundTaskLine';
import { MENU_ITEM_CLASS, MENU_PANEL_CLASS } from './menuSkin';
import { PROMPT_BOX_BACKGROUND_CLASS, PROMPT_BOX_BORDER_CLASS, PROMPT_BOX_HALO_CLASS, PROMPT_BOX_TRANSITION_CLASS } from './promptBoxSkin';

// Encima del borde de la caja del prompt, una pestaña por elemento vivo: cada subagente en marcha (abre su detalle en el
// panel Subagentes), cada subsesión viva que creó esta conversación (va a su pestaña) y cada tarea en segundo plano (su
// tiempo y su «Parar»), en orden de llegada. Caben las que permite el ancho de la caja, medido; las demás van a «+N».
// La franja mide siempre lo mismo: aparecer o irse una pestaña no mueve la caja ni el chat.
const NO_BLOCKS: readonly Block[] = [];
const NO_TASKS: readonly BackgroundTaskRow[] = [];
const TAB_GAP_PX = 3;
const POPOVER_WIDTH_PX = 260;
// Orden de los grupos del menú «+N».
const KIND_ORDER: readonly ComposerTabKind[] = ['subagent', 'subsession', 'task'];

const TAB_ICON = {
  subagent: 'panelAgents',
  subsession: 'panelConversations',
  task: 'toolBash',
} as const satisfies Readonly<Record<ComposerTabKind, string>>;

const TAB_LABEL_KEY = {
  subagent: 'chat.composerTabs.subagent',
  subsession: 'chat.composerTabs.subsession',
  task: 'chat.composerTabs.task',
} as const satisfies Readonly<Record<ComposerTabKind, string>>;

const GROUP_LABEL_KEY = {
  subagent: 'chat.composerTabs.groupSubagents',
  subsession: 'chat.composerTabs.groupSubsessions',
  task: 'chat.tasks.ariaLabel',
} as const satisfies Readonly<Record<ComposerTabKind, string>>;

// Con la piel de la caja (borde, fondo y halo) y sin borde abajo: la franja baja 1 px y cada pestaña tapa el borde
// superior de la caja, como las pestañas de un navegador. El halo se recorta por abajo para no pintar sobre la caja.
const TAB_CLASS = `inline-flex h-[18px] max-w-[180px] flex-none items-center gap-[4px] rounded-t-mg-ctl ${PROMPT_BOX_BORDER_CLASS} border-b-0 ${PROMPT_BOX_BACKGROUND_CLASS} ${PROMPT_BOX_HALO_CLASS} [clip-path:inset(-4px_-4px_0_-4px)] px-[7px] text-ui-sm text-mg-body2 ${PROMPT_BOX_TRANSITION_CLASS} hover:bg-mg-sel hover:text-mg-text aria-expanded:bg-mg-sel aria-expanded:text-mg-text`;

export function ComposerTabs(): React.JSX.Element {
  const t = useT();
  const tabId = usePaneTabId();
  const blocks = useWorkbenchStore((s) => s.blocksByChat[tabId] ?? NO_BLOCKS);
  const tasks = useWorkbenchStore((s) => s.backgroundTasksByChat[tabId] ?? NO_TASKS);
  const tabs = useWorkbenchStore((s) => s.tabs);
  const sessionIdByChat = useWorkbenchStore((s) => s.sessionIdByChat);
  const backgroundSessions = useWorkbenchStore((s) => s.backgroundSessions);
  const statusByChat = useWorkbenchStore((s) => s.statusByChat);
  const statusOf = useCallback((ref: SubsessionRef) => liveSubsessionStatus(ref, { statusByChat, backgroundSessions }), [statusByChat, backgroundSessions]);
  const subagents = useMemo(() => runningSubagents(blocks), [blocks]);
  const subsessions = useMemo(() => liveSubsessionsOf({ tabs, sessionIdByChat, backgroundSessions }, tabId), [tabs, sessionIdByChat, backgroundSessions, tabId]);
  const sources = useMemo(() => ({ subagents, subsessions, tasks }), [subagents, subsessions, tasks]);
  const items = useArrivalOrderedTabs(tabId, sources, t('chat.activity.subagentFallback'), statusOf);
  return (
    // Por encima de la caja (z-[1]): las pestañas, que bajan 1 px, tapan su borde superior.
    <div data-composer-tabs-strip="true" className="relative z-[1] h-[18px] min-w-0">
      {items.length > 0 && <TabsRow tabId={tabId} items={items} sources={sources} />}
    </div>
  );
}

// Recuerda cuándo vio cada pestaña por primera vez (por conversación) para que el orden de llegada no cambie al repintar.
function useArrivalOrderedTabs(tabId: string, sources: ComposerTabSources, subagentFallback: string, statusOf: (ref: SubsessionRef) => SubsessionStatus): readonly ComposerTab[] {
  const seenByChat = useRef(new Map<string, Map<string, number>>());
  const items = useMemo(() => {
    const firstSeen = seenByChat.current.get(tabId) ?? new Map<string, number>();
    return composerTabs(sources, { firstSeen, nowMs: Date.now(), subagentFallback, statusOf });
  }, [tabId, sources, subagentFallback, statusOf]);
  useEffect(() => {
    const seen = new Map(items.map((item) => [composerTabKey(item), item.arrivedAtMs] as const));
    seenByChat.current.set(tabId, seen);
  }, [tabId, items]);
  return items;
}

// Cuántas pestañas caben en el ancho de la lista: se miden las caras de TODAS en una capa invisible y se recalcula
// cuando cambia el ancho de la lista o el de las caras (ResizeObserver). Pintar más o menos pestañas no cambia ninguno
// de los dos anchos, así que no hay bucle de pintado.
function useFittingCount(listRef: React.RefObject<HTMLElement | null>, measureRef: React.RefObject<HTMLElement | null>, count: number): number {
  const [visible, setVisible] = useState(count);
  useLayoutEffect(() => {
    const list = listRef.current;
    const measure = measureRef.current;
    if (list === null || measure === null) return undefined;
    const update = (): void => {
      const faces = [...measure.children].filter((node): node is HTMLElement => node instanceof HTMLElement);
      const more = faces.pop();
      const fit = fitComposerTabs({ widths: faces.map((face) => face.offsetWidth), available: list.clientWidth, moreWidth: more?.offsetWidth ?? 0, gap: TAB_GAP_PX });
      setVisible(fit.visible);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(list);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [listRef, measureRef, count]);
  return Math.min(visible, count);
}

// Lo que hay abierto encima de la franja: el menú de «+N» o lo de una tarea, con el punto donde se abre.
interface OpenPopover {
  readonly key: string;
  readonly items: readonly ComposerTab[];
  readonly x: number;
  readonly y: number;
  readonly anchor: HTMLElement;
}

const MORE_KEY = 'more';

function TabsRow({ tabId, items, sources }: { readonly tabId: string; readonly items: readonly ComposerTab[]; readonly sources: ComposerTabSources }): React.JSX.Element {
  const t = useT();
  const listRef = useRef<HTMLDivElement>(null);
  const measureRef = useRef<HTMLDivElement>(null);
  const visible = useFittingCount(listRef, measureRef, items.length);
  const [popover, setPopover] = useState<OpenPopover | null>(null);
  const shown = items.slice(0, visible);
  const rest = items.slice(visible);
  const toggle = (key: string, popoverItems: readonly ComposerTab[], anchor: HTMLElement): void => {
    const rect = anchor.getBoundingClientRect();
    setPopover((open) => (open?.key === key ? null : { key, items: popoverItems, x: rect.left, y: rect.top, anchor }));
  };
  const activate = (item: ComposerTab, anchor: HTMLElement): void => {
    if (item.kind === 'task') toggle(composerTabKey(item), [item], anchor);
    else activateTab(tabId, item, sources, t);
  };
  // Lo abierto se cierra si su pestaña desaparece (la tarea acabó) o si «+N» ya no tiene nada.
  const openItems = popover === null ? [] : popover.key === MORE_KEY ? rest : items.filter((item) => composerTabKey(item) === popover.key);
  const showPopover = popover !== null && openItems.length > 0;
  return (
    <div className="absolute inset-0 flex translate-y-px items-end pl-[10px] pr-[10px]">
      {/* Recorta lo que no cabe, pero deja asomar el halo de las pestañas. */}
      <div ref={listRef} role="list" aria-label={t('chat.composerTabs.listAria')} data-composer-tabs="true" className="flex min-w-0 flex-1 items-end overflow-clip [overflow-clip-margin:4px]" style={{ gap: TAB_GAP_PX }}>
        {shown.map((item) => (
          <div key={composerTabKey(item)} role="listitem" className="flex min-w-0">
            <TabButton item={item} expanded={item.kind === 'task' ? popover?.key === composerTabKey(item) : undefined} onActivate={activate} />
          </div>
        ))}
        {rest.length > 0 && (
          <div role="listitem" className="flex flex-none">
            <button
              type="button"
              data-composer-tabs-more={rest.length}
              aria-haspopup="dialog"
              aria-expanded={popover?.key === MORE_KEY}
              aria-label={t('chat.composerTabs.more', { count: rest.length })}
              data-tip={t('chat.composerTabs.more', { count: rest.length })}
              onClick={(e) => toggle(MORE_KEY, rest, e.currentTarget)}
              className={TAB_CLASS}
            >
              <MoreFace count={rest.length} />
            </button>
          </div>
        )}
      </div>
      {/* Las caras de todas las pestañas y la de «+N», invisibles, solo para medirlas. */}
      <div aria-hidden="true" className="pointer-events-none invisible absolute inset-0 overflow-hidden">
        <div ref={measureRef} className="flex w-max" style={{ gap: TAB_GAP_PX }}>
          {items.map((item) => <span key={composerTabKey(item)} className={TAB_CLASS}><TabFace item={item} /></span>)}
          <span className={TAB_CLASS}><MoreFace count={items.length} /></span>
        </div>
      </div>
      <AnimatePresence>
        {showPopover && (
          <TabsPopover
            key={popover.key}
            tabId={tabId}
            popover={popover}
            items={openItems}
            sources={sources}
            label={popover.key === MORE_KEY ? t('chat.composerTabs.menuAria') : t('chat.tasks.ariaLabel')}
            onClose={() => { popover.anchor.focus(); setPopover(null); }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function TabFace({ item }: { readonly item: ComposerTab }): React.JSX.Element {
  return (
    <>
      <Icon name={TAB_ICON[item.kind]} size={11} className="flex-none text-mg-sec" />
      {item.status !== null && <StatusMark status={item.status} />}
      <span className="min-w-0 truncate">{item.name}</span>
    </>
  );
}

// Testigo de una subsesión: los colores del lateral (trabajando, esperando) y el de error; terminada, un visto.
const STATUS_DOT_CLASS = {
  working: 'bg-mg-wait motion-safe:animate-pulse',
  needs_action: 'bg-mg-warn',
  error: 'bg-mg-danger',
} as const satisfies Readonly<Partial<Record<SubsessionStatus, string>>>;

function StatusMark({ status }: { readonly status: SubsessionStatus }): React.JSX.Element {
  if (status === 'done' || status === 'closed') {
    return <span data-composer-tab-status={status} className="flex flex-none"><Icon name="check" size={10} className="text-mg-ok" /></span>;
  }
  return <span data-composer-tab-status={status} className={`h-[6px] w-[6px] flex-none rounded-full ${STATUS_DOT_CLASS[status]}`} />;
}

// Nombre accesible: el de su tipo y, en una subsesión, también su estado.
function tabLabel(item: ComposerTab, t: ReturnType<typeof useT>): string {
  if (item.status === null) return t(TAB_LABEL_KEY[item.kind], { name: item.name });
  return t('chat.composerTabs.subsessionWithStatus', { name: item.name, status: t(SUBSESSION_STATUS_LABEL[item.status]) });
}

function MoreFace({ count }: { readonly count: number }): React.JSX.Element {
  return <span className="font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>+{count}</span>;
}

function TabButton({ item, expanded, onActivate }: { readonly item: ComposerTab; readonly expanded: boolean | undefined; readonly onActivate: (item: ComposerTab, anchor: HTMLElement) => void }): React.JSX.Element {
  const t = useT();
  return (
    <button
      type="button"
      data-composer-tab={item.kind}
      data-composer-tab-id={item.id}
      aria-label={tabLabel(item, t)}
      aria-expanded={expanded}
      aria-haspopup={item.kind === 'task' ? 'dialog' : undefined}
      data-tip={item.name}
      onClick={(e) => onActivate(item, e.currentTarget)}
      className={`${TAB_CLASS} min-w-0`}
    >
      <TabFace item={item} />
    </button>
  );
}

// Lo que hace pulsar un subagente o una subsesión (una tarea abre lo suyo encima de la pestaña).
function activateTab(tabId: string, item: ComposerTab, sources: ComposerTabSources, t: ReturnType<typeof useT>): void {
  if (item.kind === 'subagent') {
    useSubagentDrillStore.getState().requestDrill({ tabId, toolUseId: item.id });
    revealAgentsPanel();
    return;
  }
  const target = sources.subsessions.find((ref) => ref.sessionId === item.id);
  if (target === undefined) return;
  goToSubsession(target, () => notifySubsessionMissing(t)).catch((err: unknown) => reportActionError(t('errors.workbench.openDelegatedFailed'), err, 'chat'));
}

function revealAgentsPanel(): void {
  // Import dinamico: `panelLayoutStore` importa el store (mismo motivo que `openActivity`).
  void import('../panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().revealPanelById('agents'));
}

interface TabsPopoverProps {
  readonly tabId: string;
  readonly popover: OpenPopover;
  readonly items: readonly ComposerTab[];
  readonly sources: ComposerTabSources;
  readonly label: string;
  readonly onClose: () => void;
}

// Encima de la pestaña que lo abre (el input queda debajo): lo de «+N» agrupado por tipo, o lo de una tarea. Portal a
// body, colocado con su medida real (`usePointMenuPlacement`), y se cierra con un clic fuera o con Escape.
function TabsPopover({ tabId, popover, items, sources, label, onClose }: TabsPopoverProps): React.JSX.Element {
  const t = useT();
  const panelRef = useRef<HTMLDivElement>(null);
  const { left, top, maxHeight, direction } = usePointMenuPlacement(panelRef, popover.x, popover.y, 'up');
  useLocalPopover(true);
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  // Se abre también con el teclado: el foco entra en lo primero que se puede pulsar.
  useEffect(() => {
    panelRef.current?.querySelector<HTMLElement>('button')?.focus();
  }, []);
  const pick = (item: ComposerTab): void => {
    onClose();
    activateTab(tabId, item, sources, t);
  };
  return createPortal(
    <>
      <div className="fixed inset-0 z-[9998]" onClick={onClose} />
      <motion.div
        ref={panelRef}
        variants={menuVariantsFor(direction)}
        initial="initial"
        animate="animate"
        exit="exit"
        role="dialog"
        aria-label={label}
        data-composer-tabs-menu={popover.key}
        style={{ position: 'fixed', left, top, maxHeight, width: POPOVER_WIDTH_PX, zIndex: 9999 }}
        className={`overflow-y-auto ${MENU_PANEL_CLASS}`}
      >
        {KIND_ORDER.map((kind) => {
          const group = items.filter((item) => item.kind === kind);
          if (group.length === 0) return null;
          return (
            <div key={kind} role="group" aria-label={t(GROUP_LABEL_KEY[kind])} data-composer-tabs-group={kind}>
              <div className="px-[10px] pt-[5px] text-ui-2xs font-medium text-mg-ter">{t(GROUP_LABEL_KEY[kind])}</div>
              {group.map((item, index) => (kind === 'task' ? <PopoverTask key={item.id} tabId={tabId} item={item} sources={sources} first={index === 0} /> : (
                <button key={item.id} type="button" data-composer-tabs-menu-item={composerTabKey(item)} aria-label={tabLabel(item, t)} onClick={() => pick(item)} className={MENU_ITEM_CLASS}>
                  <Icon name={TAB_ICON[kind]} size={12} className="flex-none text-mg-sec" />
                  {item.status !== null && <StatusMark status={item.status} />}
                  <span className="min-w-0 truncate">{item.name}</span>
                </button>
              )))}
            </div>
          );
        })}
      </motion.div>
    </>,
    document.body,
  );
}

// Una tarea dentro de lo abierto: su descripción, su tiempo y su «Parar».
function PopoverTask({ tabId, item, sources, first }: { readonly tabId: string; readonly item: ComposerTab; readonly sources: ComposerTabSources; readonly first: boolean }): React.JSX.Element | null {
  const task = sources.tasks.find((row) => row.taskId === item.id);
  if (task === undefined) return null;
  return (
    <div data-composer-tabs-menu-item={composerTabKey(item)}>
      <BackgroundTaskLine tabId={tabId} task={task} first={first} />
    </div>
  );
}

// Lleva a la subsesión: su pestaña (sin ella, se abre) y su fila en Conversaciones. Nunca se queda sin hacer nada:
// lo que no se encuentra en ninguna parte lo avisa `notifyMissing`.
async function goToSubsession(target: SubsessionRef, notifyMissing: () => void): Promise<void> {
  const tabId = target.tabId ?? (await openWithoutTab(target, notifyMissing));
  if (tabId === null) return;
  const state = useWorkbenchStore.getState();
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  if (tab === undefined) return;
  state.setActiveAccount(tab.accountId);
  state.setActiveTab(tab.id);
  state.focusPrompt();
  state.locateConversation(tab.id);
}

// Sin pestaña: su sesión viva; si se cerró entretanto, la pestaña o el historial por su conversación (Codex y agy sin
// hilo todavía no la tienen). La pestaña que queda abierta, o null si no se abrió nada.
async function openWithoutTab(target: SubsessionRef, notifyMissing: () => void): Promise<string | null> {
  const getState = useWorkbenchStore.getState;
  if (target.conversationId === undefined) {
    if (await getState().openDelegatedSession(target.sessionId)) return tabOfSession(target.sessionId);
    notifyMissing();
    return null;
  }
  const result = await openSubsessionByConversation(target.conversationId, { getState, notifyMissing });
  if (result === 'missing') return null;
  if (result === 'live') return tabOfSession(target.sessionId);
  return getState().activeTabId;
}

function tabOfSession(sessionId: string): string | null {
  const { sessionIdByChat } = useWorkbenchStore.getState();
  return Object.keys(sessionIdByChat).find((id) => sessionIdByChat[id] === sessionId) ?? null;
}
