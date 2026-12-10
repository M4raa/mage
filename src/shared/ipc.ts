// Contrato IPC main<->renderer: único sitio con nombres de canal y payloads (docs/arquitectura/ipc-y-compartido.md).

import type { UsageHistory } from './usageHistory';
import type { HostClientView, HostPairAnswer, HostPairRequestView } from './hostClients';
import type { BrowserBounds, BrowserEntryState, BrowserFreezeFrame, BrowserPenCapture, BrowserPenResult, BrowserPenStroke, BrowserZoomStep } from './browser';
import type { ConversationLockParams, ConversationLockRef, ConversationLockStatus } from './conversationLock';
import type { ResolvedUiLanguage } from './i18n/language';
import type { LocalizedText } from './i18n/localizedText';
import type { GitActionParams, GitCommit, GitFileDiff, GitFileDiffParams, GitParams, GitRefs, GitSnapshot } from './git';
import type { WorktreeCreateParams, WorktreeMergeBaseParams, WorktreeRemoveResult } from './worktree';
import type { PrCatalogEntry, PrCatalogLinkParams, PrCatalogUnlinkParams, PrDetail, PrListParams, PrListResult, PrMigrateParams, PrReadParams, PrWriteParams, PrWriteResult } from './pr';
import type { GhAutoMergeParams, GhPrUpdate, GhRunActionParams, GhRunsParams, GhRunsSnapshot, GhSnapshot, GhWatchParams } from './gh';
import type { DesktopScheduledTaskFile, TaskDraft, TaskRecord } from './tasks';
import type { AccountCreateParams, AccountInfo, AccountLoginChange, AccountLoginState, AccountProviderId, AgyLoginStart, CliLoginStart, CodexLoginOutcome, EmbeddedLoginResult, RefreshLoginOutcome } from './accounts';
import type { ProviderModel } from './providers';
import type { AgyUsageSnapshot } from './usage';
import type { MageEvent, PermissionDecision, SlashCommandInfo } from './events';
import type { ArtifactRecord, ConversationPrefs } from './conversationIndex';
import type { AccountArtifacts, ArtifactOpenResult, ArtifactPage, ArtifactsListParams, ArtifactsMoreParams, ArtifactsOpenParams, ArtifactsThumbnailParams, ArtifactsVisibilityParams, ArtifactsWebLoginParams, ArtifactsWebLogoutParams, ArtifactThumbnail, ArtifactVisibility } from './artifactLibrary';
import type { MentionPreview, MentionPreviewParams, MentionResolution, MentionResolveParams, MentionSearchParams, MentionSearchResult } from './mentions';
import type { VoiceChunkParams, VoiceEvent, VoiceStartParams, VoiceStartResult, VoiceStopParams } from './voice';
import type { AnswerReceipt, CloseReceipt, ConversationId, ConversationSnapshot, QueuedMessage, SendMode, SendReceipt } from './coordination';
import type { UsageInfo } from './usage';
import type { StatusInfo } from './status';
import type { TranscriptBatch, TranscriptTailPosition } from './transcripts';
import type { MemoryFile } from './memory';
import type { CapabilitiesOverview, PluginActionParams, PluginCatalogView, SkillFileParams, SkillFileView, SkillUninstallParams, SkillUninstallResult } from './capabilities';
import type { CachedProviderPlugins, ProviderAccountParams, ProviderHooksView, ProviderPluginView, ProviderSkillView } from './providerCapabilities';
import type { ContentSearchEvent, ContentSearchParams } from './conversationSearch';
import type { ConversationSummary, DeleteConversationParams, MigrateConversationParams, MigrateConversationResult, MigrationEstimate, MoveConversationParams, MoveConversationResult } from './conversations';
import type { PersistedWorkspace } from './state';
import type { InstallOptionsInfo, InstallTask, InstallTaskResult } from './installOptions';
import type { AppSettings } from './settings';
import type { ElicitationAnswer } from './elicitation';
import type { UpdateState } from './update';
import type { WidgetAnswer, WidgetPrefs, WidgetSessionsPayload, WidgetSnapshot } from './widget';
import type { FetchThemeParams, FetchedVscodeTheme, ThemeSearchItem } from './themeMarket';
import type { PanelLayoutState, PanelPlacement } from './panelLayout';
import type {
  CodexAccountMetadata,
  McpCommonMutateParams,
  McpImportApplyParams,
  McpImportPreview,
  McpInventory,
  McpInventoryParams,
  McpAuthParams,
  McpAuthResult,
  McpWriteResult,
  McpAgyCleanup,
  McpAgyCleanupResult,
  McpExtensionConfigParams,
  McpExtensionInstallPreview,
  McpExtensionList,
  McpScope,
  McpStatusCache,
} from './mcp';
import type { PersistedTab } from './state';

// `baseUrl` solo la mandan los proveedores DEL USUARIO (la del formulario, que puede ir por delante de lo
// guardado); los de serie los resuelve main. Ninguna credencial viaja por IPC: la clave la saca main de su bóveda.
export interface ProviderProbeParams {
  readonly providerId: string;
  readonly baseUrl: string | null;
}

// Sin clave: si el proveedor ya existe (`providerId`), main la saca de la bóveda; si es nuevo, se prueba sin ella.
// `chatOnly`: solo si ofrece Chat Completions, sin listar modelos (lo que pregunta el guardado).
export interface RuntimeProbeParams {
  readonly providerId: string | null;
  readonly baseUrl: string;
  readonly chatOnly?: boolean;
}

// Si ofrece chat y, si lo ofrece, modelos del endpoint y, del primero, ventana y herramientas. null = no se supo.
export interface RuntimeProbeResult {
  readonly models: readonly string[] | null;
  readonly contextWindow: number | null;
  readonly supportsTools: boolean | null;
  readonly warning: LocalizedText | null;
  readonly error: LocalizedText | null;
  readonly offersChat: boolean | null;
}

// La clave sube una vez a la bóveda de main y no vuelve.
export interface ProviderApiKeySetParams {
  readonly providerId: string;
  readonly apiKey: string;
}

// `kind`: 'cli' = un ejecutable local (su ruta va en `endpoint`), 'http' = un endpoint OpenAI-compatible (su URL).
// `models === null` = no se pudo listar, y `error` dice por qué (nunca se rellena una lista inventada).
export interface ProviderProbeResult {
  readonly kind: 'cli' | 'http';
  readonly endpoint: string | null;
  readonly models: readonly ProviderModel[] | null;
  readonly error: LocalizedText | null;
  // Versión del CLI (`<cli> --version`); ausente en un endpoint o si el binario no la dice.
  readonly version?: string;
}

// De dónde sale el Claude Code que usa Mage: el instalador oficial, npm, el PATH o la variable de desarrollo.
export type ClaudeCliSource = 'override' | 'native' | 'npm' | 'path';

// Salud de Claude Code: `missing` = no hay binario; `broken` = lo hay pero `--version` falla, se pasa de plazo o no
// imprime una versión (`detail`, el motivo en crudo).
export type ClaudeCliStatus =
  | { readonly state: 'ok'; readonly path: string; readonly source: ClaudeCliSource; readonly version: string }
  | { readonly state: 'missing' }
  | { readonly state: 'broken'; readonly path: string; readonly source: ClaudeCliSource; readonly detail: string };

// Salud de agy o Codex, con la misma regla que Claude: binario + `--version` con versión.
export type AgentCliStatus =
  | { readonly state: 'ok'; readonly path: string; readonly version: string }
  | { readonly state: 'missing' }
  | { readonly state: 'broken'; readonly path: string; readonly detail: string };

// Un servidor OpenAI-compatible que contesta en un puerto conocido sin estar dado de alta como proveedor.
export interface LocalServer {
  readonly label: string;
  readonly baseUrl: string;
  readonly models: readonly string[];
}

// Las IAs que Mage encuentra en el equipo. `localServers` es null si no se sondeó: solo se sondea cuando no hay ningún
// CLI utilizable ni ningún proveedor propio dado de alta.
export interface AgentDetection {
  readonly claude: ClaudeCliStatus;
  readonly agy: AgentCliStatus;
  readonly codex: AgentCliStatus;
  readonly localServers: readonly LocalServer[] | null;
}

// --- Canales renderer -> main (request/response via ipcRenderer.invoke) -----------------------

// Cuantas rutas acepta `FsExistsDirs` de una vez: el tope impide que un mensaje IPC ponga a main a hacer stat de miles de
// rutas. Quien tenga más las parte en trozos de este tamaño.
export const EXISTS_DIRS_MAX = 64;

