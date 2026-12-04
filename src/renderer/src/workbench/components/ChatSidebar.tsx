import { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence } from 'motion/react';
import { selectAccount, useWorkbenchStore } from '../workbenchStore';
import type { Account } from '../types';
import type { ConversationSummary } from '@shared/conversations';
import { backgroundMoveBlockedReason, backgroundOfConversation } from '../backgroundWork';
import { ConversationContextMenu, type ConversationTarget } from './ConversationContextMenu';
import { reportActionError } from '../notificationStore';
import type { ChatProject } from '@shared/settings';
import { conversationIdOfTab } from '../conversationId';
import { newConversationInProject } from '../chatProjects';
import { accountRecovery } from '../accountRecovery';
import { CliLoginPanel, useCliLogin } from './CliLoginPanel';
import { t as translate, useT } from '../../i18n/uiLanguage';
import { displayTitle } from '../conversationTitle';
import { EMPTY_SIDEBAR_FILTER, foldedGlyph, planLocate, rowHoldsTab, sidebarRowId, type SidebarRow } from '../sidebarModel';
import { openSidebarRow } from '../sidebarOpen';
import { requestChatFind } from '../useChatSearch';
import { nextNeedingShortcut } from '../keybindings/nextNeedingShortcut';
import { isMacPlatform } from '../keybindings/platform';
import { SidebarHeader } from './sidebar/SidebarHeader';
import { RowBranch } from './sidebar/RowBranch';
import { SidebarRowItem, type RowFold } from './sidebar/SidebarRowItem';
import { ArchivedSection, FlatGroup, LooseCard, NeedsTray, PROJECTS_COLLAPSED_LIMIT, ProjectEndDropZone, ProjectGroupView, RowList, SectionLabel } from './sidebar/SidebarGroups';
import { useSidebarModel } from './sidebar/useSidebarModel';
import { DIALOG_DANGER_TONE_CLASS } from './dialogSkin';

// Estado del menu contextual abierto (posicion + conversacion objetivo).
interface MenuState {
  readonly target: ConversationTarget;
  readonly x: number;
  readonly y: number;
  // La fila del HISTORIAL sobre la que se abrio el menu, si venia de ahi. Es lo que hace falta para
  // "Abrir en una pestaña nueva": `ConversationTarget` no lleva cwd/configDir/updatedAtMs, y
  // `openConversation` los necesita para reanudar con `--resume` en vez de abrir una pestaña vacia.
  readonly item: ConversationSummary | undefined;
  readonly tabId: string | undefined;
  readonly tabPinned: boolean;
}

function menuTargetOf(row: SidebarRow, sessionId: string | undefined, title: string): ConversationTarget {
  const cwd = row.kind === 'tab' ? row.tab.cwd : row.item.cwd;
  return { sessionId, cwd, title, accountId: row.accountId };
}

function rowKey(row: SidebarRow): string {
  return row.kind === 'tab' ? `t:${row.tab.id}` : `h:${row.item.providerId ?? 'claude'}:${row.item.sessionId}`;
}

