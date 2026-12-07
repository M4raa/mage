import type { MageApi } from '@shared/ipc';
import type { WorkbenchState } from './workbenchStore';
import { AGY_PROVIDER_ID, CODEX_PROVIDER_ID } from '@shared/providers';
import { describeError } from './describeError';
import { conversationIdOfTab } from './conversationId';
import { mergeAccountHistories, moveProjectKey, withNewProjectKeys, withoutLegacyFolderKeys, type AccountHistory } from './sidebarModel';
import type { ConversationSummary } from '@shared/conversations';
import { MAX_COLLAPSED_BRANCHES, type AppSettings } from '@shared/settings';

// Historial de conversaciones y proyectos de chat: cargar la lista de la cuenta activa y organizar las conversaciones
// en proyectos. Fuera de `workbenchStore.ts`, que las mezcla tal cual. Este módulo es el ÚNICO que escribe
// `conversationHistory`.

// Proveedores cuyo historial en disco sabe leer Mage (un lector por CLI: el de Claude y el rollout de Codex).
const HISTORY_PROVIDERS: readonly string[] = ['claude', CODEX_PROVIDER_ID, AGY_PROVIDER_ID];

const HISTORY_PROVIDERS_SET: ReadonlySet<string> = new Set(HISTORY_PROVIDERS);

// Añade o quita `id` de una lista de ids sin duplicar; devuelve la misma lista si no cambia nada.
export function withIdPresence(list: readonly string[], id: string, present: boolean): readonly string[] {
  if (list.includes(id) === present) return list;
  return present ? [...list, id] : list.filter((candidate) => candidate !== id);
}

// Los ajustes sin las marcas de una conversación borrada: ya no está fijada, archivada ni plegada. Pura, para que el
// borrado del store y su test compartan la misma regla.
export function settingsWithoutConversation(settings: AppSettings, conversationId: string): AppSettings {
  return {
    ...settings,
    pinnedConversations: withIdPresence(settings.pinnedConversations, conversationId, false),
    archivedConversations: withIdPresence(settings.archivedConversations, conversationId, false),
    collapsedBranches: withIdPresence(settings.collapsedBranches, conversationId, false),
  };
}

// Los ajustes con la conversación `fromId` renombrada a `toId` en su proyecto y en las fijadas, en el mismo sitio.
// Devuelve los mismos ajustes si no cambia nada.
export function settingsWithRenamedConversation(settings: AppSettings, ids: { readonly fromId: string; readonly toId: string }): AppSettings {
  const touched = settings.pinnedConversations.includes(ids.fromId) || settings.chatProjects.some((p) => p.sessionIds.includes(ids.fromId));
  if (ids.fromId === ids.toId || !touched) return settings;
  return {
    ...settings,
    chatProjects: settings.chatProjects.map((p) => (p.sessionIds.includes(ids.fromId) ? { ...p, sessionIds: withIdRenamed(p.sessionIds, ids) } : p)),
    pinnedConversations: withIdRenamed(settings.pinnedConversations, ids),
  };
}

function withIdRenamed(list: readonly string[], ids: { readonly fromId: string; readonly toId: string }): readonly string[] {
  return [...new Set(list.map((id) => (id === ids.fromId ? ids.toId : id)))];
}

export type HistoryActions = Pick<WorkbenchState, 'saveChatProject' | 'deleteChatProject' | 'assignChatProject' | 'loadConversationHistory' | 'togglePinnedConversation' | 'togglePinnedProject' | 'setConversationArchived' | 'ensureProjectOrder' | 'moveProject' | 'toggleProjectCollapsed' | 'toggleBranchCollapsed'>;

export interface HistoryDeps {
  readonly mage: MageApi;
  readonly get: () => WorkbenchState;
  readonly set: (fn: ((s: WorkbenchState) => Partial<WorkbenchState>) | Partial<WorkbenchState>) => void;
  readonly persistSettings: () => void;
  readonly persistTabs: () => void;
}

