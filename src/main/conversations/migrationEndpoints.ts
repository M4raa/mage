import { join } from 'node:path';
import type { AccountProviderId } from '@shared/accounts';
import { adaptCodexLine, codexTurnsToLines, type CodexTurn } from '@shared/codexTranscript';
import type { NeutralConversation } from '@shared/neutralConversation';
import type { TranscriptEntry } from '@shared/transcripts';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { resolveTranscriptPath } from '../transcripts/transcriptPath';
import { isRecord } from '../engine/jsonRpc';
import type { AgyHistoryService } from './agyHistory';
import { agyStepsToLines } from './agyHistory';
import type { AgyDbContent } from './nativeWriters';
import { agyDbContent, claudeTranscriptText, codexRolloutRelativePath, codexRolloutText } from './nativeWriters';
import { neutralFromLines } from './neutralReader';
import { codexTranscriptSource } from './codexTurnsTranscript';
import type { CodexHistoryService } from './codexHistory';
import { isCompressedRollout } from './rolloutFile';
import type { ConversationRef, ConversationSink, ConversationSource, MigrationEndpoints } from './conversationMigration';

// Los extremos de la migración para cada CLI: cómo leer su conversación (a formato neutral), cómo escribirla en su
// formato nativo y cómo retirarla. Todo el acceso a disco, a SQLite y al CLI de Codex llega inyectado.

export interface MigrationEndpointDeps {
  readonly exists: (path: string) => boolean;
  readonly readText: (path: string) => string;
  readonly writeText: (path: string, text: string) => void; // crea las carpetas que falten
  readonly copyFile: (from: string, to: string) => void; // crea las carpetas que falten
  readonly removeFile: (path: string) => void;
  readonly nowMs: () => number;
  readonly newId: () => string;
  readonly claude: {
    // La rama activa de la transcripción, la que ve el usuario: tras un rebobinado el .jsonl conserva la descartada.
    readonly readActiveBranch: (path: string, pendingCutUuid: string | null) => Promise<readonly TranscriptEntry[]>;
    // Rebobinado aún sin mensaje nuevo: el corte que guarda main para esa conversación, o null.
    readonly pendingCutOf: (sessionId: string) => string | null;
    readonly deleteConversation: (ref: ConversationRef) => void;
  };
  readonly codex: {
    readonly homeOf: (accountDir: string) => string;
    // El proveedor con el que Mage lanza esa cuenta (`codexModelProviderFor`).
    readonly providerOf: (accountDir: string) => string;
    readonly history: Pick<CodexHistoryService, 'findRollout' | 'hasSegments'>;
    readonly listTurns: (home: string, threadId: string) => Promise<readonly CodexTurn[]>;
    readonly deleteThread: (home: string, threadId: string) => Promise<void>;
  };
  readonly agy: {
    // Perfil (USERPROFILE) con el que Mage lanza agy para esa cuenta.
    readonly profileOf: (accountDir: string) => string;
    // Perfil REAL de agy del usuario (solo la suscripción lo tiene): sus conversaciones se leen, pero nunca se borran.
    readonly externalOf?: (accountDir: string) => readonly string[];
    readonly history: Pick<AgyHistoryService, 'findDb' | 'readLines'>;
    readonly writeDb: (dbPath: string, content: AgyDbContent) => void;
  };
}

// `sessions/AAAA/MM/DD/<fichero>`: cinco segmentos desde `sessions`.
const SESSIONS_DEPTH = 5;
const AGY_CONVERSATIONS = ['.gemini', 'antigravity-cli', 'conversations'] as const;

export function createMigrationEndpoints(deps: MigrationEndpointDeps): Readonly<Record<AccountProviderId, MigrationEndpoints>> {
  return { claude: claudeEndpoints(deps), codex: codexEndpoints(deps), agy: agyEndpoints(deps) };
}

function missing(what: string, id: string): never {
  throw new UserFacingError(localized('errors.conversations.sourceMissing', { provider: what, id }));
}

