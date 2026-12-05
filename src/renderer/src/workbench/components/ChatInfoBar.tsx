import { useEffect, type ReactNode } from 'react';
import { useShallow } from 'zustand/react/shallow';
import type { LightCopyOrigin } from '@shared/conversations';
import { useWorkbenchStore } from '../workbenchStore';
import { creatorTabOf } from '../adoptSession';
import { conversationIdOfTab } from '../conversationId';
import { displayTitle } from '../conversationTitle';
import { usePaneTabId } from '../paneContext';
import { CHIP_ACTION_CLASS, CHIP_CLASS } from './chipSkin';
import { PrBar } from './PrBar';
import { useT } from '../../i18n/uiLanguage';
import { TabSubline } from './TabSubline';
import { Icon } from './Icon';

// Fila de información del chat, debajo de la caja del input. No trae la «status line» del CLI (una línea que el
// usuario configura con un comando propio): habría que lanzar un proceso por cada refresco para pintar texto. A la
// izquierda, la conversación (`TabSubline`: proveedor · cuenta, carpeta, rama, privacidad; la creadora y el PR); a
// la derecha, `children`: los selectores de modelo, esfuerzo y modo. Los refrescos de git y de PR se lanzan con
// la pestaña.
export function ChatInfoBar({ children }: { readonly children?: ReactNode }): React.JSX.Element | null {
  const tabId = usePaneTabId();
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  // Suscribe la fila al idioma: las etiquetas salen de `chatInfoView`, que traduce al llamarse.
  useT();

  // Git se refresca por eventos, sin watchers ni timers: al activar la pestaña o cambiar su
  // carpeta, y al volver el foco a la ventana. El fin de turno y el cambio de rama los lanza el store.
  const refreshGit = useWorkbenchStore((s) => s.refreshGit);
  const refreshPr = useWorkbenchStore((s) => s.refreshPr);
  const cwd = tab?.cwd;
  useEffect(() => {
    if (cwd === undefined) return;
    // El PR va detrás de git: `gh` solo corre si git ya puede (repo, confianza).
    const refresh = (): void => {
      void refreshGit(tabId).then(() => refreshPr(tabId)).catch((err: unknown) => console.warn('No se pudo leer el PR:', err));
    };
    refresh();
    const onFocus = refresh;
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [tabId, cwd, refreshGit, refreshPr]);

  // Sin pestaña no hay nada que contar, y una fila vacia solo roba alto al hilo.
  if (tab === undefined) return null;
  return (
    <div data-chat-info-bar="true" className="mt-[6px] flex flex-wrap items-center gap-x-[10px] gap-y-[4px] text-ui-md text-mg-ter">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-[6px] whitespace-nowrap">
        <TabSubline />
        <LocateConversationButton tabId={tabId} />
        <CreatorChip tabId={tabId} />
        <LightCopyChip tabId={tabId} />
        <AwaitingCreatorChip tabId={tabId} />
        <PrBar tabId={tabId} />
      </div>
      <div data-prompt-controls="true" className="ml-auto flex flex-wrap items-center justify-end gap-[8px]">
        {children}
      </div>
    </div>
  );
}

// Lleva a la fila de esta conversación en Conversaciones: la herramienta se abre, su proyecto se despliega y la fila queda a la
// vista y marcada.
function LocateConversationButton({ tabId }: { readonly tabId: string }): React.JSX.Element {
  const locate = useWorkbenchStore((s) => s.locateConversation);
  const t = useT();
  const label = t('chat.locate.action');
  return (
    <button type="button" onClick={() => locate(tabId)} data-locate-conversation data-tip={label} aria-label={label} className={CHIP_ACTION_CLASS}>
      <Icon name="panelConversations" size={12} />
    </button>
  );
}

// «Encargada por …» en la pestaña de una sesión delegada por el MCP. Con la creadora abierta lleva a su
// pestaña (activa su cuenta primero, como `onWidgetFocusTab`); sin ella, solo informa.
function CreatorChip({ tabId }: { readonly tabId: string }): React.JSX.Element | null {
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const creator = useWorkbenchStore(useShallow((s) => (tab === undefined ? null : creatorTabOf(s, tab))));
  const t = useT();
  if (tab?.createdBy === undefined) return null;
  if (creator === null) {
    const closed = t('chat.delegation.creatorClosed');
    return <span data-creator-chip aria-label={closed} data-tip={closed} className={`${CHIP_CLASS} cursor-help`}>{closed}</span>;
  }
  const label = t('chat.delegation.createdBy', { title: creator.title });
  const goToCreator = (): void => {
    const state = useWorkbenchStore.getState();
    const target = state.tabs.find((candidate) => candidate.id === creator.tabId);
    if (target === undefined) return;
    state.setActiveAccount(target.accountId);
    state.setActiveTab(creator.tabId);
    state.focusPrompt();
  };
  return (
    <button onClick={goToCreator} data-creator-chip data-tip={label} aria-label={label} className={CHIP_ACTION_CLASS}>
      <span className="truncate">{label}</span>
    </button>
  );
}

// «Copia ligera de …» en la pestaña de una copia ligera: abre la original (en su cuenta); si ya no está en el historial,
// solo informa.
function LightCopyChip({ tabId }: { readonly tabId: string }): React.JSX.Element | null {
  const origin = useWorkbenchStore((s) => lightCopyOriginOfTab(s, tabId));
  const original = useWorkbenchStore((s) => (origin === undefined ? undefined : s.allConversationHistory.find((entry) => entry.item.sessionId === origin.sessionId)));
  const t = useT();
  if (origin === undefined) return null;
  const label = t('chat.lightCopy.of', { title: displayTitle(origin.title, t) });
  if (original === undefined) {
    const tip = t('chat.lightCopy.originalMissing');
    return <span data-light-copy-chip aria-label={label} data-tip={tip} className={`${CHIP_CLASS} cursor-help`}><span className="truncate">{label}</span></span>;
  }
  const openOriginal = (): void => useWorkbenchStore.getState().openConversation(original.item, original.accountId, { explicitAccount: true });
  return (
    <button onClick={openOriginal} data-light-copy-chip data-tip={t('chat.lightCopy.openOriginal')} aria-label={label} className={CHIP_ACTION_CLASS}>
      <span className="truncate">{label}</span>
    </button>
  );
}

function lightCopyOriginOfTab(state: ReturnType<typeof useWorkbenchStore.getState>, tabId: string): LightCopyOrigin | undefined {
  const tab = state.tabs.find((candidate) => candidate.id === tabId);
  const conversationId = tab === undefined ? undefined : conversationIdOfTab(tab, state.sessionIdByChat[tabId]);
  if (conversationId === undefined) return undefined;
  return state.allConversationHistory.find((entry) => entry.item.sessionId === conversationId)?.item.lightCopyOf;
}

// La delegada preguntó a su creadora y espera. Solo informa: el usuario puede contestar aquí (mensaje normal).
function AwaitingCreatorChip({ tabId }: { readonly tabId: string }): React.JSX.Element | null {
  const tab = useWorkbenchStore((s) => s.tabs.find((t) => t.id === tabId));
  const creator = useWorkbenchStore(useShallow((s) => (tab === undefined ? null : creatorTabOf(s, tab))));
  const t = useT();
  if (tab?.awaitingCreator !== true) return null;
  const label = creator === null ? t('chat.delegation.awaitingCreatorClosed') : t('chat.delegation.awaitingCreator', { title: creator.title });
  const tip = t('chat.delegation.awaitingCreatorTip');
  return (
    <span data-awaiting-creator-chip aria-label={label} data-tip={tip} className={`${CHIP_CLASS} cursor-help`}>
      <span className="truncate">{label}</span>
    </span>
  );
}
