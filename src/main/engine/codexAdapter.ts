import type { ImageAttachment } from '@shared/ipc';
import { ALLOWED_IMAGE_TYPES } from '@shared/attachments';
import type { MageEvent, PermissionDecision, PermissionRequest } from '@shared/events';
import {
  alwaysRuleMatches,
  alwaysRuleVerdict,
  commandRuleOf,
  editFolderRuleOf,
  EMPTY_ALWAYS_RULES,
  isWithinFolder,
  type AlwaysRequest,
  type AlwaysRules,
} from '@shared/alwaysRules';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import { RULE_PATH_PLATFORM, rulePathOf, type RealPathOf } from '../os/pathUtils';
import { parseElicitationRequest, validateElicitationAnswer, type ElicitationAnswer, type ElicitationRequest } from '@shared/elicitation';
import { parseCodexPermissionPreset } from '@shared/codexPermissions';
import { codexResolverDeps, resolveCodexBinary, type CodexSpawnCommand } from '../os/codexBinaryResolver';
import { MAGE_MCP_CALLER_ENV } from '../host/mcpCallers';
import { scrubAgentEnv } from '../os/agentEnv';
import { codexShellExcludeArgs, codexUserShellExclude, toCodexOverrides } from '../config/mcpProviderTranslate';
import { bridgeDocument, type BridgedFile } from '../instructions/instructionsBridge';
import type { AuthModel, EngineRequest, LaunchParams, PermissionRef, ProviderAdapter, SpawnPlan, SteerEncoding } from './providerAdapter';
import { describeRpcError, isRecord, MIN_MASKED_MCP_VALUE_LENGTH, redactEventSecrets } from './jsonRpc';
import {
  APPROVAL_METHODS,
  approvalRequest,
  approvalResult,
  modelsEvent,
  normalizeNotification,
  rateLimitEvents,
  contextUsageOf,
  trackTokenUsage,
  EMPTY_USAGE_TRACKER,
  type CodexUsageTracker,
} from './codexProtocol';

// Adapter de Codex (CLI de OpenAI) sobre `codex app-server`: JSON-RPC 2.0 por stdio, una linea por
// mensaje, proceso PERSISTENTE. Es el unico CLI que pide permiso por protocolo como Claude: las
// peticiones `item/*/requestApproval` pasan por los dialogos de Mage.
//
// Medido con cuenta ChatGPT contra codex-cli 0.160.0 (spike/codex-spike.mjs --verify --real):
// deltas, items, uso, aprobaciones de comando/edicion, corte y resume tras reiniciar. El handshake
// habilita experimentalApi porque los perfiles de permisos lo exigen en esta version.
//
// Ciclo: al lanzar se encola `initialize`; con su respuesta, `initialized` + `thread/start` (o
// `thread/resume` en un relanzado) + el catalogo y los limites. Los mensajes del usuario que lleguen
// antes de tener hilo se encolan y salen como `turn/start` en cuanto hay `threadId`.

// Cuenta de Codex resuelta en main: su CODEX_HOME y, si es de API, su clave (boveda).
export interface CodexAccount {
  readonly home: string;
  readonly apiKey: string | null;
}

export interface CodexAdapterDeps {
  readonly resolveBinary?: () => string;
  // Cómo lanzar `codex <args>` (main pasa `codexSpawnCommand`, con la guarda de `app.isPackaged`). Sin él, `resolveBinary`.
  readonly spawnCommand?: (args: readonly string[]) => CodexSpawnCommand;
  // La cuenta de Codex cuyo CODEX_HOME es `accountDir`, o null (la sesion por defecto, `~/.codex`).
  readonly resolveAccount?: (accountDir: string) => CodexAccount | null;
  // Puente de instrucciones: los CLAUDE.md que codex no tiene como suyos, para el cwd y el
  // CODEX_HOME (null = el de por defecto). Lo lee main: el adapter no toca el disco.
  readonly resolveInstructions?: (cwd: string, codexHome: string | null) => readonly BridgedFile[];
  // El config.toml de la cuenta, para unir su `shell_environment_policy.exclude` al de Mage. Sin él, solo el de Mage.
  readonly codexConfig?: CodexConfigReader;
  // Las reglas de «Siempre» de la cuenta (carpeta de la cuenta), leídas en cada petición de aprobación.
  readonly alwaysRules?: (accountDir: string) => AlwaysRules;
  // «Siempre»: main guarda la regla en esa cuenta y avisa a las ventanas. false = no se pudo guardar.
  readonly rememberAlways?: (accountDir: string, rule: string) => boolean;
  // Enlaces resueltos de las rutas de una edición y de la carpeta de trabajo. Sin él (tests), la ruta tal cual.
  readonly realPathOf?: RealPathOf;
}

export interface CodexConfigReader {
  // Ruta del config.toml del CODEX_HOME dado (null = el de por defecto).
  readonly path: (codexHome: string | null) => string;
  // Su texto, o null si no existe; lanza si no se puede leer.
  readonly read: (path: string) => string | null;
  readonly warn: (message: string, data: Record<string, unknown>) => void;
}

const UNREADABLE_USER_EXCLUDE = 'No se entiende el shell_environment_policy.exclude del config.toml de Codex: se aplica solo el de Mage';

