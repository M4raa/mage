import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { useWorkbenchStore } from '../workbenchStore';
import { useT } from '../../i18n/uiLanguage';
import { usePaneTabId } from '../paneContext';
import { DISCLOSURE_VARIANTS, menuVariantsFor } from '../motionPresets';
import { useLocalPopover } from '../localPopovers';
import { reportActionError } from '../notificationStore';
import type { BackgroundTaskRow } from '../backgroundTasks';
import { composerChips, liveSubsessionsOf, runningSubagentCount, type ComposerChip, type ComposerChipKind, type SubsessionRef } from '../composerChips';
import type { Block } from '../types';
import { Icon } from './Icon';
import { BackgroundTasksList } from './BackgroundTasksList';
import { MENU_ITEM_CLASS, MENU_PANEL_CLASS } from './menuSkin';

// Una fila de chips encima del input, con icono y contador, que solo saca los que tienen algo: subagentes en marcha
// (abre el panel Subagentes), subsesiones vivas que creó esta conversación (va a ella y la localiza en Conversaciones; con
// varias, un menú para elegir) y tareas en segundo plano (despliegan su lista debajo). Con el estilo de los docks.
const NO_BLOCKS: readonly Block[] = [];
const NO_TASKS: readonly BackgroundTaskRow[] = [];
const MENU_GAP_PX = 4;
const MENU_WIDTH_PX = 240;
const VIEWPORT_MARGIN_PX = 8;

const CHIP_ICON = {
  subagents: 'panelAgents',
  subsessions: 'panelConversations',
  tasks: 'toolBash',
} as const satisfies Readonly<Record<ComposerChipKind, string>>;

const CHIP_CLASS =
  'inline-flex h-[24px] items-center gap-[6px] rounded-mg-ctl border border-mg-border bg-mg-panel px-[8px] text-ui-md text-mg-body2 transition-colors duration-90 ease-out hover:bg-mg-sel hover:text-mg-text';

export function ComposerChips(): React.JSX.Element {
  const tabId = usePaneTabId();
  const blocks = useWorkbenchStore((s) => s.blocksByChat[tabId] ?? NO_BLOCKS);
  const tasks = useWorkbenchStore((s) => s.backgroundTasksByChat[tabId] ?? NO_TASKS);
  const tabs = useWorkbenchStore((s) => s.tabs);
  const sessionIdByChat = useWorkbenchStore((s) => s.sessionIdByChat);
  const backgroundSessions = useWorkbenchStore((s) => s.backgroundSessions);
  const subagents = useMemo(() => runningSubagentCount(blocks), [blocks]);
  const subsessions = useMemo(() => liveSubsessionsOf({ tabs, sessionIdByChat, backgroundSessions }, tabId), [tabs, sessionIdByChat, backgroundSessions, tabId]);
  const chips = composerChips({ subagents, subsessions: subsessions.length, tasks: tasks.length });
  return <AnimatePresence initial={false}>{chips.length > 0 && <ChipsRow key="chips" tabId={tabId} chips={chips} subsessions={subsessions} tasks={tasks} />}</AnimatePresence>;
}

function ChipsRow({ tabId, chips, subsessions, tasks }: { readonly tabId: string; readonly chips: readonly ComposerChip[]; readonly subsessions: readonly SubsessionRef[]; readonly tasks: readonly BackgroundTaskRow[] }): React.JSX.Element {
  const t = useT();
  const [tasksOpen, setTasksOpen] = useState(false);
  const showTasks = tasksOpen && tasks.length > 0;
  return (
    <motion.div variants={DISCLOSURE_VARIANTS} initial="initial" animate="animate" exit="exit" className="overflow-hidden px-[22px] pt-[8px]">
      <div data-composer-chips="true" role="group" aria-label={t('chat.chips.groupAria')} className="flex flex-wrap items-center gap-[6px]">
        {chips.map((chip) => {
          const label = chipLabel(chip, t);
          if (chip.kind === 'subsessions') return <SubsessionsChip key={chip.kind} chip={chip} label={label} subsessions={subsessions} />;
          if (chip.kind === 'tasks') return <ChipButton key={chip.kind} chip={chip} label={label} expanded={showTasks} onClick={() => setTasksOpen((open) => !open)} />;
          return <ChipButton key={chip.kind} chip={chip} label={label} onClick={revealAgentsPanel} />;
        })}
      </div>
      {showTasks && <BackgroundTasksList tabId={tabId} tasks={tasks} />}
    </motion.div>
  );
}

function chipLabel(chip: ComposerChip, t: ReturnType<typeof useT>): string {
  if (chip.kind === 'subagents') return t('chat.chips.subagents', { count: chip.count });
  if (chip.kind === 'subsessions') return t('chat.chips.subsessions', { count: chip.count });
  return t('chat.tasks.summary', { count: chip.count });
}

