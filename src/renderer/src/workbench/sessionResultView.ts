import { classifySystemWrapper } from '@shared/systemWrappers';
import { backgroundOfConversation, type BackgroundSession, type BackgroundState } from './backgroundWork';
import { findSubsession } from './delegationView';
import type { AccountConversation } from './sidebarModel';
import type { ChatStatus, Tab } from './types';

// Modelo de vista de la ficha «Respuesta de ‹título›»: la respuesta de una subsesión que Mage entrega a su creadora
// como mensaje. PURO: decide qué enseñar a partir del estado, sin store ni DOM.

export type SubsessionStatus = 'working' | 'needs_action' | 'done' | 'error' | 'closed';

export interface SubsessionInfo {
  // Proveedor de la subsesión para su icono; null si no se encuentra en ningún sitio.
  readonly providerId: string | null;
  readonly status: SubsessionStatus;
}

export interface SubsessionLookup {
  readonly tabs: readonly Tab[];
  readonly sessionIdByChat: Readonly<Record<string, string>>;
  readonly statusByChat: Readonly<Record<string, ChatStatus>>;
  readonly history: readonly AccountConversation[];
  readonly backgroundSessions: Readonly<Record<string, BackgroundSession>>;
  // Proveedor de cada cuenta por su id: el de una subsesión en segundo plano sale de su cuenta.
  readonly accountProviders: Readonly<Record<string, string>>;
}

const CHAT_STATUS: Readonly<Record<ChatStatus, SubsessionStatus>> = {
  streaming: 'working',
  needs_permission: 'needs_action',
  idle: 'done',
  error: 'error',
};
const BACKGROUND_STATUS: Readonly<Record<BackgroundState, SubsessionStatus>> = { working: 'working', needs_action: 'needs_action', done: 'done' };

// Etiqueta de cada estado: la ficha de la respuesta y la pestaña de encima del input dicen lo mismo.
export const SUBSESSION_STATUS_LABEL = {
  working: 'chat.sessionResult.status.working',
  needs_action: 'chat.sessionResult.status.needsAction',
  done: 'chat.sessionResult.status.done',
  error: 'chat.sessionResult.status.error',
  closed: 'chat.sessionResult.status.closed',
} as const satisfies Readonly<Record<SubsessionStatus, string>>;

// Estado de una subsesión VIVA de la que ya se sabe dónde está: su pestaña o su entrada de segundo plano (`sessionId`).
// Una que espera la respuesta de su creadora cuenta como «esperando». Sin ninguna de las dos, cerrada.
export function liveSubsessionStatus(
  ref: { readonly sessionId: string; readonly tabId: string | null },
  lookup: Pick<SubsessionLookup, 'statusByChat' | 'backgroundSessions'>,
): SubsessionStatus {
  if (ref.tabId !== null) return CHAT_STATUS[lookup.statusByChat[ref.tabId] ?? 'idle'];
  const background = lookup.backgroundSessions[ref.sessionId];
  if (background === undefined) return 'closed';
  if (background.awaitingCreator === true) return 'needs_action';
  return BACKGROUND_STATUS[background.state];
}
// El historial de Claude no lleva proveedor (ausente = Claude).
const DEFAULT_HISTORY_PROVIDER = 'claude';

// Dónde vive la subsesión decide qué se sabe de ella: su pestaña (estado en directo), su sesión viva sin pestaña, el
// historial (cerrada) o ningún sitio.
export function subsessionInfo(conversationId: string, lookup: SubsessionLookup): SubsessionInfo {
  const background = backgroundOfConversation(lookup.backgroundSessions, conversationId);
  if (background !== undefined) {
    return { providerId: lookup.accountProviders[background.accountId] ?? null, status: BACKGROUND_STATUS[background.state] };
  }
  const target = findSubsession(conversationId, lookup);
  if (target.kind === 'tab') {
    const tab = lookup.tabs.find((candidate) => candidate.id === target.tabId);
    return { providerId: tab?.provider ?? null, status: CHAT_STATUS[lookup.statusByChat[target.tabId] ?? 'idle'] };
  }
  if (target.kind === 'history') return { providerId: target.entry.item.providerId ?? DEFAULT_HISTORY_PROVIDER, status: 'closed' };
  return { providerId: null, status: 'closed' };
}

export interface SessionResultSummary {
  readonly name: string;
  readonly conversationId: string;
  readonly firstLine: string;
}

// Lo que enseña la cola de mensajes pendientes de una respuesta de subsesión: título y primera línea con texto.
// null si el texto no es una respuesta de subsesión.
export function sessionResultSummary(text: string): SessionResultSummary | null {
  const wrapper = classifySystemWrapper(text);
  if (wrapper.kind !== 'mage-session-result') return null;
  const firstLine = wrapper.body.split('\n').find((line) => line.trim().length > 0)?.trim() ?? '';
  return { name: wrapper.name, conversationId: wrapper.conversationId, firstLine };
}