// Líneas JSON de un fichero que su CLI puede estar escribiendo todavía: una última línea sin salto final que no se lee
// es una escritura a medias (la sesión se acaba de parar para migrar) y se deja fuera, como al pintarla. Cualquier
// otra línea dañada es corrupción y se dice cuál.
function parseJsonLines(text: string, provider: string): unknown[] {
  const lines = text.split('\n');
  const parsed: unknown[] = [];
  lines.forEach((line, index) => {
    if (line.trim().length === 0) return;
    try {
      parsed.push(JSON.parse(line));
    } catch {
      if (index === lines.length - 1) return;
      throw new UserFacingError(localized('errors.conversations.sourceLineCorrupt', { provider, line: String(index + 1) }));
    }
  });
  return parsed;
}

// --- Claude ---------------------------------------------------------------------------------------------------------

function claudeEndpoints(deps: MigrationEndpointDeps): MigrationEndpoints {
  const pathOf = (ref: ConversationRef): string => resolveTranscriptPath(ref.accountDir, ref.cwd, ref.sessionId);
  const source: ConversationSource = {
    // Se lee como al pintarla: la rama activa, con el corte de un rebobinado pendiente y sin la última línea a medias.
    read: async (ref) => {
      const path = pathOf(ref);
      if (!deps.exists(path)) missing('Claude', ref.sessionId);
      const entries = await deps.claude.readActiveBranch(path, deps.claude.pendingCutOf(ref.sessionId));
      return neutralFromLines(entries.map((entry) => entry.raw), { cwd: ref.cwd, title: '' });
    },
    remove: async (ref) => deps.claude.deleteConversation(ref),
  };
  const sink: ConversationSink = {
    write: (conversation, dest) => {
      const sessionId = deps.newId();
      const configDir = dest.accountDir;
      deps.writeText(resolveTranscriptPath(configDir, conversation.cwd, sessionId), claudeTranscriptText(conversation, { sessionId, newId: deps.newId, clock: { baseMs: deps.nowMs() } }));
      return { sessionId, configDir };
    },
    discard: async (ref) => deps.removeFile(resolveTranscriptPath(ref.accountDir, ref.cwd, ref.sessionId)),
  };
  return { source, sink };
}

// --- Codex ----------------------------------------------------------------------------------------------------------

function codexEndpoints(deps: MigrationEndpointDeps): MigrationEndpoints {
  const rolloutOf = (ref: ConversationRef): string => deps.codex.history.findRollout(deps.codex.homeOf(ref.accountDir), ref.sessionId) ?? missing('Codex', ref.sessionId);
  const rolloutLines = (path: string): unknown[] => parseJsonLines(deps.readText(path), 'Codex').map(adaptCodexLine);
  const source: ConversationSource = {
    // Lo mismo que al reabrirla (`codexTranscriptSource`): con revert, los turnos vigentes; sin él, el rollout.
    read: async (ref) => {
      const home = deps.codex.homeOf(ref.accountDir);
      const found = codexTranscriptSource(deps.codex.history, home, ref.sessionId) ?? missing('Codex', ref.sessionId);
      const lines = found.kind === 'codexTurns' ? codexTurnsToLines(await deps.codex.listTurns(home, ref.sessionId)) : rolloutLines(found.filePath);
      return neutralFromLines(lines, { cwd: ref.cwd, title: '' });
    },
    remove: (ref) => deps.codex.deleteThread(deps.codex.homeOf(ref.accountDir), ref.sessionId),
  };
  const rolloutPath = (home: string, threadId: string, atMs: number): string => join(home, ...codexRolloutRelativePath(threadId, atMs));
  const sink: ConversationSink = {
    write: (conversation, dest) => {
      const threadId = deps.newId();
      const home = deps.codex.homeOf(dest.accountDir);
      const now = deps.nowMs();
      const modelProvider = deps.codex.providerOf(dest.accountDir);
      deps.writeText(rolloutPath(home, threadId, now), codexRolloutText(conversation, { threadId, modelProvider, clock: { baseMs: now } }));
      return { sessionId: threadId, configDir: dest.accountDir };
    },
    // Entre cuentas de Codex el rollout se copia tal cual (medido: otro CODEX_HOME vacío lo reanuda), sin pérdida. Con revert no: el original guarda el turno descartado; null → se migra con los turnos vigentes.
    copyFrom: (ref, dest) => {
      if (deps.codex.history.hasSegments(deps.codex.homeOf(ref.accountDir), ref.sessionId)) return null;
      const from = rolloutOf(ref);
      // Un rollout comprimido (.zst) no se copia tal cual (no medido que otro CODEX_HOME lo reanude): se migra leyéndolo.
      if (isCompressedRollout(from)) return null;
      // Codex reanuda con el proveedor del hilo: uno que no es el de la cuenta destino se reescribe con el suyo.
      if (rolloutProvider(deps.readText(from)) !== deps.codex.providerOf(dest.accountDir)) return null;
      const home = deps.codex.homeOf(dest.accountDir);
      if (deps.codex.history.findRollout(home, ref.sessionId) !== null) throw new UserFacingError(localized('errors.conversations.destinationHasConversation', { sessionId: ref.sessionId }));
      deps.copyFile(from, join(home, ...relativeToSessions(from, ref.sessionId)));
      return { sessionId: ref.sessionId, configDir: dest.accountDir };
    },
    discard: async (ref) => deps.removeFile(rolloutOf(ref)),
  };
  return { source, sink };
}

