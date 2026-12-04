import type { AccountProviderId } from '@shared/accounts';
import type { ProviderSegment } from '@shared/conversationIndex';
import type { MigrateConversationParams, MigrateConversationResult } from '@shared/conversations';
import type { NeutralConversation } from '@shared/neutralConversation';
import { localized, localizedWithParts, UserFacingError, wrapError, type LocalizedText } from '@shared/i18n/localizedText';

// Migrar una conversación a otra cuenta/proveedor SIN que deje de ser la misma: se lee en el formato del origen, se
// escribe en el nativo del destino (el CLI de destino la reanuda como suya, medido), se COMPRUEBA leyendo lo escrito
// y solo entonces se retira la de origen (decisión del usuario: la conversación se mueve). Si algo falla antes de ese
// último paso, el origen sigue intacto y lo escrito en el destino se deshace.

export interface ConversationRef {
  readonly accountDir: string;
  readonly sessionId: string;
  readonly cwd: string;
}

export interface ConversationSource {
  read(ref: ConversationRef): Promise<NeutralConversation>;
  remove(ref: ConversationRef): Promise<void>;
}

export interface ConversationSink {
  write(conversation: NeutralConversation, dest: { readonly accountDir: string }): { readonly sessionId: string; readonly configDir: string };
  // Deshace lo escrito por `write` (verificación fallida).
  discard(ref: ConversationRef): Promise<void>;
  // Copia sin pérdida entre cuentas del MISMO proveedor, si el CLI lo permite (Codex: el rollout, medido). null: esa
  // conversación no se puede copiar sin pérdida (Codex con revert: el rollout guarda el turno descartado) y se migra
  // leyendo y escribiendo, como entre proveedores.
  copyFrom?(source: ConversationRef, dest: { readonly accountDir: string }): { readonly sessionId: string; readonly configDir: string } | null;
}

export interface MigrationEndpoints {
  readonly source: ConversationSource;
  readonly sink: ConversationSink;
}

// El resultado del IPC más el tramo del proveedor anterior: hasta el último mensaje tal como lo lee el destino (lo que
// pintará la pestaña). null si no cambia de proveedor o lo escrito no trae horas.
export interface MigrationOutcome extends MigrateConversationResult {
  readonly sourceSegment: ProviderSegment | null;
}

export class ConversationMigrationService {
  constructor(private readonly endpoints: Readonly<Record<AccountProviderId, MigrationEndpoints>>) {}

  async migrate(params: MigrateConversationParams): Promise<MigrationOutcome> {
    this.assertMigratable(params);
    const origin = this.endpoints[params.sourceProvider];
    const target = this.endpoints[params.destProvider];
    const ref: ConversationRef = { accountDir: params.sourceAccountDir, sessionId: params.sessionId, cwd: params.cwd };
    const conversation = await origin.source.read(ref);
    if (conversation.items.length === 0) throw new UserFacingError(localized('errors.conversations.migrationEmpty', { sessionId: params.sessionId }));
    const dest = { accountDir: params.destAccountDir };
    const copied = params.sourceProvider === params.destProvider ? target.sink.copyFrom?.(ref, dest) : undefined;
    const titled = params.title === undefined ? conversation : { ...conversation, title: params.title };
    const written = copied ?? target.sink.write({ ...titled, cwd: conversation.cwd || params.cwd }, dest);
    const writtenRef: ConversationRef = { accountDir: written.configDir, sessionId: written.sessionId, cwd: conversation.cwd || params.cwd };
    const verified = await this.verifyOrDiscard(target, writtenRef, conversation.items.length);
    await origin.source.remove(ref);
    const untilMs = lastItemAtMs(verified);
    const sourceSegment = params.sourceProvider === params.destProvider || untilMs === null ? null : { provider: params.sourceProvider, untilMs };
    return { sessionId: written.sessionId, configDir: written.configDir, provider: params.destProvider, sourceSegment };
  }

  private assertMigratable(params: MigrateConversationParams): void {
    if (params.sourceAccountDir === params.destAccountDir) throw new Error(`La cuenta de origen y la de destino son la misma: ${params.sourceAccountDir}`);
    if (params.sourceProvider === 'claude' && params.destProvider === 'claude') {
      throw new Error('Entre cuentas de Claude la conversacion se mueve, no se traduce');
    }
    if (!(params.sourceProvider in this.endpoints) || !(params.destProvider in this.endpoints)) {
      throw new Error(`Proveedor sin migracion: ${params.sourceProvider} -> ${params.destProvider}`);
    }
  }

  // Lo escrito se vuelve a leer con el lector del destino: si trae menos mensajes que el origen, se deshace.
  private async verifyOrDiscard(target: MigrationEndpoints, written: ConversationRef, expectedItems: number): Promise<NeutralConversation> {
    let read: NeutralConversation | null = null;
    let failure: unknown = null;
    try {
      read = await target.source.read(written);
    } catch (err) {
      failure = err;
    }
    const found = read?.items.length ?? 0;
    if (read !== null && found >= expectedItems) return read;
    await target.sink.discard(written);
    throw new UserFacingError(verifyFailure(failure, found, expectedItems));
  }
}

function lastItemAtMs(conversation: NeutralConversation): number | null {
  let last: number | null = null;
  for (const item of conversation.items) {
    if (item.atMs !== null && (last === null || item.atMs > last)) last = item.atMs;
  }
  return last;
}

// El motivo es el error del lector (de Mage o ajeno) o, si no falló pero faltan mensajes, la cuenta de los que se leyeron.
function verifyFailure(failure: unknown, found: number, expected: number): LocalizedText {
  if (failure instanceof Error) return wrapError('errors.conversations.migrationVerifyFailed', {}, failure);
  const detail = localized('errors.conversations.migrationVerifyShort', { found: String(found), expected: String(expected) });
  return localizedWithParts('errors.conversations.migrationVerifyFailed', {}, { detail });
}
