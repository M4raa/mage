import { z } from 'zod';
import {
  CONVERSATION_INDEX_VERSION,
  MAX_ARTIFACTS,
  MAX_CREATOR_CHAIN,
  type ArtifactRecord,
  type DelegationRecord,
  type ConversationPrefs,
  type ProviderSegment,
} from '@shared/conversationIndex';
import type { ConversationId, NativeSessionRef } from '@shared/coordination';
import type { LightCopyOrigin } from '@shared/conversations';
import type { PermissionMode } from '@shared/ipc';
import { nextSavedProviderUsage, type ProviderUsageUpdate } from '@shared/providerUsage';
import { writeAtomic, type AtomicWriteDeps } from '../os/atomicFile';

// Indice propio de Mage por conversacion y registro de artifacts, en userData/conversation-index.json. Los tipos y
// constantes viven en @shared/conversationIndex porque cruzan el IPC. Un solo fichero porque es conocimiento propio de
// Mage que el CLI no guarda, se escribe poco y se lee al abrir (el catalogo de comandos es cache y se reescribe en cada
// turno). No vive en `PersistedTab` porque debe sobrevivir al cierre de la pestaña.
// La clave de cada conversacion es su `ConversationId`; la entrada guarda su sesion nativa (`nativeRef`) y la ultima
// secuencia de eventos (`lastSeq`). Las claves de v1 eran el sessionId del CLI y se conservan; su `nativeRef` se completa al abrirlas.
// ver docs/arquitectura/conversaciones.md
export interface ConversationEntry extends ConversationPrefs {
  readonly nativeRef?: NativeSessionRef;
  readonly lastSeq?: number;
  readonly createdBy?: NonNullable<DelegationRecord['createdBy']>;
  readonly creatorChain?: readonly string[];
  // Tarea de Mage que creó la conversación (la escribe solo main al lanzarla).
  readonly createdByTaskId?: string;
  readonly lightCopyOf?: LightCopyOrigin;
  // Carpeta del puente de instrucciones de agy (la escribe solo main).
  readonly agyBridge?: string;
}

// Cómo se lanzó una sesión del host: su cuenta (la dueña), su CLI y lo que la ventana necesita para reabrirla igual.
export interface HostSessionRecord {
  readonly accountId: string;
  readonly provider: string;
  readonly model: string;
  readonly effort?: string;
  readonly permissionMode?: PermissionMode;
}

export interface ConversationIndexFile {
  readonly version: number;
  readonly conversations: Readonly<Record<ConversationId, ConversationEntry>>;
  readonly artifacts: Readonly<Record<string, ArtifactRecord>>; // clave: URL del artifact
}

// Version anterior que se sabe migrar: misma forma, sin `nativeRef` ni `lastSeq`.
const LEGACY_INDEX_VERSION = 1;
// Respaldo del fichero v1 antes de la primera escritura en v2: una version anterior lee un v2 como indice vacio y volver
// atras perderia las preferencias sin copia.
const LEGACY_BACKUP_SUFFIX = '.v1.bak';

const PREF_KEYS = ['model', 'effort', 'ultracode', 'permissionMode', 'provider', 'accountId', 'alwaysAllowTools', 'hostOwnerAccountId', 'answeredBy', 'providerUsage'] as const;

const TOKENS = z.number().int().nonnegative();
const TURN_TOKENS = TOKENS.nullable();
// Uso guardado de Codex o agy. Un valor raro deja la conversación sin uso guardado, no sin entrada.
const PROVIDER_USAGE_SCHEMA = z.object({
  context: z.object({
    totalTokens: TOKENS,
    maxTokens: TOKENS,
    percentage: z.number().nonnegative(),
    categories: z.array(z.object({ name: z.string(), tokens: TOKENS, isDeferred: z.boolean() })),
  }).optional(),
  totals: z.object({ turns: TOKENS, inputTokens: TOKENS, cachedTokens: TOKENS, outputTokens: TOKENS, thinkingTokens: TOKENS, lastInputTokens: TOKENS }).optional(),
  lastTurn: z.object({
    inputTokens: TURN_TOKENS,
    outputTokens: TURN_TOKENS,
    totalTokens: TURN_TOKENS,
    thinkingTokens: TURN_TOKENS,
    cacheReadTokens: TURN_TOKENS,
    cacheCreationTokens: TURN_TOKENS.optional(),
    cacheTtlSeconds: TURN_TOKENS.optional(),
    estimated: z.boolean().optional(),
  }).optional(),
});

