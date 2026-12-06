import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ImageAttachment } from '@shared/ipc';
import { ALLOWED_IMAGE_TYPES } from '@shared/attachments';
import type { MageEvent, PermissionDecision, PermissionRequest } from '@shared/events';
import { localized, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import { AGY_EFFORT_LEVELS, AGY_PERMISSION_MODES, agyModelFixesEffort } from '@shared/providers';
import { agyResolverDeps, resolveAgyBinary } from '../os/agyBinaryResolver';
import type { AgentSpawnCommand } from '../os/agentBinaryResolver';
import { scrubAgentEnv } from '../os/agentEnv';
import { isPathUnder, RULE_PATH_PLATFORM, rulePathOf, type RealPathOf } from '../os/pathUtils';
import { AGY_MCP_SCHEMAS_PARTS, AGY_SKILLS_PARTS, agyProfileLaunch, type AgyProfileMode } from './agyProfile';
import { agyMcpRuleOf, agyMcpRuleVerdict, EMPTY_AGY_COMMAND_RULES, type AgyCommandRules, type AgyCommandVerdict, type AgyMcpTool } from '@shared/agyRules';
import { alwaysRuleMatches, alwaysRuleVerdict, editFolderRuleOf, type AlwaysRequest } from '@shared/alwaysRules';
import { MAGE_READ_ONLY_TOOLS } from '../mcpServer/registration';
import { MAGE_MCP_SERVER_NAME } from '../mcpServer/registrationStatus';
import {
  acpMcpToolName,
  acpMcpToolOf,
  allowOnceOutcome,
  describeValue,
  type AcpPermissionOutcome,
  normalizeAcpUpdate,
  permissionOutcome,
  permissionRequestOf,
  rejectOnceOutcome,
  sessionSetupOf,
  THOUGHT_LEVEL_CONFIG,
  thoughtLevelsOf,
  toAcpMode,
  turnResultOf,
} from './acpProtocol';
import { toAcpMcpServers, type AcpMcpServer, type AcpMcpServers } from '../config/mcpProviderTranslate';
import { classifyRpcMessage, describeRpcError, isRecord, MIN_MASKED_MCP_VALUE_LENGTH, redactEventSecrets, redactSecrets, redactSecretsDeep, type RpcId, type RpcMessage } from './jsonRpc';
import type { AuthModel, EngineRequest, LaunchParams, PermissionRef, ProviderAdapter, SpawnPlan } from './providerAdapter';

// Adapter del CLI de Antigravity (`agy`) como motor nativo, por ACP: `agy acp` habla JSON-RPC 2.0 por stdio, una
// linea por mensaje, con un proceso PERSISTENTE por pestaña. Medido en agy 1.5.19 (`spike/agy-acp-spike.mjs`); el
// handshake, los modos, `set_model`, `session/load` y los permisos, re-medidos en 1.5.24. La
// traduccion pura vive en acpProtocol.ts; aqui solo el estado: ids, fase, cola de mensajes y permisos pendientes.
// Por defecto consume la SUSCRIPCION de Google con el login propio de `agy`; una cuenta por clave lleva su
// `GEMINI_API_KEY`. Las dos corren con la casa real del usuario y una carpeta de cuenta propia de Mage por
// `--gemini-dir` (ver agyProfile.ts).
//
// Ciclo de un proceso: `initialize` -> `session/new` (o `session/load` en un relanzado, con el id que dio agy) ->
// modelo, esfuerzo y modo (`load` devuelve el modelo al de por defecto, medido) -> los mensajes en cola, de uno en uno.
//   - Permisos por los dialogos de Mage (`session/request_permission`). ACP solo ofrece «esta vez»: «esta sesion» la
//     recuerda el adapter por comando exacto y «siempre» lo guarda main en los «Comandos de agy», que el adapter lee en
//     cada peticion.
//   - Interrumpir es `session/cancel`: el turno para y el proceso sigue vivo, con su conversacion.
//   - Modelo, esfuerzo y modo se cambian en caliente.
//   - Las imagenes van como bloques `image` del prompt (medido: contesta bien el color).
//   - El `usage` de cada `session/prompt` es POR TURNO (medido): se traduce tal cual.

const ACP_ARGS = ['acp'] as const;
// Sin `spawnCommand` (solo tests) no hay `app.isPackaged` que mirar: el agy instalado, nunca MAGE_AGY_BIN.
const resolveInstalledAgy = (): string => resolveAgyBinary(agyResolverDeps(true));
const PROTOCOL_VERSION = 1;
// Mage no implementa el sistema de ficheros ni la terminal del cliente: agy usa los suyos.
const CLIENT_CAPABILITIES = { fs: { readTextFile: false, writeTextFile: false }, terminal: false } as const;
const JSONRPC_METHOD_NOT_FOUND = -32601;
const JSONRPC_INVALID_PARAMS = -32602;
const PROMPT_METHOD = 'session/prompt';
// `auth_required` de la especificacion de ACP.
const ACP_AUTH_REQUIRED = -32000;
const PERMISSION_METHOD = 'session/request_permission';
const UPDATE_METHOD = 'session/update';
const CONFIG_UPDATE = 'config_option_update';
// Lo que `session/load` reemite del historial antes de responder (la pestaña ya lo tiene). El estado (comandos, modo,
// ocupacion del contexto, opciones) pasa: puede que agy solo lo mande entonces.
const HISTORY_UPDATES: ReadonlySet<string> = new Set(['user_message_chunk', 'agent_message_chunk', 'agent_thought_chunk', 'tool_call', 'tool_call_update']);
// Sin modo elegido, el que pregunta (como Claude). Es el unico que cumple los dialogos de permiso propios.
const DEFAULT_MODE = 'default';
// Las herramientas de Mage que solo leen no piden permiso, como en Claude. agy pide permiso por CADA herramienta MCP
// (medido en 1.5.25) y por ACP no aplica reglas: las aplica Mage.
const MAGE_READ_ONLY_ACP_TOOLS: ReadonlySet<string> = new Set(MAGE_READ_ONLY_TOOLS.map((tool) => acpMcpToolName(MAGE_MCP_SERVER_NAME, tool)));

// Peticiones propias de Mage, para reconocer su respuesta.
type OwnRequest = 'initialize' | 'new' | 'load' | 'setting' | 'prompt' | 'fork';
type Phase = 'initializing' | 'opening' | 'loading' | 'configuring' | 'ready';
type RpcResponse = Extract<RpcMessage, { kind: 'response' }>;
type PromptBlock = { readonly type: 'text'; readonly text: string } | { readonly type: 'image'; readonly mimeType: string; readonly data: string };
type ErrorEvent = Extract<MageEvent, { kind: 'error' }>;

interface PendingPermission {
  readonly rawId: RpcId;
  readonly options: unknown;
  readonly key: string | null; // clave de «esta sesion» (sessionKeyOf); null = la peticion no la ofrece
  readonly alwaysRule: string | null; // la linea o la regla MCP que guardaria «siempre»; null = la peticion no lo ofrece
}

// Lo que el proceso en curso necesita del lanzamiento.
interface ProcessLaunch {
  readonly cwd: string;
  readonly conversationId: string | null;
  readonly projectInstructions: string | null; // las de Mage; null = ninguna o en blanco
  readonly profileDir: string | undefined;
}

// Cuenta de agy por clave de API: su perfil y su clave, resueltos en main (boveda).
export interface AgyApiAccount {
  readonly profileDir: string;
  readonly apiKey: string;
}

// Dónde deja main la carpeta del puente de una conversación (`send`: agy aún no la tiene y va en `additionalDirectories`).
interface AgyBridgePlacement {
  readonly key: string;
  readonly directory: string;
  readonly send: boolean;
}

// Puente de instrucciones: la carpeta con el GEMINI.md de los CLAUDE.md que agy no tiene como suyos, una por conversación y
// fuera del repo (ver agyBridgeFolder.ts). La escribe main: el adapter no toca el disco.
export interface AgyInstructionsBridge {
  // La carpeta de la conversación (null = nueva), ya escrita.
  readonly place: (conversationId: string | null, cwd: string) => AgyBridgePlacement;
  // Antes de cada prompt: el GEMINI.md que toca, si no es ya ese.
  readonly refresh: (key: string, cwd: string) => void;
  // Tras el primer turno con una carpeta que agy no tenía: ya la guardó con la conversación.
  readonly bind: (conversationId: string, key: string) => void;
}

export interface AgyAdapterDeps {
  readonly resolveBinary?: () => string;
  // Cómo lanzar `agy <args>` (main pasa `agySpawnCommand`, con la guarda de `app.isPackaged`). Sin él, `resolveBinary`.
  readonly spawnCommand?: (args: readonly string[]) => AgentSpawnCommand;
  // La cuenta de API cuyo perfil es `accountDir`, o null (suscripcion: el login propio de agy).
  readonly resolveApiAccount?: (accountDir: string) => AgyApiAccount | null;
  // La cuenta de SUSCRIPCION registrada cuyo perfil es `accountDir` (login en fichero dentro del perfil), o null.
  readonly resolveSubscriptionAccount?: (accountDir: string) => { readonly profileDir: string } | null;
  // ¿Tiene ese perfil el fichero de token? Sin el, lanzar caeria a la cuenta global de Windows sin avisar.
  readonly hasSubscriptionLogin?: (profileDir: string) => boolean;
  // Perfil de Mage para la suscripcion. Sin el (tests), agy corre con el perfil real del usuario.
  readonly subscriptionProfileDir?: () => string;
  // Prepara el perfil ANTES de lanzar (enlaces y settings.json con las reglas). Lo escribe main: el
  // adapter no toca el disco.
  readonly prepareProfile?: (profileDir: string, mode: AgyProfileMode) => void;
  readonly instructionsBridge?: AgyInstructionsBridge;
  // Los «Comandos de agy» guardados (lineas exactas permitidas y denegadas). Se leen en cada peticion de permiso: los
  // aplica Mage porque agy por ACP no aplica las reglas del settings.json del perfil.
  readonly commandRules?: () => AgyCommandRules;
  // «Siempre» para esa linea exacta, esa regla `mcp(<servidor>/<herramienta>)` o la de edicion de la carpeta de trabajo:
  // main la guarda en los «Comandos de agy» y avisa a las ventanas. false = no se pudo guardar.
  readonly rememberAlwaysCommand?: (command: string) => boolean;
  // Enlaces resueltos de las rutas de una edicion y de la carpeta de trabajo. Sin el (tests), la ruta tal cual.
  readonly realPathOf?: RealPathOf;
}

const SAME_PATH: RealPathOf = (path) => path;
// Herramientas en que se traduce una edicion de agy (acpProtocol.editOf).
const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write']);

// Entorno del hijo, los argumentos de su carpeta de cuenta y esa carpeta (undefined = la real del usuario, solo en tests).
interface ChildLaunch {
  readonly env: NodeJS.ProcessEnv;
  readonly args: readonly string[];
  readonly profileDir: string | undefined;
}

function acpLaunch(env: NodeJS.ProcessEnv, profileDir: string, fileToken: boolean): ChildLaunch {
  const launch = agyProfileLaunch('acp', { profileDir, home: homedir(), fileToken });
  return { env: { ...env, ...launch.env }, args: launch.args, profileDir };
}

export class AgyAdapter implements ProviderAdapter {
  // El login lo hace el propio agy (Mage lo lanza en el perfil de la cuenta y le pasa el codigo que da Google, sin
  // ver el token): `AgyLoginService`. Las cuentas por clave son otra celda de la matriz (providerAccounts.ts).
  readonly auth: AuthModel = {
    kind: 'external',
    reason: 'agy gestiona su propio login; Mage solo lo lanza en el perfil de cada cuenta y relaya el código',
  };

  // Del proceso en curso: los reinicia `buildSpawnPlan`.
  private phase: Phase = 'initializing';
  private readonly own = new Map<number, OwnRequest>();
  // Id JSON-RPC de cada `session/fork` en vuelo -> el `requestId` con el que Mage espera su `engine_response`.
  private readonly forkRequests = new Map<number, string>();
  private outgoing: unknown[] = [];
  private sessionId: string | null = null;
  private promptInFlight = false;
  private readonly pendingPermissions = new Map<string, PendingPermission>();
  // Permisos contestados `cancelled` al interrumpir: su tarjeta se cierra justo antes del `result` del turno.
  private cancelledToReport: string[] = [];
  private turnText = '';
  private thoughtOptions: readonly string[] | null = null;
  // Los modos que ofrece esta agy (`session/new`); null = aún no los ha dicho.
  private offeredModes: readonly string[] | null = null;
  private secrets: readonly string[] = [];
  // Los MCP de la sesion (el de Mage y los compartidos) en forma ACP: viajan en `session/new|load` por stdin.
  private mcp: AcpMcpServers = { servers: [], omitted: [] };
  private launch: ProcessLaunch | null = null;
  // La carpeta del puente de la conversación en curso; `pendingBind` = agy la guarda con el primer turno y hay que apuntarla.
  private bridge: { readonly key: string; readonly pendingBind: boolean } | null = null;
  // Motivo por el que fallo `initialize` o `session/new`: sin sesion, un mensaje se rechaza con el en vez de esperar.
  private startupFailure: LocalizedText | null = null;
  // De la pestaña: sobreviven al relanzado (como `queuedInputs` en Codex).
  private nextId = 0;
  private queuedPrompts: PromptBlock[][] = [];
  private readonly sessionAllowed = new Set<string>();
  // «Siempre» que no se pudo guardar: regla -> si estaba en los permitidos guardados al fallar. Vale en esta pestaña hasta
  // que eso cambie (la regla aparece o desaparece de los guardados); desde ahí mandan los guardados.
  private readonly unsavedAlways = new Map<string, boolean>();
  // Avisos que nacen al contestar una tarjeta (un `encode*` no emite eventos): salen con lo siguiente que llegue de agy.
  private pendingNotices: MageEvent[] = [];
  private settingsSeeded = false;
  private mcpOmissionsNoticed = false;
  private model: string | null = null;
  private effort: string | null = null;
  private mode: string | null = null;

  constructor(private readonly deps: AgyAdapterDeps = {}) {}

  // Proceso nuevo: se olvida el estado del anterior (no la cola ni lo permitido en la sesion) y se encola el handshake.
  // Los MCP de `params.shared` (el de Mage, con la credencial de la sesion en su `env`, y los compartidos) no tocan
  // ni la linea de comandos ni el entorno de agy: van en el `session/new|load` (toAcpMcpServers).
  buildSpawnPlan(params: LaunchParams): SpawnPlan {
    const child = this.childLaunch(params);
    this.resetProcess(params, child);
    this.request('initialize', { protocolVersion: PROTOCOL_VERSION, clientCapabilities: CLIENT_CAPABILITIES }, 'initialize');
    // Sin `--add-dir`: por ACP el `cwd` de `session/new` basta para escribir en la carpeta (medido) y el puente de
    // instrucciones va por sesion (`additionalDirectories`), no por proceso.
    const args = [...ACP_ARGS, ...child.args];
    const launch = this.deps.spawnCommand?.(args) ?? { command: (this.deps.resolveBinary ?? resolveInstalledAgy)(), args, env: {} };
    return { command: launch.command, args: launch.args, env: { ...child.env, ...launch.env } };
  }

  private resetProcess(params: LaunchParams, child: ChildLaunch): void {
    this.seedSettings(params);
    const conversationId = params.conversationId !== undefined && params.conversationId.length > 0 ? params.conversationId : null;
    const projectInstructions = params.projectInstructions !== undefined && params.projectInstructions.trim().length > 0 ? params.projectInstructions : null;
    this.launch = { cwd: params.cwd, conversationId, profileDir: child.profileDir, projectInstructions };
    this.bridge = null;
    this.phase = 'initializing';
    this.own.clear();
    this.forkRequests.clear(); // las peticiones sin respuesta mueren con el proceso: AgentSession las da por falladas
    // Un `session/prompt` que el proceso muerto no llego a escribir vuelve a la cabeza de la cola, en su orden.
    this.queuedPrompts.unshift(...unsentPrompts(this.outgoing));
    this.outgoing = [];
    this.sessionId = null;
    this.promptInFlight = false;
    this.pendingPermissions.clear();
    this.cancelledToReport = [];
    this.turnText = '';
    this.thoughtOptions = null;
    this.startupFailure = null;
    this.mcp = toAcpMcpServers(params.shared?.mcpServers ?? []);
    this.secrets = processSecrets(child.env.GEMINI_API_KEY, params.shared?.mageCaller?.credential, this.mcp.servers);
  }

  // Los ajustes del primer lanzamiento. Despues mandan los que cambie el usuario: AgentSession relanza con los originales.
  private seedSettings(params: LaunchParams): void {
    if (this.settingsSeeded) return;
    this.settingsSeeded = true;
    this.model = params.model.length > 0 ? params.model : null;
    this.effort = params.effort !== undefined && params.effort.length > 0 ? params.effort : null;
    this.mode = params.permissionMode ?? null;
  }

  // Puente de instrucciones, MEDIDO en agy 1.5.25 por ACP: `session/new.additionalDirectories` carga el GEMINI.md de la
  // carpeta como regla del usuario. Es POR CONVERSACION a proposito: el GEMINI.md global del perfil tambien se carga, pero
  // el perfil de la suscripcion es comun y la pestaña de otro proyecto le cambiaria las instrucciones a esta. agy guarda
  // la RUTA en la conversacion y relee el fichero en cada turno, tambien tras `load` y en la bifurcacion: por eso la
  // carpeta vive con la conversacion y solo se manda cuando agy aun no la tiene (otra vez, la acumularia). Sin perfil de
  // Mage (tests) o sin puente, null.
  private placeBridge(launch: ProcessLaunch, conversationId: string | null): AgyBridgePlacement | null {
    if (launch.profileDir === undefined || this.deps.instructionsBridge === undefined) return null;
    const placement = this.deps.instructionsBridge.place(conversationId, launch.cwd);
    this.bridge = { key: placement.key, pendingBind: placement.send };
    return placement;
  }

  // Lo que el agente editara en el puente durante el turno anterior se deshace antes de mandar el siguiente prompt.
  private refreshBridge(): ErrorEvent | null {
    const bridge = this.bridge;
    if (bridge === null || this.deps.instructionsBridge === undefined) return null;
    try {
      this.deps.instructionsBridge.refresh(bridge.key, this.requireLaunch().cwd);
      return null;
    } catch (error) {
      return rejected('bridge', messageOf(error));
    }
  }

  // Con el primer turno agy ya guardo la carpeta con la conversacion: se apunta (si falla, se reintenta en el siguiente).
  private bindBridge(): MageEvent[] {
    const bridge = this.bridge;
    if (bridge === null || !bridge.pendingBind || this.sessionId === null) return [];
    try {
      this.deps.instructionsBridge?.bind(this.sessionId, bridge.key);
    } catch (error) {
      return [rejected('bridge', messageOf(error))];
    }
    this.bridge = { ...bridge, pendingBind: false };
    return [];
  }

  // Env del hijo, SANEADO (scrubAgentEnv borra toda clave heredada, tambien GEMINI_API_KEY), con la casa REAL del
  // usuario y SU carpeta de cuenta por `--gemini-dir` (ver agyProfileLaunch). Una cuenta por clave lleva ademas SU
  // clave: con carpeta propia + `modelProvider: "gemini"` + clave, agy NO cae a la suscripcion (medido con una clave
  // falsa: 400 API_KEY_INVALID).
  private childLaunch(params: LaunchParams): ChildLaunch {
    const env = scrubAgentEnv(process.env);
    const account = this.deps.resolveApiAccount?.(params.accountDir) ?? null;
    const own = account === null ? this.deps.resolveSubscriptionAccount?.(params.accountDir) ?? null : null;
    if (own !== null) return this.subscriptionLaunch(own.profileDir, env);
    const profileDir = account?.profileDir ?? this.deps.subscriptionProfileDir?.();
    if (profileDir === undefined) return { env, args: [], profileDir };
    this.deps.prepareProfile?.(profileDir, account === null ? 'subscription' : 'api-key');
    const profiled = acpLaunch(env, profileDir, false);
    return account === null ? profiled : { ...profiled, env: { ...profiled.env, GEMINI_API_KEY: account.apiKey } };
  }

  // Cuenta de suscripcion con carpeta PROPIA: su login vive en un fichero de esa carpeta (ver AGY_FILE_TOKEN_ENV).
  private subscriptionLaunch(profileDir: string, env: NodeJS.ProcessEnv): ChildLaunch {
    if (this.deps.hasSubscriptionLogin?.(profileDir) === false) {
      throw new UserFacingError(localized('errors.engine.agyLoginMissing', { profileDir }));
    }
    this.deps.prepareProfile?.(profileDir, 'subscription');
    return acpLaunch(env, profileDir, true);
  }

  takeOutgoing(): readonly unknown[] {
    const messages = this.outgoing;
    this.outgoing = [];
    return messages;
  }

  // Un solo `session/prompt` en vuelo: lo que llegue con un turno en marcha, o antes de tener sesion, espera aqui.
  // Tras un arranque fallido no hay sesion que lo lleve: se rechaza con el motivo (el error puede traer datos de agy).
  encodeUserMessage(text: string, attachments: readonly ImageAttachment[] = []): unknown {
    const failure = this.startupFailure;
    if (failure !== null) throw this.maskedError(new UserFacingError(failure));
    this.queuedPrompts.push(promptBlocks(text, attachments));
    const notice = this.flushPrompts().find((event): event is ErrorEvent => event.kind === 'error');
    if (notice !== undefined) throw this.maskedError(new UserFacingError(notice.localized));
    return null;
  }

  encodePermissionResponse(ref: PermissionRef, decision: PermissionDecision): unknown {
    const pending = this.pendingPermissions.get(ref.requestId);
    if (pending === undefined) throw new UserFacingError(localized('errors.engine.permissionUnknown', { requestId: ref.requestId }));
    // Antes de borrar: un «siempre» rechazado no pierde la peticion. Sus opciones son de agy: el error sale enmascarado.
    const always = decision.behavior === 'allow' && decision.scope === 'always';
    if (always && pending.alwaysRule === null) throw new Error(`La peticion de agy ${ref.requestId} no ofrece «siempre»`);
    const result = this.masked(() => permissionOutcome(pending.options, decision));
    this.pendingPermissions.delete(ref.requestId);
    // «Siempre» NO vale también como «esta sesión»: lo que lo permite son los «Comandos de agy» guardados, que se leen en
    // cada petición, así que borrar la regla en Ajustes la revoca en el acto, también en esta pestaña.
    if (decision.behavior === 'allow' && decision.scope !== undefined && !always && pending.key !== null) this.sessionAllowed.add(pending.key);
    if (always && pending.alwaysRule !== null) this.rememberAlways(pending.alwaysRule);
    return { jsonrpc: '2.0', id: pending.rawId, result };
  }

  private rememberAlways(rule: string): void {
    if (this.deps.rememberAlwaysCommand?.(rule) === true) {
      this.unsavedAlways.delete(rule);
      return;
    }
    this.unsavedAlways.set(rule, this.savedRules().allow.includes(rule));
    this.pendingNotices.push({ kind: 'notice', localized: localized('events.agy.alwaysNotSaved', { rule }) });
  }

  // La especificacion de ACP pide contestar `cancelled` a lo pendiente al cancelar. Las tarjetas se cierran cuando llega
  // la respuesta del `prompt` (un `encode*` no emite eventos).
  encodeInterrupt(): unknown {
    if (!this.promptInFlight || this.sessionId === null) return null;
    for (const [requestId, pending] of this.pendingPermissions) {
      this.respond(pending.rawId, { outcome: { outcome: 'cancelled' } });
      this.cancelledToReport.push(requestId);
    }
    this.pendingPermissions.clear();
    // La cola de mensajes NO se vacia: el siguiente sale cuando agy contesta `cancelled`, como en la cola de Claude.
    return { jsonrpc: '2.0', method: 'session/cancel', params: { sessionId: this.sessionId } };
  }

  // El id de Mage tal cual: con sufijo de esfuerzo (`-low`…) `set_model` fija tambien el esfuerzo (medido).
  encodeSetModel(model: string): unknown {
    if (model.trim().length === 0) throw new Error(`Modelo vacio para agy: ${JSON.stringify(model)}`);
    this.model = model;
    if (this.sessionId !== null) this.request('session/set_model', { sessionId: this.sessionId, modelId: model }, 'setting');
    return null;
  }

  // Si el modelo ya fija el esfuerzo no se manda `thought_level`. Un nivel que el modelo actual no ofrece se rechaza.
  encodeSetEffort(effort: string): unknown {
    if (effort.length === 0) {
      this.effort = null;
      return null;
    }
    if (!this.offersEffort(effort)) {
      const offered = (this.thoughtOptions ?? AGY_EFFORT_LEVELS).join(' | '); // los niveles los da agy: se enmascara
      throw this.maskedError(new UserFacingError(localized('events.agy.requestRejected', { kind: THOUGHT_LEVEL_CONFIG, detail: `${JSON.stringify(effort)} (${offered})` })));
    }
    this.effort = effort;
    if (this.sessionId !== null && !this.modelFixesEffort()) this.requestEffort(this.sessionId, effort);
    return null;
  }

  encodeSetPermissionMode(mode: string): unknown {
    const modeId = toAcpMode(mode); // `bypassPermissions` no existe en ACP: lanza con el valor
    this.mode = mode;
    if (this.sessionId !== null) this.request('session/set_mode', { sessionId: this.sessionId, modeId }, 'setting');
    return null;
  }

  // Bifurcar la conversacion de la sesion viva: `session/fork` con sus mismos MCP (el de Mage y los compartidos) y su
  // carpeta de trabajo. Medido en 1.5.25: la bifurcacion es de la conversacion ENTERA (no hay punto de corte), hereda
  // el `append` y la carpeta del puente de la original (agy los guarda en la conversacion: mandarlos otra vez los duplicaria) y su
  // respuesta llega por `engine_response`. El proceso sigue en la sesion original: la bifurcacion se abre aparte, en su pestaña.
  encodeEngineRequest(requestId: string, request: EngineRequest): unknown {
    if (request.kind !== 'session_fork') throw new Error(`agy no admite la peticion al motor: kind=${request.kind}`);
    if (this.sessionId === null) throw new Error(`Peticion al motor de agy sin sesion: requestId=${JSON.stringify(requestId)}`);
    this.request('session/fork', { sessionId: this.sessionId, cwd: this.requireLaunch().cwd, mcpServers: this.mcp.servers }, 'fork');
    this.forkRequests.set(this.nextId, requestId);
    return null;
  }

  normalize(raw: unknown): MageEvent[] {
    const message = classifyRpcMessage(raw);
    if (message === null) return [];
    const events = [...this.pendingNotices.splice(0), ...this.masked(() => this.dispatch(message))];
    return this.secrets.length === 0 ? events : events.map((event) => redactEventSecrets(event, this.secrets));
  }

  // Lo que se lanza con datos de agy (`tool_call` mal formado, opciones, respuestas) puede llevar la clave de la cuenta:
  // sale con el mismo enmascarado que los eventos.
  private masked<T>(body: () => T): T {
    try {
      return body();
    } catch (error) {
      throw this.maskedError(error);
    }
  }

  // Sin `cause`: llevaria el error original, con la clave.
  private maskedError(error: unknown): Error {
    if (this.secrets.length === 0) return error instanceof Error ? error : new Error(String(error));
    if (error instanceof UserFacingError) return new UserFacingError(redactSecretsDeep(error.localized, this.secrets));
    return new Error(redactSecrets(error instanceof Error ? error.message : String(error), this.secrets));
  }

  private dispatch(message: RpcMessage): MageEvent[] {
    switch (message.kind) {
      case 'response':
        return this.onResponse(message);
      case 'request':
        return this.onServerRequest(message.id, message.method, message.params);
      default:
        return message.method === UPDATE_METHOD ? this.onUpdate(message.params) : [];
    }
  }

  // --- Respuestas a lo que pidio Mage -----------------------------------------------------------------

  private onResponse(response: RpcResponse): MageEvent[] {
    const kind = typeof response.id === 'number' ? this.own.get(response.id) : undefined;
    if (kind === undefined) return [];
    this.own.delete(response.id as number);
    switch (kind) {
      case 'initialize':
        return this.afterInitialize(response);
      case 'new':
      case 'load':
        return this.afterSession(kind, response);
      case 'setting':
        return this.afterSetting(response);
      case 'fork':
        return this.afterFork(response);
      default:
        return this.onPromptResponse(response);
    }
  }

  // agy se auto-actualiza: un protocolo distinto del medido se dice con la version recibida en vez de seguir a ciegas.
  private afterInitialize(response: RpcResponse): MageEvent[] {
    if (response.error !== undefined) return this.failStartup(this.startupError('initialize', response.error));
    const version = isRecord(response.result) ? response.result.protocolVersion : undefined;
    if (version !== PROTOCOL_VERSION) return this.failStartup(rejected('initialize', `protocolVersion ${describeValue(version)}`));
    return this.openSession(this.requireLaunch().conversationId);
  }

  // La carpeta del puente va solo si agy aun no la tiene (ver `placeBridge`). La conversacion NUEVA lleva ademas el `append`
  // con lo propio de Mage, que agy guarda en ella: la que se reanuda no lo vuelve a mandar. Las instrucciones de Mage van en
  // `_meta.antigravity.systemPrompt.append`, como instruccion de sistema por debajo de las reglas del usuario, a las que no
  // deben competir; por eso nunca viajan tambien por el `GEMINI.md` del puente.
  private openSession(conversationId: string | null): MageEvent[] {
    const launch = this.requireLaunch();
    let bridge: AgyBridgePlacement | null;
    try {
      bridge = this.placeBridge(launch, conversationId);
    } catch (error) {
      return this.failStartup(rejected('bridge', messageOf(error)));
    }
    const directories = bridge?.send === true ? { additionalDirectories: [bridge.directory] } : {};
    const common = { cwd: launch.cwd, mcpServers: this.mcp.servers, ...directories };
    if (conversationId !== null) {
      this.phase = 'loading';
      this.request('session/load', { sessionId: conversationId, ...common }, 'load');
      return [];
    }
    this.phase = 'opening';
    this.request('session/new', { ...common, ...systemPromptMeta(launch.projectInstructions) }, 'new');
    return [];
  }

  // El `sessionId` de ACP es el id de conversacion del almacen de agy (medido): el que reanuda el historial.
  private afterSession(kind: 'new' | 'load', response: RpcResponse): MageEvent[] {
    if (response.error !== undefined) return kind === 'load' ? this.resumeFailed(response.error) : this.failStartup(this.startupError('session', response.error));
    const sessionId = kind === 'load' ? this.requireLaunch().conversationId : sessionIdOf(response.result);
    if (sessionId === null) return this.failStartup(rejected('session', `sin sessionId: ${describeValue(response.result)}`));
    const setup = sessionSetupOf(response.result);
    this.sessionId = sessionId;
    this.thoughtOptions = setup.thoughtLevels ?? this.thoughtOptions; // o los de un `config_option_update` del `load`
    this.offeredModes = setup.permissionModes ?? this.offeredModes;
    this.applyLaunchSettings(sessionId);
    const model = this.model ?? setup.currentModelId ?? '';
    const modes = this.offeredModes === null ? {} : { permissionModes: this.offeredModes };
    const init: MageEvent = { kind: 'session_init', sessionId, model, tools: [], mcpServers: [], slashCommands: [], skills: [], plugins: [], pluginErrors: [], ...modes };
    const models: MageEvent[] = setup.models.length === 0 ? [] : [{ kind: 'models_available', models: setup.models }];
    return [init, ...models, ...this.mcpOmissionNotices()];
  }

  // Un MCP que no se pudo pasar a agy se dice una vez por pestaña (no en cada relanzado).
  private mcpOmissionNotices(): MageEvent[] {
    if (this.mcpOmissionsNoticed) return [];
    this.mcpOmissionsNoticed = true;
    return this.mcp.omitted.map((omission): MageEvent => ({ kind: 'notice', localized: omission.reason }));
  }

  // Como hacia stream-json con «conversation not found»: se avisa y la pestaña sigue en una conversacion nueva.
  private resumeFailed(error: Record<string, unknown>): MageEvent[] {
    const opened = this.openSession(null);
    return [{ kind: 'error', localized: localized('events.agy.resumeFailed', { detail: describeRpcError(error) }) }, ...opened];
  }

  // Los mensajes que esperaban sesion no la tendran: cada uno recibe el motivo y su `result` de error, para que la
  // pestaña no se quede «trabajando» con mensajes que nadie va a leer. Sin ninguno, solo el aviso.
  private failStartup(notice: ErrorEvent): MageEvent[] {
    this.startupFailure = notice.localized;
    const dropped = this.queuedPrompts.splice(0);
    if (dropped.length === 0) return [notice];
    return dropped.flatMap((): MageEvent[] => [notice, errorResult()]);
  }

  private startupError(kind: string, error: Record<string, unknown>): ErrorEvent {
    const detail = describeRpcError(error);
    if (error.code !== ACP_AUTH_REQUIRED && !/auth/i.test(detail)) return rejected(kind, detail);
    return { kind: 'error', localized: localized('errors.engine.agyLoginMissing', { profileDir: this.requireLaunch().profileDir ?? homedir() }) };
  }

  // Tras `new`/`load` se reaplican modelo, esfuerzo y modo; los mensajes en cola salen cuando agy los confirma. Un
  // esfuerzo guardado que el modelo no ofrece (el `max` de stream-json) se omite en vez de romper el arranque.
  private applyLaunchSettings(sessionId: string): void {
    this.phase = 'configuring';
    if (this.model !== null) this.request('session/set_model', { sessionId, modelId: this.model }, 'setting');
    const effort = this.effort;
    if (effort !== null && !this.modelFixesEffort() && this.offersEffort(effort)) this.requestEffort(sessionId, effort);
    this.request('session/set_mode', { sessionId, modeId: toAcpMode(this.launchMode()) }, 'setting');
  }

  // La frontera ya valida el modo (isKnownPermissionModeFor); un valor guardado que ACP no tenga, o que esta agy no
  // ofrece (`auto` sin su sandbox de terminal), cae al que pregunta en vez de mandarse a ciegas.
  private launchMode(): string {
    const offered = this.offeredModes ?? AGY_PERMISSION_MODES;
    return this.mode !== null && offered.includes(this.mode) ? this.mode : DEFAULT_MODE;
  }

  private afterSetting(response: RpcResponse): MageEvent[] {
    const events = response.error === undefined ? [] : [rejected('setting', describeRpcError(response.error))];
    if (this.phase !== 'configuring' || [...this.own.values()].includes('setting')) return events;
    this.phase = 'ready';
    return [...events, ...this.flushPrompts()];
  }

  // De la respuesta de `session/fork` solo interesa el id de la conversacion nueva (trae ademas modelos y modos de una
  // sesion que este proceso no usa).
  private afterFork(response: RpcResponse): MageEvent[] {
    const id = response.id as number;
    const requestId = this.forkRequests.get(id);
    if (requestId === undefined) return [];
    this.forkRequests.delete(id);
    if (response.error !== undefined) return [engineFailure(requestId, describeRpcError(response.error))];
    const sessionId = sessionIdOf(response.result);
    if (sessionId === null) return [engineFailure(requestId, `session/fork sin sessionId: ${describeValue(response.result)}`)];
    return [{ kind: 'engine_response', requestId, ok: true, result: { sessionId }, error: null }];
  }

  // Fin de turno: las tarjetas canceladas, el texto entero (para las reglas de notificacion) y el `result`. Un error
  // JSON-RPC tambien cierra el turno, para que la pestaña no se quede «trabajando».
  private onPromptResponse(response: RpcResponse): MageEvent[] {
    this.promptInFlight = false;
    const cancelled = this.cancelledToReport.map((requestId): MageEvent => ({ kind: 'permission_cancelled', requestId }));
    this.cancelledToReport = [];
    const text: MageEvent[] = this.turnText.length > 0 ? [{ kind: 'assistant_text', text: this.turnText }] : [];
    this.turnText = '';
    const outcome = response.error === undefined ? turnResultOf(response.result) : promptRejected(response.error);
    const bound = response.error === undefined ? this.bindBridge() : [];
    return [...cancelled, ...text, ...outcome, ...bound, ...this.flushPrompts()];
  }

  // --- Peticiones y notificaciones del servidor -------------------------------------------------------

  // Una peticion que Mage no implementa (`fs/*`, `terminal/*`) se contesta con error: sin respuesta, agy esperaria.
  private onServerRequest(rawId: RpcId, method: string, params: unknown): MageEvent[] {
    if (method !== PERMISSION_METHOD) {
      this.outgoing.push({ jsonrpc: '2.0', id: rawId, error: { code: JSONRPC_METHOD_NOT_FOUND, message: `Mage no implementa ${method}` } });
      return [];
    }
    const options = isRecord(params) ? params.options : undefined;
    const translated = translatePermission(rawId, params);
    if (translated instanceof Error) return this.refusePermission(rawId, options, translated.message);
    const request = this.withEditAlways(this.withMcpAlways(translated));
    const key = request.allowScopes?.includes('session') === true ? sessionKeyOf(request.toolName, request.input) : null;
    const answered = this.answeredAlone(request, key, options);
    if (answered !== null) {
      this.respond(rawId, answered);
      return [];
    }
    const alwaysRule = request.allowScopes?.includes('always') === true ? (request.rule ?? null) : null;
    this.pendingPermissions.set(request.requestId, { rawId, options, key, alwaysRule });
    return [{ kind: 'permission_request', request }];
  }

  // Una herramienta de un MCP de esta sesión ofrece también «Siempre», con la regla `mcp(<servidor>/<herramienta>)` que
  // el adapter ya aplica (savedVerdict). Sin servidor claro o con un nombre que no cabe en una regla, solo «esta sesión».
  private withMcpAlways(request: PermissionRequest): PermissionRequest {
    if (request.allowScopes?.includes('always') === true) return request;
    const tool = this.sessionMcpToolOf(request.toolName);
    const rule = tool === null ? null : agyMcpRuleOf(tool);
    if (rule === null) return request;
    return { ...request, allowScopes: [...(request.allowScopes ?? []), 'always'], rule };
  }

  // Una edición ofrece también «Siempre» con la regla de la carpeta de trabajo, solo si la ruta (resuelta) está dentro:
  // la regla casa con esta misma petición. Fuera, solo «esta sesión».
  private withEditAlways(request: PermissionRequest): PermissionRequest {
    const always = this.alwaysRequestOf(request);
    const folder = this.launch === null ? null : (this.deps.realPathOf ?? SAME_PATH)(this.launch.cwd);
    const rule = folder === null ? null : editFolderRuleOf(folder);
    if (always?.kind !== 'edit' || rule === null || !alwaysRuleMatches(rule, always, RULE_PATH_PLATFORM)) return request;
    return { ...request, allowScopes: [...(request.allowScopes ?? []), 'always'], rule };
  }

  // La petición en la forma del modelo de reglas: la línea de un `Bash` o las rutas resueltas de una edición (si alguna no
  // se puede resolver, ninguna: no casa ninguna regla de carpeta). null = ni comando ni edición.
  private alwaysRequestOf(request: PermissionRequest): AlwaysRequest | null {
    if (request.toolName === 'Bash') return typeof request.input.command === 'string' ? { kind: 'command', command: request.input.command } : null;
    const filePath = request.input.file_path;
    if (!EDIT_TOOLS.has(request.toolName) || typeof filePath !== 'string' || this.launch === null) return null;
    const path = rulePathOf(filePath, this.launch.cwd, this.deps.realPathOf ?? SAME_PATH);
    return { kind: 'edit', paths: path === null ? [] : [path] };
  }

  private sessionMcpToolOf(toolName: string): AgyMcpTool | null {
    return acpMcpToolOf(toolName, this.mcp.servers.map((server) => server.name));
  }

  // La respuesta sin tarjeta, o null si hay que preguntar: lo denegado en los «Comandos de agy» se rechaza; lo permitido
  // allí, un «Siempre» que no se pudo guardar, lo permitido en esta sesión, una lectura de las carpetas de Mage o una
  // herramienta de Mage que solo lee, se permite. Sin la opción que toca en la petición de agy se pregunta.
  private answeredAlone(request: PermissionRequest, key: string | null, options: unknown): AcpPermissionOutcome | null {
    const rules = this.savedRules();
    const verdict = this.savedVerdict(request, rules);
    const unsaved = this.allowedUnsaved(request, rules); // siempre: es lo que ve si los guardados cambiaron
    if (verdict === 'deny') return rejectOnceOutcome(options);
    const allowed = verdict === 'allow' || unsaved || (key !== null && this.sessionAllowed.has(key)) || this.readsMageFolder(request)
      || MAGE_READ_ONLY_ACP_TOOLS.has(request.toolName);
    return allowed ? allowOnceOutcome(options) : null;
  }

  // Los «Comandos de agy» guardados, leídos en cada petición: lo guardado o borrado desde Ajustes u otra pestaña vale ya.
  private savedRules(): AgyCommandRules {
    return this.deps.commandRules?.() ?? EMPTY_AGY_COMMAND_RULES;
  }

  // Lo que dicen los «Comandos de agy»: la línea exacta de un `Bash`, la carpeta de una edición (modelo común con Codex) o
  // la regla `mcp(<servidor>/<herramienta>)` (o `/*`) de una herramienta de un MCP de esta sesión.
  private savedVerdict(request: PermissionRequest, rules: AgyCommandRules): AgyCommandVerdict | null {
    const always = this.alwaysRequestOf(request);
    if (always !== null) return alwaysRuleVerdict(rules, always, RULE_PATH_PLATFORM);
    const tool = this.sessionMcpToolOf(request.toolName);
    return tool === null ? null : agyMcpRuleVerdict(rules, tool);
  }

  // Un «Siempre» sin guardar vale mientras su regla siga como estaba en los guardados al fallar; si cambió, se olvida.
  private allowedUnsaved(request: PermissionRequest, rules: AgyCommandRules): boolean {
    const rule = request.rule;
    const wasAllowed = rule === undefined ? undefined : this.unsavedAlways.get(rule);
    if (rule === undefined || wasAllowed === undefined) return false;
    if (rules.allow.includes(rule) === wasAllowed) return true;
    this.unsavedAlways.delete(rule);
    return false;
  }

  // Lo que Mage pone en la carpeta de cuenta se lee sin preguntar: las skills copiadas (agySkillCopies.ts; usar una lee
  // su SKILL.md y sus auxiliares) y los esquemas MCP que agy guarda ahí. Solo lecturas: escribir sigue preguntando. Lo
  // aplica Mage porque agy 1.5.25 por ACP no aplica las reglas `read_file(<carpeta>)` del settings.json (medido).
  private readsMageFolder(request: PermissionRequest): boolean {
    const profileDir = this.launch?.profileDir;
    const filePath = request.input.file_path;
    if (request.toolName !== 'Read' || profileDir === undefined || typeof filePath !== 'string') return false;
    return [AGY_SKILLS_PARTS, AGY_MCP_SCHEMAS_PARTS].some((parts) => isPathUnder(join(profileDir, ...parts), filePath));
  }

  // Sin tarjeta que enseñar se rechaza en el acto (sin respuesta, el turno de agy se quedaria esperando) y se avisa.
  private refusePermission(rawId: RpcId, options: unknown, reason: string): MageEvent[] {
    const outcome = rejectOnceOutcome(options);
    if (outcome === null) this.outgoing.push({ jsonrpc: '2.0', id: rawId, error: { code: JSONRPC_INVALID_PARAMS, message: reason } });
    else this.respond(rawId, outcome);
    return [rejected('permission', reason)];
  }

  // Solo los de la sesion actual. Mientras `session/load` esta pendiente agy reemite el historial: se ignora.
  private onUpdate(params: unknown): MageEvent[] {
    if (!isRecord(params) || params.sessionId !== this.currentSessionId()) return [];
    const update = params.update;
    if (this.phase === 'loading' && isHistoryUpdate(update)) return [];
    if (isRecord(update) && update.sessionUpdate === CONFIG_UPDATE) this.thoughtOptions = thoughtLevelsOf(update.configOptions) ?? this.thoughtOptions;
    const events = normalizeAcpUpdate(update);
    for (const event of events) if (event.kind === 'stream_delta') this.turnText += event.text;
    return events;
  }

  // Durante `session/load` la sesion aun no esta abierta, pero es la que se reanuda. Sin ninguna (abriendo), null.
  private currentSessionId(): string | null {
    return this.sessionId ?? (this.phase === 'loading' ? this.requireLaunch().conversationId : null);
  }

  // --- Envio ------------------------------------------------------------------------------------------

  // Si el puente no se puede dejar como toca, no sale ningun prompt de la cola: cada uno recibe el motivo y su `result`.
  private flushPrompts(): MageEvent[] {
    if (this.phase !== 'ready' || this.promptInFlight || this.sessionId === null) return [];
    if (this.queuedPrompts.length === 0) return [];
    const failure = this.refreshBridge();
    if (failure !== null) return this.queuedPrompts.splice(0).flatMap((): MageEvent[] => [failure, errorResult()]);
    const prompt = this.queuedPrompts.shift();
    this.promptInFlight = true;
    this.turnText = '';
    this.request(PROMPT_METHOD, { sessionId: this.sessionId, prompt }, 'prompt');
    return [];
  }

  private requestEffort(sessionId: string, effort: string): void {
    this.request('session/set_config_option', { sessionId, configId: THOUGHT_LEVEL_CONFIG, value: effort }, 'setting');
  }

  private offersEffort(effort: string): boolean {
    return (this.thoughtOptions ?? AGY_EFFORT_LEVELS).includes(effort);
  }

  private modelFixesEffort(): boolean {
    return this.model !== null && agyModelFixesEffort(this.model);
  }

  private request(method: string, params: unknown, kind: OwnRequest): void {
    this.nextId += 1;
    this.own.set(this.nextId, kind);
    this.outgoing.push({ jsonrpc: '2.0', id: this.nextId, method, params });
  }

  private respond(rawId: RpcId, result: unknown): void {
    this.outgoing.push({ jsonrpc: '2.0', id: rawId, result });
  }

  private requireLaunch(): ProcessLaunch {
    if (this.launch === null) throw new Error('agy contesto antes de lanzar el proceso');
    return this.launch;
  }
}

// Imagenes delante y el texto detras, como en la medicion. Agy solo recibe imagenes (la resolucion de menciones nunca
// le manda un PDF); se valida todo antes de encolar nada.
function promptBlocks(text: string, attachments: readonly ImageAttachment[]): PromptBlock[] {
  const images = attachments.map((attachment): PromptBlock => {
    if (!ALLOWED_IMAGE_TYPES.has(attachment.mediaType)) throw new Error(`agy solo admite imagenes como adjunto, llego ${JSON.stringify(attachment.mediaType)}`);
    return { type: 'image', mimeType: attachment.mediaType, data: attachment.data };
  });
  return [...images, { type: 'text', text }];
}

// Clave de «esta sesion»: la herramienta, salvo Bash, que se recuerda por comando EXACTO (como el runtime propio: una
// regla por herramienta le abriria paso a cualquier comando).
function sessionKeyOf(toolName: string, input: Readonly<Record<string, unknown>>): string {
  return toolName === 'Bash' ? `Bash\u0000${String(input.command ?? '')}` : toolName;
}

// La tarjeta, o el motivo por el que no se pudo traducir: la peticion se contesta igual.
function translatePermission(rawId: RpcId, params: unknown): PermissionRequest | Error {
  try {
    return permissionRequestOf(rawId, params);
  } catch (error) {
    return error instanceof Error ? error : new Error(String(error));
  }
}

// Los `session/prompt` que quedaron en la cola de salida de un proceso que murio sin escribirlos (los puso el adapter).
function unsentPrompts(outgoing: readonly unknown[]): PromptBlock[][] {
  return outgoing.flatMap((message) => {
    if (!isRecord(message) || message.method !== PROMPT_METHOD || !isRecord(message.params)) return [];
    return [message.params.prompt as PromptBlock[]];
  });
}

// Lo que se enmascara en los eventos y errores de este proceso: la clave de SU cuenta (scrubAgentEnv borra las
// heredadas), la credencial de la sesion ante `mage mcp` y los valores largos del `env` y las cabeceras de sus MCP.
function processSecrets(apiKey: string | undefined, credential: string | undefined, servers: readonly AcpMcpServer[]): readonly string[] {
  const mcpValues = servers.flatMap((server) => ('env' in server ? server.env : server.headers)).map((entry) => entry.value);
  const candidates = [apiKey ?? '', credential ?? '', ...mcpValues.filter((value) => value.length >= MIN_MASKED_MCP_VALUE_LENGTH)];
  return [...new Set(candidates.filter((value) => value.length > 0))];
}

function sessionIdOf(result: unknown): string | null {
  return isRecord(result) && typeof result.sessionId === 'string' && result.sessionId.length > 0 ? result.sessionId : null;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function rejected(kind: string, detail: string): ErrorEvent {
  return { kind: 'error', localized: localized('events.agy.requestRejected', { kind, detail }) };
}

// `_meta` de `session/new` con el `append`; sin texto, nada (un `append` vacio no aporta y agy lo avisa en su log).
function systemPromptMeta(instructions: string | null): { readonly _meta?: unknown } {
  return instructions === null ? {} : { _meta: { antigravity: { systemPrompt: { append: instructions } } } };
}

function engineFailure(requestId: string, error: string): MageEvent {
  return { kind: 'engine_response', requestId, ok: false, result: null, error };
}

function promptRejected(error: Record<string, unknown>): MageEvent[] {
  return [rejected('prompt', describeRpcError(error)), errorResult()];
}

function errorResult(): MageEvent {
  return { kind: 'result', result: { isError: true, subtype: 'error', numTurns: null } };
}

function isHistoryUpdate(update: unknown): boolean {
  return isRecord(update) && typeof update.sessionUpdate === 'string' && HISTORY_UPDATES.has(update.sessionUpdate);
}
