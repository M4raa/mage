import { IpcChannel } from '@shared/ipc';
import type { SaveConversationPrefsParams, TransferHostOwnerParams } from '@shared/ipc';
import type { ConversationPrefs } from '@shared/conversationIndex';
import type { ConversationIndexStore } from '../state/conversationIndexStore';
import type { IpcRegister } from './sessionIpc';
import type { SessionCoordinator } from './sessionCoordinator';

// Preferencias por conversacion (modelo, esfuerzo, modo, reglas) por IPC. El renderer las pide con el id
// que tenga a mano: el de la sesion viva (en Codex y agy, el de Mage, que no es el nativo) o el nativo de
// la conversacion que reabre. Las dos llevan a la MISMA entrada: la sesion viva se traduce a su
// ConversationId, y el indice encuentra la conversacion por su id nativo (F2.1).
export interface ConversationPrefsIpcDeps {
  readonly handle: IpcRegister;
  readonly index: () => Pick<ConversationIndexStore, 'loadPrefs' | 'savePrefs' | 'transferHostOwner'>;
  readonly coordinator: Pick<SessionCoordinator, 'conversationIdOf'>;
  // Cuentas que conoce main (su config dir): la destino de un cambio de dueña tiene que ser una de ellas.
  readonly accountExists: (accountId: string) => boolean;
  // Deja de vigilar la sesión del host que creó la conversación (`HostOwnership.releaseConversation`).
  readonly releaseHostWatch: (conversationId: string) => void;
}

export function registerConversationPrefsIpc(deps: ConversationPrefsIpcDeps): void {
  const keyOf = (id: string): string => deps.coordinator.conversationIdOf(id) ?? id;
  deps.handle(IpcChannel.ConversationPrefsLoad, (_e, id): ConversationPrefs | null => deps.index().loadPrefs(keyOf(id as string)));
  deps.handle(IpcChannel.ConversationPrefsSave, (_e, arg) => {
    const params = arg as SaveConversationPrefsParams;
    deps.index().savePrefs(keyOf(params.sessionId), params.prefs);
  });
  deps.handle(IpcChannel.ConversationTransferHostOwner, (_e, arg) => {
    const params = parseTransferHostOwner(arg, deps.accountExists);
    const key = deps.index().transferHostOwner(keyOf(params.sessionId), params.destAccountId);
    if (key !== null) deps.releaseHostWatch(key);
  });
}

// Frontera: viene del renderer. Una cuenta que main no conoce no puede quedar como dueña (facturación).
function parseTransferHostOwner(arg: unknown, accountExists: (accountId: string) => boolean): TransferHostOwnerParams {
  const params = arg as Partial<Record<keyof TransferHostOwnerParams, unknown>> | null;
  const sessionId = params?.sessionId;
  const destAccountId = params?.destAccountId;
  if (typeof sessionId !== 'string' || sessionId.length === 0 || typeof destAccountId !== 'string' || destAccountId.length === 0) {
    throw new Error(`Parámetros inválidos al cambiar la dueña de la conversación (sessionId, destAccountId): ${JSON.stringify(arg)}`);
  }
  if (!accountExists(destAccountId)) throw new Error(`Cuenta destino desconocida al cambiar la dueña de la conversación: ${destAccountId}`);
  return { sessionId, destAccountId };
}