export const IpcChannel = {
  SessionCreate: 'session:create',
  SessionSendMessage: 'session:sendMessage',
  SessionAnswerPermission: 'session:answerPermission',
  SessionAnswerElicitation: 'session:answerElicitation',
  SessionInterrupt: 'session:interrupt',
  // La cola vive en main: quitar un mensaje (editar o descartar) y vaciarla devolviendo sus mensajes.
  SessionQueueRemove: 'session:queueRemove',
  SessionQueueTake: 'session:queueTake',
  SessionQueueUpdate: 'session:queueUpdate',
  SessionRewindPlan: 'session:rewindPlan',
  SessionRewindApply: 'session:rewindApply',
  SessionDiverge: 'session:diverge',
  SessionSetModel: 'session:setModel',
  SessionSetEffort: 'session:setEffort',
  SessionRename: 'session:rename',
  SessionSetResumeOnReset: 'session:setResumeOnReset',
  SessionSetPermissionMode: 'session:setPermissionMode',
  SessionStopTask: 'session:stopTask',
  SessionStop: 'session:stop',
  SessionClose: 'session:close',
  SessionSnapshot: 'session:snapshot',
  SessionIdleState: 'session:idleState',
  SessionsAdoptable: 'sessions:adoptable',
  SessionAttach: 'session:attach',
  DelegationLaunch: 'delegation:launch',
  DelegationCancelLaunch: 'delegation:cancelLaunch',
  SessionGetScratchDir: 'session:getScratchDir',
  // La RAÍZ de los borradores, sin crear nada (a diferencia de la de arriba, que acuña una carpeta).
  SessionGetScratchRoot: 'session:getScratchRoot',
  SessionGetScratchRoots: 'session:getScratchRoots',
  SystemHomeDir: 'system:homeDir',
  FsExistsDirs: 'fs:existsDirs',
  AgyInstalled: 'engine:agyInstalled',
  ProviderProbe: 'engine:providerProbe',
  ClaudeCliStatusGet: 'engine:claudeCliStatus',
  ClaudeCliStatusRecheck: 'engine:claudeCliRecheck',
  AgentsDetect: 'agents:detect',
  AgentsRecheck: 'agents:recheck',
  RuntimeProbe: 'runtime:probe',
  McpLoginOpen: 'runtime:mcpLoginOpen',
  // No hay canal para LEER la clave de un proveedor: el renderer solo sabe si existe (`CustomProvider.hasApiKey`).
  ProviderApiKeySet: 'secrets:providerApiKeySet',
  ProviderApiKeyDelete: 'secrets:providerApiKeyDelete',
  FileReveal: 'file:reveal',
  FileSaveAs: 'file:saveAs',
  OpenPath: 'openWith:path',
  // Un programa (.bat, .sh…) se muestra, no se ejecuta.
  OpenFileOutside: 'openWith:fileOutside',
  OpenExternal: 'openWith:external',
  TitleBarOverlay: 'window:titleBarOverlay',
  WindowWelcomeMode: 'window:welcomeMode',
  InstallOptionsGet: 'install:optionsGet',
  InstallOptionsApply: 'install:optionsApply',
  AccountsList: 'accounts:list',
  AccountsRefreshLogin: 'accounts:refresh-login',
  AccountsReloadLogin: 'accounts:reload-login',
  AccountsCodexConfirm: 'accounts:codex-confirm',
  AccountsCreate: 'accounts:create',
  // El login va en tres pasos porque el usuario tiene que pegar el *code* en medio.
  AccountsLoginStart: 'accounts:login:start',
  AccountsLoginSubmitCode: 'accounts:login:submit-code',
  AccountsLoginCancel: 'accounts:login:cancel',
  AccountsAdoptLogin: 'accounts:adopt-login',
  AccountsDelete: 'accounts:delete',
  AccountsCreateFor: 'accounts:create-for',
  CodexLoginStart: 'accounts:codex-login:start',
  CodexLoginCancel: 'accounts:codex-login:cancel',
  AgyLoginStart: 'accounts:agy-login:start',
  AgyLoginSubmit: 'accounts:agy-login:submit',
  AgyLoginCancel: 'accounts:agy-login:cancel',
  CodexAppsRead: 'accounts:codex-apps:read',
  CodexInstalled: 'engine:codexInstalled',
  AgyUsageRead: 'usage:agy',
  PermissionModesList: 'engine:permissionModes',
  DialogPickDirectory: 'dialog:pickDirectory',
  UsageGet: 'usage:get',
  UsageHistoryGet: 'usage:history',
  StatusGet: 'status:get',
  AppVersionGet: 'app:version',
  UiLanguageGet: 'i18n:language',
  // Bajo demanda: el texto de los avisos de terceros son ~124 kB que no pinta nadie hasta abrir la sección.
  AboutGet: 'app:about',
  LogsFolderOpen: 'app:logs-folder-open',
  StartupWarningsGet: 'app:startup-warnings',
  ConversationLockAcquire: 'conversation-lock:acquire',
  ConversationLockRelease: 'conversation-lock:release',
  WindowOpacitySet: 'window:opacity',
  TranscriptOpen: 'transcript:open',
  TranscriptCancel: 'transcript:cancel',
  TranscriptContinue: 'transcript:continue',
  ConversationTranscriptLocation: 'conversation:transcriptLocation',
  MemoryRead: 'memory:read',
  // Lectura y escritura con la ruta validada contra el cwd en main: es la única vía por la que el
  // renderer puede escribir un fichero del proyecto.
  ProjectFileRead: 'projectFile:read',
  ProjectFileWrite: 'projectFile:write',
  ProjectFileApproveOutside: 'projectFile:approveOutside',
  // La URL del medio (esquema `mage-file:`) la emite main.
  ProjectFileMediaUrl: 'projectFile:mediaUrl',
  ProjectFileSheet: 'projectFile:sheet',
  ConversationsList: 'conversations:list',
  MentionsSearch: 'mentions:search',
  MentionsResolve: 'mentions:resolve',
  MentionsPreview: 'mentions:preview',
  // Los trozos de audio van con send (sin respuesta); la vuelta es VOICE_EVENT_CHANNEL.
  VoiceStart: 'voice:start',
  VoiceChunk: 'voice:chunk',
  VoiceStop: 'voice:stop',
  ConversationsDelete: 'conversations:delete',
  ConversationsMove: 'conversations:move',
  ConversationsMigrate: 'conversations:migrate',
  ConversationsMigrationEstimate: 'conversations:migrationEstimate',
  // Los resultados vuelven por CONTENT_SEARCH_CHANNEL.
  ConversationsContentSearch: 'conversations:contentSearch',
  ConversationsContentSearchCancel: 'conversations:contentSearchCancel',
  ConversationsCodexLegacyStatus: 'conversations:codexLegacyStatus',
  ConversationsCodexLegacyUpdate: 'conversations:codexLegacyUpdate',
  StateLoad: 'state:load',
  StateSave: 'state:save',
  SettingsLoad: 'settings:load',
  SettingsSave: 'settings:save',
  // Solo CONSULTA: conceder se hace guardando `trustedFolders` por SettingsSave.
  TrustIsFolderTrusted: 'trust:isFolderTrusted',
  GitStatus: 'git:status',
  GitRefs: 'git:refs',
  GitLog: 'git:log',
  GitAction: 'git:action',
  GitFileDiff: 'git:fileDiff',
  // Relanzar, cancelar y el auto-merge escriben en GitHub: siempre con confirmación en la UI.
  GhBranchPr: 'gh:branchPr',
  GhWatch: 'gh:watch',
  GhUnwatch: 'gh:unwatch',
  GhRuns: 'gh:runs',
  GhRunAction: 'gh:runAction',
  GhAutoMerge: 'gh:autoMerge',
  PrList: 'pr:list',
  PrDetail: 'pr:detail',
  PrDiff: 'pr:diff',
  PrWrite: 'pr:write',
  PrCatalogList: 'pr:catalogList',
  PrCatalogLink: 'pr:catalogLink',
  PrCatalogUnlink: 'pr:catalogUnlink',
  PrMigrate: 'pr:migrate',
  PrRepoOf: 'pr:repoOf',
  WorktreeCreate: 'worktree:create',
  WorktreeRestore: 'worktree:restore',
  WorktreeRemove: 'worktree:remove',
  WorktreeMergeBase: 'worktree:mergeBase',
  NotifyShow: 'notify:show',
  WidgetSetEnabled: 'widget:setEnabled',
  WidgetUpdate: 'widget:update',
  WidgetActivateTab: 'widget:activateTab',
  WidgetAnswer: 'widget:answer',
  WidgetInterrupt: 'widget:interrupt',
  WidgetOpenSession: 'widget:openSession',
  WidgetGetPrefs: 'widget:getPrefs',
  WidgetSetPrefs: 'widget:setPrefs',
  ThemeMarketSearch: 'themeMarket:search',
  ThemeMarketFetch: 'themeMarket:fetch',
  SharedConfigLoad: 'sharedConfig:load',
  SharedConfigSave: 'sharedConfig:save',
  // Los valores de env/headers no viajan al renderer salvo «mostrar».
  McpInventoryLoad: 'mcp:inventory',
  McpCommonMutate: 'mcp:commonMutate',
  McpImportPreview: 'mcp:importPreview',
  McpImportApply: 'mcp:importApply',
  McpStatusProbe: 'mcp:statusProbe',
  McpAuthenticate: 'mcp:authenticate',
  McpStatusCacheLoad: 'mcp:statusCache',
  // La ruta del paquete .mcpb la elige el diálogo nativo EN MAIN: el renderer solo devuelve el token de la vista previa.
  McpExtensionsList: 'mcp:extensions',
  McpExtensionPick: 'mcp:extensionPick',
  McpExtensionInstall: 'mcp:extensionInstall',
  McpExtensionImportDesktop: 'mcp:extensionImportDesktop',
  McpExtensionSetEnabled: 'mcp:extensionSetEnabled',
  McpExtensionSetOnlyIn: 'mcp:extensionSetOnlyIn',
  McpExtensionSaveConfig: 'mcp:extensionSaveConfig',
  McpExtensionRemove: 'mcp:extensionRemove',
  McpPickFile: 'mcp:pickFile',
  McpAgyCleanupLoad: 'mcp:agyCleanupLoad',
  McpAgyCleanupAnswer: 'mcp:agyCleanupAnswer',
  // El layout de paneles es global (no por cuenta ni conversación).
  PanelsLoad: 'panels:load',
  PanelsSave: 'panels:save',
  // La escribe main al recibir el catálogo de una sesión; se lee al abrir una pestaña, cuando aún no hay sesión viva.
  CommandCatalogLoad: 'commandCatalog:load',
  // Lo escribe main con el sondeo de arranque y con el `initialize` de cada sesión.
  ModelCatalogLoad: 'modelCatalog:load',
  ConversationPrefsLoad: 'conversationIndex:loadPrefs',
  ConversationPrefsSave: 'conversationIndex:savePrefs',
  ConversationTransferHostOwner: 'conversationIndex:transferHostOwner',
  ArtifactRecordSave: 'conversationIndex:recordArtifact',
  ArtifactOpen: 'artifact:open',
  InstructionsRead: 'instructions:read',
  ThinkingRead: 'thinking:read',
  EffectiveSettingsRead: 'effectiveSettings:read',
  ArtifactPublisherLookup: 'artifact:publisher',
  ArtifactsList: 'artifacts:list',
  ArtifactsMore: 'artifacts:more',
  ArtifactsOpen: 'artifacts:open',
  ArtifactsWebLogin: 'artifacts:webLogin',
  ArtifactsWebLogout: 'artifacts:webLogout',
  ArtifactsVisibility: 'artifacts:visibility',
  ArtifactsThumbnail: 'artifacts:thumbnail',
  // Ajustes, temas, permisos y carpetas de confianza son los mismos objetos de main para todas las ventanas;
  // lo que cambia por ventana es el workspace.
  WindowsOpen: 'windows:open',
  WindowClose: 'window:close',
  WindowsList: 'windows:list',
  // El ARRASTRE es del renderer (DOM); esto es solo el transporte.
  WindowsMoveTab: 'windows:moveTab',
  // Transporte «pull»: el renderer nuevo recoge la pestaña con WindowsTakePendingTabs cuando ya cargó sus cuentas.
  WindowsOpenWithTab: 'windows:openWithTab',
  WindowsTakePendingTabs: 'windows:takePendingTabs',
  WindowsDropTab: 'windows:dropTab',
  // Lo pide main por CLOSE_PROMPT_CHANNEL.
  CloseAnswer: 'close:answer',
  HostPairPending: 'host:pairPending',
  HostPairAnswer: 'host:pairAnswer',
  HostClientsList: 'host:clientsList',
  HostClientsRevoke: 'host:clientsRevoke',
  UpdateGetState: 'update:getState',
  UpdateInstall: 'update:install',
  UpdateCheck: 'update:check',
  KeepAliveStats: 'keepAlive:stats',
  ProcessUsageGet: 'processUsage:get',
  LibraryView: 'library:view',
  LibraryPreview: 'library:preview',
  LibraryApply: 'library:apply',
  CapabilitiesOverview: 'capabilities:overview',
  CapabilitiesPluginCatalog: 'capabilities:pluginCatalog',
  CapabilitiesProviderPlugins: 'capabilities:providerPlugins',
  CapabilitiesProviderPluginsCached: 'capabilities:providerPluginsCached',
  CapabilitiesProviderHooks: 'capabilities:providerHooks',
  CapabilitiesProviderSkills: 'capabilities:providerSkills',
  CapabilitiesPluginAction: 'capabilities:pluginAction',
  CapabilitiesSkillFile: 'capabilities:skillFile',
  CapabilitiesUninstallSkill: 'capabilities:uninstallSkill',
  TasksList: 'tasks:list',
  TasksCreate: 'tasks:create',
  TasksVerify: 'tasks:verify',
  TasksRemove: 'tasks:remove',
  TasksPickFolders: 'tasks:pickFolders',
  TasksPickDocuments: 'tasks:pickDocuments',
  TasksSaveCopy: 'tasks:saveCopy',
  TasksEdit: 'tasks:edit',
  TasksSetEnabled: 'tasks:setEnabled',
  TasksRunNow: 'tasks:runNow',
  TasksTakeDue: 'tasks:takeDue',
  TasksRunFailed: 'tasks:runFailed',
  TasksDesktopList: 'tasks:desktopList',
  BrowserList: 'browser:list',
  BrowserOpen: 'browser:open',
  BrowserNavigate: 'browser:navigate',
  BrowserBack: 'browser:back',
  BrowserForward: 'browser:forward',
  BrowserReload: 'browser:reload',
  BrowserZoom: 'browser:zoom',
  BrowserOpenExternal: 'browser:open-external',
  BrowserDevTools: 'browser:devtools',
  BrowserPopOut: 'browser:pop-out',
  BrowserPopIn: 'browser:pop-in',
  BrowserClose: 'browser:close',
  BrowserSetBounds: 'browser:set-bounds',
  BrowserTakeControl: 'browser:take-control',
  BrowserReturnControl: 'browser:return-control',
  BrowserPenCapture: 'browser:pen-capture',
  BrowserPenCompose: 'browser:pen-compose',
  BrowserFreezeFrame: 'browser:freeze-frame',
} as const;

export type IpcChannel = (typeof IpcChannel)[keyof typeof IpcChannel];

// Modos de permiso que expone cada CLI, leídos de él. null = no contestó: la UI cae a la lista fija
// (`PERMISSION_MODES` en Claude). En Codex son perfiles de `permissionProfile/list`.
export interface PermissionModesByProviderView {
  readonly claude: readonly string[] | null;
  readonly codex: readonly string[] | null;
}

// Niveles de `--effort`; vacío/undefined = no se pasa el flag (valor por defecto del CLI).
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

// Modos del ciclo shift+tab, en su ORDEN. Medido con el CLI 2.1.283 (`spike/init-spike.mjs`): `auto` entra con
// `set_permission_mode`, y `bypassPermissions` solo si la sesión se lanzó con `--allow-dangerously-skip-permissions`
// (lo pone `claudeAdapter`; el flag solo habilita, la sesión arranca en `default`). `dontAsk` NO se ofrece:
// con una UI delante solo deniega en silencio.
// `default` = pide permiso; `acceptEdits` = acepta ediciones en el cwd; `plan` = no ejecuta escrituras;
// `auto` = el CLI decide qué pedir; `bypassPermissions` = ejecuta todo sin preguntar.
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

