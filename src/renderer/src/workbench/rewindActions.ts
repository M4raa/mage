import type { RewindAction, RewindPointRef, RewindUnavailableReason } from '@shared/ipc';
import type { Translate } from '@shared/i18n/translator';
import { isPlaceholderTitle } from '@shared/conversationTitle';
import { AGY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID } from '@shared/providers';
import { classifySystemWrapper } from '@shared/systemWrappers';
import { isSlashCommandText } from './conversationTitle';
import type { Block } from './types';

// Lógica pura de las acciones de la burbuja del usuario (Rebobinar, Reintentar, Divergir). Vive aparte
// del componente y del store para poder probarla sin React ni IPC.

// Referencia al mensaje que el usuario pulsó: su posición entre los bloques `user` (empezando en 0), su texto
// y su id ante el CLI. null si el bloque no existe o no es de usuario.
export function rewindPointOf(blocks: readonly Block[], blockId: string): RewindPointRef | null {
  let userIndex = 0;
  for (const block of blocks) {
    if (block.kind !== 'user') continue;
    if (block.id === blockId) return { userIndex, text: block.text, nativeId: block.nativeId };
    userIndex += 1;
  }
  return null;
}

export interface RewindOfferInput {
  readonly provider: string;
  readonly hasLiveSession: boolean;
  readonly readOnly: boolean;
  readonly isWrapper: boolean; // chip de comando o tarea programada: no son mensajes que se rebobinen
  readonly nativeIdKnown: boolean;
  readonly isLastUserMessage: boolean;
}

// Referencias estables: el selector del store las devuelve y un array nuevo en cada lectura re-renderizaria sin parar.
const ALL_ACTIONS: readonly RewindAction[] = ['retry', 'diverge', 'rewind'];
const DIVERGE_ONLY: readonly RewindAction[] = ['diverge'];
const NO_ACTIONS: readonly RewindAction[] = [];

// Las acciones que ofrece la burbuja, en el orden en que se pintan. Con sesión viva, escribible y sin envoltorio:
// Claude y Codex, las tres (en Claude el punto se identifica por el uuid, así que sin él no hay punto; en Codex bastan el
// índice y el texto). agy solo Divergir —su `session/fork` es de la conversación entera—, y solo en el último mensaje.
export function offeredRewindActions(input: RewindOfferInput): readonly RewindAction[] {
  if (!input.hasLiveSession || input.readOnly || input.isWrapper) return NO_ACTIONS;
  if (input.provider === AGY_PROVIDER_ID) return input.isLastUserMessage ? DIVERGE_ONLY : NO_ACTIONS;
  if (input.provider === CODEX_PROVIDER_ID) return ALL_ACTIONS;
  return input.provider === CLAUDE_PROVIDER_ID && input.nativeIdKnown ? ALL_ACTIONS : NO_ACTIONS;
}

// Un mensaje que el usuario escribió: ni un envoltorio del sistema (resultado de una subsesión, tarea programada,
// comando…) ni un comando con barra, que se pintan como tarjeta o chip sin los botones de la burbuja.
function isTypedMessage(block: Extract<Block, { kind: 'user' }>): boolean {
  if (classifySystemWrapper(block.text).kind !== 'plain') return false;
  return block.attachments.length > 0 || !isSlashCommandText(block.text);
}

// El id del último mensaje del usuario, o null si no hay ninguno.
export function lastUserMessageId(blocks: readonly Block[]): string | null {
  for (let index = blocks.length - 1; index >= 0; index -= 1) {
    const block = blocks[index];
    if (block?.kind === 'user' && isTypedMessage(block)) return block.id;
  }
  return null;
}

// Texto de por qué no se puede aplicar la acción (claves `errors.rewind.*`).
export function unavailableText(t: Translate, reason: RewindUnavailableReason, providerName: string): string {
  switch (reason) {
    case 'unsupported': return t('errors.rewind.unsupported', { provider: providerName });
    case 'background': return t('errors.rewind.background');
    case 'legacy': return t('errors.rewind.legacy');
    case 'notFound': return t('errors.rewind.notFound');
    case 'midTurn': return t('errors.rewind.midTurn');
    case 'busy': return t('errors.rewind.busy');
  }
}

// Título de la pestaña que abre «Divergir»: «Rama de <título>», o la versión sin título.
export function divergeTitle(title: string, t: Translate): string {
  if (isPlaceholderTitle(title)) return t('chat.diverge.tabTitleUntitled');
  return t('chat.diverge.tabTitle', { title });
}
