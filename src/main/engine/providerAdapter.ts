import type { ImageAttachment } from '@shared/ipc';
import type { MageEvent, PermissionDecision } from '@shared/events';
import type { ElicitationAnswer } from '@shared/elicitation';
import type { ResolvedMcpServer } from '../config/mcpResolved';

// Configuracion compartida de un lanzamiento. Lleva los valores de env y cabeceras de los MCP: solo existe en main y nunca se loguea.
export interface SharedLaunchConfig {
  readonly mcpServers: readonly ResolvedMcpServer[];
  // Fragmento de `--settings` de settings-common.json (hooks y permisos). Solo lo entiende Claude.
  readonly settingsFragment: Readonly<Record<string, unknown>> | null;
  // Conectores de claude.ai de la cuenta; false da `ENABLE_CLAUDEAI_MCP_SERVERS=false`.
  readonly claudeAiConnectors: boolean;
  // Identidad de esta sesion ante el servidor MCP `mage`. `forwardToCodexMcp`: `mage` esta registrado en el
  // CODEX_HOME de la cuenta y Codex tiene que reenviarle la variable.
  readonly mageCaller?: { readonly credential: string; readonly forwardToCodexMcp: boolean };
  // Texto de sistema que Mage añade a la conversación (hoy, el aviso de que el MCP de Mage está apagado).
  readonly systemNotice?: string;
}

// Parametros para arrancar una sesion de agente (neutros de proveedor). Con `resume` se reanuda la conversacion
// `sessionId` (`--resume`) en vez de crear una nueva (`--session-id`): el id es el mismo y la transcripcion tambien.
export interface LaunchParams {
  readonly sessionId: string;
  readonly accountDir: string;
  readonly model: string;
  readonly cwd: string;
  readonly resume?: boolean;
  readonly effort?: string; // `--effort`, ya validado en la frontera; undefined = sin flag
  // Ultracode (solo Claude; Codex y agy lo ignoran): ajuste de sesion `ultracode` por `--settings`, solo de arranque.
  readonly ultracode?: boolean;
  readonly maxBudgetUsdCents?: number; // `--max-budget-usd` en centavos enteros; undefined = sin tope
  readonly permissionMode?: string; // `--permission-mode` inicial; undefined o 'default' = sin flag
  readonly projectInstructions?: string;
  // Lo comun a todas las cuentas para este proveedor y cuenta, ya filtrado por «Solo en…». Neutro de proveedor: cada
  // adapter lo traduce a su CLI (mcpProviderTranslate.ts).
  readonly shared?: SharedLaunchConfig;
  // Id de conversacion que asigna el proveedor, no Mage: el que emitio en su `session_init`. Solo viaja en un
  // relanzado, para continuar la misma conversacion (`session/load` de agy, `thread/resume` de codex); Claude reanuda
  // por `sessionId`. Un id arbitrario no sirve en agy («Session not found»).
  readonly conversationId?: string;
  // Divergir en Claude (medido en 2.1.311): `--resume <origen> --resume-session-at <at> --fork-session --session-id
  // <nuevo>`; la conversacion original no cambia. Excluyente con `resume`.
  readonly forkFrom?: { readonly sessionId: string; readonly atUuid: string };
  // Nombre de la conversación al arrancar (solo Claude: `-n <title>`; escribe `custom-title` antes del primer mensaje
  // y sin modelo, medido en 2.1.319). Solo vale para el primer arranque del proceso.
  readonly title?: string;
}

// Comando, argumentos y entorno del proceso hijo.
export interface SpawnPlan {
  readonly command: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
}

// Referencia minima de un permiso para construir la respuesta al CLI.
export interface PermissionRef {
  readonly requestId: string;
  readonly toolUseId: string;
}

// Lo que devuelve `encodeSteer`: un payload a escribir (null = el adapter lo manda por `takeOutgoing`) o
// el destino ya resuelto sin escribir nada (no hay turno al que entrar).
export type SteerEncoding =
  | { readonly kind: 'write'; readonly payload: unknown }
  | { readonly kind: 'resolved'; readonly outcome: 'no_active_turn' };

// Peticion de Mage al motor con respuesta (rewind, fork, renombrar). Cada proveedor entiende solo los `kind` de su CLI.
export type EngineRequest =
  | { readonly kind: 'rewind_conversation'; readonly targetUuid: string; readonly lastSeenUuid: string }
  | { readonly kind: 'rewind_files'; readonly userMessageUuid: string; readonly dryRun: boolean }
  | { readonly kind: 'rename_session'; readonly title: string; readonly nativeSessionId: string }
  | { readonly kind: 'generate_session_title'; readonly description: string }
  | { readonly kind: 'thread_revert'; readonly beforeTurnId: string }
  | { readonly kind: 'thread_fork'; readonly lastTurnId: string }
  | { readonly kind: 'thread_turns'; readonly cursor: string | null }
  // agy: bifurca la conversacion ENTERA de la sesion viva (`session/fork`); no hay punto de corte.
  | { readonly kind: 'session_fork' };