interface ChipButtonProps {
  readonly chip: ComposerChip;
  readonly label: string;
  readonly onClick: () => void;
  // Solo los chips que despliegan algo (tareas, menú de subsesiones) lo declaran.
  readonly expanded?: boolean;
  readonly buttonRef?: React.RefObject<HTMLButtonElement | null>;
}

function ChipButton({ chip, label, onClick, expanded, buttonRef }: ChipButtonProps): React.JSX.Element {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={onClick}
      aria-label={label}
      aria-expanded={expanded}
      data-composer-chip={chip.kind}
      data-tip={label}
      className={CHIP_CLASS}
    >
      <Icon name={CHIP_ICON[chip.kind]} size={12} className="flex-none text-mg-sec" />
      <span data-composer-chip-count="true" className="font-semibold" style={{ fontVariantNumeric: 'tabular-nums' }}>{chip.count}</span>
    </button>
  );
}

function revealAgentsPanel(): void {
  // Import dinamico: `panelLayoutStore` importa el store (mismo motivo que `openActivity`).
  void import('../panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().revealPanelById('agents'));
}

// Con una sola subsesión el clic va derecho a ella; con varias abre el menú para elegir.
function SubsessionsChip({ chip, label, subsessions }: { readonly chip: ComposerChip; readonly label: string; readonly subsessions: readonly SubsessionRef[] }): React.JSX.Element {
  const t = useT();
  const [menuOpen, setMenuOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const [only] = subsessions;
  const several = subsessions.length > 1;
  const go = (target: SubsessionRef): void => {
    goToSubsession(target).catch((err: unknown) => reportActionError(t('errors.workbench.openDelegatedFailed'), err, 'chat'));
  };
  const onClick = (): void => {
    if (several || only === undefined) setMenuOpen((open) => !open);
    else go(only);
  };
  return (
    <>
      <ChipButton chip={chip} label={label} onClick={onClick} buttonRef={buttonRef} expanded={several ? menuOpen : undefined} />
      <SubsessionsMenu
        open={menuOpen && several}
        anchor={buttonRef}
        subsessions={subsessions}
        onPick={(target) => { setMenuOpen(false); go(target); }}
        onClose={() => setMenuOpen(false)}
      />
    </>
  );
}

// Menú sobre el chip (el input queda debajo): portal a body y capa para cerrar con un clic fuera o con Escape, como el
// resto de menús.
function SubsessionsMenu({ open, anchor, subsessions, onPick, onClose }: {
  readonly open: boolean;
  readonly anchor: React.RefObject<HTMLButtonElement | null>;
  readonly subsessions: readonly SubsessionRef[];
  readonly onPick: (target: SubsessionRef) => void;
  readonly onClose: () => void;
}): React.JSX.Element {
  const t = useT();
  useLocalPopover(open);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  const rect = anchor.current?.getBoundingClientRect();
  const position = rect === undefined
    ? { left: VIEWPORT_MARGIN_PX, bottom: VIEWPORT_MARGIN_PX }
    : { left: Math.max(VIEWPORT_MARGIN_PX, Math.min(rect.left, window.innerWidth - MENU_WIDTH_PX - VIEWPORT_MARGIN_PX)), bottom: window.innerHeight - rect.top + MENU_GAP_PX };
  return createPortal(
    <AnimatePresence>
      {open && (
        <>
          <div className="fixed inset-0 z-[9998]" onClick={onClose} />
          <motion.div
            variants={menuVariantsFor('up')}
            initial="initial"
            animate="animate"
            exit="exit"
            role="menu"
            aria-label={t('chat.chips.subsessionsMenuAria')}
            data-composer-subsession-menu="true"
            style={{ position: 'fixed', ...position, width: MENU_WIDTH_PX, zIndex: 9999 }}
            className={`max-h-[50vh] overflow-y-auto ${MENU_PANEL_CLASS}`}
          >
            {subsessions.map((target) => (
              <button key={target.sessionId} role="menuitem" data-composer-subsession={target.sessionId} onClick={() => onPick(target)} className={MENU_ITEM_CLASS}>
                <span className="truncate">{target.title}</span>
              </button>
            ))}
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body,
  );
}

// Lleva a la subsesión: su pestaña (sin ella, se abre desde su sesión viva) y su fila en Conversaciones.
async function goToSubsession(target: SubsessionRef): Promise<void> {
  const before = useWorkbenchStore.getState();
  if (target.tabId === null && !(await before.openDelegatedSession(target.sessionId))) return;
  const state = useWorkbenchStore.getState();
  const tabId = target.tabId ?? Object.keys(state.sessionIdByChat).find((id) => state.sessionIdByChat[id] === target.sessionId);
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  if (tab === undefined) return;
  state.setActiveAccount(tab.accountId);
  state.setActiveTab(tab.id);
  state.focusPrompt();
  state.locateConversation(tab.id);
}