// El CLI puede reportar un modo que Mage no ofrece (`dontAsk`): la pestaña lo enseña, pero en las
// fronteras (arranque de sesión, estado persistido) solo viajan los conocidos.
export function isPermissionMode(value: string | undefined): value is PermissionMode {
  return PERMISSION_MODES.some((mode) => mode === value);
}

// `resumeSessionId` reanuda una conversación pasada con `claude --resume <id>`; solo Claude lo soporta, los demás
// proveedores lo ignoran (sesión nueva). `effort`, si viene, debe ser un EffortLevel válido.
// `maxBudgetUsdCents` (--max-budget-usd) va en CENTAVOS ENTEROS (nunca float); si viene, entero > 0.
export interface CreateSessionParams {
  readonly accountDir: string;
  readonly model: string;
  // 'claude', uno de serie de BUILT_IN_PROVIDERS o uno del usuario (prefijo 'custom:'). String a propósito:
  // el catálogo es dato, no una unión cerrada.
  readonly provider: string;
  readonly cwd: string;
  readonly resumeSessionId?: string;
  readonly effort?: string;
  // Solo Claude; ausente/false = apagado.
  readonly ultracode?: boolean;
  // Solo Claude por suscripción: se enciende en la sesión recién creada. Main lo ignora (y lo deja en el log)
  // en cualquier otra cuenta.
  readonly resumeOnReset?: boolean;
  readonly maxBudgetUsdCents?: number;
  // `--permission-mode`; ausente = 'default'. Solo Claude.
  readonly permissionMode?: PermissionMode;
  readonly projectId?: string;
  // Lo rellena main desde el proyecto persistido; el renderer solo envía projectId.
  readonly projectInstructions?: string;
  // Divergir (solo Claude): la conversación nueva sale de `sessionId` cortada en el mensaje `atUuid`. Lo rellena el
  // renderer con lo que devuelve main al Divergir; excluyente con `resumeSessionId`.
  readonly forkFrom?: { readonly sessionId: string; readonly atUuid: string };
  // Id de la tarea cuya primera sesión es esta; main enlaza por él. Ausente = no es una tarea, o se reanuda
  // (entonces enlaza `resumeSessionId`).
  readonly taskId?: string;
  // Nombre con el que arranca (solo Claude: `-n`, escribe su `custom-title`). Una línea; main lo valida.
  readonly title?: string;
}

export interface LaunchDelegatedParams {
  readonly conversationId: string;
  readonly model?: string;
  readonly effort?: string;
}

// `configDir` es el EFECTIVO con el que se lanzó (la cuenta o su perfil privado): el renderer lo guarda en la
// pestaña para localizar sus transcripciones.
// `startSeq` es la secuencia del último evento que main emitió mientras arrancaba la sesión: Electron no ordena un
// evento respecto a la respuesta de una invocación, así que los de arranque pueden llegar después de esta respuesta y
// el renderer los descarta por `seq <= startSeq` (ver docs/arquitectura/interfaz-chat.md).
export interface CreateSessionResult {
  readonly workspaceWarning?: LocalizedText;
  readonly sessionId: string;
  readonly configDir: string;
  readonly startSeq: number;
}

export interface SendMessageParams {
  readonly sessionId: string;
  readonly text: string;
  // `data` es base64 SIN el prefijo `data:`. Ausente o [] = mensaje de solo texto, y entonces el adapter manda
  // `content` como string.
  readonly attachments?: readonly ImageAttachment[];
  // Solo los manda el renderer: el esquema del host no los admite y main los consume en el IPC (los convierte
  // en `attachments` y texto antes de llegar al coordinador).
  readonly documents?: readonly DocumentRef[];
  // Generado por quien envía. Reenviar el mismo devuelve el mismo recibo sin enviar dos veces; si el mensaje
  // espera en la cola, es su id. Ausente = main genera uno.
  readonly commandId?: string;
  // «Enviar ahora» (`steer`) o a la cola. Ausente = cola. Solo lo manda el renderer (el host no).
  readonly mode?: SendMode;
  // Lo pone solo Mage, no el renderer ni el host: el mensaje no sale de la pestaña (la respuesta de una subsesión), así
  // que la coordinación avisa a los clientes cuando entra en el turno (`injected_message_sent`).
  readonly announce?: true;
}

// Quitar un mensaje de la cola de main para editarlo o descartarlo.
export interface QueuedMessageParams {
  readonly sessionId: string;
  readonly messageId: string;
}

// Editar el texto de un mensaje de la cola sin moverlo.
export interface UpdateQueuedMessageParams {
  readonly sessionId: string;
  readonly messageId: string;
  readonly text: string;
}

// Burbuja de usuario que el renderer quiere rebobinar, reintentar o divergir.
export interface RewindPointRef { readonly userIndex: number; readonly text: string; readonly nativeId: string | null }
export type RewindAction = 'rewind' | 'retry' | 'diverge';
export type RewindUnavailableReason = 'unsupported' | 'background' | 'legacy' | 'notFound' | 'midTurn' | 'busy';
export interface RewindPlanParams { readonly sessionId: string; readonly point: RewindPointRef; readonly action: RewindAction }
export interface RewindFilesPlan { readonly available: boolean; readonly changed: readonly string[]; readonly insertions: number; readonly deletions: number }
export interface RewindPlan {
  readonly provider: string;
  readonly unavailable: RewindUnavailableReason | null;   // null = se puede
  readonly discardedMessages: number;                      // mensajes de usuario desde el punto (incluido)
  readonly files: RewindFilesPlan | null;                  // solo Claude y no en 'diverge'; null en Codex
  readonly recoverable: boolean;                           // Claude: lo descartado sigue en la transcripcion; Codex: no
  readonly turnRunning: boolean;
  readonly queuedCount: number;
  readonly pendingCount: number;
  readonly canSaveCopy: boolean;                           // Codex, no en 'diverge'
}
export interface SessionIdleState { readonly keepAliveActive: boolean; readonly otherClients: number }

export interface RewindApplyParams {
  readonly sessionId: string; readonly point: RewindPointRef; readonly action: 'rewind' | 'retry';
  readonly restoreFiles: boolean; readonly saveCopy: boolean; readonly attachments?: readonly ImageAttachment[];
  // Documentos por ruta que Reintentar vuelve a adjuntar (main solo los carga en `retry` y solo aporta sus PDF: el texto
  // de Office y de ficheros ya va dentro del texto del mensaje que reenvia).
  readonly documents?: readonly DocumentRef[];
}
export interface RewindApplyResult {
  readonly draft: string;                                  // texto para el cuadro de texto ('' en retry)
  readonly returnedQueue: readonly QueuedMessage[];        // la cola que vuelve a borradores
  readonly filesRestored: boolean;
  readonly copyThreadId: string | null;                    // Codex con «Guardar una copia antes»
  readonly projection: TranscriptBatch | null;             // la conversacion vigente tras rebobinar (Claude: su rama activa; Codex: sus turnos); null si no se pudo releer
  readonly retried: SendReceipt | null;
}
export interface DivergeParams { readonly sessionId: string; readonly point: RewindPointRef }
export type DivergeResult =
  | { readonly kind: 'claude'; readonly forkFrom: { readonly sessionId: string; readonly atUuid: string } }
  | { readonly kind: 'codex'; readonly threadId: string }
  | { readonly kind: 'agy'; readonly conversationId: string };

// La validación (tipos permitidos y topes de tamaño) es de `attachments.ts` y se aplica en los DOS lados:
// el renderer para dar un error legible, main porque es la frontera de verdad.
export interface ImageAttachment {
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'application/pdf';
  readonly data: string;
}

// El renderer lo manda POR RUTA (no por contenido): main lo lee del disco al enviar, decide su clase por los bytes y
// lo convierte en adjunto (PDF) o en texto (Office y texto). `name` es el que ve el modelo y la burbuja.
export interface DocumentRef {
  readonly path: string;
  readonly name: string;
}

// Solo Claude: aplica al siguiente turno.
export interface SetModelParams {
  readonly sessionId: string;
  readonly model: string;
}

export interface RenameSessionParams {
  readonly sessionId: string;
  readonly title: string;
}

export interface SetEffortParams {
  readonly sessionId: string;
  readonly effort: string;
}

export interface SetResumeOnResetParams {
  readonly sessionId: string;
  readonly enabled: boolean;
}

export interface SetPermissionModeParams {
  readonly sessionId: string;
  readonly mode: string; // el CLI decide si lo acepta (Claude: control_error si no; Codex: perfil del siguiente turno)
}

// `taskId` es el `agentId` del bloque del subagente.
export interface StopTaskParams {
  readonly sessionId: string;
  readonly taskId: string;
}

export interface AnswerPermissionParams {
  readonly sessionId: string;
  readonly requestId: string;
  readonly decision: PermissionDecision;
}

// Los dos tienen que ser cuentas gestionadas.
export interface AdoptLoginParams {
  readonly sourceConfigDir: string;
  readonly targetConfigDir: string;
}

// El login lo hace el CLI del proveedor: Mage lo lanza, abre su URL en ventana privada y relaya el *code*.
// `email` (opcional) solo prerrellena el formulario de Anthropic (`login_hint`).
export interface LoginStartParams {
  readonly configDir: string;
  readonly email: string | null;
}

// Se identifica por los mismos datos con los que se arrancó la sesión (nunca una ruta de fichero cruda desde el
// renderer): main resuelve la ruta real y la valida. Con `agentId` se abre el transcript del SUBAGENTE
// (`<sessionId>/subagents/agent-<agentId>.jsonl`) en vez del principal (`<sessionId>.jsonl`).
export interface OpenTranscriptParams {
  readonly accountDir: string;
  readonly cwd: string;
  readonly sessionId: string;
  readonly agentId?: string;
  // Ausente = Claude. Con 'codex', `accountDir` es su CODEX_HOME y se lee su rollout.
  readonly provider?: AccountProviderId;
  // Lectura incremental: reanuda desde esta posición. Ausente o `TRANSCRIPT_TAIL_START` = todo el fichero.
  readonly resumeFrom?: TranscriptTailPosition;
}

// La conversación de una pestaña. Ausente `provider` = Claude o el runtime propio.
export interface TranscriptLocationParams {
  readonly provider?: AccountProviderId;
  readonly accountDir: string;
  readonly cwd: string;
  readonly sessionId: string;
}

// Un hilo de Codex de una cuenta: main resuelve el CODEX_HOME por la cuenta, nunca una ruta del renderer.
export interface CodexThreadParams {
  readonly accountDir: string;
  readonly threadId: string;
}

export interface CodexLegacyStatus {
  readonly legacy: boolean;
}

export interface CodexLegacyUpdateResult {
  readonly backupDir: string;
}

// La memoria es por PROYECTO (cwd), no por sesión: cuenta activa + cwd (main resuelve
// <accountDir>/projects/<cwd-encoded>/memory/ y lo valida). Nunca una ruta cruda por IPC.
export interface ReadMemoryParams {
  readonly accountDir: string;
  readonly cwd: string;
}

// Guardado PARCIAL: lo que no venga se conserva; un campo con cadena vacía lo BORRA (como `setActiveEffort`,
// que trata '' como «sin esfuerzo»).
export interface SaveConversationPrefsParams {
  readonly sessionId: string;
  readonly prefs: ConversationPrefs;
}

// Cambio de dueña de una conversación del host (subsesión del MCP o terminal) al migrarla.
export interface TransferHostOwnerParams {
  readonly sessionId: string;
  readonly destAccountId: string;
}

// `record.accountDir` es el config dir EFECTIVO de la sesión que lo publicó.
export interface RecordArtifactParams {
  readonly url: string;
  readonly record: ArtifactRecord;
}

export interface OpenArtifactParams {
  readonly url: string;
  // Cuenta con la que abrirlo. Omitido = main mira el índice; si tampoco está, LANZA y el renderer
  // ofrece el selector «abrir con…».
  readonly accountDir?: string;
}

// main solo la muestra si la ventana NO tiene el foco.
export interface NotifyParams {
  readonly title: string;
  readonly body: string;
  // A dónde lleva el clic. Ausente = solo enfoca la ventana.
  readonly target?: NotificationTarget;
}