// Layout en disco de las cuentas de un proveedor. Lo declara el adapter y se inyecta en `AccountService`, que asi no
// conoce ningun nombre de proveedor. El patron de descubrimiento no se declara: se deriva de `mainDirName` (`<main>`,
// `<main>-<algo>`, `<main><digitos>`), la forma real de los dirs que crea el CLI.
export interface AccountLayout {
  // Variable de entorno con la que se le dice al CLI que config dir usar (p.ej. CLAUDE_CONFIG_DIR).
  readonly configDirEnvVar: string;
  // Directorio de la cuenta principal bajo HOME (p.ej. `.claude`). Tambien es el prefijo de las
  // cuentas alternativas (`.claude-<nombre>`) y la raiz de las carpetas compartidas.
  readonly mainDirName: string;
  // Fichero donde el CLI guarda el perfil OAuth (`oauthAccount`), del que salen email y organizacion.
  readonly stateFileName: string;
}

// Login por el propio CLI del proveedor: el binario hace el OAuth de punta a punta y Mage nunca ve el token.
// `loginArgs` es el subcomando de alta, medido contra el binario real.
export interface CliOauthLogin {
  readonly accounts: AccountLayout;
  readonly loginArgs: readonly string[];
}

// Como autentica un proveedor. Union cerrada y campo obligatorio de `ProviderAdapter`: un proveedor nuevo debe
// contestar como se dan de alta sus cuentas y quien lo consuma lo resuelve con un `switch` exhaustivo.
export type AuthModel =
  // El CLI del proveedor hace el login; Mage solo lo orquesta (claude).
  | { readonly kind: 'cli-oauth'; readonly login: CliOauthLogin }
  // Credencial de API que vive en el main y nunca entra en el entorno de un hijo.
  | { readonly kind: 'api-key'; readonly keyLabel: string }
  // El login lo hace el CLI del proveedor y Mage solo lo lanza en el perfil de cada cuenta y le relaya el codigo
  // (`agy`, `AgyLoginService`).
  | { readonly kind: 'external'; readonly reason: string };

// Costura multi-proveedor. `AgentSession` delega en un adapter toda la especificidad del proveedor (comando, formato
// NDJSON de entrada, protocolo de permisos, parseo). Hay una instancia por sesion, asi que un adapter puede guardar
// estado del protocolo (codex: hilo y turno en curso; agy: fase del handshake y cola de mensajes).
//
// Contrato de los `encode*`: devuelven el mensaje a escribir en stdin, o `null` si no hay nada que mandar ahora (el
// adapter lo aplica mas tarde o lo encola en `takeOutgoing`).
export interface ProviderAdapter {
  // Como autentica este proveedor (ver AuthModel); obligatorio.
  readonly auth: AuthModel;
  // Como lanzar el proceso del agente. Se llama una vez por proceso (arranque y cada relanzado): un adapter con
  // estado lo reinicia aqui.
  buildSpawnPlan(params: LaunchParams): SpawnPlan;
  // Objetos que se serializan como lineas NDJSON hacia stdin del hijo. `attachments`: imagenes del mensaje. Con
  // `messageId` el adapter identifica el mensaje ante su CLI (Claude: `uuid`; Codex: `clientUserMessageId`).
  encodeUserMessage(text: string, attachments?: readonly ImageAttachment[], messageId?: string): unknown;
  // Mensaje directo en el turno en marcha (solo Claude y Codex). `messageId` es el id con el que el adapter emitira
  // despues su `steer_result`.
  encodeSteer?(messageId: string, text: string, attachments?: readonly ImageAttachment[]): SteerEncoding;
  // Peticion de Mage al motor con respuesta (Claude, Codex y, para bifurcar, agy). Lanza si el proveedor no admite ese `kind`; la
  // respuesta llega como evento `engine_response` con el mismo `requestId`.
  encodeEngineRequest?(requestId: string, request: EngineRequest): unknown;
  encodePermissionResponse(ref: PermissionRef, decision: PermissionDecision): unknown;
  encodeElicitationResponse?(answer: ElicitationAnswer): unknown;
  encodeInterrupt(): unknown;
  // Cambio de modelo en caliente; aplica al siguiente turno. Agy y Codex guardan el valor y lo aplican despues.
  encodeSetModel(model: string): unknown;
  encodeSetEffort?(effort: string): unknown;
  // Cambio de modo de permiso en caliente (Claude: `control_request set_permission_mode`).
  encodeSetPermissionMode(mode: string): unknown;
  // Desglose de la ventana de contexto (`get_context_usage`, solo Claude). Opcional: sin el, AgentSession no lo pide.
  encodeGetContextUsage?(): unknown;
  // Parar un subagente en segundo plano (`stop_task`, solo Claude).
  encodeStopTask?(taskId: string): unknown;
  // Registro de hooks al arrancar (`initialize`, solo Claude).
  encodeInitialize?(): unknown;
  // Respuesta a un `hook_callback` del CLI. Obligatoria si se registran hooks: el CLI espera hasta el timeout declarado.
  encodeHookResponse?(requestId: string): unknown;
  // Mensajes que el adapter manda por su cuenta (respuestas y peticiones JSON-RPC). AgentSession los drena tras lanzar
  // el proceso, tras cada linea de stdout y tras cada `encode*`.
  takeOutgoing?(): readonly unknown[];
  // Traduce una linea cruda de stdout (ya parseada) a 0..n eventos comunes.
  normalize(raw: unknown): MageEvent[];
}
