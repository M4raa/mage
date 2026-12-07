import type { AccountProviderId } from '@shared/accounts';
import type { ProviderSegment } from '@shared/conversationIndex';
import type { LightCopyOrigin, MigrateConversationParams, MigrateConversationResult, MigrationEstimate } from '@shared/conversations';
import type { NeutralConversation } from '@shared/neutralConversation';
import { localized, localizedWithParts, UserFacingError, wrapError, type LocalizedText } from '@shared/i18n/localizedText';
import { buildLightCopy, estimateFullTokens, estimateLightTokens, LIGHT_COPY_ACK, type LightCopyDocuments } from './lightCopy';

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
  readonly lightCopyOf: LightCopyOrigin | null;
}

export interface LightCopyDeps {
  readonly transcriptPathFor: (sourceSessionId: string, atMs: number) => string;
  readonly writeText: (path: string, text: string) => void;
  readonly removeFile: (path: string) => void;
  readonly nowMs: () => number;
  readonly isInside: (dir: string, path: string) => boolean;
}

export class ConversationMigrationService {
  constructor(
    private readonly endpoints: Readonly<Record<AccountProviderId, MigrationEndpoints>>,
    private readonly light: LightCopyDeps,
  ) {}

  // Coste del primer turno con cada forma de migrar, para que el usuario elija. Lee la conversación y no escribe nada.
  async estimate(params: MigrateConversationParams): Promise<MigrationEstimate> {
    this.assertMigratable({ ...params, mode: 'light' });
    const conversation = await this.readSource(params);
    const { copy } = this.lightDocuments(conversation, params, this.light.nowMs());
    return { fullTokens: estimateFullTokens(conversation), lightTokens: estimateLightTokens(copy), turns: copy.turns };
  }

  async migrate(params: MigrateConversationParams): Promise<MigrationOutcome> {
    this.assertMigratable(params);
    if (params.mode === 'light') return this.copyLight(params);
    const origin = this.endpoints[params.sourceProvider];
    const target = this.endpoints[params.destProvider];
    const ref = sourceRef(params);
    const conversation = await this.readSource(params);
    const dest = { accountDir: params.destAccountDir };
    const copied = params.sourceProvider === params.destProvider ? target.sink.copyFrom?.(ref, dest) : undefined;
    const titled = params.title === undefined ? conversation : { ...conversation, title: params.title };
    const written = copied ?? target.sink.write({ ...titled, cwd: conversation.cwd || params.cwd }, dest);
    const writtenRef: ConversationRef = { accountDir: written.configDir, sessionId: written.sessionId, cwd: conversation.cwd || params.cwd };
    const verified = await this.verifyOrDiscard(target, writtenRef, conversation.items.length);
    await origin.source.remove(ref);
    const untilMs = lastItemAtMs(verified);
    const sourceSegment = params.sourceProvider === params.destProvider || untilMs === null ? null : { provider: params.sourceProvider, untilMs };
    return { sessionId: written.sessionId, configDir: written.configDir, provider: params.destProvider, sourceSegment, lightCopyOf: null };
  }

  // Copia ligera: la transcripción entera va a la carpeta de datos de Mage y el destino recibe una conversación NUEVA cuyo
  // primer mensaje es el resumen (queda en su historial: sobrevive a reanudarla). La original no se toca.
  private async copyLight(params: MigrateConversationParams): Promise<MigrationOutcome> {
    const conversation = await this.readSource(params);
    const cwd = conversation.cwd || params.cwd;
    const atMs = this.light.nowMs();
    const { copy, origin } = this.lightDocuments(conversation, params, atMs);
    this.light.writeText(origin.transcriptPath, copy.transcript);
    const target = this.endpoints[params.destProvider];
    const items: NeutralConversation['items'] = [{ kind: 'user', text: copy.summary, atMs }, { kind: 'assistant', text: LIGHT_COPY_ACK, atMs }];
    try {
      const written = target.sink.write({ cwd, title: origin.title, items }, { accountDir: params.destAccountDir });
      await this.verifyOrDiscard(target, { accountDir: written.configDir, sessionId: written.sessionId, cwd }, items.length);
      return { sessionId: written.sessionId, configDir: written.configDir, provider: params.destProvider, sourceSegment: null, lightCopyOf: origin };
    } catch (err) {
      // Sin copia no hay quien la lea: la transcripción se va con ella, y el error sigue.
      this.light.removeFile(origin.transcriptPath);
      throw err;
    }
  }

  private lightDocuments(conversation: NeutralConversation, params: MigrateConversationParams, atMs: number): { readonly copy: LightCopyDocuments; readonly origin: LightCopyOrigin } {
    const title = params.title ?? firstUserLine(conversation);
    const transcriptPath = this.light.transcriptPathFor(params.sessionId, atMs);
    const copy = buildLightCopy(conversation, {
      title,
      sourceProvider: PROVIDER_NAMES[params.sourceProvider],
      sourceAccount: params.sourceAccountLabel ?? params.sourceAccountDir,
      copiedAtMs: atMs,
      transcriptPath,
      transcriptOutsideCwd: !this.light.isInside(conversation.cwd || params.cwd, transcriptPath),
    });
    return { copy, origin: { sessionId: params.sessionId, accountDir: params.sourceAccountDir, provider: params.sourceProvider, title, transcriptPath } };
  }

  private async readSource(params: MigrateConversationParams): Promise<NeutralConversation> {
    const conversation = await this.endpoints[params.sourceProvider].source.read(sourceRef(params));
    if (conversation.items.length === 0) throw new UserFacingError(localized('errors.conversations.migrationEmpty', { sessionId: params.sessionId }));
    return conversation;
  }

  private assertMigratable(params: MigrateConversationParams): void {
    if (params.sourceAccountDir === params.destAccountDir) throw new Error(`La cuenta de origen y la de destino son la misma: ${params.sourceAccountDir}`);
    if (params.mode !== 'light' && params.sourceProvider === 'claude' && params.destProvider === 'claude') {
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

// Nombre del proveedor tal como lo lee el modelo en el resumen de una copia ligera: no se traduce.
const PROVIDER_NAMES: Readonly<Record<AccountProviderId, string>> = { claude: 'Claude', codex: 'Codex', agy: 'agy' };
const UNTITLED_MAX_CHARS = 80;

function sourceRef(params: MigrateConversationParams): ConversationRef {
  return { accountDir: params.sourceAccountDir, sessionId: params.sessionId, cwd: params.cwd };
}

// Sin título de la pestaña, la copia se titula como el historial: por el primer mensaje del usuario.
function firstUserLine(conversation: NeutralConversation): string {
  const first = conversation.items.find((item) => item.kind === 'user');
  return first === undefined || first.kind !== 'user' ? '' : first.text.replace(/\s+/g, ' ').trim().slice(0, UNTITLED_MAX_CHARS);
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