// Conversación que disparó la notificación. `tabId` solo vale en la ventana que la pidió; `sessionId` la
// encuentra en cualquier otra (o en el historial, si la pestaña se cerró).
export interface NotificationTarget {
  readonly tabId?: string;
  readonly sessionId: string;
  // «Subagente terminado»: además de la pestaña, abre el panel de Actividad.
  readonly opensActivity?: boolean;
}

// Los dos ficheros propios de Mage (fuera de cualquier CLAUDE_CONFIG_DIR) que se inyectan por flag al lanzar
// (--mcp-config/--settings). De mcp-common.json NO viaja el texto (lleva los `env` de los servidores): solo sus
// avisos y nombres, y se edita por los canales `Mcp*`. De settings-common.json sí viaja el texto crudo (hooks y
// reglas de permisos) para su editor.
export interface SharedConfigSnapshot {
  readonly settingsCommonText: string;
  readonly mcpCommonWarnings: readonly LocalizedText[];
  readonly settingsCommonWarnings: readonly string[];
  readonly mcpCommonServerNames: readonly string[];
  // Colisiones de la importación inicial de mcp-common.json, solo en la ejecución que la hizo.
  readonly mcpCommonImportNotes: readonly LocalizedText[];
  // Bytes EXACTOS observados en disco al leer (null = no existía): base del compare-and-swap al guardar. No es
  // lo mismo que `*Text`, que sustituye el fichero ausente por un JSON de arranque válido para que el editor no
  // avise antes de que el usuario toque nada.
  readonly settingsCommonBaseline: string | null;
}

// Solo settings-common.json se guarda como texto; mcp-common.json va por `mutateMcpCommon`.
export type SharedConfigFile = 'settings-common';

export interface SaveSharedConfigParams {
  readonly file: SharedConfigFile;
  readonly text: string;
  // El `*Baseline` del snapshot. Si el fichero en disco ya no contiene esto, el guardado se RECHAZA en vez de
  // pisar la edición ajena.
  readonly expected: string | null;
}

// `saved`: los avisos son de la validación posterior a guardar (claves descartadas por forma) y no bloquean; el
// guardado lanza si el texto ni siquiera es JSON válido. `stale`: el fichero cambió fuera de Mage y NO se escribió nada.
export type SaveSharedConfigResult =
  | { readonly status: 'saved'; readonly warnings: readonly string[] }
  | { readonly status: 'stale'; readonly message: LocalizedText };

// El registro real de paneles (con `render` de React) vive SOLO en el renderer y no puede cruzar a main (medido
// con tsc -p tsconfig.node.json): `loadPanelLayout` manda el catálogo (id/defaultAnchor/defaultZone de cada panel)
// y main reconcilia contra ESE catálogo, nunca contra uno propio.
export interface LoadPanelLayoutParams {
  readonly registry: readonly PanelPlacement[];
}

// --- Canal main -> renderer (push de eventos via webContents.send) ----------------------------

export const EVENT_CHANNEL = 'session:event';

// Main avisa a la ventana principal de una sesión nueva sin ventana.
export const SESSION_ADOPTABLE_CHANNEL = 'session:adoptable';

// Sesión viva sin ventana (la creó el host: la terminal o el MCP) que la ventana principal puede adoptar como pestaña.
export interface AdoptableSession {
  readonly sessionId: string;
  readonly conversationId: string | null;   // null hasta que el proveedor dice su id nativo
  readonly nativeId: string | null;         // id de la transcripción (Claude) o del hilo (Codex); null hasta entonces
  readonly provider: string;
  readonly accountId: string;               // la cuenta (su config dir), como `Tab.accountId`
  readonly configDir: string;               // el config dir EFECTIVO con el que se lanzó
  readonly cwd: string;
  readonly model: string;
  readonly effort?: string;
  readonly permissionMode?: PermissionMode;
  // El nombre que le dio la sesión creadora (`title` de mage_create_session); las de terminal no lo llevan.
  readonly title?: string;
  readonly origin: 'terminal' | 'mcp';
  // Lo rellena el MCP; `sessionId` es el VIVO de la creadora. null también en una del MCP creada con `detached`.
  readonly createdBy: { readonly conversationId: string; readonly sessionId: string } | null;
}

export interface SessionEventPayload {
  readonly sessionId: string;
  readonly event: MageEvent;
  // Conversación de Mage (null mientras el proveedor no dice su id nativo), secuencia monótona por
  // conversación y hora de emisión. Un cliente que ve un hueco en `seq` pide la instantánea.
  readonly conversationId?: ConversationId | null;
  readonly seq?: number;
  readonly at?: number;
}

// Canal propio para lotes de transcripciones persistidas (no son eventos de una sesión en vivo).
export const TRANSCRIPT_BATCH_CHANNEL = 'transcript:batch';

// WIDGET_SNAPSHOT: main -> ventana del widget (estado a pintar). WIDGET_FOCUS_TAB: main -> renderer principal
// (activar la pestaña clicada en el widget).
export const WIDGET_SNAPSHOT_CHANNEL = 'widget:snapshot';
export const WIDGET_FOCUS_TAB_CHANNEL = 'widget:focusTab';
// main -> ventana del widget: las sesiones vivas del coordinador con sus peticiones.
export const WIDGET_SESSIONS_CHANNEL = 'widget:sessions';
// main -> widget y todas las ventanas (Ajustes): las preferencias del widget cambiaron.
export const WIDGET_PREFS_CHANNEL = 'widget:prefs';
// main -> renderer: el usuario pulsó una notificación de Mage; payload `NotificationTarget`.
export const NOTIFICATION_CLICKED_CHANNEL = 'notification:clicked';
// main -> renderer principal: la preferencia del widget cambió FUERA del renderer (toggle del tray o cierre
// inesperado de la ventana). El renderer (único escritor de settings) actualiza y persiste.
export const WIDGET_ENABLED_CHANGED_CHANNEL = 'widget:enabledChanged';

// main -> renderer principal: entrada de la JUMP LIST de Windows. Main resuelve la conversación en disco antes de
// mandarla, así que el renderer recibe el mismo `ConversationSummary` del historial y no se fía de un argv.
export const JUMP_LIST_OPEN_CHANNEL = 'jumpList:open';

// main -> ventana principal: hay tareas programadas pendientes; el renderer las pide con takeDueTaskRuns.
export const TASKS_DUE_CHANNEL = 'tasks:due';

// Aviso persistente que main pide enseñar al abrirse la interfaz (p. ej. Linux arrancado sin el sandbox de Chromium).
export interface StartupWarning {
  readonly id: string;
  readonly title: LocalizedText;
  readonly body: LocalizedText;
}

// `licensesUrl`: los avisos de terceros de esta versión en GitHub (`THIRD-PARTY-NOTICES.md` en su tag).
export interface AboutInfo {
  readonly versions: {
    readonly app: string;
    readonly electron: string;
    readonly chromium: string;
    readonly node: string;
  };
  readonly licensesUrl: string;
}

// Colores de los botones de sistema, en hex #rrggbb (el formato de todos los tokens, incluidos los de un tema importado).
export interface TitleBarOverlayColors {
  readonly color: string; // fondo de la franja de botones
  readonly symbolColor: string; // glifos de minimizar/maximizar/cerrar
}

// Se lee por CONVERSACIÓN: hace falta su carpeta y su config dir efectivo.
export interface ReadInstructionsParams {
  readonly cwd: string;
  readonly accountDir: string;
  // Con codex o agy la vista enseña los CLAUDE.md que Mage le PUENTEA.
  readonly provider?: string;
}

// Un fichero del proyecto, tal como lo ve el panel «Ficheros».
//   - `content: null` + `tooLarge: false` -> no existe (el agente lo creó y lo borró, o la conversación
//     se reabrió en otra máquina). No es un error.
//   - `content: null` + `tooLarge: true`  -> existe pero pasa del tope; no se carga en el renderer.
//   - `mtimeMs` es el TESTIGO del compare-and-swap: se manda de vuelta en la siguiente escritura, que se
//     rechaza si el fichero cambió por fuera entre medias.
export interface ProjectFileContent {
  readonly path: string;
  readonly content: string | null;
  readonly mtimeMs: number | null;
  readonly tooLarge: boolean;
  // Fuera de la carpeta de la conversación y sin aprobar: `content` es null y el panel ofrece abrirlo con
  // `approveProjectFileOutside`. Ausente = dentro o ya aprobado.
  readonly outsideCwd?: boolean;
  // Es un binario (hay un NUL en sus primeros bytes): `content` es null y el panel dice «ábrelo fuera» en vez de
  // enseñar basura como texto. Ausente = es texto.
  readonly binary?: true;
}

// Un medio (imagen o PDF) que el panel pinta con su visor, sin pasar sus bytes por IPC:
//   - `ok`       -> `url` es del esquema `mage-file:` (la emite main solo para ficheros que ya puede leer).
//                   `pages` solo en un PDF cuyas páginas se pudieron contar.
//   - `outside`  -> fuera de la carpeta y sin aprobar (como `outsideCwd` de `ProjectFileContent`).
//   - `missing`  -> no existe o no es un fichero regular (una carpeta, un FIFO…); el agente pudo crearlo y borrarlo, o la
//                   conversación se reabrió en otra máquina.
//   - `tooLarge` -> pasa del tope que se sirve; no se pinta.
export type ProjectFileMedia =
  | { readonly kind: 'ok'; readonly url: string; readonly bytes: number; readonly mtimeMs: number; readonly pages?: number }
  | { readonly kind: 'outside' }
  | { readonly kind: 'missing' }
  | { readonly kind: 'tooLarge'; readonly bytes: number };

// Qué hizo «Abrir fuera»: `opened` lo abrió con la aplicación del sistema; `revealed` lo mostró en su carpeta sin abrirlo
// (no es un documento de la lista blanca) y la interfaz lo dice.
export type OpenOutsideResult = 'opened' | 'revealed';

// Las filas de una hoja como texto, ya recortadas a los topes de `sheetLimits`. Las filas pueden tener distinta longitud
// (una celda vacía al final no se guarda): quien las pinta rellena hasta la más ancha.
//   - `truncatedRows` / `truncatedCols` -> había más filas o columnas CON contenido que las que se enseñan.
export interface SheetRows {
  readonly rows: readonly (readonly string[])[];
  readonly truncatedRows: boolean;
  readonly truncatedCols: boolean;
}

// Una hoja de un libro XLSX leída en main: solo el valor que Excel guardó, nunca fórmulas ni macros.
//   - `sheets` -> los nombres de todas las hojas, en el orden de las pestañas; `sheetIndex` es la que trae `rows`.
export interface SheetView extends SheetRows {
  readonly sheets: readonly string[];
  readonly sheetIndex: number;
}

// La respuesta de `projectFile:sheet`: la hoja, o `outside` si el libro está fuera de la carpeta y sin aprobar (la misma
// pregunta pendiente que `outsideCwd` y `ProjectFileMedia`: el visor ofrece el diálogo de aprobación).
export type ProjectFileSheet = { readonly kind: 'ok'; readonly view: SheetView } | { readonly kind: 'outside' };

export interface ReadProjectFileParams {
  // El fichero tiene que estar DENTRO de la carpeta de la conversación; main lo valida y lanza si no.
  readonly cwd: string;
  readonly path: string;
}

export interface ReadProjectSheetParams extends ReadProjectFileParams {
  // Hoja a leer, entero >= 0 en el orden de las pestañas; main lanza con el valor recibido si no lo es.
  readonly sheetIndex: number;
}

export interface WriteProjectFileParams extends ReadProjectFileParams {
  readonly content: string;
  // El mtime que el panel leyó (null = no existía). Si no coincide con el de disco, main RECHAZA la escritura
  // en vez de pisar lo que haya cambiado.
  readonly expectedMtimeMs: number | null;
}

export interface InstructionsFile {
  // `global`: el CLAUDE.md global de la cuenta principal que Mage añade a las conversaciones de Claude con otra cuenta.
  readonly scope: 'project' | 'user' | 'global';
  readonly path: string;
  readonly content: string | null; // null = el fichero no existe (no es un error)
  // Solo en pestañas de codex o agy: cómo se lo pasa Mage (`target`) o, si el CLI tiene su propio fichero en
  // ese ámbito (`ownFile`), que no se le pasa.
  readonly bridge?: { readonly target: 'AGENTS.md' | 'GEMINI.md'; readonly ownFile: string | null };
}