// Lateral de conversaciones de TODAS las cuentas con historial: bandeja «Te necesitan» → Fijadas → Proyectos (tarjetas,
// los que crea el usuario) → Sin proyecto → Archivadas; el selector Todas / Abiertas / Te necesitan y la búsqueda
// filtran. Una pestaña = una conversación real. El modelo (fusión, grupos, filtros) vive en `sidebarModel.ts` y `useSidebarModel`; esto solo pinta.
export function ChatSidebar(): React.JSX.Element {
  const t = useT();
  const account = useWorkbenchStore((s) => selectAccount(s, s.activeAccountId));
  const activeAccountId = useWorkbenchStore((s) => s.activeAccountId);
  const accounts = useWorkbenchStore((s) => s.accounts);
  const projects = useWorkbenchStore((s) => s.settings.chatProjects);
  const pinnedIds = useWorkbenchStore((s) => s.settings.pinnedConversations);
  const pinnedProjectIds = useWorkbenchStore((s) => s.settings.pinnedProjects);
  const collapsedProjects = useWorkbenchStore((s) => s.settings.collapsedProjects);
  const collapsedKeys = useMemo(() => new Set(collapsedProjects), [collapsedProjects]);
  const collapsedBranches = useWorkbenchStore((s) => s.settings.collapsedBranches);
  const collapsedBranchIds = useMemo(() => new Set(collapsedBranches), [collapsedBranches]);
  const archivedIds = useWorkbenchStore((s) => s.settings.archivedConversations);
  const keybindingOverrides = useWorkbenchStore((s) => s.settings.keybindingOverrides);
  const backgroundSessions = useWorkbenchStore((s) => s.backgroundSessions);
  const sessionIdByChat = useWorkbenchStore((s) => s.sessionIdByChat);
  const actions = useSidebarActions();
  const filter = useWorkbenchStore((s) => s.sidebarFilter);
  const setFilter = useWorkbenchStore((s) => s.setSidebarFilter);
  const view = useSidebarModel(filter);
  const locatedTabId = useWorkbenchStore((s) => s.locatedTabId);
  const holdsLocated = useCallback(
    (row: SidebarRow): boolean => locatedTabId !== null && rowHoldsTab(row, locatedTabId, view.groups.childrenOf, sessionIdByChat),
    [locatedTabId, view.groups.childrenOf, sessionIdByChat],
  );
  const holdsLocatedGroup = useCallback((group: { readonly rows: readonly SidebarRow[] }): boolean => group.rows.some(holdsLocated), [holdsLocated]);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [editingProject, setEditingProject] = useState<ChatProject | 'new' | null>(null);
  // Un proyecto nuevo queda guardado arriba al aparecer; en un perfil sin `projectOrder` se guarda una vez el
  // orden de hoy (por recencia) y ya no se mueve solo. Sin claves nuevas, `ensureProjectOrder` no hace nada.
  const projectKeys = view.groups.projects.map((group) => group.key).join('\n');
  const { ensureProjectOrder, toggleProjectCollapsed, toggleBranchCollapsed } = actions;
  useEffect(() => {
    if (projectKeys.length > 0) ensureProjectOrder(projectKeys.split('\n'));
  }, [projectKeys, ensureProjectOrder]);
  // «Localizar»: lo que esconde la conversación pedida (filtro, tarjeta plegada, subsesiones plegadas) se abre; el tope de
  // filas y las archivadas lo abren sus listas, y la fila se trae a la vista ella misma. Sin fila, no hay nada que localizar.
  const { groups: viewGroups, archived: viewArchived, filterActive } = view;
  useEffect(() => {
    if (locatedTabId === null) return;
    const plan = planLocate(viewGroups, viewArchived, locatedTabId, sessionIdByChat);
    if (plan.area === 'missing') {
      if (filterActive) setFilter(EMPTY_SIDEBAR_FILTER);
      else useWorkbenchStore.setState({ locatedTabId: null });
      return;
    }
    if (plan.projectKey !== null && collapsedKeys.has(plan.projectKey)) toggleProjectCollapsed(plan.projectKey);
    for (const id of plan.coveringIds) if (collapsedBranchIds.has(id)) toggleBranchCollapsed(id);
  }, [locatedTabId, viewGroups, viewArchived, filterActive, sessionIdByChat, collapsedKeys, collapsedBranchIds, setFilter, toggleProjectCollapsed, toggleBranchCollapsed]);

  if (account === undefined) {
    return (
      <div className="flex h-full w-full items-center justify-center bg-mg-panel p-4 text-center text-ui-md text-mg-muted">
        {t('sidebar.discoveringAccounts')}
      </div>
    );
  }

  const openMenu = (row: SidebarRow, x: number, y: number): void => {
    const sessionId = sidebarRowId(row, sessionIdByChat);
    const title = displayTitle(row.kind === 'tab' ? row.tab.title : row.item.title, t);
    setMenu({
      target: menuTargetOf(row, sessionId, title),
      x,
      y,
      item: row.kind === 'history' ? row.item : undefined,
      tabId: row.kind === 'tab' ? row.tab.id : undefined,
      tabPinned: row.kind === 'tab' && row.tab.pinned === true,
    });
  };
  // Una fila y, si las tiene, sus subsesiones anidadas debajo (a cualquier profundidad).
  const renderRow = (row: SidebarRow): React.ReactNode => {
    const id = sidebarRowId(row, sessionIdByChat);
    if (id === undefined) return renderRowItem(row);
    const kids = view.groups.childrenOf.get(id);
    if (kids === undefined) return renderRowItem(row);
    // Con búsqueda o selector activos las ramas se enseñan abiertas sin tocar lo guardado.
    const open = view.filterActive || !collapsedBranchIds.has(id);
    return <RowBranch key={rowKey(row)} head={(fold) => renderRowItem(row, fold)} kids={kids.map(renderRow)} open={open} onToggle={() => actions.toggleBranchCollapsed(id)} />;
  };
  // Un resultado que entró por el contenido abre su conversación con la búsqueda de dentro puesta en el término.
  const openRow = (row: SidebarRow): void => {
    const contentQuery = view.contentSnippetOf(row) === undefined ? '' : filter.query.trim();
    void openSidebarRow(row, {
      setActiveTab: actions.setActiveTab,
      openConversation: actions.openConversation,
      active: { id: account.id, providerId: account.providerId },
    }).then(() => {
      if (contentQuery.length > 0) requestChatFind(useWorkbenchStore.getState().activeTabId, contentQuery);
    });
  };
  // Una fila de la bandeja: sin plegado y con el nombre de su proyecto en vez de la pastilla.
  const renderTrayRow = (row: SidebarRow): React.ReactNode => renderRowItem(row, undefined, view.projectNameOf(row) ?? t('sidebar.tray.noProject'));
  const renderRowItem = (row: SidebarRow, fold?: RowFold, trayProject?: string): React.ReactNode => {
    const contentSnippet = view.contentSnippetOf(row);
    return (
    <SidebarRowItem
      key={rowKey(row)}
      row={row}
      {...(fold === undefined ? {} : { fold })}
      {...(trayProject === undefined ? {} : { trayProject })}
      {...(contentSnippet === undefined ? {} : { contentSnippet })}
      status={view.statusOf(row)}
      glyph={fold?.open === false ? foldedGlyph(view.glyphOf(row), view.descendantGlyphsOf(row)) : view.glyphOf(row)}
      background={view.backgroundOf(row)}
      onOpen={openRow}
      onRename={actions.renameConversation}
      onDragOutside={(historyRow) => {
        if (historyRow.kind === 'history') void actions.dropConversationOutside(historyRow.item).catch(reportNewWindowError);
      }}
      onMenu={openMenu}
    />
    );
  };
  const { groups } = view;
  const shownProjects = groups.projects;
  const isEmpty = groups.pinned.length + groups.unassigned.length === 0 && groups.projects.every((group) => group.rows.length === 0);
  // El editor de proyecto: el de uno nuevo va arriba de la zona con scroll (se enfoca y se trae a la vista aunque la
  // lista esté desplazada) y el de uno existente, en su sitio dentro de Proyectos.
  const renderProjectEditor = (project: ChatProject | null): React.ReactNode => (
    <ProjectEditor project={project} onSave={async (saved) => { await actions.saveChatProject(saved); setEditingProject(null); }} onCancel={() => setEditingProject(null)} />
  );
  const menuSessionId = menu?.target.sessionId ?? '';
  const trayShortcut = nextNeedingShortcut(keybindingOverrides, isMacPlatform());

  return (
    // Sin ancho ni borde propios (el ancho lo fija la zona del dock por una variable CSS y el borde ya lo pinta
    // ZonePane.tsx: duplicarlo engrosaba la línea) y con alto completo (`h-full`): sin él el panel solo mide lo que
    // su contenido y deja un hueco de fondo sin pintar antes del suelo de la ventana.
    <div data-chat-sidebar="true" className="flex h-full w-full flex-col bg-mg-panel">
      <SidebarHeader
        filter={filter}
        onFilter={setFilter}
        onNewConversation={() => void actions.createConversation()}
        onNewWithOptions={actions.openNewTabDialog}
        onNewProject={() => setEditingProject('new')}
        openCount={view.openCount}
        needCount={view.needCount}
        hiddenCount={view.hiddenCount}
        contentSearching={view.contentSearching}
        contentUnreadable={view.contentUnreadable}
      />

      {/* Cuenta sin login válido: iniciar sesión otra vez (Claude) y, si no es la principal, eliminarla. */}
      <OrphanBanner key={account.id} account={account} onDelete={actions.deleteAccount} />

      {/* La única zona con scroll: la cabecera de arriba (botones, buscador y filtros) queda fija. */}
      <div data-sidebar-list="true" className="flex min-h-0 flex-1 flex-col gap-[6px] overflow-y-auto p-[2px_6px_8px] text-ui-base">
        {editingProject === 'new' && renderProjectEditor(null)}
        {!view.filterActive && view.tray.length > 0 && <NeedsTray rows={view.tray} renderRow={renderTrayRow} shortcut={trayShortcut} />}
        {isEmpty && projects.length === 0 && !view.contentSearching && (
          <div data-volatile-text="true" className="p-[16px] text-ui-lg text-mg-ter">{view.filterActive ? t('sidebar.search.noMatches') : t('sidebar.shared.empty')}</div>
        )}
        {groups.pinned.length > 0 && <FlatGroup title={t('sidebar.pinned.title')} rows={groups.pinned} renderRow={renderRow} unlimited />}
        <div className="flex flex-col gap-[6px]">
          {groups.projects.length > 0 && <SectionLabel text={t('sidebar.projects.title')} hint={`${groups.projects.length}`} />}
          {editingProject !== null && editingProject !== 'new' && renderProjectEditor(editingProject)}
          <RowList rows={shownProjects} unlimited={view.filterActive} collapsed={PROJECTS_COLLAPSED_LIMIT} holdsTarget={holdsLocatedGroup} renderRow={(group) => {
            const { project } = group;
            const at = shownProjects.indexOf(group);
            return (
              <ProjectGroupView
                key={group.key}
                group={group}
                neighbors={{ prev: shownProjects[at - 1]?.key ?? null, next: shownProjects[at + 1]?.key ?? null, afterNext: shownProjects[at + 2]?.key ?? null }}
                renderRow={renderRow}
                holdsTarget={holdsLocated}
                glyphOf={view.glyphOf}
                descendantGlyphsOf={view.descendantGlyphsOf}
                unlimited={view.filterActive}
                forceOpen={view.filterActive}
                collapsed={collapsedKeys.has(group.key)}
                onToggleCollapsed={() => actions.toggleProjectCollapsed(group.key)}
                count={view.projectCounts.get(group.key) ?? 0}
                emptyHint={t('sidebar.projects.empty')}
                onMove={actions.moveProject}
                onCreate={() => void actions.createConversation(newConversationInProject(project))}
                onEdit={() => setEditingProject(project)}
                onRemove={() => actions.deleteChatProject(project.id)}
                pinned={pinnedProjectIds.includes(project.id)}
                onTogglePinned={() => actions.togglePinnedProject(project.id)}
              />
            );
          }} />
          {!view.filterActive && shownProjects.length > 0 && <ProjectEndDropZone onMove={actions.moveProject} />}
        </div>
        {groups.unassigned.length > 0 && (
          <LooseCard
            title={t('sidebar.unassigned.title')}
            newLabel={t('sidebar.unassigned.newIn')}
            rows={groups.unassigned}
            renderRow={renderRow}
            holdsTarget={holdsLocated}
            unlimited={view.filterActive}
            onCreate={() => void actions.createConversation({ scratch: true })}
          />
        )}
        {view.archived.length > 0 && <ArchivedSection rows={view.archived} renderRow={renderRow} holdsTarget={holdsLocated} forceOpen={view.filterActive} />}
      </div>

      <AnimatePresence>
        {menu !== null && (
          <ConversationContextMenu
            key="conversation-context-menu"
            target={menu.target}
            x={menu.x}
            y={menu.y}
            accounts={accounts}
            projects={projects}
            onAssignProject={(projectId) => {
              actions.assignChatProject(menu.target.sessionId, menu.tabId, projectId);
              setMenu(null);
            }}
            activeAccountId={menu.target.accountId}
            pinned={menu.tabPinned || pinnedIds.includes(menuSessionId)}
            archived={archivedIds.includes(menuSessionId)}
            onTogglePinned={() => {
              actions.togglePinnedConversation(menuSessionId);
              setMenu(null);
            }}
            onToggleArchived={() => {
              actions.setConversationArchived(menuSessionId, !archivedIds.includes(menuSessionId));
              setMenu(null);
            }}
            onClose={() => setMenu(null)}
            onOpenInNewTab={
              menu.item === undefined
                ? undefined
                : () => {
                    const item = menu.item;
                    if (item !== undefined) void actions.openConversation(item, menu.target.accountId);
                    setMenu(null);
                  }
            }
            onOpenInNewWindow={
              menu.item === undefined
                ? undefined
                : () => {
                    const item = menu.item;
                    if (item !== undefined) void actions.openConversationInNewWindow(item).catch(reportNewWindowError);
                    setMenu(null);
                  }
            }
            newWindowBlockedReason={menu.item === undefined ? null : backgroundMoveBlockedReason(backgroundOfConversation(backgroundSessions, menu.item.sessionId))}
            onDelete={() => {
              void actions.deleteConversation(menuSessionId, menu.target.cwd, menu.target.accountId);
              setMenu(null);
            }}
            onMove={(destAccountDir: string) => {
              actions.moveConversation(menuSessionId, menu.target.cwd, destAccountDir, menu.target.accountId).catch(
                (err: unknown) => console.error('No se pudo mover la conversacion:', err instanceof Error ? err.message : String(err)),
              );
              setMenu(null);
            }}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

// Las acciones del store que usa el lateral, agrupadas (selectores estables: las funciones del store no cambian).
function useSidebarActions(): {
  readonly setActiveTab: (tabId: string) => void;
  readonly createConversation: ReturnType<typeof useWorkbenchStore.getState>['createConversation'];
  readonly openNewTabDialog: () => void;
  readonly openConversation: ReturnType<typeof useWorkbenchStore.getState>['openConversation'];
  readonly renameConversation: (tabId: string, title: string) => void;
  readonly deleteAccount: (configDir: string) => Promise<void>;
  readonly saveChatProject: (project: ChatProject) => Promise<void>;
  readonly deleteChatProject: (projectId: string) => void;
  readonly assignChatProject: ReturnType<typeof useWorkbenchStore.getState>['assignChatProject'];
  readonly deleteConversation: ReturnType<typeof useWorkbenchStore.getState>['deleteConversation'];
  readonly moveConversation: ReturnType<typeof useWorkbenchStore.getState>['moveConversation'];
  readonly openConversationInNewWindow: ReturnType<typeof useWorkbenchStore.getState>['openConversationInNewWindow'];
  readonly dropConversationOutside: ReturnType<typeof useWorkbenchStore.getState>['dropConversationOutside'];
  readonly togglePinnedConversation: (sessionId: string) => void;
  readonly togglePinnedProject: (projectId: string) => void;
  readonly setConversationArchived: (sessionId: string, archived: boolean) => void;
  readonly ensureProjectOrder: (keys: readonly string[]) => void;
  readonly moveProject: (key: string, beforeKey: string | null) => void;
  readonly toggleProjectCollapsed: (key: string) => void;
  readonly toggleBranchCollapsed: (conversationId: string) => void;
} {
  return {
    setActiveTab: useWorkbenchStore((s) => s.setActiveTab),
    createConversation: useWorkbenchStore((s) => s.createConversation),
    openNewTabDialog: useWorkbenchStore((s) => s.openNewTabDialog),
    openConversation: useWorkbenchStore((s) => s.openConversation),
    renameConversation: useWorkbenchStore((s) => s.renameConversation),
    deleteAccount: useWorkbenchStore((s) => s.deleteAccount),
    saveChatProject: useWorkbenchStore((s) => s.saveChatProject),
    deleteChatProject: useWorkbenchStore((s) => s.deleteChatProject),
    assignChatProject: useWorkbenchStore((s) => s.assignChatProject),
    deleteConversation: useWorkbenchStore((s) => s.deleteConversation),
    moveConversation: useWorkbenchStore((s) => s.moveConversation),
    openConversationInNewWindow: useWorkbenchStore((s) => s.openConversationInNewWindow),
    dropConversationOutside: useWorkbenchStore((s) => s.dropConversationOutside),
    togglePinnedConversation: useWorkbenchStore((s) => s.togglePinnedConversation),
    togglePinnedProject: useWorkbenchStore((s) => s.togglePinnedProject),
    setConversationArchived: useWorkbenchStore((s) => s.setConversationArchived),
    ensureProjectOrder: useWorkbenchStore((s) => s.ensureProjectOrder),
    moveProject: useWorkbenchStore((s) => s.moveProject),
    toggleProjectCollapsed: useWorkbenchStore((s) => s.toggleProjectCollapsed),
    toggleBranchCollapsed: useWorkbenchStore((s) => s.toggleBranchCollapsed),
  };
}

// Abrir en otra ventana puede fallar (main rechaza la pestaña, sigue trabajando en segundo plano): se
// avisa en vez de tragarse; la conversacion sigue aqui.
function reportNewWindowError(err: unknown): void {
  reportActionError(translate('sidebar.newWindowFailed'), err, 'window');
}

function ProjectEditor({ project, onSave, onCancel }: {
  readonly project: ChatProject | null;
  readonly onSave: (project: ChatProject) => Promise<void>;
  readonly onCancel: () => void;
}): React.JSX.Element {
  const t = useT();
  const [name, setName] = useState(project?.name ?? '');
  const [instructions, setInstructions] = useState(project?.instructions ?? '');
  const [cwd, setCwd] = useState<string | null>(project?.cwd ?? null);
  return (
    <form data-chat-project-editor="true" onSubmit={(event) => {
      event.preventDefault();
      if (name.trim().length === 0) return;
      void onSave({ id: project?.id ?? crypto.randomUUID(), name: name.trim(), instructions, cwd, sessionIds: project?.sessionIds ?? [] })
        .catch((err: unknown) => reportActionError(t('sidebar.projectEditor.saveFailed'), err, 'projects'));
    }} className="mx-[3px] flex flex-col gap-[6px] rounded-mg-ctl border border-mg-border-ctrl bg-mg-window p-[8px] text-ui-md">
      <label className="flex flex-col gap-[2px]">{t('sidebar.projectEditor.name')}
        <input autoFocus value={name} onChange={(event) => setName(event.target.value)} maxLength={80}
          className="rounded-[5px] border border-mg-border-ctrl bg-mg-panel p-[5px] text-mg-body outline-none focus:border-mg-border-pop" />
      </label>
      <label className="flex flex-col gap-[2px]">{t('sidebar.projectEditor.rules')}
        <textarea value={instructions} onChange={(event) => setInstructions(event.target.value)} rows={4} maxLength={8000}
          placeholder={t('sidebar.projectEditor.rulesPlaceholder')}
          className="resize-y rounded-[5px] border border-mg-border-ctrl bg-mg-panel p-[5px] text-mg-body outline-none focus:border-mg-border-pop" />
      </label>
      <div className="flex items-center gap-[5px]">
        <button type="button" onClick={() => void window.mage.pickDirectory().then((picked) => { if (picked !== null) setCwd(picked); })}
          className="rounded-[5px] border border-mg-border-ctrl px-[6px] py-[3px] hover:bg-mg-hover">{t('sidebar.projectEditor.linkApp')}</button>
        {cwd !== null && <button type="button" onClick={() => setCwd(null)} aria-label={t('sidebar.projectEditor.unlinkApp')}>✕</button>}
      </div>
      {cwd !== null && <span className="break-all font-mono text-ui-xs text-mg-muted">{cwd}</span>}
      <div className="flex justify-end gap-[6px]">
        <button type="button" onClick={onCancel} className="rounded-[5px] px-[7px] py-[4px] hover:bg-mg-hover">{t('sidebar.projectEditor.cancel')}</button>
        <button type="submit" disabled={name.trim().length === 0} className="rounded-[5px] bg-mg-activity px-[7px] py-[4px] text-mg-window disabled:opacity-40">{t('sidebar.projectEditor.save')}</button>
      </div>
    </form>
  );
}

// Aviso de cuenta sin login válido, con confirmación en la app (no un diálogo nativo del SO): ofrece iniciar sesión
// de nuevo con el CLI oficial sobre la misma cuenta (conserva sus conversaciones); el siguiente arranque de sus
// sesiones ya lee las credenciales nuevas de su config dir.
function OrphanBanner({
  account,
  onDelete,
}: {
  readonly account: Account;
  readonly onDelete: (configDir: string) => Promise<void>;
}): React.JSX.Element | null {
  const t = useT();
  const [confirming, setConfirming] = useState(false);
  const refreshAccounts = useWorkbenchStore((s) => s.refreshAccounts);
  const login = useCliLogin(() => {
    void refreshAccounts().catch((err: unknown) => reportActionError(t('sidebar.orphan.refreshFailed'), err, 'accounts'));
  });
  const recovery = accountRecovery(account);
  if (recovery === null) return null;
  if (confirming) return <DeleteAccountConfirm account={account} onCancel={() => setConfirming(false)} onDelete={onDelete} />;

  return (
    <div data-account-recovery="true" className="flex flex-col gap-[6px] border-b border-mg-border-subtle bg-mg-danger-bg p-[7px_12px] text-ui-sm text-mg-danger">
      <div className="flex items-center justify-between gap-[8px]">
        <span>{t('sidebar.orphan.message')}</span>
        <div className="flex gap-[6px]">
          {recovery.relogin && (
            <button
              onClick={() => login.begin(account.id, account.email)}
              disabled={login.phase === 'starting' || login.phase === 'submitting'}
              className="rounded-mg-ctl border border-mg-danger-border px-[8px] py-[3px] text-mg-danger hover:bg-mg-danger-bg disabled:opacity-50"
            >
              {t('sidebar.orphan.login')}
            </button>
          )}
          {recovery.remove && (
            <button onClick={() => setConfirming(true)} className="rounded-mg-ctl border border-mg-danger-border px-[8px] py-[3px] text-mg-danger hover:bg-mg-danger-bg">
              {t('sidebar.orphan.delete')}
            </button>
          )}
        </div>
      </div>
      <CliLoginPanel login={login} />
    </div>
  );
}

function DeleteAccountConfirm({
  account,
  onCancel,
  onDelete,
}: {
  readonly account: Account;
  readonly onCancel: () => void;
  readonly onDelete: (configDir: string) => Promise<void>;
}): React.JSX.Element {
  const t = useT();
  return (
    <div className="flex flex-col gap-[7px] border-b border-mg-border-subtle bg-mg-danger-bg p-[8px_12px] text-ui-sm text-mg-danger">
      <span>
        {t('sidebar.deleteAccount.confirmStart')} <b>{account.alias}</b>
        {t('sidebar.deleteAccount.confirmEnd')}
      </span>
      <div className="flex justify-end gap-[6px]">
        <button
          onClick={onCancel}
          className="rounded-mg-ctl border border-mg-border-emph px-[8px] py-[3px] text-mg-body2 hover:bg-mg-hover"
        >
          {t('sidebar.deleteAccount.cancel')}
        </button>
        <button
          onClick={() => void onDelete(account.id)}
          className={`rounded-mg-ctl px-[8px] py-[3px] font-semibold ${DIALOG_DANGER_TONE_CLASS}`}
        >
          {t('sidebar.deleteAccount.confirm')}
        </button>
      </div>
    </div>
  );
}