// Medido en 0.144.4: el app-server NO lee `CODEX_API_KEY`/`OPENAI_API_KEY` del entorno («Missing
// bearer»), pero un proveedor propio con `env_key` SI manda la clave («Incorrect API key provided»).
// Asi la clave de una cuenta de API va por el entorno y nunca a su `auth.json`. La variable lleva KEY en
// el nombre: la politica de entorno por defecto de codex no la pasa a los comandos (sin verificar).
export const CODEX_API_KEY_ENV = 'MAGE_CODEX_API_KEY';
const CODEX_API_PROVIDER = 'mage-openai';
// Sin `spawnCommand` ni `resolveBinary` (solo tests) no hay `app.isPackaged` que mirar: el Codex instalado, nunca MAGE_CODEX_BIN.
const resolveInstalledCodex = (): string => resolveCodexBinary(codexResolverDeps(true));
// El que usa Codex sin `model_provider` en su configuración (medido: sus hilos lo declaran así).
const CODEX_DEFAULT_PROVIDER = 'openai';
const API_PROVIDER_ARGS: readonly string[] = [
  '-c',
  `model_providers.${CODEX_API_PROVIDER}={name="OpenAI",base_url="https://api.openai.com/v1",env_key="${CODEX_API_KEY_ENV}",wire_api="responses"}`,
  '-c',
  `model_provider="${CODEX_API_PROVIDER}"`,
];

// Proveedor con el que Mage lanza la cuenta y el que la migración declara en lo que escribe para ella: Codex reanuda
// con el del hilo, no con el configurado (ver docs/arquitectura/conversaciones.md#invariantes-y-trampas). La
// suscripción no lleva proveedor de Mage: si su config.toml declara otro, el resume lo detecta y no sigue.
export function codexModelProviderFor(account: CodexAccount | null): string {
  return account === null || account.apiKey === null ? CODEX_DEFAULT_PROVIDER : CODEX_API_PROVIDER;
}

// El `model_provider` efectivo de la cuenta según `config/read`; sin él, el de Codex por defecto.
function configuredProvider(result: unknown): string {
  const config = isRecord(result) && isRecord(result.config) ? result.config : null;
  const provider = config?.model_provider;
  return typeof provider === 'string' && provider.length > 0 ? provider : CODEX_DEFAULT_PROVIDER;
}

// Puente de instrucciones, MEDIDO sin cuenta contra un servidor Responses falso (codex-cli 0.144.4,
// `spike/codex-spike.mjs --instructions`):
//   - el CLAUDE.md del PROYECTO lo lee el propio codex con este fallback, como si fuera su AGENTS.md
//     («# AGENTS.md instructions for <cwd>») y solo en la carpeta que no tenga AGENTS.md;
//   - el GLOBAL va en `developerInstructions` de `thread/start` (un mensaje developer). En
//     `thread/resume` el hilo conserva las suyas y las nuevas se ignoran, asi que solo se mandan al empezar.
// El `-c` pisa un `project_doc_fallback_filenames` que el usuario tenga en su config.toml, por eso solo se pasa cuando hay puente.
const PROJECT_FALLBACK_ARGS: readonly string[] = ['-c', 'project_doc_fallback_filenames=["CLAUDE.md"]'];

const CLIENT_INFO = { name: 'mage', title: 'Mage', version: '0.1.2' } as const;
// `on-request`: el modelo pide aprobacion cuando sale del sandbox (medido: en una carpeta sin confianza
// el sandbox queda en solo lectura, asi que escribir pide permiso).
const APPROVAL_POLICY = 'on-request';
const JSONRPC_METHOD_NOT_FOUND = -32601;
// Rechazo de `turn/steer` (medido en 0.164.0): sin turno activo o con otro turno activo; el turno ya no es el nuestro.
const JSONRPC_INVALID_REQUEST = -32600;
const STALE_STEER_MESSAGES: readonly string[] = ['no active turn to steer', 'expected active turn id'];
// Ids de las peticiones propias de Mage, para reconocer su respuesta.
type OwnRequest = 'initialize' | 'config' | 'threadMeta' | 'thread' | 'turn' | 'models' | 'rateLimits' | 'steer' | 'engine' | 'other';

interface PendingApproval {
  readonly rawId: unknown;
  readonly method: string;
  readonly params: unknown;
  readonly rule: string | null; // la regla que guardaría «Siempre»; null = la petición no lo ofrece
}

const SAME_PATH: RealPathOf = (path) => path;
// Lo que lee el modelo cuando una regla denegada de Mage rechaza la petición sin preguntar.
const RULE_DENIED = 'Denegado por una regla de Mage';

// Un comando que una regla de línea exacta puede contestar: `kind` ausente o `command` (no escribir en una terminal ya
// abierta) y sin contexto de red (eso es dar acceso a la red, no ejecutar la línea).
function commandAlwaysRequest(params: Record<string, unknown>): AlwaysRequest | null {
  const kind = params.kind ?? 'command';
  const network = params.networkApprovalContext;
  if (kind !== 'command' || (network !== undefined && network !== null) || typeof params.command !== 'string') return null;
  return { kind: 'command', command: params.command };
}

// Las rutas de los cambios de un `fileChange` (`changes[].path` y el destino de un movimiento, `kind.move_path`).
function changedPaths(changes: unknown): string[] {
  if (!Array.isArray(changes)) return [];
  return changes.flatMap((change: unknown) => {
    if (!isRecord(change) || typeof change.path !== 'string') return [];
    const moved = isRecord(change.kind) && typeof change.kind.move_path === 'string' ? [change.kind.move_path] : [];
    return [change.path, ...moved];
  });
}

// Las claves de `mcp.env` que el entorno heredado no tiene ya (sin distinguir mayúsculas, como `exclude`). Una que el
// usuario ya tiene (`PATH`, `SYSTEMROOT`, `HOME`…) la vería el shell igualmente sin Mage, y quitarla lo rompe.
// Si un MCP declara con un valor secreto una variable que ya existe en el entorno del usuario, el shell ve el valor del MCP.
function newEnvNames(mcpEnv: Readonly<Record<string, string>>, inherited: NodeJS.ProcessEnv): string[] {
  const present = new Set(Object.keys(inherited).filter((name) => inherited[name] !== undefined).map((name) => name.toUpperCase()));
  return Object.keys(mcpEnv).filter((name) => !present.has(name.toUpperCase()));
}