// De dónde sale una regla o un hook. Medido (2026-08-02): los hooks y `permissions.allow` se CONCATENAN entre
// fuentes, no se pisan: la vista muestra la unión etiquetada, nunca una precedencia inventada.
// `projectLocal` es `<cwd>/.claude/settings.local.json`, el fichero no versionado del proyecto: el CLI escribe
// ahí lo que el usuario acepta con «always allow».
export type SettingsOrigin = 'account' | 'project' | 'projectLocal' | 'mageCommon';

export interface HookEntry {
  readonly event: string;
  readonly matcher: string | null;
  readonly command: string;
  readonly origin: SettingsOrigin;
}

export interface PermissionRule {
  readonly pattern: string;
  // `ask` fuerza la pregunta aunque otra regla permita.
  readonly effect: 'allow' | 'deny' | 'ask';
  readonly origin: SettingsOrigin;
}

export interface EffectiveSettings {
  readonly hooks: readonly HookEntry[];
  readonly rules: readonly PermissionRule[];
  // Solo `mageCommon` es editable desde Mage: los otros dos ficheros son del usuario/proyecto y Mage no los reescribe.
  readonly editableOrigin: SettingsOrigin;
}


export interface JumpListOpenPayload {
  readonly accountDir: string;
  // Ausente = abrir el diálogo de conversación NUEVA en esa cuenta.
  readonly conversation?: ConversationSummary;
}

// Un mensaje lleva O BIEN un lote (`batch`) O BIEN un `error` terminal (fichero inexistente, error de FS…):
// mutuamente excluyentes, y `error` cierra la lectura igual que un lote final. Sin `error`, el renderer
// quedaría en «Cargando…» para siempre.
export interface TranscriptBatchPayload {
  readonly transcriptId: string;
  readonly batch?: TranscriptBatch;
  readonly error?: LocalizedText;
  // Con `error`: la conversación pedida no existe en la cuenta (Codex o agy), no es un fallo de lectura.
  readonly missing?: true;
}

// --- Varias ventanas del workbench ------------------------------------------------------------

// main -> TODAS las ventanas MENOS la que lo originó: un ajuste cambió en otra ventana. Se excluye al emisor a
// propósito: ya tiene el valor aplicado, y devolvérselo pisaría una edición suya en curso.
export const SETTINGS_CHANGED_CHANNEL = 'settings:changed';

// main -> TODAS las ventanas, la que lo cambió incluida: el idioma resuelto de la interfaz cambió; se repinta sin reiniciar.
export const UI_LANGUAGE_CHANGED_CHANNEL = 'i18n:languageChanged';

// main -> SOLO la ventana que empezó un dictado: transcripción parcial, texto final o error (`VoiceEvent`).
export const VOICE_EVENT_CHANNEL = 'voice:event';

// main -> UNA ventana: le llega una pestaña movida desde otra. La de origen la quita de su estado; esta la adopta.
export const WINDOW_TAB_RECEIVED_CHANNEL = 'windows:tabReceived';

// main -> TODAS las ventanas: el catálogo de modelos de un config dir cambió. Llega del sondeo de arranque,
// que termina cuando la ventana ya está pintada.
export const MODEL_CATALOG_CHANGED_CHANNEL = 'modelCatalog:changed';
// main -> TODAS las ventanas: main renovó (o intentó renovar) la sesión de una cuenta (`AccountLoginChange`).
export const ACCOUNT_LOGIN_CHANGED_CHANNEL = 'accounts:login-changed';
// main -> TODAS las ventanas: se añadió o se quitó una skill desde Mage en un config dir (`CommandCatalogChange`).
// Releen la caché del catálogo «/» de esa cuenta y Ajustes › Skills su lista.
export const COMMAND_CATALOG_CHANGED_CHANNEL = 'commandCatalog:changed';
// main -> todas las ventanas: lectura nueva de un PR vigilado (`GhPrUpdate`).
export const GH_PR_UPDATE_CHANNEL = 'gh:prUpdate';

// main -> UNA ventana (la que se cierra): pinta el diálogo «¿Cerrar Mage?». La decisión la sigue tomando main;
// el renderer solo pregunta y contesta por `IpcChannel.CloseAnswer`.
export const CLOSE_PROMPT_CHANNEL = 'close:prompt';

// `remember` = «Recordar mi decisión» (con `cancel` no se guarda).
export interface CloseAnswer {
  readonly action: 'hide' | 'quit' | 'cancel';
  readonly remember: boolean;
}

// main -> TODAS las ventanas: cambió el estado de la actualización (indicador de la barra de estado).
export const UPDATE_STATE_CHANNEL = 'update:state';
// main avisa de que esta instancia PERDIÓ una conversación (otra tomó el control mientras esta no latía, p. ej.
// con el equipo suspendido). El renderer la vuelve a preguntar y queda en solo lectura.
export const CONVERSATION_LOCK_LOST_CHANNEL = 'conversation-lock:lost';
// main -> UNA ventana (la enfocada): enseña el diálogo de «lista para instalar» de esa versión.
export const UPDATE_PROMPT_CHANNEL = 'update:prompt';

export interface ModelCatalogChange {
  readonly configDir: string;
  readonly models: readonly ProviderModel[];
}

// `skill` es el nombre con el que sale en el catálogo «/».
export interface CommandCatalogChange {
  readonly configDir: string;
  readonly skill: string;
  readonly change: 'added' | 'removed';
}

// Id de la ventana principal: constante y no generado porque es la única que existe desde el arranque y la que
// conserva el estado persistido (workspace-state.json). Vive en shared porque el renderer también necesita
// saber si es la principal.
export const MAIN_WINDOW_ID = 'main';

// `isCurrent` es la ventana desde la que se hizo la llamada (main lo resuelve por el `event.sender`, nunca se
// fía de un id del renderer).
export interface MageWindowInfo {
  readonly windowId: string;
  readonly isCurrent: boolean;
}

export interface MoveTabToWindowParams {
  readonly targetWindowId: string;
  // Estado persistido de la pestaña, el mismo del workspace. No viaja el contenido de la conversación (vive en
  // la transcripción del CLI) ni credenciales.
  readonly tab: PersistedTab;
}

// 'moved' = ya está en otra ventana (nueva o existente) y el ORIGEN tiene que cerrarla; 'none' = no se hizo
// nada (se soltó dentro de la propia ventana, o el sistema no deja saber dónde está el cursor: Wayland).
export type DropTabOutcome = 'moved' | 'none';

// --- API tipada que el preload expone en window.mage ------------------------------------------

// Suma de todas las conversaciones; coste en micro-USD enteros.
export interface KeepAliveStats {
  readonly count: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly costMicroUsd: number;
}

// Un proceso de la conversación. `cpuPct` es null sin muestra anterior suya; `memoryBytes`, si no se pudo leer.
export interface ProcessUsageEntry {
  readonly pid: number;
  readonly name: string;
  readonly cpuPct: number | null;
  readonly memoryBytes: number | null;
}

// Consumo del proceso del agente de una conversación y de todos sus descendientes. CPU en % del equipo entero
// (0–100), null en la primera muestra; memoria = suma del conjunto de trabajo de cada proceso. `processes` va con el
// del agente primero y el resto por memoria. ver docs/arquitectura/sistema.md#consumo-de-una-conversación
export type ProcessUsage =
  | { readonly status: 'ok'; readonly cpuPct: number | null; readonly memoryBytes: number; readonly processes: readonly ProcessUsageEntry[] }
  | { readonly status: 'no-process'; readonly reason: 'in-app' | 'not-running' }
  | { readonly status: 'unavailable'; readonly reason: string };