const PREFS_SCHEMA = z.object({
  model: z.string().min(1).optional(),
  effort: z.string().min(1).optional(),
  ultracode: z.boolean().optional().catch(undefined),
  permissionMode: z.enum(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions']).optional().catch(undefined),
  provider: z.string().min(1).optional().catch(undefined),
  // Última cuenta con la que se usó la conversación (lateral de todas las cuentas).
  accountId: z.string().min(1).optional().catch(undefined),
  // Cuenta dueña de una conversación creada por el host (la escribe solo `recordHostSession`).
  hostOwnerAccountId: z.string().min(1).optional().catch(undefined),
  // «Permitir siempre <tool> aquí».
  alwaysAllowTools: z.array(z.string().min(1)).optional(),
  // Tramos de una conversación migrada de proveedor (los escribe solo `recordMigration`).
  answeredBy: z.array(z.object({ provider: z.string().min(1), untilMs: z.number().int().nonnegative() })).optional().catch(undefined),
  // Uso de Codex o agy que Mage vio en vivo (lo escribe solo `recordProviderUsage`).
  providerUsage: PROVIDER_USAGE_SCHEMA.optional().catch(undefined),
});

const NATIVE_REF_SCHEMA = z.object({ provider: z.string().min(1), accountDir: z.string().min(1), nativeId: z.string().min(1) });

const ENTRY_SCHEMA = PREFS_SCHEMA.extend({
  nativeRef: NATIVE_REF_SCHEMA.optional().catch(undefined),
  lastSeq: z.number().int().nonnegative().optional().catch(undefined),
  createdBy: z.object({ conversationId: z.string().min(1), requestId: z.string().min(1), at: z.string().datetime() }).optional().catch(undefined),
  creatorChain: z.array(z.string().min(1)).max(MAX_CREATOR_CHAIN).optional().catch(undefined),
  createdByTaskId: z.string().min(1).optional().catch(undefined),
  lightCopyOf: z.object({
    sessionId: z.string().min(1),
    accountDir: z.string().min(1),
    provider: z.enum(['claude', 'codex', 'agy']),
    title: z.string(),
    transcriptPath: z.string().min(1),
  }).optional().catch(undefined),
  agyBridge: z.string().min(1).optional().catch(undefined),
});

const ARTIFACT_SCHEMA = z.object({
  accountDir: z.string(),
  title: z.string(),
  favicon: z.string(),
  publishedAtMs: z.number().int().nonnegative(),
});

const INDEX_FILE_SCHEMA = z.object({
  version: z.number(),
  conversations: z.record(z.string(), ENTRY_SCHEMA),
  artifacts: z.record(z.string(), ARTIFACT_SCHEMA),
});

const EMPTY_INDEX: ConversationIndexFile = { version: CONVERSATION_INDEX_VERSION, conversations: {}, artifacts: {} };

export interface ConversationIndexStoreDeps extends AtomicWriteDeps {
  readonly filePath: string;
}

// El índice ya leído y validado, con su mapa «id nativo -> conversación». Medido (perfil de CPU de main, 120 s): cada
// `loadPrefs` leía el fichero entero, lo parseaba, lo validaba con Zod y recorría todas las entradas, y el historial del
// lateral lo llama dos veces por conversación (hasta 300 por cuenta, cada 30 s): main pasaba ~12 s de cada 120 en eso.
// Solo esta clase escribe el fichero, así que basta leerlo una vez y actualizar la copia en cada escritura.
interface LoadedIndex {
  readonly index: ConversationIndexFile;
  readonly byNative: ReadonlyMap<string, ConversationId>;
}

function withNativeIndex(index: ConversationIndexFile): LoadedIndex {
  const byNative = new Map<string, ConversationId>();
  for (const [key, entry] of Object.entries(index.conversations)) {
    const nativeId = entry.nativeRef?.nativeId;
    if (nativeId !== undefined && !byNative.has(nativeId)) byNative.set(nativeId, key);
  }
  return { index, byNative };
}

export class ConversationIndexStore {
  // Contenido v1 leido de disco y aun sin respaldar: se copia antes de la primera escritura en v2.
  private legacyContent: string | null = null;
  private loaded: LoadedIndex | null = null;

  constructor(private readonly deps: ConversationIndexStoreDeps) {}

  // Preferencias de una conversacion, o null si no hay ninguna guardada. `id` es su ConversationId o el id de su
  // sesion nativa (el renderer conoce el nativo).
  loadPrefs(id: string): ConversationPrefs | null {
    const index = this.read();
    const entry = index.conversations[this.keyFor(index, id)];
    return entry === undefined ? null : prefsOf(entry);
  }

  // Fusion parcial: lo que no venga en `prefs` se conserva. Un campo con cadena vacia se borra: guardar '' haria que la
  // conversacion arrancara con un `--effort ` vacio.
  savePrefs(id: string, prefs: ConversationPrefs): void {
    if (id.length === 0) {
      throw new Error(`sessionId vacio al guardar las preferencias de la conversacion: ${JSON.stringify(id)}`);
    }
    const index = this.read();
    const key = this.keyFor(index, id);
    const merged = mergePrefs(index.conversations[key], prefs);
    this.write({ ...index, conversations: { ...index.conversations, [key]: merged } });
  }

  // Conversación de una sesión del host: guarda su cuenta, modelo, esfuerzo y modo como preferencias y la marca como de
  // esa cuenta. Claude no se apunta como proveedor (igual que hace la ventana). `id` es el ConversationId o el nativo.
  recordHostSession(id: string, record: HostSessionRecord): void {
    if (id.length === 0) throw new Error(`id vacio al guardar la sesion del host: ${JSON.stringify(id)}`);
    if (record.accountId.length === 0) throw new Error(`cuenta vacia en la sesion del host ${id}`);
    const index = this.read();
    const key = this.keyFor(index, id);
    const prefs: ConversationPrefs = {
      accountId: record.accountId,
      model: record.model,
      ...(record.effort === undefined ? {} : { effort: record.effort }),
      ...(record.permissionMode === undefined ? {} : { permissionMode: record.permissionMode }),
      ...(record.provider === 'claude' ? {} : { provider: record.provider }),
    };
    const merged: ConversationEntry = { ...mergePrefs(index.conversations[key], prefs), hostOwnerAccountId: record.accountId };
    this.write({ ...index, conversations: { ...index.conversations, [key]: merged } });
  }

  // Conversación migrada: la del destino hereda los tramos del origen y, si cambió de proveedor, suma el del anterior.
  // Se llama ANTES de olvidar el origen. Solo escribe si hay algún tramo que guardar.
  // Una copia ligera migrada sigue siendo copia: hereda también esa marca.
  recordMigration(sourceId: string, destId: string, segment: ProviderSegment | null): void {
    if (sourceId.length === 0 || destId.length === 0) throw new Error(`id vacio al guardar los tramos de una migracion: ${JSON.stringify({ sourceId, destId })}`);
    const index = this.read();
    const source = index.conversations[this.keyFor(index, sourceId)];
    const inherited = source?.answeredBy ?? [];
    const answeredBy = segment === null ? inherited : [...inherited, segment];
    const lightCopyOf = source?.lightCopyOf;
    if (answeredBy.length === 0 && lightCopyOf === undefined) return;
    const key = this.keyFor(index, destId);
    const entry: ConversationEntry = { ...index.conversations[key], ...(answeredBy.length === 0 ? {} : { answeredBy }), ...(lightCopyOf === undefined ? {} : { lightCopyOf }) };
    this.write({ ...index, conversations: { ...index.conversations, [key]: entry } });
  }

  // El usuario se lleva una conversación del host a otra cuenta: la destino pasa a ser su dueña (y su última cuenta), para
  // que la ventana la reabra con ella. Una conversación sin dueña no se toca. Devuelve la clave de la entrada (su
  // ConversationId), o null si no era del host. `id` es el ConversationId o el nativo.
  transferHostOwner(id: string, accountId: string): ConversationId | null {
    if (id.length === 0 || accountId.length === 0) throw new Error(`id o cuenta vacios al cambiar la dueña de la conversacion: ${JSON.stringify({ id, accountId })}`);
    const index = this.read();
    const key = this.keyFor(index, id);
    const entry = index.conversations[key];
    if (entry?.hostOwnerAccountId === undefined) return null;
    this.write({ ...index, conversations: { ...index.conversations, [key]: { ...entry, accountId, hostOwnerAccountId: accountId } } });
    return key;
  }

  // Conversación creada por una tarea de Mage: el lateral le pone «programada» sea cual sea el proveedor. `id` es el
  // ConversationId o el nativo. Solo escribe si cambia.
  recordTaskRun(id: string, taskId: string): void {
    if (id.length === 0 || taskId.length === 0) throw new Error(`id o tarea vacios al marcar la conversacion de una tarea: ${JSON.stringify({ id, taskId })}`);
    const index = this.read();
    const key = this.keyFor(index, id);
    const entry = index.conversations[key];
    if (entry?.createdByTaskId === taskId) return;
    this.write({ ...index, conversations: { ...index.conversations, [key]: { ...entry, createdByTaskId: taskId } } });
  }

  // La conversación `id` es una copia ligera de `origin` (la escribe solo main al crearla). `id` es el ConversationId o el nativo.
  recordLightCopy(id: string, origin: LightCopyOrigin): void {
    if (id.length === 0) throw new Error(`id vacio al marcar una copia ligera: ${JSON.stringify(id)}`);
    const index = this.read();
    const key = this.keyFor(index, id);
    this.write({ ...index, conversations: { ...index.conversations, [key]: { ...index.conversations[key], lightCopyOf: origin } } });
  }

  lightCopyOf(id: string): LightCopyOrigin | undefined {
    const index = this.read();
    return index.conversations[this.keyFor(index, id)]?.lightCopyOf;
  }

  // Clave de la carpeta del puente de instrucciones de una conversación de agy (ver agyBridgeFolder.ts). `id` es el
  // ConversationId o el nativo. Solo escribe si cambia.
  recordAgyBridge(id: string, key: string): void {
    if (id.length === 0 || key.length === 0) throw new Error(`id o clave vacios al apuntar el puente de agy: ${JSON.stringify({ id, key })}`);
    const index = this.read();
    const entryKey = this.keyFor(index, id);
    const entry = index.conversations[entryKey];
    if (entry?.agyBridge === key) return;
    this.write({ ...index, conversations: { ...index.conversations, [entryKey]: { ...entry, agyBridge: key } } });
  }

  agyBridgeOf(id: string): string | null {
    const index = this.read();
    return index.conversations[this.keyFor(index, id)]?.agyBridge ?? null;
  }

  // Las conversaciones con carpeta del puente, por su id nativo (el del fichero de agy) si lo tienen.
  agyBridgeEntries(): readonly { readonly conversationId: string; readonly key: string }[] {
    return Object.entries(this.read().conversations).flatMap(([id, entry]) =>
      entry.agyBridge === undefined ? [] : [{ conversationId: entry.nativeRef?.nativeId ?? id, key: entry.agyBridge }]);
  }

  // La tarea de Mage que creó la conversación, o undefined.
  taskRunOf(id: string): string | undefined {
    const index = this.read();
    return index.conversations[this.keyFor(index, id)]?.createdByTaskId;
  }

  // ConversationId de un id que puede ser el nativo o el propio ConversationId; sin entrada, el mismo id.
  conversationIdFor(id: string): ConversationId {
    return this.keyFor(this.read(), id);
  }

  // Olvida una conversacion (la borra `ConversationsDelete`). No-op si no estaba.
  forgetConversation(id: string): void {
    const index = this.read();
    const key = this.keyFor(index, id);
    if (index.conversations[key] === undefined) return;
    const conversations = { ...index.conversations };
    delete conversations[key];
    this.write({ ...index, conversations });
  }

  // ConversationId de una sesion nativa: la entrada que ya la tenga, la de v1 cuya clave es su id
  // nativo (y entonces se completa su `nativeRef`), o una nueva con el id nativo como clave. Solo escribe si
  // algo cambia: abrir la misma conversacion dos veces no toca el disco.
  resolveConversation(ref: NativeSessionRef): { readonly conversationId: ConversationId; readonly lastSeq: number } {
    if (ref.nativeId.length === 0) throw new Error(`nativeId vacio al resolver la conversacion: ${JSON.stringify(ref)}`);
    const index = this.read();
    const key = this.keyFor(index, ref.nativeId);
    const entry = index.conversations[key];
    if (entry === undefined || !sameRef(entry.nativeRef, ref)) {
      this.write({ ...index, conversations: { ...index.conversations, [key]: { ...entry, nativeRef: ref } } });
    }
    return { conversationId: key, lastSeq: entry?.lastSeq ?? 0 };
  }

  // Ultima secuencia de eventos de una conversacion conocida; nunca retrocede.
  recordLastSeq(conversationId: ConversationId, seq: number): void {
    const index = this.read();
    const entry = index.conversations[conversationId];
    if (entry === undefined || seq <= (entry.lastSeq ?? 0)) return;
    this.write({ ...index, conversations: { ...index.conversations, [conversationId]: { ...entry, lastSeq: seq } } });
  }

  // Eventos de uso de una conversación de Codex o agy, en orden: guarda la ocupación, acumula cada turno y apunta el
  // último. `id` es el ConversationId o el nativo. Una sola escritura, y solo si cambia algo.
  recordProviderUsage(id: string, updates: readonly ProviderUsageUpdate[]): void {
    if (id.length === 0) throw new Error(`id vacio al guardar el uso de la conversacion: ${JSON.stringify(id)}`);
    const index = this.read();
    const key = this.keyFor(index, id);
    const entry = index.conversations[key];
    let providerUsage = entry?.providerUsage;
    for (const update of updates) providerUsage = nextSavedProviderUsage(providerUsage, update) ?? providerUsage;
    if (providerUsage === entry?.providerUsage) return;
    this.write({ ...index, conversations: { ...index.conversations, [key]: { ...entry, providerUsage } } });
  }

  nativeRefOf(conversationId: ConversationId): NativeSessionRef | null {
    return this.read().conversations[conversationId]?.nativeRef ?? null;
  }

  // Quien creo esta conversacion por delegacion. Escribe los dos campos en la entrada, que crea si no
  // existe; las preferencias de la entrada siguen.
  recordDelegation(conversationId: ConversationId, record: DelegationRecord): void {
    if (record.creatorChain.length > MAX_CREATOR_CHAIN) {
      throw new Error(`creatorChain demasiado larga (${record.creatorChain.length} > ${MAX_CREATOR_CHAIN}) en ${conversationId}`);
    }
    const index = this.read();
    const entry = { ...index.conversations[conversationId], creatorChain: [...record.creatorChain] };
    const { createdBy: _previous, ...rest } = entry;
    const next: ConversationEntry = record.createdBy === null ? rest : { ...rest, createdBy: record.createdBy };
    this.write({ ...index, conversations: { ...index.conversations, [conversationId]: next } });
  }

  // Lo guardado, o conversacion manual si no hay nada.
  delegationOf(conversationId: ConversationId): DelegationRecord {
    const entry = this.read().conversations[conversationId];
    return { createdBy: entry?.createdBy ?? null, creatorChain: entry?.creatorChain ?? [] };
  }

  recordArtifact(url: string, record: ArtifactRecord): void {
    if (url.length === 0) throw new Error(`URL vacia al registrar un artifact: ${JSON.stringify(url)}`);
    const index = this.read();
    const artifacts = evictOldest({ ...index.artifacts, [url]: record }, MAX_ARTIFACTS);
    this.write({ ...index, artifacts });
  }

  loadArtifact(url: string): ArtifactRecord | null {
    return this.read().artifacts[url] ?? null;
  }

  // Lectura tolerante: fichero ausente, corrupto o de una version desconocida da un indice vacio; la v1 se migra en
  // memoria. Nunca lanza por el contenido: perder estas preferencias no puede impedir abrir una conversacion.
  private read(): ConversationIndexFile {
    this.loaded ??= withNativeIndex(this.readFromDisk());
    return this.loaded.index;
  }

  // Clave de la entrada de `id`: la suya si es un ConversationId (el caso común), la de la entrada cuya sesión nativa
  // es `id`, o `id` si no hay ninguna (conversación nueva o anterior al índice v2). O(1) con el mapa de nativos.
  private keyFor(index: ConversationIndexFile, id: string): ConversationId {
    if (index.conversations[id] !== undefined) return id;
    return this.loaded?.byNative.get(id) ?? id;
  }

  private readFromDisk(): ConversationIndexFile {
    if (!this.deps.exists(this.deps.filePath)) return EMPTY_INDEX;
    const content = this.readContent();
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch (err) {
      if (err instanceof SyntaxError) return EMPTY_INDEX; // solo un JSON mal formado cae a valores por defecto
      throw err;
    }
    const result = INDEX_FILE_SCHEMA.safeParse(parsed);
    if (!result.success) return EMPTY_INDEX;
    if (result.data.version === LEGACY_INDEX_VERSION) {
      this.legacyContent = content;
      return { ...result.data, version: CONVERSATION_INDEX_VERSION };
    }
    return result.data.version === CONVERSATION_INDEX_VERSION ? result.data : EMPTY_INDEX;
  }

  // Un EACCES o EBUSY (antivirus o backup reteniendo el fichero, habitual en Windows) no se trata como JSON corrupto:
  // el siguiente `save()` sobrescribiria los datos reales.
  private readContent(): string {
    try {
      return this.deps.readFile(this.deps.filePath);
    } catch (err) {
      throw new Error(`No se pudo leer ${this.deps.filePath}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // Se valida al cargar, no al escribir: un segundo `safeParse` del documento entero hacia O(n²) cada `recordArtifact`;
  // `next` lo construye esta clase con tipos y la lectura tolerante es la red si el fichero se corrompe por fuera. Antes
  // de la primera escritura sobre un v1 se guarda su copia.
  private write(next: ConversationIndexFile): void {
    this.backupLegacy();
    writeAtomic(this.deps, this.deps.filePath, JSON.stringify(next, null, 2));
    this.loaded = withNativeIndex(next);
  }

  private backupLegacy(): void {
    if (this.legacyContent === null) return;
    const backup = `${this.deps.filePath}${LEGACY_BACKUP_SUFFIX}`;
    if (!this.deps.exists(backup)) writeAtomic(this.deps, backup, this.legacyContent);
    this.legacyContent = null;
  }
}

function sameRef(a: NativeSessionRef | undefined, b: NativeSessionRef): boolean {
  return a !== undefined && a.provider === b.provider && a.accountDir === b.accountDir && a.nativeId === b.nativeId;
}

// Solo las preferencias (sin identidad ni secuencia); null si la entrada no tiene ninguna.
function prefsOf(entry: ConversationEntry): ConversationPrefs | null {
  const present = PREF_KEYS.filter((key) => entry[key] !== undefined);
  if (present.length === 0) return null;
  return Object.fromEntries(present.map((key) => [key, entry[key]])) as ConversationPrefs;
}

// Fusion campo a campo: `undefined` conserva lo que hubiera; cadena vacia borra.
function mergePrefs(current: ConversationEntry | undefined, incoming: ConversationPrefs): ConversationEntry {
  const merged: Record<string, unknown> = { ...current };
  for (const key of ['model', 'effort', 'permissionMode', 'provider', 'accountId'] as const) {
    const value = incoming[key];
    if (value === undefined) continue;
    if (value.length === 0) delete merged[key];
    else merged[key] = value;
  }
  // Ultracode es un booleano: `true` lo guarda y `false` borra la clave.
  if (incoming.ultracode !== undefined) {
    if (incoming.ultracode) merged.ultracode = true;
    else delete merged.ultracode;
  }
  // Las reglas de permiso son una lista: se reemplaza entera cuando viene (el renderer manda siempre el estado completo)
  // y la clave se borra si llega vacia. Ausente = no se toca.
  if (incoming.alwaysAllowTools !== undefined) {
    if (incoming.alwaysAllowTools.length === 0) delete merged.alwaysAllowTools;
    else merged.alwaysAllowTools = [...incoming.alwaysAllowTools];
  }
  return merged as ConversationEntry;
}

// Desaloja los artifacts mas antiguos hasta caber en `max`. Se ordena por `publishedAtMs` y no por el orden de insercion
// del objeto, que cambia al releer el fichero.
function evictOldest(artifacts: Record<string, ArtifactRecord>, max: number): Record<string, ArtifactRecord> {
  const entries = Object.entries(artifacts);
  if (entries.length <= max) return artifacts;
  entries.sort((a, b) => b[1].publishedAtMs - a[1].publishedAtMs);
  return Object.fromEntries(entries.slice(0, max));
}