export class CodexAdapter implements ProviderAdapter {
  // El login lo hace el propio CLI (`account/login/start`, orquestado por main) y Mage nunca ve el token.
  readonly auth: AuthModel = { kind: 'external', reason: 'codex guarda su sesión en su CODEX_HOME; Mage solo orquesta el inicio de sesión' };

  private outgoing: unknown[] = [];
  private nextId = 0;
  private readonly own = new Map<number, OwnRequest>();
  private readonly approvals = new Map<string, PendingApproval>();
  private readonly elicitations = new Map<string, { readonly rawId: unknown; readonly request: ElicitationRequest }>();
  private readonly fileChanges = new Map<string, readonly unknown[]>();
  private threadId: string | null = null;
  // Con un `thread/resume` en curso, el proveedor configurado de la cuenta que debe traer su respuesta.
  private resumeProvider: string | null = null;
  private turnId: string | null = null;
  // `turn/start` mandado y sin respuesta todavia: un directo espera a tener el id del turno.
  private turnStarting = false;
  private heldSteers: Array<{ readonly messageId: string; readonly input: unknown[] }> = [];
  // id JSON-RPC de cada `turn/steer` -> id del directo de Mage.
  private readonly steerRequests = new Map<number, string>();
  // id JSON-RPC de cada peticion al motor -> requestId de Mage.
  private readonly engineRequests = new Map<number, string>();
  private usage: CodexUsageTracker = EMPTY_USAGE_TRACKER;
  private queuedInputs: Array<{ readonly input: unknown[]; readonly messageId: string | undefined }> = [];
  private params: LaunchParams | null = null;
  private model = '';
  private effort: string | null = null;
  private permissionProfile: string | null = null;
  private apiKey: string | null = null;
  private secrets: readonly string[] = [];
  private developerInstructions: string | null = null;
  // De la pestaña (sobreviven al relanzado). «Siempre» que no se pudo guardar: regla -> si estaba en los permitidos
  // guardados al fallar; vale aquí hasta que eso cambie, y desde ahí mandan los guardados.
  private readonly unsavedAlways = new Map<string, boolean>();
  // Avisos que nacen al contestar una tarjeta (un `encode*` no emite eventos): salen con lo siguiente que llegue de Codex.
  private pendingNotices: MageEvent[] = [];

  constructor(private readonly deps: CodexAdapterDeps = {}) {}

  // Proceso nuevo: se olvida el estado del anterior y se encola el handshake.
  buildSpawnPlan(params: LaunchParams): SpawnPlan {
    this.resetProcess(params);
    const account = this.deps.resolveAccount?.(params.accountDir) ?? null;
    this.apiKey = account?.apiKey ?? null;
    const mcp = toCodexOverrides(params.shared?.mcpServers ?? []);
    const caller = params.shared?.mageCaller;
    // La clave de API y la credencial se enmascaran siempre; de `mcp.env` solo los valores largos.
    const envSecrets = Object.values(mcp.env).filter((value) => value.length >= MIN_MASKED_MCP_VALUE_LENGTH);
    this.secrets = [...new Set([this.apiKey ?? '', caller?.credential ?? '', ...envSecrets].filter((value) => value.length > 0))];
    const bridged = this.deps.resolveInstructions?.(params.cwd, account?.home ?? null) ?? [];
    const userFiles = bridged.filter((file) => file.scope === 'user');
    this.developerInstructions = [
      ...(userFiles.length === 0 ? [] : [bridgeDocument(userFiles)]),
      ...(params.projectInstructions === undefined ? [] : [`# Mage project instructions\n${params.projectInstructions}`]),
      ...(params.shared?.systemNotice === undefined ? [] : [params.shared.systemNotice]),
    ].join('\n\n') || null;
    const fallback = bridged.some((file) => file.scope === 'project') ? PROJECT_FALLBACK_ARGS : [];
    // Codex solo pasa a un servidor MCP stdio las variables de su lista `env_vars` (lo mismo que hace
    // `toCodexOverrides` con los secretos de los MCP compartidos). Sin `mage` registrado no se anade: un
    // `mcp_servers.mage` sin comando haria fallar el arranque.
    const callerArgs = caller?.forwardToCodexMcp === true ? ['-c', `mcp_servers.mage.env_vars=["${MAGE_MCP_CALLER_ENV}"]`] : [];
    const inherited = scrubAgentEnv(process.env);
    const shellExclude = this.shellExcludeArgs(mcp.env, inherited, account?.home ?? null);
    const args = ['app-server', ...mcp.args, ...callerArgs, ...shellExclude, ...fallback, ...(this.apiKey === null ? [] : API_PROVIDER_ARGS)];
    const env: NodeJS.ProcessEnv = {
      ...inherited,
      ...mcp.env,
      ...(caller === undefined ? {} : { [MAGE_MCP_CALLER_ENV]: caller.credential }),
      ...(account === null ? {} : { CODEX_HOME: account.home }),
      ...(this.apiKey === null ? {} : { [CODEX_API_KEY_ENV]: this.apiKey }),
    };
    // 0.160.0 rechaza thread/start.permissions sin esta capacidad: perfiles y MCP son experimentales.
    this.request('initialize', { clientInfo: CLIENT_INFO, capabilities: { experimentalApi: true } }, 'initialize');
    const launch = this.deps.spawnCommand?.(args) ?? { command: (this.deps.resolveBinary ?? resolveInstalledCodex)(), args, env: {} };
    return { command: launch.command, args: launch.args, env: { ...env, ...launch.env } };
  }