export function createHistoryActions(deps: HistoryDeps): HistoryActions {
  const { mage, get, set } = deps;
  return {
    saveChatProject: async (project) => {
      const clean = { ...project, name: project.name.trim(), instructions: project.instructions.trim(), cwd: project.cwd?.trim() || null };
      if (clean.name.length === 0) return;
      set((s) => ({ settings: { ...s.settings, chatProjects: [...s.settings.chatProjects.filter((p) => p.id !== clean.id), clean] } }));
      await mage.saveSettings(get().settings);
    },
    deleteChatProject: (projectId) => {
      set((s) => ({
        settings: {
          ...s.settings,
          chatProjects: s.settings.chatProjects.filter((p) => p.id !== projectId),
          pinnedProjects: withIdPresence(s.settings.pinnedProjects, projectId, false),
          projectOrder: s.settings.projectOrder.filter((key) => key !== `p:${projectId}`),
          collapsedProjects: s.settings.collapsedProjects.filter((key) => key !== `p:${projectId}`),
        },
        tabs: s.tabs.map((t) => t.projectId === projectId ? { ...t, projectId: undefined } : t),
      }));
      deps.persistSettings();
      deps.persistTabs();
    },
    assignChatProject: (sessionId, tabId, projectId) => {
      set((s) => ({
        settings: { ...s.settings, chatProjects: s.settings.chatProjects.map((p) => ({
          ...p, sessionIds: projectId === p.id && sessionId !== undefined
            ? [...new Set([...p.sessionIds, sessionId])]
            : p.sessionIds.filter((id) => id !== sessionId),
        })) },
        tabs: tabId === undefined ? s.tabs : s.tabs.map((t) => t.id === tabId ? { ...t, projectId: projectId ?? undefined } : t),
      }));
      deps.persistSettings();
      deps.persistTabs();
    },

    // Fija o desfija una conversación en el lateral. Si hay pestaña abierta de esa conversación, su `pinned` queda
    // igual al nuevo valor.
    togglePinnedConversation: (sessionId) => {
      const openTabPinned = get().tabs.some((t) => t.pinned === true && conversationIdOfTab(t, get().sessionIdByChat[t.id]) === sessionId);
      const pin = !(get().settings.pinnedConversations.includes(sessionId) || openTabPinned);
      set((s) => ({
        settings: { ...s.settings, pinnedConversations: withIdPresence(s.settings.pinnedConversations, sessionId, pin) },
        tabs: s.tabs.map((t) => (conversationIdOfTab(t, s.sessionIdByChat[t.id]) === sessionId ? { ...t, pinned: pin } : t)),
      }));
      deps.persistSettings();
      deps.persistTabs();
    },

    // Fija o desfija un proyecto: sale arriba de los proyectos (el orden manual se conserva dentro de los fijados).
    togglePinnedProject: (projectId) => {
      const pin = !get().settings.pinnedProjects.includes(projectId);
      set((s) => ({ settings: { ...s.settings, pinnedProjects: withIdPresence(s.settings.pinnedProjects, projectId, pin) } }));
      deps.persistSettings();
    },

    // Guarda arriba los proyectos que aún no tenían sitio en el orden manual. Sin nada que cambiar no hace nada
    // (ni `set` ni guardado): se llama desde un efecto y no debe entrar en bucle.
    ensureProjectOrder: (keys) => {
      const current = get().settings.projectOrder;
      const next = withNewProjectKeys(current, keys);
      if (next === current) return;
      set((s) => ({ settings: { ...s.settings, projectOrder: next } }));
      deps.persistSettings();
    },

    // El usuario movió un proyecto: va justo antes de `beforeKey` (null = al final).
    moveProject: (key, beforeKey) => {
      const current = get().settings.projectOrder;
      const next = moveProjectKey(current, key, beforeKey);
      if (next === current) return;
      set((s) => ({ settings: { ...s.settings, projectOrder: next } }));
      deps.persistSettings();
    },

    // Pliega o despliega la tarjeta de un proyecto; lo plegado se guarda y sobrevive al reinicio.
    toggleProjectCollapsed: (key) => {
      const current = get().settings.collapsedProjects;
      const next = withIdPresence(withoutLegacyFolderKeys(current), key, !current.includes(key));
      set((s) => ({ settings: { ...s.settings, collapsedProjects: next } }));
      deps.persistSettings();
    },

    // Pliega o despliega las subsesiones de una creadora; lo plegado se guarda con un tope: al pasarlo se descartan las
    // plegadas hace más tiempo (la lista guarda el orden de plegado).
    toggleBranchCollapsed: (conversationId) => {
      const current = get().settings.collapsedBranches;
      const added = withIdPresence(current, conversationId, !current.includes(conversationId));
      const next = added.length > MAX_COLLAPSED_BRANCHES ? added.slice(added.length - MAX_COLLAPSED_BRANCHES) : added;
      set((s) => ({ settings: { ...s.settings, collapsedBranches: next } }));
      deps.persistSettings();
    },

    // Archiva o desarchiva una conversación (sale del lateral salvo con el chip «Archivadas»).
    setConversationArchived: (sessionId, archived) => {
      set((s) => ({ settings: { ...s.settings, archivedConversations: withIdPresence(s.settings.archivedConversations, sessionId, archived) } }));
      deps.persistSettings();
    },

    // Carga el historial en disco de TODAS las cuentas con historial (la activa primero). `conversationHistory` sigue
    // siendo el de la cuenta activa; `allConversationHistory` es la fusión para el lateral. Tolerante: una cuenta que
    // falla se avisa y no impide las demás.
    loadConversationHistory: async () => {
      const activeId = get().activeAccountId;
      const accounts = get().accounts.filter((account) => HISTORY_PROVIDERS_SET.has(account.providerId));
      const ordered = [...accounts.filter((a) => a.id === activeId), ...accounts.filter((a) => a.id !== activeId)];
      const results = await Promise.allSettled(ordered.map(async (account) => mage.listConversations(account.id)));
      if (get().activeAccountId !== activeId) return; // cambio de cuenta mientras cargaba: descartar
      const lists: AccountHistory[] = [];
      results.forEach((result, index) => {
        const accountId = ordered[index]?.id ?? '';
        if (result.status === 'rejected') {
          console.warn('No se pudo cargar el historial de conversaciones:', describeError(result.reason));
          return;
        }
        lists.push({ accountId, items: result.value });
      });
      const active = lists.find((list) => list.accountId === activeId);
      const activeHasHistory = ordered.some((account) => account.id === activeId);
      const activeItems: readonly ConversationSummary[] | undefined = active?.items ?? (activeHasHistory ? undefined : []);
      set({
        allConversationHistory: mergeAccountHistories(lists),
        ...(activeItems === undefined ? {} : { conversationHistory: activeItems }),
      });
    },
  };
}