export interface MageApi {
  // ¿Corre este renderer en el sandbox de Chromium? (`process.sandboxed` del preload). Solo lo lee verify:gui.
  readonly sandboxed: boolean;
  readonly isDevelopment: boolean;
  createSession(params: CreateSessionParams): Promise<CreateSessionResult>; // sessionId + configDir efectivo
  // Envía, o deja en la cola de main si hay un turno en marcha: el recibo dice cuál de las dos.
  sendMessage(params: SendMessageParams): Promise<SendReceipt>;
  // Contesta UNA vez: una segunda respuesta a la misma petición devuelve `rejected` sin llegar al motor.
  answerPermission(params: AnswerPermissionParams): Promise<AnswerReceipt>;
  answerElicitation(params: ElicitationAnswer): Promise<AnswerReceipt>;
  // Para el turno en curso y devuelve los mensajes que esperaban en la cola (un Stop no los envía: vuelven
  // al input). Se vacía ANTES de interrumpir, así que el `result` del turno parado ya no saca ninguno.
  interrupt(sessionId: string): Promise<readonly QueuedMessage[]>;
  // Quita un mensaje de la cola de main y lo devuelve (null si ya no estaba: salió o lo quitó otro).
  removeQueuedMessage(params: QueuedMessageParams): Promise<QueuedMessage | null>;
  // Cambia el texto de un mensaje de la cola sin moverlo y lo devuelve (null si ya no estaba).
  updateQueuedMessage(params: UpdateQueuedMessageParams): Promise<QueuedMessage | null>;
  // Lo que se descartaría, la aplicación (rebobinar o reintentar) y la rama nueva.
  rewindPlan(params: RewindPlanParams): Promise<RewindPlan>;
  rewindApply(params: RewindApplyParams): Promise<RewindApplyResult>;
  keepAliveStats(): Promise<KeepAliveStats>;
  // CPU y memoria del agente de la sesión y de sus hijos (el renderer la pide solo mientras se ve el panel de Contexto).
  getProcessUsage(sessionId: string): Promise<ProcessUsage>;
  divergeConversation(params: DivergeParams): Promise<DivergeResult>;
  // Vacía la cola de main y devuelve sus mensajes.
  takeQueuedMessages(sessionId: string): Promise<readonly QueuedMessage[]>;
  // Solo Claude; aplica al siguiente turno.
  setModel(params: SetModelParams): Promise<void>;
  setEffort(params: SetEffortParams): Promise<void>;
  // Rechaza si no es de Claude o el CLI no lo acepta (control `rename_session`).
  renameSession(params: RenameSessionParams): Promise<void>;
  // Solo Claude por suscripción; main lanza si la cuenta no vale.
  setResumeOnReset(params: SetResumeOnResetParams): Promise<void>;
  // Solo Claude.
  setPermissionMode(params: SetPermissionModeParams): Promise<void>;
  // Para UN subagente en segundo plano (solo Claude).
  stopTask(params: StopTaskParams): Promise<void>;
  stop(sessionId: string): Promise<void>;
  // main decide si se para o queda en segundo plano.
  closeSession(sessionId: string): Promise<CloseReceipt>;
  // Rechaza si la sesión no existe.
  getSessionSnapshot(sessionId: string): Promise<ConversationSnapshot>;
  getSessionIdleState(sessionId: string): Promise<SessionIdleState>;
  getScratchDir(): Promise<string>;
  // Raíz de los directorios de borrador. NO crea nada: `getScratchDir` acuña una carpeta nueva en cada llamada,
  // así que no sirve para averiguar la raíz (devolvería un hermano, no el padre).
  getScratchRoot(): Promise<string>;
  getScratchRoots?(): Promise<readonly string[]>;
  // `os.homedir()` (con el HOME de prueba de verify:gui, ese). Solo lectura: Carpetas de confianza la marca como riesgo.
  homeDir(): Promise<string>;
  // ¿Existe cada carpeta, en el mismo orden? Para no ofrecer proyectos recientes borrados.
  existsDirs(paths: readonly string[]): Promise<readonly boolean[]>;
  // El renderer no puede mirar el PATH ni el disco. Una sola pregunta para el único proveedor nativo que Mage no
  // instala; si hubiera más, pasaría a devolver un mapa por id.
  isAgyInstalled(): Promise<boolean>;
  // Nunca rechaza por un fallo DEL PROVEEDOR: eso viaja en `error` para que la UI lo diga en vez de inventarse una lista.
  probeProvider(params: ProviderProbeParams): Promise<ProviderProbeResult>;
  // Salud de Claude Code, cacheada en main; `recheckClaudeCli` la vuelve a medir (tras instalarlo con Mage abierto).
  getClaudeCliStatus(): Promise<ClaudeCliStatus>;
  recheckClaudeCli(): Promise<ClaudeCliStatus>;
  // Las IAs del equipo, cacheadas en main; `recheckAgents` vuelve a medir las cuatro.
  detectAgents(): Promise<AgentDetection>;
  recheckAgents(): Promise<AgentDetection>;
  probeRuntime(params: RuntimeProbeParams): Promise<RuntimeProbeResult>;
  // Abre en el navegador el login OAuth pendiente de un servidor MCP del runtime propio.
  openMcpLogin(loginId: string): Promise<void>;
  // Se guarda cifrada en main; rechaza si el cifrado del sistema no está disponible (nunca en claro).
  setProviderApiKey(params: ProviderApiKeySetParams): Promise<void>;
  deleteProviderApiKey(providerId: string): Promise<void>;
  // Escala de la interfaz (80..150 %) por zoom de Chromium en ESTE frame. Síncrono: no hay IPC.
  setUiScale(percent: number): void;
  // Se pide al abrir la sección, no al arrancar.
  getAbout(): Promise<AboutInfo>;
  // La carpeta de los registros en disco (`main.log`, `auth.log`), con la aplicación del SO. Main decide la ruta.
  openLogsFolder(): Promise<void>;
  getStartupWarnings(): Promise<readonly StartupWarning[]>;
  // `tabId` identifica a la pestaña que sujeta la conversación.
  acquireConversationLock(params: ConversationLockParams): Promise<ConversationLockStatus>;
  releaseConversationLock(params: ConversationLockParams): Promise<void>;
  // Esta instancia perdió una conversación (otra tomó el control mientras esta no latía).
  onConversationLockLost(listener: (ref: ConversationLockRef) => void): () => void;
  revealFile(path: string): Promise<void>;
  // Devuelve false si el usuario cancela.
  saveFileAs(path: string): Promise<boolean>;
  // Con la aplicación por defecto del SO.
  openPath(path: string): Promise<void>;
  // Solo https (main rechaza cualquier otro esquema).
  openExternal(url: string): Promise<void>;
  // No-op donde la plataforma no soporta `titleBarOverlay` (macOS/Linux).
  setTitleBarOverlay(colors: TitleBarOverlayColors): Promise<void>;
  // La ventana principal pasa a 760 × 480 fija mientras se enseña la bienvenida, y vuelve a como estaba. Desde una
  // secundaria no hace nada.
  setWelcomeWindowMode(on: boolean): Promise<void>;
  // Lo que ofrece la bienvenida de esta instalación (carpeta y opciones); vacío sin empaquetar.
  getInstallOptions(): Promise<InstallOptionsInfo>;
  // Aplica las tareas en orden y devuelve una por tarea, también las que fallan. Main rechaza una opción no ofrecida.
  applyInstallOptions(tasks: readonly InstallTask[]): Promise<readonly InstallTaskResult[]>;
  // Devuelve la función que quita el oyente.
  onSessionEvent(listener: (payload: SessionEventPayload) => void): () => void;
  // Sesiones del host sin ventana que esta ventana puede adoptar.
  listAdoptableSessions(): Promise<readonly AdoptableSession[]>;
  // Suscribe esta ventana a los eventos de la sesión del host y devuelve la instantánea.
  attachSession(sessionId: string): Promise<ConversationSnapshot>;
  // Tarjeta «Lanzar»: arranca la sesión delegada que espera (`conversationId`, el id de su tarjeta) con el modelo y el
  // esfuerzo elegidos (ausentes = los de la cuenta), o la descarta. Solo la ventana de la creadora.
  launchDelegated(params: LaunchDelegatedParams): Promise<void>;
  cancelDelegatedLaunch(conversationId: string): Promise<void>;
  onSessionAdoptable(listener: (session: AdoptableSession) => void): () => void;
  listAccounts(): Promise<readonly AccountInfo[]>;
  // Main renueva el token de acceso con el de renovación, sin gastar un turno, y dice cómo fue.
  refreshLogin(configDir: string): Promise<RefreshLoginOutcome>;
  // Relee del disco el estado de login de una cuenta de Claude por suscripción (no renueva nada).
  reloadLogin(configDir: string): Promise<AccountLoginState>;
  confirmCodexAccounts(): Promise<readonly AccountInfo[]>;
  createAccount(name: string): Promise<AccountInfo>;
  // Login por el CLI en tres pasos, porque el usuario pega el *code* en medio:
  //   startLogin  -> lanza el CLI, abre su URL en ventana privada y dice CÓMO se abrió.
  //   submitLoginCode -> relaya el code por stdin y verifica con `auth status --json`.
  //   cancelLogin -> mata el CLI si el usuario cierra el diálogo.
  // Mage nunca ve el token: lo escribe el CLI.
  startLogin(params: LoginStartParams): Promise<CliLoginStart>;
  submitLoginCode(code: string): Promise<EmbeddedLoginResult>;
  cancelLogin(): Promise<void>;
  // Copia la sesión de otra cuenta sobre la nueva. Las dos quedan con la MISMA identidad de Anthropic; lo que
  // no comparten es projects/ ni ajustes.
  adoptLogin(params: AdoptLoginParams): Promise<void>;
  // Desenlaza las compartidas y borra su dir. Nunca la principal.
  deleteAccount(configDir: string): Promise<void>;
  // La clave sube aquí UNA vez y no vuelve nunca.
  createProviderAccount(params: AccountCreateParams): Promise<AccountInfo>;
  // Resuelve cuando el CLI da el login por hecho (o falla).
  startCodexLogin(configDir: string): Promise<CodexLoginOutcome>;
  cancelCodexLogin(): Promise<void>;
  readCodexApps(configDir: string): Promise<CodexAccountMetadata>;
  isCodexInstalled(): Promise<boolean>;
  // Dos pasos: la URL de Google y el código que da su web.
  startAgyLogin(configDir: string): Promise<AgyLoginStart>;
  submitAgyLoginCode(code: string): Promise<CodexLoginOutcome>;
  cancelAgyLogin(): Promise<void>;
  // Grupos y ventanas de `/usage`, o el motivo por el que no hay.
  readAgyUsage(configDir: string): Promise<AgyUsageSnapshot>;
  // null en el CLI que no contestó (cae a la lista de Mage).
  listPermissionModes(): Promise<PermissionModesByProviderView>;
  // null si el usuario cancela.
  pickDirectory(): Promise<string | null>;
  // Suma lo autorizado en Mage y lo que el usuario ya autorizó en el CLI de esa cuenta, subiendo por los
  // directorios padre en las dos.
  isFolderTrusted(params: { cwd: string; accountDir: string }): Promise<boolean>;
  // Sin git, sin repo o sin confianza, el estado lo dice y no se ejecuta nada.
  gitStatus(params: GitParams): Promise<GitSnapshot>;
  gitRefs(params: GitParams): Promise<GitRefs>;
  gitLog(params: GitParams): Promise<readonly GitCommit[]>;
  // Fetch, pull, publicar, nueva rama, cambiar de rama y seguir una remota. Rechaza con un `UserFacingError`.
  gitAction(params: GitActionParams): Promise<void>;
  gitFileDiff(params: GitFileDiffParams): Promise<GitFileDiff>;
  // Sin gh, sin sesión, sin repo de GitHub o sin confianza, el estado lo dice.
  ghBranchPr(params: GitParams): Promise<GhSnapshot>;
  ghWatch(params: GhWatchParams): Promise<void>;
  ghUnwatch(key: string): Promise<void>;
  ghRuns(params: GhRunsParams): Promise<GhRunsSnapshot>;
  ghRunAction(params: GhRunActionParams): Promise<void>;
  ghAutoMerge(params: GhAutoMergeParams): Promise<void>;
  // Las escrituras llevan el head que el usuario vio y devuelven `conflict` si cambió.
  listPrs(params: PrListParams): Promise<PrListResult>;
  prDetail(params: PrReadParams): Promise<PrDetail>;
  prDiff(params: PrReadParams): Promise<{ readonly patch: string; readonly truncated: boolean }>;
  writePr(params: PrWriteParams): Promise<PrWriteResult>;
  listPrCatalog(conversationId?: string): Promise<readonly PrCatalogEntry[]>;
  linkPr(params: PrCatalogLinkParams): Promise<void>;
  unlinkPr(params: PrCatalogUnlinkParams): Promise<void>;
  migrateTabPr(params: PrMigrateParams): Promise<string | null>;
  // Repo de GitHub de la carpeta de una pestaña (null sin remoto o si no es github.com).
  prRepoOf(params: GitParams): Promise<{ readonly host: string; readonly owner: string; readonly repo: string } | null>;
  onGhPrUpdate(listener: (update: GhPrUpdate) => void): () => void;
  // `worktreeCreate` da null si la carpeta no es la raíz del repo.
  worktreeCreate(params: WorktreeCreateParams): Promise<{ readonly path: string; readonly branch: string } | null>;
  worktreeRestore(params: GitParams): Promise<void>;
  worktreeRemove(params: GitParams): Promise<WorktreeRemoveResult>;
  worktreeMergeBase(params: WorktreeMergeBaseParams): Promise<'merged' | 'conflict'>;
  // Datos agregados SEGUROS (sin token), cacheados en main. null = la cuenta aún no tiene datos de uso (Codex:
  // llegan con su primer turno); no es un error.
  getUsage(configDir: string): Promise<UsageInfo | null>;
  // Consumo por días de los últimos 30 días, por cuenta. Solo agregados.
  getUsageHistory(): Promise<UsageHistory>;
  // Global, no por cuenta; cacheado en main.
  getStatus(): Promise<StatusInfo>;
  getAppVersion(): Promise<string>;
  // Idioma de la interfaz resuelto por main (preferencia guardada, inicial o sistema) y el locale de formato.
  getUiLanguage(): Promise<ResolvedUiLanguage>;
  onUiLanguageChanged(listener: (resolved: ResolvedUiLanguage) => void): () => void;
  // Main ajusta el material de la ventana.
  setWindowOpacity(percent: number): Promise<void>;
  // Lectura en streaming. El `transcriptId` lo GENERA el renderer y lo fija en su estado ANTES de invocar: así
  // ningún lote ni error (que se emite de forma síncrona si el fichero no existe) llega antes de que el store
  // conozca el id y se descarte. No espera a terminar de leer: los lotes y errores llegan por onTranscriptBatch.
  openTranscript(transcriptId: string, params: OpenTranscriptParams): Promise<void>;
  cancelTranscript(transcriptId: string): Promise<void>;
  // Tras recibir y pintar la COLA de una lectura entera (lote `tail`), pide lo anterior: main no lo envía antes para que
  // ese lote grande no se procese en el renderer antes del primer pintado.
  continueTranscript(transcriptId: string): Promise<void>;
  // Ruta del fichero donde el proveedor guarda la conversación, o null si aún no existe.
  transcriptLocation(params: TranscriptLocationParams): Promise<string | null>;
  onTranscriptBatch(listener: (payload: TranscriptBatchPayload) => void): () => void;
  // Ficheros .md crudos (el parseo va en el renderer); [] si el proyecto no tiene memoria.
  readMemory(params: ReadMemoryParams): Promise<readonly MemoryFile[]>;
  // Las conversaciones EN DISCO de una cuenta, más recientes primero. Solo metadatos (sin contenido).
  listConversations(accountDir: string): Promise<readonly ConversationSummary[]>;
  searchMentions(params: MentionSearchParams): Promise<MentionSearchResult>;
  resolveMentions(params: MentionResolveParams): Promise<MentionResolution>;
  previewMention(params: MentionPreviewParams): Promise<MentionPreview>;
  // `voiceStart` lanza si la cuenta no tiene voz o falta el permiso del micrófono; `voiceChunk` no tiene respuesta
  // (un trozo inválido se descarta en main); lo demás llega por `onVoiceEvent`.
  voiceStart(params: VoiceStartParams): Promise<VoiceStartResult>;
  voiceChunk(params: VoiceChunkParams): void;
  voiceStop(params: VoiceStopParams): Promise<void>;
  onVoiceEvent(listener: (event: VoiceEvent) => void): () => void;
  deleteConversation(params: DeleteConversationParams): Promise<void>;
  moveConversation(params: MoveConversationParams): Promise<MoveConversationResult>;
  // Sigue la MISMA conversación en una cuenta de otro proveedor (formato nativo del destino); la de origen se retira.
  migrateConversation(params: MigrateConversationParams): Promise<MigrateConversationResult>;
  // Coste estimado del primer turno migrando completa o ligera; lee la conversación y no escribe nada.
  estimateMigration(params: MigrateConversationParams): Promise<MigrationEstimate>;
  // Busca en el contenido de las conversaciones dadas (mensajes del usuario y del modelo). Devuelve al arrancar: los
  // resultados llegan por onContentSearchEvent, con el `searchId` que genera el renderer. Una búsqueda nueva cancela la anterior.
  searchConversationContent(params: ContentSearchParams): Promise<void>;
  cancelConversationContentSearch(searchId: string): Promise<void>;
  onContentSearchEvent(listener: (event: ContentSearchEvent) => void): () => void;
  // La actualización deja una copia previa en la carpeta de copias de Mage.
  codexLegacyStatus(params: CodexThreadParams): Promise<CodexLegacyStatus>;
  updateLegacyCodexConversation(params: CodexThreadParams): Promise<CodexLegacyUpdateResult>;
  // Pestañas + activa. null si nunca se guardó o el fichero está corrupto (arranque limpio). El contenido de las
  // conversaciones NO se guarda aquí.
  loadWorkspace(): Promise<PersistedWorkspace | null>;
  saveWorkspace(state: PersistedWorkspace): Promise<void>;
  // Vacío si nunca se midió: el popover ofrece entonces los comandos curados. La caché la ESCRIBE main cuando una
  // sesión reporta su catálogo.
  loadCommandCatalog(accountDir: string): Promise<readonly SlashCommandInfo[]>;
  // Vacío si nunca se midió: el selector usa la reserva.
  loadModelCatalog(accountDir: string): Promise<readonly ProviderModel[]>;
  // Modelo, esfuerzo y modo de permiso que el CLI no persiste. null si la conversación no tiene nada guardado.
  loadConversationPrefs(sessionId: string): Promise<ConversationPrefs | null>;
  saveConversationPrefs(params: SaveConversationPrefsParams): Promise<void>;
  // La cuenta destino pasa a ser la dueña en el índice. LANZA si main no conoce esa cuenta. No-op si la
  // conversación no era del host.
  transferHostOwner(params: TransferHostOwnerParams): Promise<void>;
  // Quién lo publicó, para poder reabrirlo con ESA cuenta.
  recordArtifact(params: RecordArtifactParams): Promise<void>;
  // Abre el artifact en una ventana con la sesión de su cuenta. LANZA si no se sabe con cuál (ni en el
  // parámetro ni en el índice): abrirlo «con la que sea» daría un acceso con la cuenta equivocada.
  openArtifact(params: OpenArtifactParams): Promise<void>;
  // null si no consta (publicado fuera de Mage).
  lookupArtifactPublisher(url: string): Promise<string | null>;
  // Creados y compartidos de cada cuenta de Claude por suscripción; cada lista falla sola.
  listArtifacts(params: ArtifactsListParams): Promise<readonly AccountArtifacts[]>;
  // «Cargar más» de una lista. LANZA si falla.
  moreArtifacts(params: ArtifactsMoreParams): Promise<ArtifactPage>;
  // Abre un artifact en el visor de Mage con su URL real y la sesion web de claude.ai de la cuenta (navegador aislado,
  // particion propia de la cuenta); su vista la coloca la barra del navegador con el id `ARTIFACT_VIEWER_SESSION_ID`.
  // Sin sesion (y sin `skipSessionCheck`) no navega y devuelve `webSession: false`. LANZA si falla.
  openArtifactInViewer(params: ArtifactsOpenParams): Promise<ArtifactOpenResult>;
  // Lleva el visor a la pagina de inicio de sesion de claude.ai (lo inicia el usuario) y, al iniciarse, al artifact.
  artifactWebLogin(params: ArtifactsWebLoginParams): Promise<void>;
  // Cierra la sesion web de claude.ai de una cuenta en Mage (visor, ventanas de tarjeta y particion). LANZA si falla.
  artifactWebLogout(params: ArtifactsWebLogoutParams): Promise<void>;
  // Quién puede ver un artifact publicado (de la lista `mine` de la cuenta que lo publicó). null si no consta.
  artifactVisibility(params: ArtifactsVisibilityParams): Promise<ArtifactVisibility | null>;
  // Miniatura de una tarjeta como `data:` (main la descarga: su URL lleva un token y no cruza). null si no tiene. LANZA
  // si la descarga falla (token caducado: «Actualizar» trae URLs nuevas).
  artifactThumbnail(params: ArtifactsThumbnailParams): Promise<ArtifactThumbnail | null>;
  // CLAUDE.md de proyecto y de usuario. `content` null = el fichero no existe (no es un error).
  readInstructions(params: ReadInstructionsParams): Promise<readonly InstructionsFile[]>;
  // `writeProjectFile` LANZA si el fichero cambió en disco desde la lectura (compare-and-swap por mtime) o si
  // la ruta cae fuera de la carpeta de la conversación.
  readProjectFile(params: ReadProjectFileParams): Promise<ProjectFileContent>;
  writeProjectFile(params: WriteProjectFileParams): Promise<ProjectFileContent>;
  // Pregunta con un diálogo nativo si abrir un fichero de fuera de la carpeta (la ruta la resuelve y la enseña
  // main). true = aprobado para leer y editar hasta cerrar Mage.
  approveProjectFileOutside(params: ReadProjectFileParams): Promise<boolean>;
  // URL con la que pintar una imagen o un PDF del panel (esquema `mage-file:`, solo lectura). Lanza si no es una imagen
  // ni un PDF o si es un fichero de credenciales.
  projectFileMediaUrl(params: ReadProjectFileParams): Promise<ProjectFileMedia>;
  // Una hoja de un libro .xlsx/.xlsm, de solo lectura. Lanza si el fichero no es un libro, si el panel no puede leerlo,
  // si pasa del tope de tamaño o si `sheetIndex` no existe.
  projectFileSheet(params: ReadProjectSheetParams): Promise<ProjectFileSheet>;
  // Abre fuera de Mage un fichero que el panel ya puede leer: con la aplicación del SO solo si es un documento de una
  // lista blanca (imágenes, PDF, texto y datos, ofimática, multimedia); lo demás se muestra en su carpeta sin abrirlo
  // ('revealed'). Lanza si el panel no puede leer ese fichero.
  openFileOutside(params: ReadProjectFileParams): Promise<OpenOutsideResult>;
  // Texto de los bloques de pensamiento de una conversación, EN ORDEN. El CLI persiste sus bloques `thinking`
  // vacíos, así que este es el único sitio donde existe el cuerpo al reanudar. Vacío si no hay pensamiento.
  readThinking(sessionId: string): Promise<readonly string[]>;
  // Hooks y reglas de permisos EFECTIVOS, de las tres fuentes, cada uno etiquetado con su origen.
  readEffectiveSettings(params: ReadInstructionsParams): Promise<EffectiveSettings>;
  // Valores por defecto si nunca se guardó.
  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  // main la ignora si la ventana tiene el foco.
  notify(params: NotifyParams): Promise<void>;