  // Lo que va por el entorno de `codex` para los MCP y la clave no debe verlo el shell del agente. Sin nada que
  // excluir no hay `-c` y el `exclude` del usuario queda intacto. `MAGE_MCP_CALLER` no entra: es la credencial de la
  // MISMA sesión cuyo agente ya tiene las herramientas de Mage, y Claude ya la deja en el shell de su agente.
  private shellExcludeArgs(mcpEnv: Readonly<Record<string, string>>, inherited: NodeJS.ProcessEnv, codexHome: string | null): readonly string[] {
    const own = [...newEnvNames(mcpEnv, inherited), ...(this.apiKey === null ? [] : [CODEX_API_KEY_ENV])];
    if (own.length === 0) return [];
    return codexShellExcludeArgs([...own, ...this.userShellExclude(codexHome)]);
  }

  // El `exclude` del config.toml de la cuenta: un `-c` lo sustituiría, así que se une. Si no se entiende, mandan los
  // secretos de Mage: aviso (sin el contenido del fichero) y solo la lista de Mage.
  private userShellExclude(codexHome: string | null): readonly string[] {
    const reader = this.deps.codexConfig;
    if (reader === undefined) return [];
    const path = reader.path(codexHome);
    let text: string | null;
    try {
      text = reader.read(path);
    } catch (error) {
      reader.warn(UNREADABLE_USER_EXCLUDE, { path, error: error instanceof Error ? error.message : String(error) });
      return [];
    }
    const list = text === null ? [] : codexUserShellExclude(text);
    if (list === null) reader.warn(UNREADABLE_USER_EXCLUDE, { path });
    return list ?? [];
  }

  private resetProcess(params: LaunchParams): void {
    this.params = params;
    this.model = this.model.length === 0 ? params.model : this.model;
    this.effort ??= params.effort ?? '';
    this.permissionProfile ??= params.permissionMode ?? null;
    this.outgoing = [];
    this.own.clear();
    this.approvals.clear();
    this.elicitations.clear();
    this.fileChanges.clear();
    this.threadId = null;
    this.resumeProvider = null;
    this.turnId = null;
    this.turnStarting = false;
    this.heldSteers = [];
    this.steerRequests.clear();
    this.engineRequests.clear();
    this.usage = EMPTY_USAGE_TRACKER;
  }

  takeOutgoing(): readonly unknown[] {
    const messages = this.outgoing;
    this.outgoing = [];
    return messages;
  }

  // Sin hilo todavia, el mensaje espera: sale como `turn/start` en cuanto `thread/start` conteste.
  encodeUserMessage(text: string, attachments: readonly ImageAttachment[] = [], messageId?: string): unknown {
    const input = buildInput(text, attachments);
    if (this.threadId === null) {
      this.queuedInputs.push({ input, messageId });
      return null;
    }
    this.startTurn(input, messageId);
    return null;
  }

  // Directo: `turn/steer` contra el turno en marcha. Con `turn/start` aun sin respuesta, espera al id del turno; sin
  // turno no hay a donde entrar y quien lo pidio lo manda como mensaje normal.
  encodeSteer(messageId: string, text: string, attachments: readonly ImageAttachment[] = []): SteerEncoding {
    const input = buildInput(text, attachments);
    if (this.threadId !== null && this.turnId !== null) {
      this.sendSteer(messageId, input);
      return { kind: 'write', payload: null };
    }
    if (!this.turnStarting) return { kind: 'resolved', outcome: 'no_active_turn' };
    this.heldSteers.push({ messageId, input });
    return { kind: 'write', payload: null };
  }

  // «Siempre» contesta `accept` y guarda la regla de la cuenta (no vale también como «esta sesión»: borrarla en Ajustes la
  // revoca en el acto). Antes de borrar: un «siempre» rechazado no pierde la petición.
  encodePermissionResponse(ref: PermissionRef, decision: PermissionDecision): unknown {
    const pending = this.approvals.get(ref.requestId);
    if (pending === undefined) throw new UserFacingError(localized('errors.engine.codexApprovalUnknown', { requestId: ref.requestId }));
    const always = decision.behavior === 'allow' && decision.scope === 'always';
    if (always && pending.rule === null) throw new Error(`La petición de Codex ${ref.requestId} no ofrece «siempre» (${pending.method})`);
    const result = approvalResult(pending.method, pending.params, decision);
    this.approvals.delete(ref.requestId);
    if (always && pending.rule !== null) this.rememberAlways(pending.rule);
    return { jsonrpc: '2.0', id: pending.rawId, result };
  }

  encodeElicitationResponse(answer: ElicitationAnswer): unknown {
    const pending = this.elicitations.get(answer.requestId);
    if (pending === undefined) throw new UserFacingError(localized('errors.engine.elicitationUnknown', { requestId: answer.requestId }));
    if (!validateElicitationAnswer(pending.request, answer)) throw new Error('Respuesta de elicitation inválida');
    this.elicitations.delete(answer.requestId);
    return { jsonrpc: '2.0', id: pending.rawId, result: { action: answer.action,
      content: answer.action === 'accept' ? (answer.content ?? (pending.request.mode === 'form' ? {} : null)) : null } };
  }

