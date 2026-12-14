// Escucha GLOBAL de los atajos de scope 'global'. Se monta UNA vez en la raíz (App.tsx): funciona sin importar dónde
// esté el foco, salvo que haya un diálogo modal abierto. Los atajos de scope 'prompt' NO viven aquí: se resuelven
// donde ya está el `onKeyDown` del campo (PromptBar.tsx), que es quien tiene el estado local (texto, selección) que
// necesitan.
import { useEffect } from 'react';
import { headPermission, selectAccount, useWorkbenchStore } from '../workbenchStore';
import type { WorkbenchState } from '../workbenchStore';
import { makeGlyphOf, needsTray, nextNeeding } from '../sidebarModel';
import { glyphContextOfState, sidebarRowsOfState } from '../sidebarSnapshot';
import { openSidebarRow } from '../sidebarOpen';
import { usePanelLayoutStore } from '../panelLayoutStore';
import type { PanelId } from '@shared/panelLayout';
import { resolveKeyEvent } from './resolver';
import type { KeyEventLike } from './keyParser';
import { isMacPlatform } from './platform';
import { focusSidebarSearch, revealSidebarPanel } from '../sidebarFocus';
import { requestChatFind } from '../useChatSearch';
import { QUOTE_SELECTION_ACTION_ID, requestQuoteSelection } from '../quoteRequest';
import { hasPendingQuestion } from '../engineBlocks';
import { hasOpenLocalPopover } from '../localPopovers';
import { notify, reportActionError } from '../notificationStore';
import { t } from '../../i18n/uiLanguage';

const PANEL_TOGGLE_PREFIX = 'panel.toggle.';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return true;
  return target.isContentEditable;
}

function toKeyEventLike(e: KeyboardEvent): KeyEventLike {
  return { code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, shiftKey: e.shiftKey };
}

// Cualquiera de los modales reales abierto: el resolver global se apaga por completo mientras dure
// (el modal se queda con el teclado; su propio Escape/Tab los gestiona useDialogA11y, ajeno al catalogo).
function isAnyDialogOpen(state: WorkbenchState): boolean {
  return state.newTabOpen || state.settingsOpen || state.toolDialog !== null || state.accountSwitchPrompt !== null;
}

// Cuánto dura el aviso de que ninguna conversación te necesita.
const NEXT_NEEDING_NOTICE_MS = 2500;

// Salta a la siguiente conversación que te necesita (la misma bandeja que enseña el lateral, con sus mismas reglas):
// pestaña → se activa; historial en «tu turno» → se reabre. Sin ninguna, un aviso informativo.
function jumpToNextNeeding(): void {
  const state = useWorkbenchStore.getState();
  const tray = needsTray(sidebarRowsOfState(state), makeGlyphOf(glyphContextOfState(state)));
  const next = nextNeeding(tray, state.activeTabId, (row) => (row.kind === 'tab' ? row.tab.id : undefined));
  if (next === undefined) {
    notify({ level: 'info', title: t('sidebar.tray.none'), timeoutMs: NEXT_NEEDING_NOTICE_MS, dedupeKey: 'next-needing-none', source: 'next-needing' });
    return;
  }
  const account = selectAccount(state, state.activeAccountId);
  void openSidebarRow(next, {
    setActiveTab: state.setActiveTab,
    openConversation: state.openConversation,
    active: account === undefined ? undefined : { id: account.id, providerId: account.providerId },
  });
}

function runGlobalAction(actionId: string): void {
  // Generado (I10b): un `case` por panel duplicaria en este switch la misma lista de ids que ya vive
  // en PANEL_REGISTRY/actionCatalog.ts. 'conversations'/'permissions' no pasan por aqui: los resuelve
  // el switch de abajo (app.toggleSidebar/app.toggleInspector), que es su unico id.
  if (actionId.startsWith(PANEL_TOGGLE_PREFIX)) {
    const panelId = actionId.slice(PANEL_TOGGLE_PREFIX.length) as PanelId;
    usePanelLayoutStore.getState().togglePanelById(panelId);
    return;
  }
  const store = useWorkbenchStore.getState();
  switch (actionId) {
    case 'conversation.new':
      store.openNewTab();
      return;
    case 'window.new':
      // Ventana nueva VACIA: comparte configuracion con esta y arranca con su propio workspace.
      void window.mage.openWindow().catch((err: unknown) => reportActionError(t('menu.action.openWindowError'), err, 'window'));
      return;
    case 'tab.close':
      store.closeActiveTab();
      return;
    case 'tab.reopenClosed':
      store.reopenClosedTab();
      return;
    case 'tab.next':
      store.cycleTab('next');
      return;
    case 'tab.previous':
      store.cycleTab('previous');
      return;
    case 'session.interrupt':
      store.interruptActiveSession();
      return;
    case 'session.compact':
      void store.compactActiveSession();
      return;
    case 'app.openSettings':
      store.openSettings();
      return;
    case 'app.toggleSidebar':
      store.toggleSidebar();
      return;
    case 'app.toggleInspector':
      store.toggleInspector();
      return;
    case 'conversation.nextNeeding':
      jumpToNextNeeding();
      return;
    case 'sidebar.focusSearch': {
      revealSidebarPanel();
      focusSidebarSearch();
      return;
    }
    case 'chat.find':
      requestChatFind(store.activeTabId);
      return;
    case QUOTE_SELECTION_ACTION_ID:
      requestQuoteSelection(store.activeTabId);
      return;
    case 'permission.allow':
      store.answerActivePermission({ behavior: 'allow' });
      return;
    case 'permission.allowSession': {
      // Solo si la petición lo admite (lo decide main por motor); si no, la tecla no hace nada.
      if (headPermission(store, store.activeTabId)?.view.allowScopes.includes('session') === true) store.answerActivePermission({ behavior: 'allow', scope: 'session' });
      return;
    }
    case 'permission.allowAlways':
      // Abre el aviso de «Permitir siempre» (no contesta): la confirmación es un botón del aviso.
      store.requestAlwaysAllow(store.activeTabId);
      return;
    case 'permission.deny':
      store.answerActivePermission({ behavior: 'deny', message: 'Denegado por el usuario' });
      return;
    case 'permission.cycleMode':
      // cyclePermissionMode ya se apaga sola si la pestaña activa no es Claude (workbenchStore.ts).
      store.cyclePermissionMode();
      return;
  }
}

export function useGlobalKeybindings(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent): void => {
      const state = useWorkbenchStore.getState();
      const dialogOpen = isAnyDialogOpen(state);
      const status = state.statusByChat[state.activeTabId];
      const focusInEditableText = isEditableTarget(document.activeElement);
      const actionId = resolveKeyEvent({
        event: toKeyEventLike(e),
        activeScopes: dialogOpen ? [] : ['global'],
        overrides: state.settings.keybindingOverrides,
        isMac: isMacPlatform(),
        focusInEditableText,
        guardContext: {
          promptTextEmpty: false, // ninguna accion global usa este flag (solo prompt.cyclePermissionMode)
          permissionPending: headPermission(state, state.activeTabId) !== null,
          questionPending: hasPendingQuestion(headPermission(state, state.activeTabId), state.blocksByChat[state.activeTabId] ?? []),
          turnRunning: status === 'streaming' || status === 'needs_permission',
          dialogOrPopoverOpen: dialogOpen || hasOpenLocalPopover(),
          focusInEditableText,
        },
      });
      if (actionId === null) return;
      e.preventDefault();
      runGlobalAction(actionId);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