  // --- Widget flotante ------------------------------------------------------------------------
  // Abre o cierra la ventana del widget; la preferencia se persiste aparte con saveSettings.
  setWidgetEnabled(enabled: boolean): Promise<void>;
  // Fire-and-forget; no-op en main si la ventana no está abierta. Lo llama el renderer PRINCIPAL (fuente de
  // verdad del estado).
  pushWidgetSnapshot(snapshot: WidgetSnapshot): void;
  // main enfoca la ventana principal y le reenvía el tabId.
  activateWidgetTab(tabId: string): void;
  // Las suscripciones devuelven la función que quita el oyente. Esta la usa la ventana del WIDGET.
  onWidgetSnapshot(listener: (snapshot: WidgetSnapshot) => void): () => void;
  // La usa el renderer PRINCIPAL.
  onWidgetFocusTab(listener: (tabId: string) => void): () => void;
  // El usuario pulsó una notificación de Mage de ESTA ventana.
  onNotificationClicked(listener: (target: NotificationTarget) => void): () => void;
  // Jump list de Windows; en el resto de plataformas nunca se emite.
  onJumpListOpen(listener: (payload: JumpListOpenPayload) => void): () => void;
  // Cambio de preferencia hecho fuera del renderer (toggle del tray o cierre de la ventana). El renderer
  // principal actualiza su estado y persiste (único escritor de settings).
  onWidgetEnabledChanged(listener: (enabled: boolean) => void): () => void;
  // La respuesta única la garantiza el coordinador de main.
  answerFromWidget(answer: WidgetAnswer): Promise<AnswerReceipt>;
  // main lo rechaza si hay mensajes en cola.
  interruptFromWidget(sessionId: string): Promise<void>;
  // Fire-and-forget.
  openSessionFromWidget(sessionId: string): void;
  getWidgetPrefs(): Promise<WidgetPrefs>;
  setWidgetPrefs(patch: Partial<WidgetPrefs>): Promise<WidgetPrefs>;
  onWidgetSessions(listener: (payload: WidgetSessionsPayload) => void): () => void;
  onWidgetPrefs(listener: (prefs: WidgetPrefs) => void): () => void;

  // --- Mercado de temas Open VSX --------------------------------------------------------------
  // Temas de color de VS Code. Lanza si la red falla. `offset` salta las N primeras coincidencias, para explorar
  // más allá de la primera página.
  searchThemes(query: string, offset?: number): Promise<readonly ThemeSearchItem[]>;
  // Resuelve TODOS los temas de color de una extensión (uno por contribución, en el orden del manifest, con una sola
  // bajada del .vsix) con los colores CRUDOS de VS Code. Lanza NOT_A_COLOR_THEME si no contribuye ninguno.
  fetchThemes(params: FetchThemeParams): Promise<readonly FetchedVscodeTheme[]>;

  // --- Config compartida entre cuentas --------------------------------------------------------
  // Texto crudo, avisos y nombres de servidor comunes; se relee cada vez que se abre Ajustes o el Inspector.
  loadSharedConfig(): Promise<SharedConfigSnapshot>;
  // Lanza si no es JSON válido con la forma esperada. Devuelve `stale` (sin escribir nada) si el fichero cambió en
  // disco desde que el editor lo cargó: los lee CUALQUIER lanzamiento de CUALQUIER cuenta y el usuario los edita
  // a mano, así que pisar en silencio una edición externa es la peor de las opciones.
  saveSharedConfig(params: SaveSharedConfigParams): Promise<SaveSharedConfigResult>;

  // --- MCP y conectores -----------------------------------------------------------------------
  // Todas las fuentes que conoce la máquina, con NOMBRES de clave y nunca valores.
  loadMcpInventory(params: McpInventoryParams): Promise<McpInventory>;
  // `expected` es el `commonVersion` leído: si el fichero cambió desde entonces devuelve `stale` sin escribir.
  // Lanza si el borrador no es válido.
  mutateMcpCommon(params: McpCommonMutateParams): Promise<McpWriteResult>;
  previewMcpImport(params: McpInventoryParams): Promise<McpImportPreview>;
  applyMcpImport(params: McpImportApplyParams): Promise<McpWriteResult>;
  // Sin turno: un CLI por cuenta, en serie. Devuelve la caché entera ya actualizada (lo sondeado sustituye a lo
  // guardado de esas cuentas).
  probeMcpStatus(): Promise<McpStatusCache>;
  // Último estado guardado de cada cuenta, con su fecha (sin sondear).
  loadMcpStatusCache(): Promise<McpStatusCache>;
  listMcpExtensions(): Promise<McpExtensionList>;
  // null = cancelado. Lanza si no es instalable.
  pickMcpExtension(): Promise<McpExtensionInstallPreview | null>;
  installMcpExtension(token: string): Promise<void>;
  importDesktopMcpExtension(dirName: string): Promise<void>;
  setMcpExtensionEnabled(id: string, enabled: boolean): Promise<void>;
  setMcpExtensionOnlyIn(id: string, onlyIn: McpScope): Promise<void>;
  // Los sensibles suben una vez y nunca vuelven: el formulario solo sabe si hay valor.
  saveMcpExtensionConfig(params: McpExtensionConfigParams): Promise<void>;
  removeMcpExtension(id: string): Promise<void>;
  // Para un campo `file` de user_config. null = cancelado.
  pickMcpFile(): Promise<string | null>;
  // Lo que exportó «Sincronizar con agy» y se ofrece quitar (null = nada). `expected` es la huella de la oferta.
  loadMcpAgyCleanup(): Promise<McpAgyCleanup | null>;
  answerMcpAgyCleanup(remove: boolean, expected: string | null): Promise<McpAgyCleanupResult>;
  // Abre el navegador y espera el callback (tope 5 min).
  authenticateMcp(params: McpAuthParams): Promise<McpAuthResult>;

