import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import type { GitAction, GitRepoState } from '@shared/git';
import { useT } from '../../i18n/uiLanguage';
import { nextIndexForArrow } from '../a11y/keyboardNav';
import { branchMenuModel, branchMenuPlacement, MENU_WIDTH_PX, type BranchMenuModel, type BranchRow } from '../branchMenuModel';
import { relativeTime } from '../conversationList';
import { gitActionRefusal, gitActionsView, type GitActionState, type GitButtonKind } from '../gitActionsModel';
import { useLocalPopover } from '../localPopovers';
import { menuVariantsFor } from '../motionPresets';
import { useWorkbenchStore, type GitView } from '../workbenchStore';
import { Icon, type IconName } from './Icon';
import { useGitActionRunner } from './useGitActionRunner';

// Selector de rama con acciones: buscador, Fetch / Pull / Publicar / Nueva rama, ramas locales y remotas, y
// «Crear rama» con lo escrito. Cambiar de rama y crearla cierran el menú; Fetch, Pull y Publicar lo dejan
// abierto para que se vea el resultado en las propias filas.

export interface BranchMenuProps {
  readonly tabId: string;
  readonly view: GitView;
  readonly snapshot: GitRepoState;
  readonly label: string; // la rama, en el disparador
  readonly title: string; // tooltip del disparador
  readonly turnActive: boolean;
  readonly worktree: boolean;
  readonly bare: boolean; // sin píldora, como texto en la sublínea de la pestaña
}

const TRIGGER_CLASS = 'shrink-0 cursor-pointer self-auto bg-transparent text-[10.5px] text-mg-muted outline-none transition-colors duration-90 ease-out max-w-[280px]';
const PANEL_CLASS = 'flex flex-col overflow-hidden rounded-mg-card border border-mg-border-pop bg-mg-panel mg-shadow-pop';
const ROW_CLASS = 'flex w-full items-center gap-[9px] px-[11px] py-[6px] text-left text-[11.5px] text-mg-body2';
const NAV_SELECTOR = 'input, [role^="menuitem"]';

// Icono, marca de verify y texto de cada acción con botón propio; el panel Git los reutiliza.
export const ACTION_ROWS = {
  fetch: { icon: 'refresh', mark: 'fetch', label: 'chat.git.fetch' },
  pull: { icon: 'arrowDown', mark: 'pull', label: 'chat.git.pull' },
  publish: { icon: 'arrowUp', mark: 'publish', label: 'chat.git.publish' },
  createBranch: { icon: 'plus', mark: 'newBranch', label: 'chat.git.newBranch' },
} as const satisfies Record<GitButtonKind, { readonly icon: IconName; readonly mark: string; readonly label: string }>;

interface MenuController {
  readonly open: boolean;
  readonly query: string;
  readonly setQuery: (query: string) => void;
  readonly triggerRef: React.RefObject<HTMLButtonElement | null>;
  readonly searchRef: React.RefObject<HTMLInputElement | null>;
  readonly close: () => void;
  readonly toggle: () => void;
  readonly run: (action: GitAction, closes: boolean) => void;
}

// Estado del menú: abierto, texto buscado y cómo se lanza una acción (que cierra el menú o lo deja abierto).
function useMenuController(tabId: string): MenuController {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  useLocalPopover(open);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const runGitAction = useGitActionRunner(tabId);
  const loadGitRefs = useWorkbenchStore((s) => s.loadGitRefs);
  useLayoutEffect(() => {
    if (open) searchRef.current?.focus();
  }, [open]);

  const close = (): void => {
    setOpen(false);
    setQuery('');
    triggerRef.current?.focus();
  };
  const toggle = (): void => {
    if (open) return close();
    setOpen(true);
    void loadGitRefs(tabId);
  };
  // El fallo de la acción sale UNA vez (lo gestiona `useGitActionRunner`).
  const run = (action: GitAction, closes: boolean): void => {
    // Si el menú sigue abierto, el foco vuelve al buscador: la fila pulsada puede desaparecer (Publicar) y con ella el teclado.
    if (closes) close();
    else searchRef.current?.focus();
    runGitAction(action);
  };
  return { open, query, setQuery, triggerRef, searchRef, close, toggle, run };
}