// El `model_provider` del `session_meta` (primera línea) de un rollout, o null si no lo declara. Una primera línea
// dañada lanza, como al leerlo.
function rolloutProvider(text: string): string | null {
  const end = text.indexOf('\n');
  const [first] = parseJsonLines(end === -1 ? text : text.slice(0, end + 1), 'Codex');
  if (!isRecord(first) || first.type !== 'session_meta' || !isRecord(first.payload)) return null;
  const provider = first.payload.model_provider;
  return typeof provider === 'string' ? provider : null;
}

// `sessions/AAAA/MM/DD/<fichero>` de un rollout, a partir de su ruta absoluta (la misma carpeta de fecha en el destino).
function relativeToSessions(rolloutPath: string, threadId: string): string[] {
  const parts = rolloutPath.split(/[\\/]/);
  const at = parts.lastIndexOf('sessions');
  if (at < 0 || parts.length - at !== SESSIONS_DEPTH || !parts[parts.length - 1]!.endsWith(`${threadId}.jsonl`)) throw new Error(`Ruta de rollout inesperada: ${rolloutPath}`);
  return parts.slice(at);
}

// --- agy ------------------------------------------------------------------------------------------------------------

function agyEndpoints(deps: MigrationEndpointDeps): MigrationEndpoints {
  const dbOf = (ref: ConversationRef): string => deps.agy.history.findDb(deps.agy.profileOf(ref.accountDir), ref.sessionId, deps.agy.externalOf?.(ref.accountDir) ?? []) ?? missing('agy', ref.sessionId);
  // Solo se retira lo que es de Mage: la conversación del CLI propio del usuario se queda en su sitio.
  const removeOwned = (ref: ConversationRef): void => {
    const db = dbOf(ref);
    if (!db.startsWith(deps.agy.profileOf(ref.accountDir))) return;
    for (const suffix of ['', '-wal', '-shm']) deps.removeFile(`${db}${suffix}`);
  };
  const source: ConversationSource = {
    read: async (ref) => neutralFromLines(deps.agy.history.readLines(dbOf(ref)), { cwd: ref.cwd, title: '' }),
    remove: async (ref) => removeOwned(ref),
  };
  const sink: ConversationSink = {
    write: (conversation: NeutralConversation, dest) => {
      const conversationId = deps.newId();
      const dbPath = join(deps.agy.profileOf(dest.accountDir), ...AGY_CONVERSATIONS, `${conversationId}.db`);
      deps.agy.writeDb(dbPath, agyDbContent(conversation, { conversationId, trajectoryId: deps.newId(), newId: deps.newId, clock: { baseMs: deps.nowMs() } }));
      return { sessionId: conversationId, configDir: dest.accountDir };
    },
    discard: async (ref) => removeOwned(ref),
  };
  return { source, sink };
}

