import { sanitizeAlwaysAllow } from './permissionRules';
import type { PersistedTab, PersistedWorkspace, SplitLayout } from '@shared/state';
import { WORKSPACE_STATE_VERSION } from '@shared/state';
import { isPermissionMode } from '@shared/ipc';
import { RETIRED_PROVIDER_IDS } from '@shared/providers';
import { isPlaceholderTitle } from '@shared/conversationTitle';
import type { Tab } from './types';
import { conversationIdOfTab } from './conversationId';
import { activateTab, findLeafPath, fromLegacySplit, singleLeaf, pruneSplitLayout } from './splitLayout';

// Mapeo PURO entre el estado del workbench y el espacio de trabajo persistido. Sin IPC ni store: el store llama a
// estas funciones y delega la E/S en window.mage.{load,save}Workspace.

// Construye el snapshot a persistir. El sessionId de cada pestaña es el id de su CONVERSACIÓN (`conversationIdOfTab`):
// en Claude y el runtime propio, el de su sesión viva o el `resumeSessionId` heredado de un arranque anterior; en
// Codex y agy, el del hilo, nunca el UUID de la sesión de Mage.
export function toPersistedWorkspace(
  tabs: readonly Tab[],
  activeTabId: string,
  sessionIdByChat: Readonly<Record<string, string>>,
  splitLayout: SplitLayout = singleLeaf(activeTabId),
): PersistedWorkspace {
  const persistedTabs = tabs.map((tab): PersistedTab => {
    const sessionId = conversationIdOfTab(tab, sessionIdByChat[tab.id]);
    return {
      id: tab.id,
      accountId: tab.accountId,
      accountAlias: tab.accountAlias,
      ...(tab.worktreeOff === undefined ? {} : { worktreeOff: tab.worktreeOff }),
      cwd: tab.cwd,
      model: tab.model,
      provider: tab.provider,
      title: tab.title,
      ...(tab.projectId === undefined ? {} : { projectId: tab.projectId }),
      ...(tab.resolvedConfigDir === undefined ? {} : { resolvedConfigDir: tab.resolvedConfigDir }),
      ...(sessionId === undefined ? {} : { sessionId }),
      ...(tab.effort === undefined ? {} : { effort: tab.effort }),
      ...(tab.ultracode === true ? { ultracode: true } : {}),
      ...(tab.maxBudgetUsdCents === undefined ? {} : { maxBudgetUsdCents: tab.maxBudgetUsdCents }),
      ...(isPermissionMode(tab.permissionMode) ? { permissionMode: tab.permissionMode } : {}),
      // Vacia NO se guarda: en el workspace, "sin reglas" y "sin campo" son lo mismo (el estado
      // duradero de las reglas vive en el indice de conversaciones, que si distingue los dos casos).
      ...(tab.alwaysAllowTools === undefined || tab.alwaysAllowTools.length === 0 ? {} : { alwaysAllowTools: tab.alwaysAllowTools }),
      ...(tab.createdAtMs === undefined ? {} : { createdAtMs: tab.createdAtMs }),
      ...(tab.lastMessageAtMs === undefined ? {} : { lastMessageAtMs: tab.lastMessageAtMs }),
      ...(tab.pinned === undefined ? {} : { pinned: tab.pinned }),
      ...(tab.colorIndex === undefined ? {} : { colorIndex: tab.colorIndex }),
      ...(tab.pendingCliTitle === undefined ? {} : { pendingCliTitle: tab.pendingCliTitle }),
      ...(tab.answeredBy === undefined ? {} : { answeredBy: [...tab.answeredBy] }),
      ...prFields(tab),
    };
  });
  return {
    version: WORKSPACE_STATE_VERSION,
    activeTabId,
    tabs: persistedTabs,
    // Un panel único no significa nada distinto de «sin campo»: no se guarda para no meter ruido en el fichero.
    ...(splitLayout.kind === 'leaf' && splitLayout.tabIds.length === 1 && splitLayout.tabIds[0] === activeTabId
      ? {}
      : { splitLayout }),
  };
}

export interface RestoredTabs {
  readonly tabs: readonly Tab[];
  readonly activeTabId: string;
  // Árbol de división restaurado, ya podado contra las pestañas supervivientes.
  readonly splitLayout: SplitLayout;
}

// Reconstruye las pestañas desde el espacio de trabajo persistido, descartando las de cuentas que ya no existen
// (cuenta borrada entre arranques) para no dejar pestañas huérfanas. El sessionId persistido pasa a `resumeSessionId`
// (la sesión NO se arranca aquí). La pestaña activa se conserva si sigue presente; si no, la primera; si no hay
// ninguna, "".
const RETIRED_PROVIDER_FALLBACK_MODEL = 'sonnet';