export function BranchMenu({ tabId, view, snapshot, label, title, turnActive, worktree, bare }: BranchMenuProps): React.JSX.Element {
  const menu = useMenuController(tabId);
  const context = { snapshot, refs: view.refs, turnActive, busy: view.busy, worktree };
  const switchReason = gitActionRefusal({ kind: 'switch', name: '' }, context);
  const list: ListProps = {
    model: branchMenuModel({ snapshot, refs: view.refs, query: menu.query, switchReason }),
    actions: gitActionsView(context),
    snapshot,
    view,
    onRun: menu.run,
    onNewBranch: () => menu.searchRef.current?.focus(),
    onOpenPanel: () => {
      menu.close();
      // Import dinámico: `panelLayoutStore` importa el registro de paneles, y este el panel Git, que importa este módulo.
      void import('../panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().revealPanelById('git'));
    },
  };
  return (
    <>
      <BranchTrigger menu={menu} label={label} title={title} bare={bare} />
      {createPortal(
        // AnimatePresence VA DENTRO del portal (un createPortal no es un elemento válido para él; ver Dropdown).
        <AnimatePresence>
          {menu.open && (
            <>
              <div className="fixed inset-0 z-[9998]" onClick={menu.close} />
              <BranchMenuPanel menu={menu} list={list} />
            </>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

function BranchTrigger({ menu, label, title, bare }: { readonly menu: MenuController; readonly label: string; readonly title: string; readonly bare: boolean }): React.JSX.Element {
  const t = useT();
  const pillClass = bare ? 'rounded-[4px] px-[3px]' : 'rounded-full border border-mg-border-ctrl px-[8px] py-[2px]';
  return (
    <button
      ref={menu.triggerRef}
      type="button"
      data-branch-trigger="true"
      aria-haspopup="menu"
      aria-expanded={menu.open}
      aria-label={t('chat.git.branchMenuAria')}
      data-tip={title}
      onClick={menu.toggle}
      className={`${TRIGGER_CLASS} ${pillClass}`}
    >
      <span className="inline-flex items-center gap-[5px]">
        <Icon name="branch" size={12} />
        <span className="truncate">{label}</span>
      </span>
    </button>
  );
}

function BranchMenuPanel({ menu, list }: { readonly menu: MenuController; readonly list: ListProps }): React.JSX.Element {
  const rect = menu.triggerRef.current?.getBoundingClientRect();
  const placement = rect === undefined ? null : branchMenuPlacement(rect, { width: window.innerWidth, height: window.innerHeight });
  const edge = placement === null ? {} : placement.direction === 'down' ? { top: placement.edge } : { bottom: placement.edge };
  const style: React.CSSProperties = placement === null ? {} : { position: 'fixed', left: placement.left, ...edge, width: MENU_WIDTH_PX, maxHeight: placement.maxHeight, zIndex: 9999 };
  return (
    <motion.div
      variants={menuVariantsFor(placement?.direction ?? 'down')}
      initial="initial"
      animate="animate"
      exit="exit"
      data-branch-menu="true"
      onKeyDown={(e) => handleMenuKey(e, menu.close)}
      style={style}
      className={PANEL_CLASS}
    >
      <SearchBox inputRef={menu.searchRef} query={menu.query} onQuery={menu.setQuery} />
      <BranchMenuList {...list} />
    </motion.div>
  );
}

interface SearchBoxProps {
  readonly inputRef: React.RefObject<HTMLInputElement | null>;
  readonly query: string;
  readonly onQuery: (query: string) => void;
}

function SearchBox({ inputRef, query, onQuery }: SearchBoxProps): React.JSX.Element {
  const t = useT();
  return (
    <label className="flex items-center gap-[8px] border-b border-mg-border-subtle px-[11px] py-[7px] text-mg-muted">
      <Icon name="search" size={12} />
      <input
        ref={inputRef}
        type="text"
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        aria-label={t('chat.git.searchOrCreate')}
        placeholder={t('chat.git.searchOrCreate')}
        className="min-w-0 flex-1 bg-transparent text-[11.5px] text-mg-text outline-none placeholder:text-mg-muted"
      />
    </label>
  );
}

// Escape cierra, Tab también, y las flechas recorren el buscador y las filas (Inicio y Fin siguen siendo del texto).
function handleMenuKey(e: React.KeyboardEvent<HTMLDivElement>, close: () => void): void {
  if (e.key === 'Escape') {
    e.preventDefault();
    return close();
  }
  if (e.key === 'Tab') return close();
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  e.preventDefault();
  const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(NAV_SELECTOR));
  const current = Math.max(0, items.indexOf(document.activeElement as HTMLElement));
  items[nextIndexForArrow(items.length, current, e.key)]?.focus();
}

interface ListProps {
  readonly model: BranchMenuModel;
  readonly actions: readonly GitActionState[];
  readonly snapshot: GitRepoState;
  readonly view: GitView;
  readonly onRun: (action: GitAction, closes: boolean) => void;
  readonly onNewBranch: () => void;
  readonly onOpenPanel: () => void;
}

function BranchMenuList({ model, actions, snapshot, view, onRun, onNewBranch, onOpenPanel }: ListProps): React.JSX.Element {
  const t = useT();
  const createState = actions.find((state) => state.kind === 'createBranch');
  return (
    <div role="menu" aria-label={t('chat.git.branchMenuAria')} className="overflow-y-auto pb-[4px]">
      {model.createName !== null && (
        <CreateRow name={model.createName} base={snapshot.branch ?? snapshot.headShort ?? ''} reason={createState?.reason ?? null} onRun={onRun} />
      )}
      <SectionHeader text={t('chat.git.actions')} />
      {actions
        .filter((state) => state.visible)
        .map((state) => (
          <ActionRow key={state.kind} state={state} lastFetchAt={view.refs?.lastFetchAt} onRun={onRun} onNewBranch={onNewBranch} />
        ))}
      {model.locals.length > 0 && <SectionHeader text={t('chat.git.locals')} />}
      {model.locals.map((row) => (
        <BranchRowView key={row.name} row={row} onRun={onRun} />
      ))}
      {model.remotes.length > 0 && <SectionHeader text={t('chat.git.remotes')} />}
      {model.remotes.map((row) => (
        <MenuRow key={row.ref} icon="branch" label={row.ref} reason={row.reason} marks={{ 'data-remote-row': row.ref }} onPick={() => onRun({ kind: 'trackRemote', ref: row.ref }, true)} />
      ))}
      <div className="mt-[4px] border-t border-mg-border-subtle pt-[4px]">
        <MenuRow icon="panelGit" label={t('chat.git.openPanel')} reason={null} marks={{ 'data-git-open-panel': 'true' }} onPick={onOpenPanel} />
      </div>
    </div>
  );
}

function CreateRow({ name, base, reason, onRun }: { readonly name: string; readonly base: string; readonly reason: string | null; readonly onRun: ListProps['onRun'] }): React.JSX.Element {
  const t = useT();
  return <MenuRow icon="plus" label={t('chat.git.createBranchFrom', { name, base })} reason={reason} marks={{ 'data-branch-create': name }} onPick={() => onRun({ kind: 'createBranch', name }, true)} />;
}

function BranchRowView({ row, onRun }: { readonly row: BranchRow; readonly onRun: ListProps['onRun'] }): React.JSX.Element {
  return (
    <MenuRow
      role="menuitemradio"
      icon="branch"
      label={row.name}
      hint={row.badge}
      checked={row.current}
      reason={row.reason}
      marks={{ 'data-branch-row': row.name }}
      onPick={() => onRun({ kind: 'switch', name: row.name }, true)}
    />
  );
}

interface ActionRowProps {
  readonly state: GitActionState;
  readonly lastFetchAt: number | null | undefined; // undefined: las ramas aún no se han leído
  readonly onRun: (action: GitAction, closes: boolean) => void;
  readonly onNewBranch: () => void;
}

function ActionRow({ state, lastFetchAt, onRun, onNewBranch }: ActionRowProps): React.JSX.Element {
  const t = useT();
  const spec = ACTION_ROWS[state.kind];
  const fetchHint = lastFetchAt === undefined ? null : lastFetchAt === null ? t('chat.git.neverFetched') : relativeTime(lastFetchAt);
  const hint = state.kind === 'fetch' ? fetchHint : state.badge;
  const pick = (): void => (state.kind === 'createBranch' ? onNewBranch() : onRun({ kind: state.kind }, false));
  return <MenuRow icon={spec.icon} label={t(spec.label)} hint={hint} reason={state.reason} marks={{ 'data-git-action': spec.mark }} onPick={pick} />;
}

function SectionHeader({ text }: { readonly text: string }): React.JSX.Element {
  return (
    <div role="presentation" className="px-[11px] pb-[3px] pt-[8px] text-[10px] font-medium uppercase tracking-wide text-mg-muted">
      {text}
    </div>
  );
}

interface MenuRowProps {
  readonly icon: IconName;
  readonly label: string;
  readonly hint?: string | null;
  readonly reason: string | null; // por qué no se puede pulsar; null si se puede
  readonly marks: Readonly<Record<`data-${string}`, string>>;
  readonly onPick: () => void;
  readonly role?: 'menuitem' | 'menuitemradio';
  readonly checked?: boolean;
}

// Una fila deshabilitada sigue en el foco y lleva su motivo en `data-tip` (no usa `disabled`: el tooltip no saldría).
function MenuRow({ icon, label, hint, reason, marks, onPick, role = 'menuitem', checked }: MenuRowProps): React.JSX.Element {
  const enabled = reason === null;
  return (
    <button
      type="button"
      role={role}
      aria-checked={role === 'menuitemradio' ? checked === true : undefined}
      aria-disabled={enabled ? undefined : true}
      data-tip={reason ?? undefined}
      tabIndex={-1}
      onClick={enabled ? onPick : undefined}
      {...marks}
      className={`${ROW_CLASS} ${enabled ? 'cursor-pointer hover:bg-mg-hover' : 'cursor-not-allowed opacity-50'}`}
    >
      <Icon name={icon} size={12} />
      <span className={`min-w-0 flex-1 truncate ${checked === true ? 'font-medium text-mg-text' : ''}`}>{label}</span>
      {hint !== undefined && hint !== null && <small className="shrink-0 text-mg-muted">{hint}</small>}
      {checked === true && <Icon name="check" size={12} className="shrink-0 text-mg-primary" />}
    </button>
  );
}
