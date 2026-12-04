import { isSlashCommandText } from './conversationTitle';
import type { Account, ChatStatus } from './types';
import { canBeSelected } from './components/settings/accountsSectionModel';

// Qué hacer al pulsar otra cuenta en la cabecera con una conversación abierta.
//   - 'switch': solo cambiar de cuenta (no hay conversación que llevarse, o no se puede).
//   - 'switch-and-new-chat': la conversación tiene un turno EN MARCHA («activo» = eso). Sigue trabajando en su
//     cuenta, y en la destino se abre un chat nuevo.
//   - 'ask': conversación parada con algo que migrar: se pregunta si llevársela (sin «recordar»).
//   - 'reassign': chat SIN conversación (sin `resumeSessionId` ni bloques de conversación): la pestaña se pasa a la
//     cuenta destino sin preguntar. Si tenía sesión viva sin turnos, se para antes: de lo contrario la barra cambiaría
//     de cuenta y la pestaña seguiría en la vieja (riesgo de facturación).
export type AccountSwitchPlan = 'switch' | 'switch-and-new-chat' | 'ask' | 'reassign';

export interface AccountSwitchContext {
  // La pestaña que se esta mirando; undefined si no hay ninguna.
  readonly activeTab: { readonly accountId: string; readonly resumeSessionId?: string; readonly accountPinned?: boolean } | undefined;
  readonly status: ChatStatus | undefined;
  readonly liveSessionId: string | undefined;
  readonly destAccountId: string;
  // Una cuenta sin sesion no puede ni abrir un chat ni reanudar uno: solo se cambia (y avisa su panel).
  readonly destLoggedIn: boolean;
  // La pestaña ya tiene conversación en pantalla (ver hasConversationBlocks): ya no es un chat nuevo.
  readonly hasBlocks: boolean;
  // La pestaña es de una conversación creada fuera (`accountPinned`) cuya cuenta dueña ya no existe (ver pinnedAccountMissing).
  readonly ownerMissing: boolean;
}

export function planAccountSwitch(ctx: AccountSwitchContext): AccountSwitchPlan {
  const tab = ctx.activeTab;
  if (tab === undefined || tab.accountId === ctx.destAccountId || !ctx.destLoggedIn) return 'switch';
  // Una conversación creada fuera (subsesión del MCP o terminal) se migra como cualquier otra cuando el usuario la pide;
  // sin su cuenta dueña es de solo lectura y no se lleva a ningún sitio.
  if (ctx.ownerMissing) return 'switch';
  if (ctx.status === 'streaming' || ctx.status === 'needs_permission') return 'switch-and-new-chat';
  // Sin conversación no hay nada que llevarse: la pestaña sigue a la cuenta pulsada (con sesión viva o sin ella). Salvo
  // una creada fuera, que se queda con su sesión: reasignarla cerraría la que su creadora (el MCP) está por usar.
  const hasConversation = tab.resumeSessionId !== undefined || ctx.hasBlocks;
  if (!hasConversation && tab.accountPinned === true) return 'switch';
  if (!hasConversation) return 'reassign';
  const migratable = ctx.liveSessionId !== undefined || tab.resumeSessionId !== undefined;
  if (migratable) return 'ask';
  return 'switch';
}

// Modelo de un chat nuevo que cambia de cuenta: se conserva si la cuenta destino lo ofrece (o si aún no se conoce su
// catálogo, porque el selector conserva siempre el modelo actual) y si no se re-resuelve para ella.
export function modelForReassignedTab(
  currentModel: string,
  destCatalogIds: readonly string[] | undefined,
  resolveForDest: () => string,
): string {
  if (destCatalogIds === undefined || destCatalogIds.includes(currentModel)) return currentModel;
  return resolveForDest();
}

// Bloques que hacen de una pestaña una conversación. Los avisos (`system`, `error`, `command-output`) no: una
// pestaña nueva puede traer el aviso de la carpeta o del espacio de trabajo y sigue siendo un chat nuevo, ni el eco de
// un comando `/`.
const CONVERSATION_BLOCK_KINDS: ReadonlySet<string> = new Set(['user', 'agent', 'tool', 'subagent', 'thinking', 'question', 'permission']);

interface BlockLike {
  readonly kind: string;
  readonly text?: string;
  readonly attachments?: readonly unknown[];
}

// El eco de un comando `/` (sin adjuntos) no es conversación: su salida tampoco lo es (`command-output`).
function isConversationBlock(block: BlockLike): boolean {
  if (!CONVERSATION_BLOCK_KINDS.has(block.kind)) return false;
  if (block.kind !== 'user') return true;
  return (block.attachments?.length ?? 0) > 0 || !isSlashCommandText(block.text ?? '');
}

export function hasConversationBlocks(blocks: readonly BlockLike[]): boolean {
  return blocks.some(isConversationBlock);
}

// Las cuentas del menú del avatar: la que está en uso primero y, detrás, las que se pueden elegir para lo nuevo (las de clave de
// API no) sin las ocultas. Si la activa no está en la lista (aún sin cuentas descubiertas), el menú no tiene a quién enseñar.
export function quickMenuEntries<T extends Pick<Account, 'id' | 'apiBilled'>>(accounts: readonly T[], activeAccountId: string, hiddenIds: readonly string[]): readonly T[] {
  const hidden = new Set(hiddenIds);
  const active = accounts.find((account) => account.id === activeAccountId);
  const others = accounts.filter((account) => account.id !== activeAccountId && !hidden.has(account.id) && canBeSelected(account));
  return active === undefined ? others : [active, ...others];
}