export function restoreTabs(
  persisted: PersistedWorkspace,
  existingAccountIds: ReadonlySet<string>,
): RestoredTabs {
  const tabs = persisted.tabs
    .filter((t) => existingAccountIds.has(t.accountId))
    .map((t): Tab => ({
      id: t.id,
      accountId: t.accountId,
      accountAlias: t.accountAlias,
      ...(t.worktreeOff === undefined ? {} : { worktreeOff: t.worktreeOff }),
      cwd: t.cwd,
      // Un proveedor retirado (`openai`/`gemini`, que iban por el gateway) reabre con Claude y su modelo por defecto.
      // Su transcripción la escribió el CLI de Claude, así que se reanuda igual.
      model: RETIRED_PROVIDER_IDS.includes(t.provider) ? RETIRED_PROVIDER_FALLBACK_MODEL : t.model,
      provider: RETIRED_PROVIDER_IDS.includes(t.provider) ? 'claude' : t.provider,
      title: isPlaceholderTitle(t.title) ? '' : t.title,
      ...(t.projectId === undefined ? {} : { projectId: t.projectId }),
      ...(t.resolvedConfigDir === undefined ? {} : { resolvedConfigDir: t.resolvedConfigDir }),
      ...(t.sessionId === undefined ? {} : { resumeSessionId: t.sessionId }),
      ...(t.effort === undefined ? {} : { effort: t.effort }),
      ...(t.ultracode === true ? { ultracode: true } : {}),
      ...(t.maxBudgetUsdCents === undefined ? {} : { maxBudgetUsdCents: t.maxBudgetUsdCents }),
      ...(t.permissionMode === undefined ? {} : { permissionMode: t.permissionMode }),
      // Saneado al ENTRAR: el fichero pudo escribirlo otra version de Mage o una mano humana.
      ...(t.alwaysAllowTools === undefined ? {} : { alwaysAllowTools: sanitizeAlwaysAllow(t.alwaysAllowTools) }),
      ...(t.createdAtMs === undefined ? {} : { createdAtMs: t.createdAtMs }),
      ...(t.lastMessageAtMs === undefined ? {} : { lastMessageAtMs: t.lastMessageAtMs }),
      ...(t.pinned === undefined ? {} : { pinned: t.pinned }),
      ...(t.colorIndex === undefined ? {} : { colorIndex: t.colorIndex }),
      ...(t.pendingCliTitle === undefined ? {} : { pendingCliTitle: t.pendingCliTitle }),
      ...(t.answeredBy === undefined ? {} : { answeredBy: t.answeredBy }),
      ...prFields(t),
    }));

  const activeTabId = tabs.some((t) => t.id === persisted.activeTabId)
    ? persisted.activeTabId
    : (tabs[0]?.id ?? '');
  const survivingIds = new Set(tabs.map((t) => t.id));
  // `splitLayout` manda si está presente; si no, se migra la forma vieja (`splitTabId`/`splitDirection`, como mucho
  // un segundo panel) a un árbol de un solo nivel. Podado contra las pestañas supervivientes por si una cuenta
  // borrada se llevó alguna hoja por delante.
  const rawLayout: SplitLayout =
    persisted.splitLayout ?? fromLegacySplit(activeTabId, persisted.splitTabId ?? null, persisted.splitDirection === 'col' ? 'col' : 'row');
  const pruned = activeTabId.length === 0 ? null : pruneSplitLayout(rawLayout, survivingIds);
  // La activa se ENSEÑA en su hoja: si la guardada se perdió con su cuenta, la poda elige para esa hoja otra pestaña
  // que no tiene por qué ser `activeTabId`, y la barra marcaría una mientras el store manda en otra.
  const splitLayout = pruned === null || findLeafPath(pruned, activeTabId) === null ? singleLeaf(activeTabId) : activateTab(pruned, activeTabId);
  return { tabs, activeTabId, splitLayout };
}

// Los tres campos del PR vinculado viajan igual en las dos direcciones; ausentes no se escriben.
function prFields(tab: Pick<Tab, 'prNumber' | 'prDismissed' | 'prAutoFix'>): Pick<Tab, 'prNumber' | 'prDismissed' | 'prAutoFix'> {
  return {
    ...(tab.prNumber === undefined ? {} : { prNumber: tab.prNumber }),
    ...(tab.prDismissed === undefined ? {} : { prDismissed: tab.prDismissed }),
    ...(tab.prAutoFix === undefined ? {} : { prAutoFix: tab.prAutoFix }),
  };
}