  // --- Layout de paneles acoplables -----------------------------------------------------------
  // Ya reconciliado contra `params.registry` (el catálogo real del renderer, sin `render`). Nunca lanza ni
  // devuelve null: fichero ausente o corrupto = el layout por defecto construido desde ese mismo registro.
  loadPanelLayout(params: LoadPanelLayoutParams): Promise<PanelLayoutState>;
  // Escritura atómica. Lanza si `state` no encaja con el esquema (error de programación: el estado ya debería
  // venir reconciliado).
  savePanelLayout(state: PanelLayoutState): Promise<void>;

  // --- Varias ventanas del workbench ----------------------------------------------------------
  // Cierra ESTA ventana como lo haría su X: pasa por el mismo `close` de main, que puede preguntar o esconderla.
  // (Con `sandbox: true`, `window.close()` de la página destruye la ventana sin pasar por ese `close`.)
  closeWindow(): Promise<void>;
  // Misma instancia, mismo main, mismos ajustes; devuelve el id de la ventana nueva.
  openWindow(): Promise<string>;
  // En el orden en que se abrieron, con `isCurrent` marcando la que pregunta.
  listWindows(): Promise<readonly MageWindowInfo[]>;
  // LANZA si esa ventana ya no existe (no se pierde en silencio). El renderer de ORIGEN es quien la quita de su
  // workspace tras resolverse la promesa.
  moveTabToWindow(params: MoveTabToWindowParams): Promise<void>;
  // Devuelve el id de la ventana nueva.
  openWindowWithTab(tab: PersistedTab): Promise<string>;
  // Pestañas que esperaban a ESTA ventana al abrirse. Una sola vez: una segunda llamada da [].
  takePendingTabs(): Promise<readonly PersistedTab[]>;
  // main decide por el cursor (otra ventana, nueva o nada).
  dropTabOutside(tab: PersistedTab): Promise<DropTabOutcome>;
  // Un ajuste cambió en OTRA ventana: llega ya guardado en disco, listo para aplicar y reflejar.
  onSettingsChanged(listener: (settings: AppSettings) => void): () => void;
  // Sondeo de arranque o sesión.
  onModelCatalogChanged(listener: (change: ModelCatalogChange) => void): () => void;
  // Main renovó o intentó renovar la sesión de una cuenta (`ACCOUNT_LOGIN_CHANGED_CHANNEL`).
  onAccountLoginChanged(listener: (change: AccountLoginChange) => void): () => void;
  // Una skill añadida o quitada desde Mage (`COMMAND_CATALOG_CHANGED_CHANNEL`).
  onCommandCatalogChanged(listener: (change: CommandCatalogChange) => void): () => void;
  onTabReceived(listener: (tab: PersistedTab) => void): () => void;

  // --- Diálogos propios de cierre y de actualización ------------------------------------------
  // main pide el diálogo de cierre a ESTA ventana.
  onClosePrompt(listener: () => void): () => void;
  // Lanza si esta ventana no tenía una pregunta pendiente.
  answerClose(answer: CloseAnswer): Promise<void>;
  // Lo pendiente ahora, sus cambios (la lista entera) y la respuesta del diálogo.
  getHostPairRequests(): Promise<readonly HostPairRequestView[]>;
  onHostPairRequests(listener: (pending: readonly HostPairRequestView[]) => void): () => void;
  answerHostPair(answer: HostPairAnswer): Promise<void>;
  listHostClients(): Promise<readonly HostClientView[]>;
  // Revoca y corta sus conexiones. false si ya no existía.
  revokeHostClient(clientId: string): Promise<boolean>;
  getUpdateState(): Promise<UpdateState>;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  // main pide a ESTA ventana el diálogo de «lista para instalar» de la versión dada.
  onUpdatePrompt(listener: (version: string) => void): () => void;
  // Reinicia e instala la actualización descargada. Lanza si no hay ninguna lista.
  installUpdate(): Promise<void>;
  // El resultado llega por `onUpdateState`.
  checkForUpdates(): Promise<void>;

  libraryView(): Promise<LibraryView>;
  libraryPreview(target: LibraryTarget): Promise<LibraryPreviewView>;
  libraryApply(params: LibraryApplyParams): Promise<LibraryActionResult>;
  capabilitiesOverview(accountDir: string): Promise<CapabilitiesOverview>;
  capabilitiesPluginCatalog(accountDir: string): Promise<PluginCatalogView>;
  // Plugins y hooks de una cuenta de Codex o agy, en solo lectura (cada uno en su formato, sin traducir).
  capabilitiesProviderPlugins(params: ProviderAccountParams): Promise<readonly ProviderPluginView[]>;
  // La última lista de plugins buena de esa cuenta de Codex, leída del disco al instante; null si aún no hay ninguna.
  capabilitiesProviderPluginsCached(params: ProviderAccountParams): Promise<CachedProviderPlugins | null>;
  capabilitiesProviderHooks(params: ProviderAccountParams): Promise<ProviderHooksView>;
  // Las skills de una cuenta de Codex (`<CODEX_HOME>/skills`), en solo lectura.
  capabilitiesProviderSkills(params: ProviderAccountParams): Promise<readonly ProviderSkillView[]>;
  capabilitiesPluginAction(params: PluginActionParams): Promise<void>;
  capabilitiesSkillFile(params: SkillFileParams): Promise<SkillFileView>;
  // Borra la carpeta de una skill propia o de proyecto (nunca la de una organización ni la de un plugin). No se puede deshacer.
  // Una del catálogo editada a mano devuelve `modifiedByUser` sin tocar nada, salvo con `discardChanges`.
  capabilitiesUninstallSkill(params: SkillUninstallParams): Promise<SkillUninstallResult>;
  browserList(): Promise<readonly BrowserEntryState[]>;
  browserOpen(sessionId: string): Promise<readonly BrowserEntryState[]>;
  browserNavigate(params: { readonly sessionId: string; readonly url: string }): Promise<void>;
  browserBack(sessionId: string): Promise<void>;
  browserForward(sessionId: string): Promise<void>;
  browserReload(sessionId: string): Promise<void>;
  browserZoom(params: { readonly sessionId: string; readonly step: BrowserZoomStep }): Promise<void>;
  // Abre en el navegador del usuario la URL ACTUAL del navegador de esa sesión (la lee main; solo https).
  browserOpenExternal(sessionId: string): Promise<void>;
  // Solo sin empaquetar (`isDevelopment`); empaquetada, main lo rechaza.
  browserDevTools(sessionId: string): Promise<void>;
  // Saca la MISMA vista a una ventana propia de Mage (sin recargar) y la trae de vuelta. `title`: el de la conversación.
  browserPopOut(params: { readonly sessionId: string; readonly title: string }): Promise<void>;
  browserPopIn(sessionId: string): Promise<void>;
  browserClose(sessionId: string): Promise<void>;
  browserSetBounds(params: { readonly sessionId: string; readonly bounds: BrowserBounds | null }): Promise<void>;
  browserTakeControl(sessionId: string): Promise<void>;
  browserReturnControl(sessionId: string): Promise<void>;
  // La página como se ve ahora, sin colocar ni aparcar nada: el panel la pinta mientras un menú o diálogo tapa el hueco.
  browserFreezeFrame(sessionId: string): Promise<BrowserFreezeFrame>;
  browserPenCapture(sessionId: string): Promise<BrowserPenCapture>;
  browserPenCompose(params: { readonly sessionId: string; readonly captureId: string; readonly strokes: readonly BrowserPenStroke[] }): Promise<BrowserPenResult>;
  onBrowserState(listener: (states: readonly BrowserEntryState[]) => void): () => void;
  // El zoom propio de esta ventana: el panel convierte su hueco a DIP de la ventana con él.
  getUiZoomFactor(): number;
  // Ruta en disco de un `File` (botón de adjuntar o soltado); '' si no viene del disco (pegado). Solo del preload
  // (`webUtils.getPathForFile`), sin IPC: la ruta se queda en el renderer.
  pathForFile(file: File): string;

  listTasks(): Promise<readonly TaskRecord[]>;
  createTask(draft: TaskDraft): Promise<TaskRecord>;
  verifyTask(params: { taskId: string; declared: readonly string[] }): Promise<TaskRecord>;
  removeTask(taskId: string): Promise<void>;
  pickTaskFolders(): Promise<readonly string[]>;
  pickTaskDocuments(): Promise<readonly string[]>;
  saveTaskDeliverableCopy(params: { taskId: string; path: string }): Promise<boolean>;
  editTask(params: { taskId: string; draft: TaskDraft }): Promise<TaskRecord>;
  setTaskEnabled(params: { taskId: string; enabled: boolean }): Promise<TaskRecord>;
  runTaskNow(taskId: string): Promise<TaskRecord>;
  takeDueTaskRuns(): Promise<readonly TaskRecord[]>;
  reportTaskRunFailed(params: { taskId: string; error: string }): Promise<void>;
  listDesktopScheduledTasks(): Promise<readonly DesktopScheduledTaskFile[]>;
  onTasksDue(listener: () => void): () => void;
}

// --- Biblioteca de capacidades ---------------------------------------------------------------------
// Lo que viaja por IPC entre el servicio de la biblioteca (main) y su pantalla. Solo strings, números y booleanos.
export type LibraryEngine = 'claude' | 'codex';
export type LibraryKind = 'skill' | 'agent' | 'mcp' | 'hook' | 'plugin';
export type LibraryBlock = 'engineNotDeclared' | 'platformUnsupported' | 'needsSecrets' | 'kindNotInstallable';
export type LibraryAction = 'install' | 'enable' | 'disable' | 'update' | 'remove';
export interface LibraryTarget { readonly packageId: string; readonly engine: LibraryEngine; readonly accountDir: string }
export interface LibraryApplyParams extends LibraryTarget { readonly action: LibraryAction; readonly secrets?: Readonly<Record<string, string>> }
export interface LibraryComponentView { readonly engine: LibraryEngine | 'both'; readonly kind: LibraryKind | 'command'; readonly count: number | null; readonly names: readonly string[] }
export interface LibraryEntryView {
  readonly id: string; readonly title: string; readonly summary: string; readonly publisher: string;
  readonly kind: LibraryKind; readonly version: string; readonly engines: readonly LibraryEngine[];
  readonly platforms: readonly string[]; readonly scopes: readonly ('user' | 'project')[];
  readonly provenance: { readonly repo: string; readonly ref: string; readonly commit: string | null; readonly path: string | null; readonly retrievedAt: string };
  readonly license: { readonly spdx: string; readonly url: string };
  readonly distribution: 'copied' | 'linked'; readonly runsCode: boolean;
  readonly components: readonly LibraryComponentView[];
  readonly requiresCommands: readonly string[]; readonly missingCommands: readonly string[]; readonly requiresSecrets: readonly string[];
  readonly blocks: { readonly claude: LibraryBlock | null; readonly codex: LibraryBlock | null };
}
export interface LibraryInstallView { readonly packageId: string; readonly engine: LibraryEngine; readonly accountDir: string; readonly version: string; readonly enabled: boolean; readonly inCatalog: boolean; readonly updateAvailable: boolean; readonly keyed: boolean }
export interface LibraryAccountView { readonly accountDir: string; readonly engine: LibraryEngine; readonly label: string }
export interface LibraryView { readonly platform: string; readonly accounts: readonly LibraryAccountView[]; readonly entries: readonly LibraryEntryView[]; readonly installs: readonly LibraryInstallView[] }
export interface LibraryPreviewView {
  readonly packageId: string; readonly version: string; readonly engine: LibraryEngine; readonly accountDir: string;
  readonly block: LibraryBlock | null; readonly route: 'native' | 'ownedFiles' | 'mageMcp' | null;
  readonly files: readonly { readonly absPath: string; readonly bytes: number; readonly sha256: string }[];
  readonly commands: readonly string[]; readonly envVar: 'CLAUDE_CONFIG_DIR' | 'CODEX_HOME';
  readonly components: readonly LibraryComponentView[]; readonly runsCode: boolean;
  readonly requiresCommands: readonly string[]; readonly requiresSecrets: readonly string[];
}
export type LibraryActionResult =
  | { readonly status: 'done'; readonly appliesOnNextSession: true }
  | { readonly status: 'collision'; readonly items: readonly string[] }
  | { readonly status: 'modifiedByUser'; readonly items: readonly string[] }
  | { readonly status: 'rolledBack'; readonly detail: string };