  encodeInterrupt(): unknown {
    if (this.threadId === null || this.turnId === null) return null; // ningun turno en marcha
    return this.requestMessage('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }, 'other');
  }

  // Peticiones de rewind y fork sobre el hilo abierto. Devuelve el mensaje JSON-RPC (como `encodeInterrupt`).
  encodeEngineRequest(requestId: string, request: EngineRequest): unknown {
    if (this.threadId === null) throw new Error(`Peticion al motor de codex sin hilo: requestId=${JSON.stringify(requestId)}`);
    const { method, params } = this.engineCall(this.threadId, request);
    const message = this.requestMessage(method, params, 'engine');
    this.engineRequests.set(this.nextId, requestId);
    return message;
  }

  private engineCall(threadId: string, request: EngineRequest): { readonly method: string; readonly params: Record<string, unknown> } {
    switch (request.kind) {
      case 'thread_revert':
        return { method: 'thread/revert', params: { threadId, beforeTurnId: request.beforeTurnId } };
      case 'thread_fork':
        return { method: 'thread/fork', params: { threadId, lastTurnId: request.lastTurnId, excludeTurns: true } };
      case 'thread_turns':
        return {
          method: 'thread/turns/list',
          params: { threadId, itemsView: 'full', sortDirection: 'asc', ...(request.cursor === null ? {} : { cursor: request.cursor }) },
        };
      default:
        throw new Error(`Codex no admite la peticion al motor: ${request.kind}`);
    }
  }

  // Modelo vacío = sin modelo: el CLI elige el suyo (una delegada sin modelo conocido).
  private modelField(): { model?: string } {
    return this.model.length === 0 ? {} : { model: this.model };
  }

  // Codex fija modelo y permisos POR TURNO (`turn/start`): el cambio aplica al siguiente sin mandar nada.
  encodeSetModel(model: string): unknown {
    if (model.trim().length === 0) throw new Error(`Modelo vacio para codex: ${JSON.stringify(model)}`);
    this.model = model;
    return null;
  }

  encodeSetEffort(effort: string): unknown {
    if (effort.length > 0 && !['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(effort)) {
      throw new Error(`Esfuerzo de codex no valido: ${JSON.stringify(effort)}`);
    }
    this.effort = effort;
    return null;
  }

  encodeSetPermissionMode(mode: string): unknown {
    if (mode.trim().length === 0) throw new Error(`Modo de permiso vacio para codex: ${JSON.stringify(mode)}`);
    this.permissionProfile = mode;
    return null;
  }

  normalize(raw: unknown): MageEvent[] {
    if (!isRecord(raw)) return [];
    const notices = this.pendingNotices;
    this.pendingNotices = [];
    const events = [...notices, ...this.dispatch(raw)];
    return this.secrets.length === 0 ? events : events.map((event) => redactEventSecrets(event, this.secrets));
  }

  private dispatch(raw: Record<string, unknown>): MageEvent[] {
    const hasId = raw.id !== undefined && raw.id !== null;
    if (hasId && typeof raw.method === 'string') return this.onServerRequest(raw.id, raw.method, raw.params);
    if (hasId) return this.onResponse(raw);
    if (typeof raw.method !== 'string') return [];
    this.trackFileChanges(raw.method, raw.params);
    if (raw.method === 'thread/tokenUsage/updated') this.usage = trackTokenUsage(this.usage, raw.params);
    if (raw.method === 'serverRequest/resolved') return this.onResolved(raw.params);
    const events = normalizeNotification(raw.method, raw.params, this.usage.turn);
    const closed = raw.method === 'turn/completed' ? this.closeTurn() : [];
    const context = raw.method === 'thread/tokenUsage/updated' ? contextUsageOf(raw.params) : null;
    const withContext = context === null ? events : [...events, { kind: 'context_usage', usage: context } as MageEvent];
    return closed.length === 0 ? withContext : [...withContext, ...closed];
  }

  private closeTurn(): MageEvent[] {
    this.turnId = null;
    this.turnStarting = false;
    // El total del hilo se conserva: el turno siguiente cuenta desde el.
    this.usage = { ...this.usage, turn: null };
    this.fileChanges.clear();
    return this.releaseHeldSteers();
  }

  // 0.160.0 manda el diff en item/started; requestApproval solo lleva el itemId.
  private trackFileChanges(method: string, params: unknown): void {
    if (!isRecord(params) || !isRecord(params.item) || typeof params.item.id !== 'string') return;
    const item = params.item;
    if (method === 'item/completed') this.fileChanges.delete(params.item.id);
    if (method !== 'item/started' || item.type !== 'fileChange' || !Array.isArray(item.changes)) return;
    this.fileChanges.set(params.item.id, item.changes);
  }

  // --- Respuestas a lo que pidio Mage -------------------------------------------------------------

  private onResponse(raw: Record<string, unknown>): MageEvent[] {
    const kind = typeof raw.id === 'number' ? this.own.get(raw.id) : undefined;
    if (kind === undefined) return [];
    const id = raw.id as number;
    this.own.delete(id);
    if (kind === 'steer') return this.afterSteer(id, raw);
    if (kind === 'turn') return this.afterTurnStart(raw);
    if (kind === 'engine') return this.afterEngineRequest(id, raw);
    if (isRecord(raw.error)) return this.onError(kind, raw.error);
    switch (kind) {
      case 'initialize':
        return this.afterInitialize();
      case 'config':
        return this.afterConfig(raw.result);
      case 'threadMeta':
        return this.afterThreadMeta(raw.result);
      case 'thread':
        return this.afterThread(raw.result);
      case 'models':
        return modelsEvent(raw.result);
      case 'rateLimits':
        return rateLimitEvents(raw.result);
      default:
        return [];
    }
  }

  private afterEngineRequest(id: number, raw: Record<string, unknown>): MageEvent[] {
    const requestId = this.engineRequests.get(id);
    if (requestId === undefined) return [];
    this.engineRequests.delete(id);
    const failed = isRecord(raw.error);
    return [{ kind: 'engine_response', requestId, ok: !failed, result: raw.result ?? null, error: failed ? describeRpcError(raw.error as Record<string, unknown>) : null }];
  }

  // Un fallo de la telemetria (limites sin cuenta: «authentication required», medido) no ensucia la
  // conversacion; uno del arranque o del turno si se pinta.
  private onError(kind: OwnRequest, error: Record<string, unknown>): MageEvent[] {
    if (kind === 'models' || kind === 'rateLimits' || kind === 'other') return [];
    return [{ kind: 'error', localized: localized('events.codex.requestRejected', { kind, detail: String(error.message) }) }];
  }

  private afterInitialize(): MageEvent[] {
    const params = this.requireParams();
    this.outgoing.push({ jsonrpc: '2.0', method: 'initialized' });
    const resume = params.conversationId !== undefined && params.conversationId.length > 0;
    // Codex reanuda con el proveedor del hilo, no con el configurado, y nada más reanudar ya se conecta a él: antes de
    // `thread/resume` se comparan el configurado (`config/read`) y el del hilo (`thread/read`, sin reanudarlo).
    if (resume) this.request('config/read', { cwd: params.cwd }, 'config');
    else this.request('thread/start', { ...this.threadCommon(), ...this.instructionsField() }, 'thread');
    this.request('model/list', {}, 'models');
    this.request('account/rateLimits/read', undefined, 'rateLimits');
    return [];
  }

  private afterConfig(result: unknown): MageEvent[] {
    this.resumeProvider = configuredProvider(result);
    this.request('thread/read', { threadId: this.requireParams().conversationId, includeTurns: false }, 'threadMeta');
    return [];
  }

  private afterThreadMeta(result: unknown): MageEvent[] {
    const thread = isRecord(result) && isRecord(result.thread) ? result.thread : null;
    const mismatch = this.providerMismatch(thread?.modelProvider);
    if (mismatch !== null) {
      this.resumeProvider = null;
      return [mismatch];
    }
    this.request('thread/resume', { ...this.threadCommon(), threadId: this.requireParams().conversationId }, 'thread');
    return [];
  }

  private threadCommon(): Record<string, unknown> {
    return { cwd: this.requireParams().cwd, ...this.modelField(), approvalPolicy: this.approvalPolicy(), ...this.permissionsField() };
  }

  // El aviso si el proveedor del hilo no es el configurado de la cuenta; null si coinciden o no hay resume en curso.
  // Un hilo así se queda sin `threadId`: no sale ni lo que esperaba en cola ni lo que llegue después.
  private providerMismatch(threadProvider: unknown): MageEvent | null {
    const expected = this.resumeProvider;
    if (expected === null || threadProvider === expected) return null;
    const thread = typeof threadProvider === 'string' ? threadProvider : '?';
    return { kind: 'error', localized: localized('events.codex.resumeProviderMismatch', { thread, account: expected }) };
  }

  private afterThread(result: unknown): MageEvent[] {
    // Lo comprobado con `thread/read` se vuelve a mirar en la respuesta del resume: es la que dice con cuál sigue.
    const mismatch = this.providerMismatch(isRecord(result) ? result.modelProvider : undefined);
    this.resumeProvider = null;
    if (mismatch !== null) return [mismatch];
    const thread = isRecord(result) && isRecord(result.thread) ? result.thread : null;
    if (thread === null || typeof thread.id !== 'string') return [{ kind: 'error', localized: localized('events.codex.threadWithoutId') }];
    this.threadId = thread.id;
    const model = isRecord(result) && typeof result.model === 'string' ? result.model : this.model;
    const queued = this.queuedInputs;
    this.queuedInputs = [];
    for (const { input, messageId } of queued) this.startTurn(input, messageId);
    // El esquema 0.164.0 pone `default: "legacy"`, pero un campo AUSENTE no se trata como legacy: los hilos que abre
    // Mage son `paginated`. El revert de un legacy se rechaza con `-32600 thread/revert only
    // supports paginated threads`.
    const mode = thread.historyMode === 'legacy' || thread.historyMode === 'paginated' ? thread.historyMode : null;
    return [
      { kind: 'session_init', sessionId: thread.id, model, tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [] },
      { kind: 'thread_history', mode },
    ];
  }

  // --- Peticiones del servidor --------------------------------------------------------------------

  private onServerRequest(rawId: unknown, method: string, params: unknown): MageEvent[] {
    if (method === 'mcpServer/elicitation/request') {
      const server = isRecord(params) && typeof params.serverName === 'string' ? params.serverName : 'MCP';
      const requestId = `codex-elicitation-${String(rawId)}`;
      const request = parseElicitationRequest(requestId, server, params);
      if (request === null) {
        this.outgoing.push({ jsonrpc: '2.0', id: rawId, result: { action: 'cancel', content: null } });
        return [{ kind: 'notice', localized: localized('events.mcp.elicitationUnsupported', { server }) }];
      }
      this.elicitations.set(requestId, { rawId, request });
      return [{ kind: 'elicitation_request', request }];
    }
    const requestId = `codex-${String(rawId)}`;
    const changes = isRecord(params) && typeof params.itemId === 'string' ? this.fileChanges.get(params.itemId) : undefined;
    const enriched = changes !== undefined && isRecord(params) ? { ...params, changes } : params;
    const translated = approvalRequest(requestId, method, enriched);
    if (translated === null) {
      // Una peticion que Mage no implementa se contesta con error: sin respuesta, codex esperaria.
      this.outgoing.push({ jsonrpc: '2.0', id: rawId, error: { code: JSONRPC_METHOD_NOT_FOUND, message: `Mage no implementa ${method}` } });
      return [];
    }
    const always = this.alwaysRequestOf(method, enriched);
    const request = this.withAlways(translated, always, enriched);
    const answered = always === null ? null : this.answeredByRules(always, request.rule ?? null);
    if (answered !== null) {
      this.outgoing.push({ jsonrpc: '2.0', id: rawId, result: approvalResult(method, params, answered) });
      return [];
    }
    this.approvals.set(requestId, { rawId, method, params, rule: request.allowScopes?.includes('always') === true ? (request.rule ?? null) : null });
    return [{ kind: 'permission_request', request }];
  }

  // --- «Siempre», aplicado por Mage (Codex no lo tiene: ver codexProtocol.approvalResult) ---------

  // La petición en la forma del modelo de reglas (alwaysRules.ts), o null si ninguna regla la puede contestar: ampliar
  // permisos, un comando que lleva acceso a red o escribe en una terminal abierta (no es solo ejecutar esa línea), o una
  // pestaña sin lanzar. Una edición son TODAS sus rutas (las de cada cambio, el destino de un movimiento y el `grantRoot`),
  // resueltas; si alguna no se puede resolver, o Codex no dio los cambios, ninguna: no casa ninguna regla de carpeta.
  private alwaysRequestOf(method: string, params: unknown): AlwaysRequest | null {
    if (this.params === null || !isRecord(params)) return null;
    if (method === APPROVAL_METHODS.command) return commandAlwaysRequest(params);
    if (method !== APPROVAL_METHODS.fileChange) return null;
    const raw = [...changedPaths(params.changes), ...(typeof params.grantRoot === 'string' ? [params.grantRoot] : [])];
    const cwd = this.params.cwd;
    const resolved = raw.map((path) => rulePathOf(path, cwd, this.realPathOf()));
    const paths = resolved.every((path): path is string => path !== null) && changedPaths(params.changes).length > 0 ? resolved : [];
    return { kind: 'edit', paths };
  }

  // Ofrece «Siempre» si la regla que guardaría casa con esta misma petición: la línea exacta de un comando, o la carpeta de
  // una edición (el `grantRoot` si está dentro de la carpeta de trabajo; si no, la carpeta de trabajo).
  private withAlways(request: PermissionRequest, always: AlwaysRequest | null, params: unknown): PermissionRequest {
    const rule = always === null ? null : this.ruleFor(always, params);
    if (always === null || rule === null || !alwaysRuleMatches(rule, always, RULE_PATH_PLATFORM)) return request;
    return { ...request, allowScopes: [...(request.allowScopes ?? []), 'always'], rule };
  }

  private ruleFor(always: AlwaysRequest, params: unknown): string | null {
    if (always.kind === 'command') return commandRuleOf(always.command);
    const cwd = this.params === null ? null : this.realPathOf()(this.params.cwd);
    if (cwd === null) return null;
    const grantRoot = isRecord(params) && typeof params.grantRoot === 'string' ? rulePathOf(params.grantRoot, cwd, this.realPathOf()) : null;
    return editFolderRuleOf(grantRoot !== null && isWithinFolder(cwd, grantRoot, RULE_PATH_PLATFORM) ? grantRoot : cwd);
  }

  // La decisión sin tarjeta, o null si hay que preguntar. Las reglas de la cuenta se leen en cada petición: lo guardado o
  // borrado en Ajustes vale ya, también en esta pestaña. Cualquier denegada gana.
  private answeredByRules(always: AlwaysRequest, offeredRule: string | null): PermissionDecision | null {
    const rules = this.savedRules();
    const verdict = alwaysRuleVerdict(rules, always, RULE_PATH_PLATFORM);
    const unsaved = this.allowedUnsaved(offeredRule, rules);
    if (verdict === 'deny') return { behavior: 'deny', message: RULE_DENIED };
    return verdict === 'allow' || unsaved ? { behavior: 'allow' } : null;
  }

  private savedRules(): AlwaysRules {
    return this.params === null ? EMPTY_ALWAYS_RULES : (this.deps.alwaysRules?.(this.params.accountDir) ?? EMPTY_ALWAYS_RULES);
  }

  // Un «Siempre» que no se pudo guardar vale en esta pestaña mientras su regla siga como estaba en los guardados al fallar.
  private allowedUnsaved(rule: string | null, rules: AlwaysRules): boolean {
    const wasAllowed = rule === null ? undefined : this.unsavedAlways.get(rule);
    if (rule === null || wasAllowed === undefined) return false;
    if (rules.allow.includes(rule) === wasAllowed) return true;
    this.unsavedAlways.delete(rule);
    return false;
  }

  private rememberAlways(rule: string): void {
    const account = this.requireParams().accountDir;
    if (this.deps.rememberAlways?.(account, rule) === true) {
      this.unsavedAlways.delete(rule);
      return;
    }
    this.unsavedAlways.set(rule, this.savedRules().allow.includes(rule));
    this.pendingNotices.push({ kind: 'notice', localized: localized('events.codex.alwaysNotSaved', { rule }) });
  }

  private realPathOf(): RealPathOf {
    return this.deps.realPathOf ?? SAME_PATH;
  }

  // Codex resolvio la peticion por su cuenta (turno interrumpido): la tarjeta sobra.
  private onResolved(params: unknown): MageEvent[] {
    if (!isRecord(params) || params.requestId === undefined) return [];
    const requestId = `codex-${String(params.requestId)}`;
    if (!this.approvals.delete(requestId)) return [];
    return [{ kind: 'permission_cancelled', requestId }];
  }

  // --- Envio --------------------------------------------------------------------------------------

  // `messageId` se manda como `clientUserMessageId` para que el item de usuario lo lleve de vuelta.
  private startTurn(input: readonly unknown[], messageId?: string): void {
    if (this.threadId === null) throw new Error('turn/start sin hilo de codex');
    this.turnStarting = true;
    // Medido con codex-cli 0.160.0 y Responses local: omitir esfuerzo manda medium; `effort: low`
    // en turn/start llega como reasoning.effort=low. Thread/start no acepta este campo.
    const effort = this.effort;
    this.request('turn/start', {
      threadId: this.threadId, input, ...this.modelField(),
      ...(messageId === undefined ? {} : { clientUserMessageId: messageId }),
      ...(effort === null || effort.length === 0 ? {} : { effort }),
      approvalPolicy: this.approvalPolicy(), ...this.permissionsField(),
    }, 'turn');
  }

  // Respuesta a `turn/start`: con id de turno salen los directos que esperaban; sin el (error), no hay
  // turno al que entrar.
  private afterTurnStart(raw: Record<string, unknown>): MageEvent[] {
    this.turnStarting = false;
    const result = raw.result;
    this.turnId = isRecord(result) && isRecord(result.turn) && typeof result.turn.id === 'string' ? result.turn.id : null;
    const rejected = isRecord(raw.error) ? this.onError('turn', raw.error) : [];
    if (this.turnId === null) return [...rejected, ...this.releaseHeldSteers()];
    const held = this.heldSteers;
    this.heldSteers = [];
    for (const steer of held) this.sendSteer(steer.messageId, steer.input);
    return rejected;
  }

  private sendSteer(messageId: string, input: readonly unknown[]): void {
    if (this.threadId === null || this.turnId === null) throw new Error(`turn/steer sin hilo o sin turno de codex: ${messageId}`);
    this.request('turn/steer', { threadId: this.threadId, expectedTurnId: this.turnId, input, clientUserMessageId: messageId }, 'steer');
    this.steerRequests.set(this.nextId, messageId);
  }

  // Directos que esperaban un turno que no llego: no hay a donde entrar.
  private releaseHeldSteers(): MageEvent[] {
    const held = this.heldSteers;
    this.heldSteers = [];
    return held.map(({ messageId }) => ({ kind: 'steer_result', messageId, outcome: 'no_active_turn' }) as MageEvent);
  }

  private afterSteer(id: number, raw: Record<string, unknown>): MageEvent[] {
    const messageId = this.steerRequests.get(id);
    if (messageId === undefined) return [];
    this.steerRequests.delete(id);
    if (!isRecord(raw.error)) return [{ kind: 'steer_result', messageId, outcome: 'active_turn' }];
    return [steerRejection(messageId, raw.error)];
  }

  // El modo de permiso de Mage para codex es un perfil de su `permissionProfile/list` (`:workspace`…).
  private permissionsField(): { readonly permissions?: string } {
    const preset = this.permissionProfile === null ? null : parseCodexPermissionPreset(this.permissionProfile);
    return preset === null ? {} : { permissions: preset.profile };
  }

  private approvalPolicy(): string {
    return this.permissionProfile === null ? APPROVAL_POLICY
      : (parseCodexPermissionPreset(this.permissionProfile)?.approvalPolicy ?? APPROVAL_POLICY);
  }

  private instructionsField(): { readonly developerInstructions?: string } {
    return this.developerInstructions === null ? {} : { developerInstructions: this.developerInstructions };
  }

  private request(method: string, params: unknown, kind: OwnRequest): void {
    this.outgoing.push(this.requestMessage(method, params, kind));
  }

  private requestMessage(method: string, params: unknown, kind: OwnRequest): unknown {
    this.nextId += 1;
    this.own.set(this.nextId, kind);
    return { jsonrpc: '2.0', id: this.nextId, method, ...(params === undefined ? {} : { params }) };
  }

  private requireParams(): LaunchParams {
    if (this.params === null) throw new Error('codex contesto antes de lanzar el proceso');
    return this.params;
  }
}

function buildInput(text: string, attachments: readonly ImageAttachment[]): unknown[] {
  const input: unknown[] = [{ type: 'text', text, text_elements: [] }];
  for (const attachment of attachments) {
    // Codex solo recibe imagenes; la resolucion de menciones nunca le manda un PDF.
    if (!ALLOWED_IMAGE_TYPES.has(attachment.mediaType)) throw new Error(`Codex solo admite imagenes como adjunto, llego ${JSON.stringify(attachment.mediaType)}`);
    input.push({ type: 'image', url: `data:${attachment.mediaType};base64,${attachment.data}` });
  }
  return input;
}

// Traduce el rechazo de `turn/steer` (formas medidas en 0.164.0): review/compact -> not_steerable con su
// tipo; turno ya acabado o cambiado -> no_active_turn; cualquier otro -> failed con el detalle.
function steerRejection(messageId: string, error: Record<string, unknown>): MageEvent {
  const info = isRecord(error.data) && isRecord(error.data.codexErrorInfo) ? error.data.codexErrorInfo : null;
  const notSteerable = info !== null && isRecord(info.activeTurnNotSteerable) ? info.activeTurnNotSteerable : null;
  if (notSteerable !== null) {
    const turnKind = typeof notSteerable.turnKind === 'string' ? notSteerable.turnKind : 'unknown';
    return { kind: 'steer_result', messageId, outcome: 'not_steerable', turnKind };
  }
  const message = String(error.message);
  const stale = error.code === JSONRPC_INVALID_REQUEST && STALE_STEER_MESSAGES.some((prefix) => message.startsWith(prefix));
  if (stale) return { kind: 'steer_result', messageId, outcome: 'no_active_turn' };
  return { kind: 'steer_result', messageId, outcome: 'failed', localized: localized('events.codex.requestRejected', { kind: 'steer', detail: message }) };
}
