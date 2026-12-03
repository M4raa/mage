// Contrato IPC tipado main<->renderer. Un unico sitio define nombres de canal y payloads.
// El preload expone estos canales como `window.mage.*`; si cambia una firma, el compilador
// rompe en ambos lados. El renderer NUNCA accede a Node/procesos: todo pasa por aqui.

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
import type { AccountCreateParams, AccountInfo, AccountLoginState, AccountProviderId, AgyLoginStart, CliLoginStart, CodexLoginOutcome, EmbeddedLoginResult } from './accounts';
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
import type { ConversationSummary, DeleteConversationParams, MigrateConversationParams, MigrateConversationResult, MoveConversationParams, MoveConversationResult } from './conversations';
import type { PersistedWorkspace } from './state';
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
  McpAgySyncPreview,
  McpAgySyncResult,
  McpAgySyncState,
  McpExtensionConfigParams,
  McpExtensionInstallPreview,
  McpExtensionList,
  McpScope,
  McpStatusCache,
} from './mcp';
// Varias ventanas (multi-ventana): mover una pestaña de una ventana a otra viaja su estado persistido.
import type { PersistedTab } from './state';

// Peticion de sondeo de un proveedor (D2). `baseUrl` solo la mandan los proveedores DEL USUARIO (la del
// formulario, que puede ir por delante de lo guardado); los de serie los resuelve main desde su ficha.
// Ninguna credencial viaja por IPC: la clave de un proveedor del usuario la saca main de su boveda.
export interface ProviderProbeParams {
  readonly providerId: string;
  readonly baseUrl: string | null;
}

// «Probar conexión» de un proveedor del runtime propio (P-032 R7). Sin clave: si el proveedor ya existe
// (`providerId`), main la saca de la boveda; si es nuevo, se prueba sin ella.
export interface RuntimeProbeParams {
  readonly providerId: string | null;
  readonly baseUrl: string;
}

// Modelos del endpoint y, del primero, ventana y herramientas. null = no se supo.
export interface RuntimeProbeResult {
  readonly models: readonly string[] | null;
  readonly contextWindow: number | null;
  readonly supportsTools: boolean | null;
  readonly warning: LocalizedText | null;
  readonly error: LocalizedText | null;
}

// Guardar la api key de un proveedor DEL USUARIO en la boveda de main. Sube una vez y no vuelve.
export interface ProviderApiKeySetParams {
  readonly providerId: string;
  readonly apiKey: string;
}

// Resultado del sondeo. `kind` dice a que apunta el proveedor: 'cli' = un ejecutable local (su ruta va
// en `endpoint`), 'http' = un endpoint OpenAI-compatible (su URL). `models === null` = no se pudo
// listar, y `error` dice POR QUE (la UI lo pinta; nunca se rellena una lista inventada).
export interface ProviderProbeResult {
  readonly kind: 'cli' | 'http';
  readonly endpoint: string | null;
  readonly models: readonly ProviderModel[] | null;
  readonly error: LocalizedText | null;
  // Versión del CLI (`<cli> --version`); ausente en un endpoint o si el binario no la dice.
  readonly version?: string;
}

// --- Canales renderer -> main (request/response via ipcRenderer.invoke) -----------------------

export const IpcChannel = {
  SessionCreate: 'session:create',
  SessionSendMessage: 'session:sendMessage',
  SessionAnswerPermission: 'session:answerPermission',
  SessionAnswerElicitation: 'session:answerElicitation',
  SessionInterrupt: 'session:interrupt',
  // F2.2: la cola vive en main. Quitar un mensaje (editar o descartar) y vaciarla devolviendo sus mensajes.
  SessionQueueRemove: 'session:queueRemove',
  SessionQueueTake: 'session:queueTake',
  SessionQueueUpdate: 'session:queueUpdate',
  // Rewind (F4.4/F4.5): planificar, rebobinar (o reintentar) y divergir desde una burbuja de usuario.
  SessionRewindPlan: 'session:rewindPlan',
  SessionRewindApply: 'session:rewindApply',
  SessionDiverge: 'session:diverge',
  SessionSetModel: 'session:setModel',
  SessionSetEffort: 'session:setEffort',
  // Renombra una conversación viva de Claude por el control del CLI (`rename_session`).
  SessionRename: 'session:rename',
  // Enciende o apaga «Continuar al restablecerse» de una sesión viva (solo Claude por suscripción).
  SessionSetResumeOnReset: 'session:setResumeOnReset',
  SessionSetPermissionMode: 'session:setPermissionMode',
  // Parar UN subagente en segundo plano (0.1.1 R2, punto 29, solo Claude).
  SessionStopTask: 'session:stopTask',
  SessionStop: 'session:stop',
  SessionClose: 'session:close',
  // F2.1: instantanea de solo lectura de una sesion viva (identidad, estado y ultima secuencia).
  SessionSnapshot: 'session:snapshot',
  // Punto 23 (D2): si el keep-alive está en marcha y cuántos clientes más siguen la sesión.
  SessionIdleState: 'session:idleState',
  // U17: sesiones del host (terminal/MCP) sin ventana, y adoptar una como pestaña.
  SessionsAdoptable: 'sessions:adoptable',
  SessionAttach: 'session:attach',
  // Tarjeta «Lanzar» de una sesión delegada pedida sin modelo o sin esfuerzo: arrancarla con lo elegido o descartarla.
  DelegationLaunch: 'delegation:launch',
  DelegationCancelLaunch: 'delegation:cancelLaunch',
  SessionGetScratchDir: 'session:getScratchDir',
  // La RAIZ de los borradores, sin crear nada (a diferencia de la de arriba, que acuña una carpeta).
  SessionGetScratchRoot: 'session:getScratchRoot',
  SessionGetScratchRoots: 'session:getScratchRoots',
  SystemHomeDir: 'system:homeDir',
  FsExistsDirs: 'fs:existsDirs',
  // ¿Esta instalado el CLI de Antigravity (E3)? Solo main puede mirar el disco/PATH.
  AgyInstalled: 'engine:agyInstalled',
  // Sondeo de un proveedor (D2): a donde apunta y que modelos ofrece DE VERDAD. Solo main puede mirar
  // el disco/PATH y salir a la red.
  ProviderProbe: 'engine:providerProbe',
  RuntimeProbe: 'runtime:probe',
  McpLoginOpen: 'runtime:mcpLoginOpen',
  // Clave de un proveedor del usuario: guardarla o borrarla en la boveda de main. No hay canal para
  // LEERLA: el renderer solo sabe si existe (`CustomProvider.hasApiKey`).
  ProviderApiKeySet: 'secrets:providerApiKeySet',
  ProviderApiKeyDelete: 'secrets:providerApiKeyDelete',
  FileReveal: 'file:reveal',
  FileSaveAs: 'file:saveAs',
  OpenPath: 'openWith:path',
  // Abre fuera de Mage un fichero que el panel «Ficheros» ya puede leer; un programa (.bat, .sh…) se muestra, no se ejecuta.
  OpenFileOutside: 'openWith:fileOutside',
  OpenExternal: 'openWith:external',
  // Ventana sin marco nativa (Ronda 3, item 9): recolorear los botones de sistema en caliente.
  TitleBarOverlay: 'window:titleBarOverlay',
  AccountsList: 'accounts:list',
  // Renueva el token caducado de una cuenta de Claude con su propio CLI (un `initialize` sin turno, P-038).
  AccountsRefreshLogin: 'accounts:refresh-login',
  // Vuelve a leer del disco el estado de login de una cuenta de Claude por suscripción, sin renovar nada.
  AccountsReloadLogin: 'accounts:reload-login',
  AccountsCodexConfirm: 'accounts:codex-confirm',
  AccountsCreate: 'accounts:create',
  // Login por el CLI (Fase 9.2): tres pasos, porque el usuario tiene que pegar el *code* en medio.
  AccountsLoginStart: 'accounts:login:start',
  AccountsLoginSubmitCode: 'accounts:login:submit-code',
  AccountsLoginCancel: 'accounts:login:cancel',
  AccountsAdoptLogin: 'accounts:adopt-login',
  AccountsDelete: 'accounts:delete',
  // Alta de una cuenta de la matriz (grupo E): Claude por API, Codex y agy por clave.
  AccountsCreateFor: 'accounts:create-for',
  // Login oficial de ChatGPT de una cuenta de Codex por su CLI.
  CodexLoginStart: 'accounts:codex-login:start',
  CodexLoginCancel: 'accounts:codex-login:cancel',
  AgyLoginStart: 'accounts:agy-login:start',
  AgyLoginSubmit: 'accounts:agy-login:submit',
  AgyLoginCancel: 'accounts:agy-login:cancel',
  CodexAppsRead: 'accounts:codex-apps:read',
  CodexInstalled: 'engine:codexInstalled',
  // Uso de la suscripcion de agy («/usage», gratis).
  AgyUsageRead: 'usage:agy',
  // Modos de permiso que expone cada CLI (respuesta 18).
  PermissionModesList: 'engine:permissionModes',
  DialogPickDirectory: 'dialog:pickDirectory',
  UsageGet: 'usage:get',
  // «Cuentas y consumo» (P-038 V11): consumo por días y cuentas, leído de las transcripciones.
  UsageHistoryGet: 'usage:history',
  StatusGet: 'status:get',
  // Version de la app (la del package.json empaquetado). Constante durante toda la vida del proceso.
  AppVersionGet: 'app:version',
  // Idioma de la interfaz ya resuelto por main (F3.1).
  UiLanguageGet: 'i18n:language',
  // Datos de la pantalla «Acerca de»: versiones del runtime y los avisos de terceros (B.2/B.3 de la
  // revision legal). Bajo demanda: el texto son ~124 kB que no pinta nadie hasta abrir la seccion.
  AboutGet: 'app:about',
  StartupWarningsGet: 'app:startup-warnings',
  // Bloqueo de conversación entre instancias (#55, F2.8): tenerla (si la otra está muerta, se toma sola) y soltarla.
  ConversationLockAcquire: 'conversation-lock:acquire',
  ConversationLockRelease: 'conversation-lock:release',
  // Opacidad de fondo: main activa/desactiva el material translucido de la ventana (Windows 11).
  WindowOpacitySet: 'window:opacity',
  TranscriptOpen: 'transcript:open',
  TranscriptCancel: 'transcript:cancel',
  MemoryRead: 'memory:read',
  // Ficheros que el agente CREA en la carpeta de la conversacion (2.10, panel "Ficheros"). Lectura y
  // escritura, las dos con la ruta validada contra ese cwd en main: es la unica via por la que el
  // renderer puede escribir un fichero del proyecto.
  ProjectFileRead: 'projectFile:read',
  ProjectFileWrite: 'projectFile:write',
  ProjectFileApproveOutside: 'projectFile:approveOutside',
  // URL de un medio (imagen o PDF) del panel «Ficheros»: la emite main, para el esquema `mage-file:`.
  ProjectFileMediaUrl: 'projectFile:mediaUrl',
  ProjectFileSheet: 'projectFile:sheet',
  // Historial de conversaciones en disco de una cuenta (M2.6, sidebar = historial).
  ConversationsList: 'conversations:list',
  // Menciones @ de ficheros de la carpeta (Q05): buscar, resolver al enviar y vista previa; todo en main.
  MentionsSearch: 'mentions:search',
  MentionsResolve: 'mentions:resolve',
  MentionsPreview: 'mentions:preview',
  // Dictado por voz: empezar (invoke), trozos de audio (send, sin respuesta) y parar (invoke). La vuelta es VOICE_EVENT_CHANNEL.
  VoiceStart: 'voice:start',
  VoiceChunk: 'voice:chunk',
  VoiceStop: 'voice:stop',
  // Administracion de conversaciones (#2 de AJUSTES): borrar y mover entre secciones/cuentas.
  ConversationsDelete: 'conversations:delete',
  ConversationsMove: 'conversations:move',
  ConversationsMigrate: 'conversations:migrate',
  // Conversaciones de Codex en formato legacy (K06, U13): si lo son y actualizarlas (con copia previa).
  ConversationsCodexLegacyStatus: 'conversations:codexLegacyStatus',
  ConversationsCodexLegacyUpdate: 'conversations:codexLegacyUpdate',
  StateLoad: 'state:load',
  StateSave: 'state:save',
  SettingsLoad: 'settings:load',
  SettingsSave: 'settings:save',
  // Confianza por carpeta: solo CONSULTA. Conceder se hace guardando `trustedFolders` por SettingsSave.
  TrustIsFolderTrusted: 'trust:isFolderTrusted',
  // Git de la carpeta de una conversacion: estado, ramas y remotos, ultimos commits y las acciones de escritura.
  GitStatus: 'git:status',
  GitRefs: 'git:refs',
  GitLog: 'git:log',
  GitAction: 'git:action',
  // El diff de un fichero contra HEAD, para marcar sus líneas cambiadas en Ficheros.
  GitFileDiff: 'git:fileDiff',
  // PR y CI de la rama con el GitHub CLI (grupo D de la 0.1.2). Lectura, vigilancia y tres acciones que
  // escriben en GitHub (relanzar, cancelar y el auto-merge nativo), siempre con confirmacion en la UI.
  GhBranchPr: 'gh:branchPr',
  GhWatch: 'gh:watch',
  GhUnwatch: 'gh:unwatch',
  GhRuns: 'gh:runs',
  GhRunAction: 'gh:runAction',
  GhAutoMerge: 'gh:autoMerge',
  // Panel de PR por clave (F5.5): listado, detalle, diff, escrituras atadas al head esperado y catalogo.
  PrList: 'pr:list',
  PrDetail: 'pr:detail',
  PrDiff: 'pr:diff',
  PrWrite: 'pr:write',
  PrCatalogList: 'pr:catalogList',
  PrCatalogLink: 'pr:catalogLink',
  PrCatalogUnlink: 'pr:catalogUnlink',
  PrMigrate: 'pr:migrate',
  PrRepoOf: 'pr:repoOf',
  // Worktrees de Mage (grupo D, bloque 3): crear al empezar, recrear al reabrir, archivar y traer la base.
  WorktreeCreate: 'worktree:create',
  WorktreeRestore: 'worktree:restore',
  WorktreeRemove: 'worktree:remove',
  WorktreeMergeBase: 'worktree:mergeBase',
  NotifyShow: 'notify:show',
  // Widget flotante (M3): activar/desactivar la ventana y activar una pestana desde el widget.
  WidgetSetEnabled: 'widget:setEnabled',
  WidgetUpdate: 'widget:update',
  WidgetActivateTab: 'widget:activateTab',
  // Widget acompañante (F9): contestar una petición, detener, ir a la conversación y preferencias propias.
  WidgetAnswer: 'widget:answer',
  WidgetInterrupt: 'widget:interrupt',
  WidgetOpenSession: 'widget:openSession',
  WidgetGetPrefs: 'widget:getPrefs',
  WidgetSetPrefs: 'widget:setPrefs',
  // Mercado de temas Open VSX (M3): buscar y traer un tema de color de VS Code.
  ThemeMarketSearch: 'themeMarket:search',
  ThemeMarketFetch: 'themeMarket:fetch',
  // Config compartida entre cuentas (D1 Fase 2): editor de mcp-common.json/settings-common.json.
  SharedConfigLoad: 'sharedConfig:load',
  SharedConfigSave: 'sharedConfig:save',
  // MCP y conectores (P-028 puntos 5 y 34): inventario de todas las fuentes, edicion de los comunes
  // (sin valores de env/headers hacia el renderer salvo «mostrar»), importacion con vista previa y
  // estado sin mensaje (`mcp_status`).
  McpInventoryLoad: 'mcp:inventory',
  McpCommonMutate: 'mcp:commonMutate',
  McpImportPreview: 'mcp:importPreview',
  McpImportApply: 'mcp:importApply',
  McpStatusProbe: 'mcp:statusProbe',
  McpAuthenticate: 'mcp:authenticate',
  McpStatusCacheLoad: 'mcp:statusCache',
  // Extensiones .mcpb de Mage. La ruta del paquete la elige el dialogo nativo EN MAIN: el renderer solo
  // devuelve el token de la vista previa.
  McpExtensionsList: 'mcp:extensions',
  McpExtensionPick: 'mcp:extensionPick',
  McpExtensionInstall: 'mcp:extensionInstall',
  McpExtensionImportDesktop: 'mcp:extensionImportDesktop',
  McpExtensionSetEnabled: 'mcp:extensionSetEnabled',
  McpExtensionSetOnlyIn: 'mcp:extensionSetOnlyIn',
  McpExtensionSaveConfig: 'mcp:extensionSaveConfig',
  McpExtensionRemove: 'mcp:extensionRemove',
  McpPickFile: 'mcp:pickFile',
  // «Sincronizar con agy».
  McpAgySyncState: 'mcp:agyState',
  McpAgySyncPreview: 'mcp:agyPreview',
  McpAgySyncApply: 'mcp:agyApply',
  McpAgySyncSetAuto: 'mcp:agySetAuto',
  // Layout de paneles acoplables (F6 Fase 2): userData/panels-layout.json, global (no por
  // cuenta/conversacion, §5.3 del plan).
  PanelsLoad: 'panels:load',
  PanelsSave: 'panels:save',
  // Cache del catalogo de comandos "/" por cuenta (2.2): se lee al abrir una pestaña, cuando todavia
  // no hay sesion viva de la que sacarlo. La ESCRIBE main al recibir el catalogo de una sesion.
  CommandCatalogLoad: 'commandCatalog:load',
  // Catalogo de MODELOS cacheado de una cuenta (P-026 2.4). Lo escribe main con el sondeo de arranque y
  // con el `initialize` de cada sesion.
  ModelCatalogLoad: 'modelCatalog:load',
  // Indice propio de Mage por conversacion (2.1) y registro de artifacts (2.4, lo estrena la Fase G).
  ConversationPrefsLoad: 'conversationIndex:loadPrefs',
  ConversationPrefsSave: 'conversationIndex:savePrefs',
  ConversationTransferHostOwner: 'conversationIndex:transferHostOwner',
  ArtifactRecordSave: 'conversationIndex:recordArtifact',
  // Artifacts (2.4): abrir uno en una ventana con la sesion de SU cuenta, y saber cual fue esa cuenta.
  ArtifactOpen: 'artifact:open',
  // Vistas nuevas (2.9.b): el CLAUDE.md que aplica a la conversacion, y los hooks/reglas EFECTIVOS.
  InstructionsRead: 'instructions:read',
  // Pensamientos que guarda Mage porque el CLI los persiste vacios (medido).
  ThinkingRead: 'thinking:read',
  EffectiveSettingsRead: 'effectiveSettings:read',
  ArtifactPublisherLookup: 'artifact:publisher',
  // Todos los artifacts de las cuentas de Claude por suscripcion (creados y compartidos), desde main.
  ArtifactsList: 'artifacts:list',
  ArtifactsMore: 'artifacts:more',
  ArtifactsOpen: 'artifacts:open',
  ArtifactsWebLogin: 'artifacts:webLogin',
  ArtifactsWebLogout: 'artifacts:webLogout',
  ArtifactsVisibility: 'artifacts:visibility',
  ArtifactsThumbnail: 'artifacts:thumbnail',
  // Varias ventanas del workbench sobre la MISMA instancia (peticion del usuario: la app en dos
  // pantallas). No es una duplicacion: ajustes/temas/permisos/carpetas de confianza son los mismos
  // objetos de main para todas; lo que cambia por ventana es el workspace (pestañas, paneles, cuenta
  // activa y conversaciones abiertas).
  WindowsOpen: 'windows:open',
  WindowClose: 'window:close',
  WindowsList: 'windows:list',
  // Mover una pestaña a otra ventana. El ARRASTRE es del renderer (DOM); esto es solo el transporte.
  WindowsMoveTab: 'windows:moveTab',
  // P-028, 36: abrir una ventana NUEVA con una pestaña esperandola (transporte "pull": el renderer
  // nuevo la recoge con WindowsTakePendingTabs cuando ya ha cargado sus cuentas).
  WindowsOpenWithTab: 'windows:openWithTab',
  WindowsTakePendingTabs: 'windows:takePendingTabs',
  // Se solto una pestaña (o una fila del historial) fuera de su ventana: main mira el cursor.
  WindowsDropTab: 'windows:dropTab',
  // Grupo B: la respuesta del dialogo propio de cierre (lo pide main por CLOSE_PROMPT_CHANNEL).
  CloseAnswer: 'close:answer',
  // Emparejamiento del host local: las peticiones pendientes (para una ventana que carga tarde) y la respuesta.
  HostPairPending: 'host:pairPending',
  HostPairAnswer: 'host:pairAnswer',
  // Clientes emparejados (Configuración › Hooks y permisos): listar y revocar.
  HostClientsList: 'host:clientsList',
  HostClientsRevoke: 'host:clientsRevoke',
  // Estado de la actualizacion (para una ventana que carga tarde) e instalarla ya descargada.
  UpdateGetState: 'update:getState',
  UpdateInstall: 'update:install',
  UpdateCheck: 'update:check',
  // Keep-alive de la cache de Claude (F4.6): cuantos se hicieron y cuanto costaron.
  KeepAliveStats: 'keepAlive:stats',
  // Biblioteca de capacidades (F6).
  LibraryView: 'library:view',
  LibraryPreview: 'library:preview',
  LibraryApply: 'library:apply',
  // Capacidades: skills, plugins y políticas de una cuenta de Claude, solo lectura.
  CapabilitiesOverview: 'capabilities:overview',
  CapabilitiesPluginCatalog: 'capabilities:pluginCatalog',
  CapabilitiesPluginAction: 'capabilities:pluginAction',
  CapabilitiesSkillFile: 'capabilities:skillFile',
  CapabilitiesUninstallSkill: 'capabilities:uninstallSkill',
  // Modo de tareas (F8).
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
  // Registro del servidor MCP de Mage en las cuentas de Claude y Codex (H4).
  McpRegistrationStatus: 'mcp:registrationStatus',
  McpRegister: 'mcp:register',
  McpUnregister: 'mcp:unregister',
  // Navegador de Mage (F11b.3).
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

// Niveles de esfuerzo del CLI (`--effort <level>`), confirmados en `claude --help` (M2.4). Optimizan
// el gasto de tokens/pensamiento por sesion. Vacio/undefined -> no se pasa el flag (default del CLI).
// Modos de permiso que expone cada CLI, leidos de el (respuesta 18). null = no contesto: la UI cae a la
// lista fija (`PERMISSION_MODES` en Claude). En Codex son perfiles de `permissionProfile/list`.
export interface PermissionModesByProviderView {
  readonly claude: readonly string[] | null;
  readonly codex: readonly string[] | null;
}

export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type EffortLevel = (typeof EFFORT_LEVELS)[number];

// Modos de permiso del CLI que Mage ofrece en el ciclo shift+tab (M2.6, ampliado en P-026 2.3 / D8),
// en el ORDEN del ciclo. MEDIDO contra el CLI 2.1.283 (`spike/init-spike.mjs`): `auto` entra con
// `set_permission_mode` en las cuentas del usuario, y `bypassPermissions` solo si la sesion se lanzo
// con `--allow-dangerously-skip-permissions` (lo pone `claudeAdapter`; el flag solo HABILITA, la sesion
// arranca en `default`). `dontAsk` NO se ofrece: con una UI delante solo deniega en silencio.
// `default` = pide permiso; `acceptEdits` = acepta ediciones en el cwd; `plan` = no ejecuta escrituras;
// `auto` = el CLI decide que pedir; `bypassPermissions` = ejecuta todo sin preguntar.
export const PERMISSION_MODES = ['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions'] as const;
export type PermissionMode = (typeof PERMISSION_MODES)[number];

// El CLI puede reportar un modo que Mage no ofrece (`dontAsk`): la pestaña lo ENSEÑA, pero en las
// fronteras (arranque de sesion, estado persistido) solo viajan los conocidos.
export function isPermissionMode(value: string | undefined): value is PermissionMode {
  return PERMISSION_MODES.some((mode) => mode === value);
}

// Parametros de arranque de una sesion (en el MVP: cuenta por CLAUDE_CONFIG_DIR + modelo + cwd).
// `resumeSessionId` opcional (M2.5): reanuda una conversacion pasada con `claude --resume <id>` en
// vez de arrancar una fresca. Solo Claude lo soporta; otros proveedores lo ignoran (sesion nueva).
// `effort` opcional (M2.4): nivel de esfuerzo (--effort); si viene, debe ser un EffortLevel valido.
// `maxBudgetUsdCents` opcional (M2.4): tope de gasto (--max-budget-usd) en CENTAVOS ENTEROS (nunca
// float, estandar del proyecto); si viene, entero > 0. undefined -> sin tope.
export interface CreateSessionParams {
  readonly accountDir: string;
  readonly model: string;
  // Id de proveedor: 'claude' (motor nativo), uno de serie de BUILT_IN_PROVIDERS o uno del usuario
  // (E2, prefijo 'custom:'). String a proposito: el catalogo es DATO, no una union cerrada.
  readonly provider: string;
  readonly cwd: string;
  readonly resumeSessionId?: string;
  readonly effort?: string;
  // Ultracode (solo Claude): ajuste de arranque de la sesion; ausente/false -> apagado.
  readonly ultracode?: boolean;
  // «Continuar al restablecerse» (solo Claude por suscripción): se enciende en la sesión recién creada. Main lo ignora
  // (y lo deja en el log) en cualquier otra cuenta.
  readonly resumeOnReset?: boolean;
  readonly maxBudgetUsdCents?: number;
  // M2.6: modo de permiso inicial (--permission-mode). Ausente -> 'default'. Solo Claude.
  readonly permissionMode?: PermissionMode;
  readonly projectId?: string;
  // Lo rellena main desde el proyecto persistido; el renderer solo envía projectId.
  readonly projectInstructions?: string;
  // Historial de otra conversación (de otro proveedor) con el que arranca esta; main lo suma a las instrucciones.
  readonly contextImport?: string;
  // Divergir (solo Claude): la conversacion nueva sale de `sessionId` cortada en el mensaje `atUuid`. Lo rellena el
  // renderer con lo que devuelve main al Divergir; excluyente con `resumeSessionId`.
  readonly forkFrom?: { readonly sessionId: string; readonly atUuid: string };
  // F8: id de la tarea cuya PRIMERA sesión es esta (lo manda `startTask`); main enlaza por él. Ausente = no es una tarea, o se reanuda (entonces enlaza `resumeSessionId`).
  readonly taskId?: string;
  // Nombre con el que arranca la conversación (solo Claude: `-n`, escribe su `custom-title`). Una línea; main lo valida.
  readonly title?: string;
}

export interface LaunchDelegatedParams {
  readonly conversationId: string;
  readonly model?: string;
  readonly effort?: string;
}

// Resultado de crear una sesion: el id y el config dir EFECTIVO con el que se lanzo (la cuenta o su
// perfil privado). El renderer guarda el configDir en la pestana para localizar sus transcripciones.
export interface CreateSessionResult {
  readonly workspaceWarning?: LocalizedText;
  readonly sessionId: string;
  readonly configDir: string;
}

export interface SendMessageParams {
  readonly sessionId: string;
  readonly text: string;
  // Imagenes adjuntas (2.12.1). `data` es base64 SIN el prefijo `data:`. AUSENTE o [] = mensaje de solo
  // texto, y entonces el adapter manda EXACTAMENTE el payload de siempre (`content` como string).
  readonly attachments?: readonly ImageAttachment[];
  // Documentos por ruta. Solo los manda el renderer: el esquema del host no los admite y main los consume en el IPC
  // (los convierte en `attachments` y texto antes de llegar al coordinador).
  readonly documents?: readonly DocumentRef[];
  // F2.2: id del envío, generado por quien envía. Reenviar el mismo devuelve el mismo recibo sin enviar dos
  // veces; si el mensaje espera en la cola, es su id. Ausente = main genera uno.
  readonly commandId?: string;
  // F4.1: «Enviar ahora» (`steer`) o a la cola. Ausente = cola. Solo lo manda el renderer (el host no).
  readonly mode?: SendMode;
}

// Quitar un mensaje de la cola de main (F2.2) para editarlo o descartarlo.
export interface QueuedMessageParams {
  readonly sessionId: string;
  readonly messageId: string;
}

// Editar el texto de un mensaje de la cola sin moverlo (F4.2, U5).
export interface UpdateQueuedMessageParams {
  readonly sessionId: string;
  readonly messageId: string;
  readonly text: string;
}

// Burbuja de usuario que el renderer quiere rebobinar, reintentar o divergir (D-K2 de DISENO-K).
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
  readonly canSaveCopy: boolean;                           // Codex, no en 'diverge' (U3)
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
  | { readonly kind: 'codex'; readonly threadId: string };

// Imagen adjunta a un mensaje del usuario. Vive en el contrato IPC porque cruza main<->renderer; la
// validacion (tipos permitidos y topes de tamaño) es del modulo puro `attachments.ts`, y se aplica en
// los DOS lados: el renderer para dar un error bonito, main porque es la frontera de verdad.
export interface ImageAttachment {
  readonly mediaType: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | 'application/pdf';
  readonly data: string;
}

// Documento que el renderer manda POR RUTA (no por contenido): main lo lee del disco al enviar, decide su clase por los
// bytes y lo convierte en adjunto (PDF) o en texto (Office y texto). `name` es el que ve el modelo y la burbuja.
export interface DocumentRef {
  readonly path: string;
  readonly name: string;
}

// Cambio de modelo en caliente (M2.4, solo Claude): aplica al siguiente turno de la sesion.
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

// Cambio de modo de permiso en caliente (M2.6, solo Claude): control_request set_permission_mode.
export interface SetPermissionModeParams {
  readonly sessionId: string;
  readonly mode: string; // el CLI decide si lo acepta (Claude: control_error si no; Codex: perfil del siguiente turno)
}

// Parar un subagente (0.1.1 R2, punto 29): `taskId` es el `agentId` del bloque del subagente.
export interface StopTaskParams {
  readonly sessionId: string;
  readonly taskId: string;
}

export interface AnswerPermissionParams {
  readonly sessionId: string;
  readonly requestId: string;
  readonly decision: PermissionDecision;
}

// Origen y destino de la adopcion de login (9.2). Los dos tienen que ser cuentas gestionadas.
export interface AdoptLoginParams {
  readonly sourceConfigDir: string;
  readonly targetConfigDir: string;
}

// Parametros del arranque del login (Fase 9.2). El login lo hace el CLI del proveedor: Mage lo
// spawnea, abre su URL en ventana privada y relaya el *code*. `email` solo prerrellena el formulario
// de Anthropic (`login_hint`), y es opcional.
export interface LoginStartParams {
  readonly configDir: string;
  readonly email: string | null;
}

// Identifica la transcripcion a abrir por los mismos datos con los que se arranco la sesion
// (nunca una ruta de fichero cruda desde el renderer): main resuelve el path real y lo valida.
// `agentId` opcional (M2.2.3b, drill-down): si viene, se abre el transcript del SUBAGENTE
// (`<sessionId>/subagents/agent-<agentId>.jsonl`) en vez del principal (`<sessionId>.jsonl`).
export interface OpenTranscriptParams {
  readonly accountDir: string;
  readonly cwd: string;
  readonly sessionId: string;
  readonly agentId?: string;
  // CLI de la conversación. Ausente = Claude. Con 'codex', `accountDir` es su CODEX_HOME y se lee su rollout.
  readonly provider?: AccountProviderId;
  // I5: reanuda desde esta posicion en vez de leer desde el principio (lectura incremental/tail).
  // Ausente o `TRANSCRIPT_TAIL_START` = comportamiento de siempre (todo el fichero).
  readonly resumeFrom?: TranscriptTailPosition;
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

// La memoria es por PROYECTO (cwd), no por sesión: se identifica por la cuenta activa + cwd (main
// resuelve <accountDir>/projects/<cwd-encoded>/memory/ y lo valida). Nunca una ruta cruda por IPC.
export interface ReadMemoryParams {
  readonly accountDir: string;
  readonly cwd: string;
}

// Guardado PARCIAL de las preferencias de una conversacion (2.1): lo que no venga se conserva; un
// campo con cadena vacia lo BORRA (paridad con `setActiveEffort`, que trata '' como "sin esfuerzo").
export interface SaveConversationPrefsParams {
  readonly sessionId: string;
  readonly prefs: ConversationPrefs;
}

// Cambio de dueña de una conversación del host (subsesión del MCP o terminal) pedido por el usuario al migrarla.
export interface TransferHostOwnerParams {
  readonly sessionId: string;
  readonly destAccountId: string;
}

// Registro de un artifact publicado (2.4). `record.accountDir` es el config dir EFECTIVO de la sesion
// que lo publico.
export interface RecordArtifactParams {
  readonly url: string;
  readonly record: ArtifactRecord;
}

export interface OpenArtifactParams {
  readonly url: string;
  // Cuenta con la que abrirlo. Omitido -> main mira el indice; si tampoco esta, LANZA y el renderer
  // ofrece el selector "abrir con...".
  readonly accountDir?: string;
}

// Notificacion del SO (M2.3). main solo la muestra si la ventana NO tiene el foco (evita ruido).
export interface NotifyParams {
  readonly title: string;
  readonly body: string;
  // A donde lleva el clic (P-028 40). Ausente = solo enfoca la ventana.
  readonly target?: NotificationTarget;
}

// Conversacion que disparo la notificacion. `tabId` solo vale en la ventana que la pidio; `sessionId`
// la encuentra en cualquier otra (o en el historial, si la pestaña se cerro).
export interface NotificationTarget {
  readonly tabId?: string;
  readonly sessionId: string;
  // «Subagente terminado»: ademas de la pestaña, abre el panel de Actividad (decision b de 40).
  readonly opensActivity?: boolean;
}

// Config compartida entre cuentas (D1 Fase 2): los dos ficheros propios de Mage (fuera de cualquier
// CLAUDE_CONFIG_DIR) que se inyectan por flag al lanzar (--mcp-config/--settings, ver D1 Fase 1).
// De mcp-common.json NO viaja el texto (P-028: lleva los `env` de los servidores): solo sus avisos y
// nombres. Lo edita la seccion «MCP y conectores» por los canales `Mcp*`. De settings-common.json si
// viaja el texto crudo (hooks y reglas de permisos) para su editor.
export interface SharedConfigSnapshot {
  readonly settingsCommonText: string;
  readonly mcpCommonWarnings: readonly LocalizedText[];
  readonly settingsCommonWarnings: readonly string[];
  readonly mcpCommonServerNames: readonly string[];
  // Colisiones de la importacion inicial de mcp-common.json (P-026 2.5), solo en la ejecucion que la
  // hizo. Vacio en las demas.
  readonly mcpCommonImportNotes: readonly LocalizedText[];
  // Bytes EXACTOS observados en disco cuando se leyo (null = el fichero no existia). Es la base del
  // compare-and-swap al guardar, y NO es lo mismo que `*Text`: ese sustituye el fichero ausente por un
  // JSON valido de arranque para que el editor no muestre un aviso antes de que el usuario toque nada.
  readonly settingsCommonBaseline: string | null;
}

// Solo settings-common.json se guarda como texto; mcp-common.json va por `mutateMcpCommon`.
export type SharedConfigFile = 'settings-common';

export interface SaveSharedConfigParams {
  readonly file: SharedConfigFile;
  readonly text: string;
  // Lo que el editor leyo al cargar (el `*Baseline` del snapshot). Si el fichero en disco ya no
  // contiene esto, el guardado se RECHAZA en vez de pisar la edicion ajena.
  readonly expected: string | null;
}

// `saved`: los avisos son de la validacion TRAS guardar (claves descartadas por forma), que no
// bloquean el guardado. El guardado en si lanza si el texto ni siquiera es JSON valido.
// `stale`: el fichero cambio fuera de Mage desde que el editor lo cargo y NO se ha escrito nada.
export type SaveSharedConfigResult =
  | { readonly status: 'saved'; readonly warnings: readonly string[] }
  | { readonly status: 'stale'; readonly message: LocalizedText };

// Layout de paneles acoplables (F6 Fase 2, PLAN-F6-PANELES.md §5.3/§7): el registro de paneles real
// (con `render` de React) vive SOLO en el renderer (panelRegistry.ts) — no puede cruzar a main (medido
// con tsc -p tsconfig.node.json). Por eso `loadPanelLayout` manda el catalogo (solo
// id/defaultAnchor/defaultZone de cada panel) como parametro: main reconcilia contra ESE catalogo,
// nunca contra uno propio hardcodeado.
export interface LoadPanelLayoutParams {
  readonly registry: readonly PanelPlacement[];
}

// --- Canal main -> renderer (push de eventos via webContents.send) ----------------------------

export const EVENT_CHANNEL = 'session:event';

// Main avisa a la ventana principal de una sesión nueva sin ventana (U17).
export const SESSION_ADOPTABLE_CHANNEL = 'session:adoptable';

// Sesión viva sin ventana (la creó el host: la terminal o el MCP) que la ventana principal puede adoptar como pestaña (U17).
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
  // La M05 lo rellena para el MCP; `sessionId` es el VIVO de la creadora. null también en una del MCP creada con `detached`.
  readonly createdBy: { readonly conversationId: string; readonly sessionId: string } | null;
}

export interface SessionEventPayload {
  readonly sessionId: string;
  readonly event: MageEvent;
  // F2.1 (coordinacion): conversacion de Mage (null mientras el proveedor no dice su id nativo), secuencia
  // monotona por conversacion y hora de emision. Un cliente que ve un hueco en `seq` pide la instantanea.
  readonly conversationId?: ConversationId | null;
  readonly seq?: number;
  readonly at?: number;
}

// Canal DEDICADO para lotes de transcripcion (dominio distinto de EVENT_CHANNEL: transcripciones
// persistidas, no eventos de una sesion en vivo).
export const TRANSCRIPT_BATCH_CHANNEL = 'transcript:batch';

// Canales push del WIDGET FLOTANTE (M3). WIDGET_SNAPSHOT: main -> ventana del widget (estado a
// pintar). WIDGET_FOCUS_TAB: main -> renderer principal (activar la pestana clicada en el widget).
export const WIDGET_SNAPSHOT_CHANNEL = 'widget:snapshot';
export const WIDGET_FOCUS_TAB_CHANNEL = 'widget:focusTab';
// main -> ventana del widget: las sesiones vivas del coordinador con sus peticiones (F9).
export const WIDGET_SESSIONS_CHANNEL = 'widget:sessions';
// main -> widget y todas las ventanas (Ajustes): las preferencias del widget cambiaron (F9).
export const WIDGET_PREFS_CHANNEL = 'widget:prefs';
// main -> renderer: el usuario pulso una notificacion de Mage; payload `NotificationTarget` (P-028 40).
export const NOTIFICATION_CLICKED_CHANNEL = 'notification:clicked';
// main -> renderer principal: la preferencia del widget cambio FUERA del renderer (toggle del tray o
// cierre inesperado de la ventana). El renderer (unico escritor de settings) actualiza y persiste.
export const WIDGET_ENABLED_CHANGED_CHANNEL = 'widget:enabledChanged';

// main -> renderer principal: el usuario pulso una entrada de la JUMP LIST de Windows (Ronda 3, item
// 10). Main resuelve la conversacion en disco antes de mandarla, asi que el renderer recibe el mismo
// `ConversationSummary` que ya consume desde el historial — no tiene que fiarse de un argv.
export const JUMP_LIST_OPEN_CHANNEL = 'jumpList:open';

// main -> ventana principal: hay tareas programadas pendientes; el renderer las pide con takeDueTaskRuns.
export const TASKS_DUE_CHANNEL = 'tasks:due';

// Datos de la pantalla «Acerca de». `notices` es el texto COMPLETO de `THIRD-PARTY-NOTICES.txt` (lo
// que conserva los avisos de copyright que el bundle borra) y `chromiumLicensesPath` es la ruta al
// fichero de avisos de Chromium que instala Electron, o null si no esta donde se le espera.
// Aviso persistente que main pide enseñar al abrirse la interfaz (F2.6: Linux arrancado sin el sandbox de Chromium).
export interface StartupWarning {
  readonly id: string;
  readonly title: LocalizedText;
  readonly body: LocalizedText;
}

export interface AboutInfo {
  readonly versions: {
    readonly app: string;
    readonly electron: string;
    readonly chromium: string;
    readonly node: string;
  };
  readonly notices: LocalizedText;
  readonly chromiumLicensesPath: string | null;
}

// Colores de la "non-client area" (botones de sistema) que el renderer manda a main al cambiar de
// tema. Hex #rrggbb: es el formato de todos los tokens de Mage, incluidos los de un tema importado.
export interface TitleBarOverlayColors {
  readonly color: string; // fondo de la franja de botones
  readonly symbolColor: string; // glifos de minimizar/maximizar/cerrar
}

// Las dos vistas nuevas leen por CONVERSACION: hace falta su carpeta y su config dir efectivo.
export interface ReadInstructionsParams {
  readonly cwd: string;
  readonly accountDir: string;
  // Proveedor de la pestaña. Con codex o agy la vista enseña los CLAUDE.md que Mage le PUENTEA (grupo H).
  readonly provider?: string;
}

// Un fichero del proyecto, tal como lo ve el panel "Ficheros" (2.10).
//   - `content: null` + `tooLarge: false` -> no existe (el agente lo creo y lo borro, o la conversacion
//     se reabrio en otra maquina). No es un error.
//   - `content: null` + `tooLarge: true`  -> existe pero pasa del tope; no se carga en el renderer.
//   - `mtimeMs` es el TESTIGO del compare-and-swap: se devuelve al guardar y se manda de vuelta en la
//     siguiente escritura, que se rechaza si el fichero cambio por fuera entre medias.
export interface ProjectFileContent {
  readonly path: string;
  readonly content: string | null;
  readonly mtimeMs: number | null;
  readonly tooLarge: boolean;
  // Fuera de la carpeta de la conversacion y sin aprobar (P-028, 15): `content` es null y el panel
  // ofrece abrirlo con `approveProjectFileOutside`. Ausente = dentro o ya aprobado.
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
  // Carpeta de la conversacion. El fichero tiene que estar DENTRO; main lo valida y lanza si no.
  readonly cwd: string;
  readonly path: string;
}

export interface ReadProjectSheetParams extends ReadProjectFileParams {
  // Hoja a leer, entero >= 0 en el orden de las pestañas; main lanza con el valor recibido si no lo es.
  readonly sheetIndex: number;
}

export interface WriteProjectFileParams extends ReadProjectFileParams {
  readonly content: string;
  // El mtime que el panel leyo (null = no existia). Si no coincide con el de disco, main RECHAZA la
  // escritura en vez de pisar lo que haya cambiado.
  readonly expectedMtimeMs: number | null;
}

export interface InstructionsFile {
  readonly scope: 'project' | 'user';
  readonly path: string;
  readonly content: string | null; // null = el fichero no existe (no es un error)
  // Solo en pestañas de codex o agy: como se lo pasa Mage (`target`) o, si el CLI tiene su propio
  // fichero en ese ambito (`ownFile`), que no se le pasa.
  readonly bridge?: { readonly target: 'AGENTS.md' | 'GEMINI.md'; readonly ownFile: string | null };
}

// De donde sale una regla o un hook. MEDIDO (2026-08-02): los hooks y `permissions.allow` se CONCATENAN
// entre fuentes, no se pisan -> la vista muestra la union etiquetada, nunca una precedencia inventada.
//
// `projectLocal` es `<cwd>/.claude/settings.local.json`, el fichero NO versionado del proyecto. Se lee
// porque es donde el propio CLI escribe lo que el usuario acepta con su "always allow": sin el, el panel
// de Permisos decia "no hay reglas" mientras el agente no preguntaba por nada (2.3b).
export type SettingsOrigin = 'account' | 'project' | 'projectLocal' | 'mageCommon';

export interface HookEntry {
  readonly event: string;
  readonly matcher: string | null;
  readonly command: string;
  readonly origin: SettingsOrigin;
}

export interface PermissionRule {
  readonly pattern: string;
  // `ask` es el tercer efecto de `permissions` del CLI: fuerza la pregunta aunque otra regla permita.
  // Estaba sin leer, asi que una conversacion con reglas `ask` se veia sin ninguna regla.
  readonly effect: 'allow' | 'deny' | 'ask';
  readonly origin: SettingsOrigin;
}

export interface EffectiveSettings {
  readonly hooks: readonly HookEntry[];
  readonly rules: readonly PermissionRule[];
  // Solo `mageCommon` es editable desde Mage: los otros dos ficheros son del usuario/proyecto y Mage no
  // los reescribe (misma politica que ya declara la seccion MCP y conectores).
  readonly editableOrigin: SettingsOrigin;
}


export interface JumpListOpenPayload {
  readonly accountDir: string;
  // Ausente => abrir el dialogo de conversacion NUEVA en esa cuenta (item de la categoria "Cuentas").
  readonly conversation?: ConversationSummary;
}

// Un mensaje del canal lleva O BIEN un lote (`batch`) O BIEN un `error` terminal (la lectura fallo:
// fichero inexistente, error de FS...). Mutuamente excluyentes; `error` cierra la lectura igual que
// un lote final. Sin `error`, la propagacion del fallo se quedaba solo en el log de main y el
// renderer colgaba en "Cargando…" para siempre.
export interface TranscriptBatchPayload {
  readonly transcriptId: string;
  readonly batch?: TranscriptBatch;
  readonly error?: LocalizedText;
  // Con `error`: la conversación pedida no existe en la cuenta (Codex o agy), no un fallo de lectura (devolución 19).
  readonly missing?: true;
}

// --- Varias ventanas del workbench ------------------------------------------------------------

// main -> TODAS las ventanas MENOS la que lo origino: un ajuste cambio en otra ventana. Es lo que
// impide la discrepancia de configuracion entre ventanas ("si cambio los ajustes en una, en la otra
// tambien tiene que cambiar"). Se excluye al emisor a proposito: ya tiene el valor aplicado, y
// devolverselo pisaria una edicion en curso suya.
export const SETTINGS_CHANGED_CHANNEL = 'settings:changed';

// main -> TODAS las ventanas, la que lo cambio incluida: el idioma resuelto de la interfaz cambio (F3.1). Se repinta
// sin reiniciar.
export const UI_LANGUAGE_CHANGED_CHANNEL = 'i18n:languageChanged';

// main -> SOLO la ventana que empezó un dictado: transcripción parcial, texto final o error (`VoiceEvent`).
export const VOICE_EVENT_CHANNEL = 'voice:event';

// main -> UNA ventana: le llega una pestaña movida desde otra. La ventana de origen la quita de su
// estado; esta la adopta.
export const WINDOW_TAB_RECEIVED_CHANNEL = 'windows:tabReceived';

// main -> TODAS las ventanas: el catalogo de modelos de un config dir cambio (P-026 2.4). Llega del
// sondeo de arranque, que termina cuando la ventana ya esta pintada.
export const MODEL_CATALOG_CHANGED_CHANNEL = 'modelCatalog:changed';
// main -> TODAS las ventanas: se añadió o se quitó una skill desde Mage en un config dir (`CommandCatalogChange`). Releen la
// caché del catálogo «/» de esa cuenta y Ajustes › Skills su lista.
export const COMMAND_CATALOG_CHANGED_CHANNEL = 'commandCatalog:changed';
// Main -> todas las ventanas: lectura nueva de un PR vigilado (`GhPrUpdate`).
export const GH_PR_UPDATE_CHANNEL = 'gh:prUpdate';

// --- Dialogos propios de cierre y de actualizacion (grupo B) ----------------------------------

// main -> UNA ventana (la que se cierra): pinta el dialogo «¿Cerrar Mage?». La decision la sigue
// tomando main; el renderer solo pregunta y contesta por `IpcChannel.CloseAnswer`.
export const CLOSE_PROMPT_CHANNEL = 'close:prompt';

// Lo que contesta el dialogo de cierre. `remember` = «Recordar mi decisión» (con `cancel` no se guarda).
export interface CloseAnswer {
  readonly action: 'hide' | 'quit' | 'cancel';
  readonly remember: boolean;
}

// main -> TODAS las ventanas: cambio el estado de la actualizacion (indicador de la barra de estado).
export const UPDATE_STATE_CHANNEL = 'update:state';
// Bloqueo de conversación (#55, F2.8): main avisa de que esta instancia PERDIÓ una conversación (otra tomó el control
// mientras esta no latía, p. ej. con el equipo suspendido). El renderer la vuelve a preguntar y queda en solo lectura.
export const CONVERSATION_LOCK_LOST_CHANNEL = 'conversation-lock:lost';
// main -> UNA ventana (la enfocada): enseña el dialogo de «lista para instalar» de esa version.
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

// Una ventana abierta, tal como la ve el renderer que pregunta. `isCurrent` es la ventana desde la
// que se hizo la llamada (main lo resuelve por el `event.sender`, nunca se fia de un id del renderer).
// Id de la ventana principal. Es una constante y no un id generado porque es la unica que existe
// desde el arranque y la que conserva el estado persistido de siempre (workspace-state.json). Vive en
// shared porque el renderer tambien necesita saber si es la principal (las notas de version).
export const MAIN_WINDOW_ID = 'main';

export interface MageWindowInfo {
  readonly windowId: string;
  readonly isCurrent: boolean;
}

export interface MoveTabToWindowParams {
  readonly targetWindowId: string;
  // Estado persistido de la pestaña: lo mismo que se guarda en el workspace. No viaja el contenido de
  // la conversacion (vive en la transcripcion del CLI) ni nada de credenciales.
  readonly tab: PersistedTab;
}

// Que hizo main con una pestaña soltada fuera de su ventana (P-028, 36). 'moved' = ya esta en otra
// ventana (nueva o existente) y el ORIGEN tiene que cerrarla; 'none' = no se hizo nada (se solto
// dentro de la propia ventana, o el sistema no deja saber donde esta el cursor: Wayland).
export type DropTabOutcome = 'moved' | 'none';

// --- API tipada que el preload expone en window.mage ------------------------------------------

// Lo que Mage lleva gastado en keep-alive de la cache (suma de todas las conversaciones; coste en micro-USD enteros).
export interface KeepAliveStats {
  readonly count: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly costMicroUsd: number;
}

// Registro del servidor MCP de Mage en una cuenta (H4).
export interface McpRegistrationEntry {
  readonly accountId: string;
  readonly accountName: string;
  readonly provider: 'claude' | 'codex';
  readonly registered: boolean;
}

export interface McpRegistrationResult {
  readonly entries: readonly McpRegistrationEntry[];
  readonly failures: readonly { readonly accountId: string; readonly message: string }[];
}

export interface MageApi {
  // ¿Corre este renderer en el sandbox de Chromium? (`process.sandboxed` del preload; F2.6). Solo lo lee verify:gui.
  readonly sandboxed: boolean;
  readonly isDevelopment: boolean;
  createSession(params: CreateSessionParams): Promise<CreateSessionResult>; // sessionId + configDir efectivo
  // Envía, o deja en la cola de main si hay un turno en marcha (F2.2): el recibo dice cuál de las dos.
  sendMessage(params: SendMessageParams): Promise<SendReceipt>;
  // Contesta UNA vez (F2.3): una segunda respuesta a la misma petición devuelve `rejected` sin llegar al motor.
  answerPermission(params: AnswerPermissionParams): Promise<AnswerReceipt>;
  answerElicitation(params: ElicitationAnswer): Promise<AnswerReceipt>;
  // Para el turno en curso y devuelve los mensajes que esperaban en la cola (un Stop no los envía: vuelven
  // al input). Se vacía ANTES de interrumpir, así que el `result` del turno parado ya no saca ninguno.
  interrupt(sessionId: string): Promise<readonly QueuedMessage[]>;
  // Quita un mensaje de la cola de main y lo devuelve (null si ya no estaba: salió o lo quitó otro).
  removeQueuedMessage(params: QueuedMessageParams): Promise<QueuedMessage | null>;
  // Cambia el texto de un mensaje de la cola sin moverlo y lo devuelve (null si ya no estaba).
  updateQueuedMessage(params: UpdateQueuedMessageParams): Promise<QueuedMessage | null>;
  // Rewind (F4.4/F4.5): lo que se descartaria, la aplicacion (rebobinar o reintentar) y la rama nueva.
  rewindPlan(params: RewindPlanParams): Promise<RewindPlan>;
  rewindApply(params: RewindApplyParams): Promise<RewindApplyResult>;
  // Keep-alive de la cache de Claude (F4.6): totales de lo que se hizo y lo que costo.
  keepAliveStats(): Promise<KeepAliveStats>;
  // Servidor MCP de Mage (H4): estado por cuenta, registrar y quitar en todas.
  mcpRegistrationStatus(): Promise<McpRegistrationResult>;
  registerMageMcp(): Promise<McpRegistrationResult>;
  unregisterMageMcp(): Promise<McpRegistrationResult>;
  divergeConversation(params: DivergeParams): Promise<DivergeResult>;
  // Vacía la cola de main y devuelve sus mensajes.
  takeQueuedMessages(sessionId: string): Promise<readonly QueuedMessage[]>;
  // Cambia el modelo de una sesion viva (M2.4, solo Claude); aplica al siguiente turno.
  setModel(params: SetModelParams): Promise<void>;
  setEffort(params: SetEffortParams): Promise<void>;
  // Renombra una conversación viva de Claude (control `rename_session`); rechaza si no es de Claude o el CLI no lo acepta.
  renameSession(params: RenameSessionParams): Promise<void>;
  // «Continuar al restablecerse» de una sesion viva (solo Claude por suscripcion; main lanza si la cuenta no vale).
  setResumeOnReset(params: SetResumeOnResetParams): Promise<void>;
  // Cambia el modo de permiso de una sesion viva (M2.6, solo Claude): default/acceptEdits/plan.
  setPermissionMode(params: SetPermissionModeParams): Promise<void>;
  // Para UN subagente en segundo plano (0.1.1 R2, punto 29, solo Claude).
  stopTask(params: StopTaskParams): Promise<void>;
  stop(sessionId: string): Promise<void>;
  // Cierra la conversacion de esta ventana (F2.4): main decide si se para o queda en segundo plano.
  closeSession(sessionId: string): Promise<CloseReceipt>;
  // Instantanea de una sesion viva (F2.1). Rechaza si la sesion no existe.
  getSessionSnapshot(sessionId: string): Promise<ConversationSnapshot>;
  getSessionIdleState(sessionId: string): Promise<SessionIdleState>;
  // Carpeta scratch temporal (cross-platform) para el cwd de la sesion de prueba (Fase B).
  getScratchDir(): Promise<string>;
  // Raiz de los directorios de borrador. NO crea nada: `getScratchDir` acuña una carpeta nueva en cada
  // llamada, asi que no vale para averiguar la raiz — devolveria un hermano, no el padre.
  getScratchRoot(): Promise<string>;
  getScratchRoots?(): Promise<readonly string[]>;
  // La carpeta de usuario (`os.homedir()`; con el HOME de prueba de verify:gui, ese). Solo lectura: Carpetas de
  // confianza la marca como riesgo.
  homeDir(): Promise<string>;
  // ¿Existe cada carpeta, en el mismo orden? Para no ofrecer proyectos recientes borrados (P-028, 16).
  existsDirs(paths: readonly string[]): Promise<readonly boolean[]>;
  // ¿Esta instalado el CLI `agy` (E3)? El renderer no puede mirar el PATH ni el disco, y ofrecer un
  // proveedor que no puede funcionar seria mentirle al usuario. ponytail: una sola pregunta para el
  // unico proveedor nativo que Mage no instala; techo: si hubiera mas, pasa a devolver un mapa por id.
  isAgyInstalled(): Promise<boolean>;
  // Sondea un proveedor para la seccion "Proveedores y modelos" (D2). Nunca rechaza por un fallo DEL
  // PROVEEDOR: eso viaja en `error` para que la UI lo pueda decir en vez de inventarse una lista.
  probeProvider(params: ProviderProbeParams): Promise<ProviderProbeResult>;
  probeRuntime(params: RuntimeProbeParams): Promise<RuntimeProbeResult>;
  // Abre en el navegador el login OAuth pendiente de un servidor MCP del runtime propio (D3 de P-033).
  openMcpLogin(loginId: string): Promise<void>;
  // Guarda (cifrada, en main) o borra la api key de un proveedor del usuario. Rechaza si el cifrado del
  // sistema no esta disponible: nunca se guarda en claro.
  setProviderApiKey(params: ProviderApiKeySetParams): Promise<void>;
  deleteProviderApiKey(providerId: string): Promise<void>;
  // Escala de la interfaz (80..150 %) via zoom de Chromium en ESTE frame. Sincrono: no hay IPC.
  setUiScale(percent: number): void;
  // Datos de «Acerca de» (versiones + avisos de terceros). Se pide al abrir la seccion, no al arrancar.
  getAbout(): Promise<AboutInfo>;
  getStartupWarnings(): Promise<readonly StartupWarning[]>;
  // Bloqueo de conversación entre instancias (#55, F2.8). `tabId` identifica a la pestaña que la sujeta.
  acquireConversationLock(params: ConversationLockParams): Promise<ConversationLockStatus>;
  releaseConversationLock(params: ConversationLockParams): Promise<void>;
  // Esta instancia perdió una conversación (otra tomó el control mientras esta no latía).
  onConversationLockLost(listener: (ref: ConversationLockRef) => void): () => void;
  // Revela un archivo en el gestor de archivos del SO.
  revealFile(path: string): Promise<void>;
  // Abre "Guardar como" y copia el archivo; devuelve false si el usuario cancela.
  saveFileAs(path: string): Promise<boolean>;
  // Abre una ruta (p.ej. la carpeta del proyecto) con la app por defecto del SO (M2.3, "Open with").
  openPath(path: string): Promise<void>;
  // Abre una URL en el navegador del usuario. Solo https (main rechaza cualquier otro esquema).
  openExternal(url: string): Promise<void>;
  // Recolorea los botones de sistema de la ventana con los colores del tema activo. No-op donde la
  // plataforma no soporta `titleBarOverlay` (macOS/Linux).
  setTitleBarOverlay(colors: TitleBarOverlayColors): Promise<void>;
  // Suscripcion a eventos; devuelve funcion para desuscribir.
  onSessionEvent(listener: (payload: SessionEventPayload) => void): () => void;
  // Sesiones del host sin ventana que esta ventana puede adoptar (U17).
  listAdoptableSessions(): Promise<readonly AdoptableSession[]>;
  // Adopta una sesión del host: suscribe esta ventana a sus eventos y devuelve la instantánea (U17).
  attachSession(sessionId: string): Promise<ConversationSnapshot>;
  // Tarjeta «Lanzar»: arranca la sesión delegada que espera (`conversationId`, el id de su tarjeta) con el modelo y el
  // esfuerzo elegidos (ausentes = los de la cuenta), o la descarta. Solo la ventana de la creadora.
  launchDelegated(params: LaunchDelegatedParams): Promise<void>;
  cancelDelegatedLaunch(conversationId: string): Promise<void>;
  // Aviso de una sesión del host nueva y adoptable; devuelve función para desuscribir (U17).
  onSessionAdoptable(listener: (session: AdoptableSession) => void): () => void;
  // Cuentas: descubrir en disco, crear una nueva, y lanzar el login interactivo (terminal externa).
  listAccounts(): Promise<readonly AccountInfo[]>;
  // «Refrescar sesión»: el CLI de la cuenta renueva su token de acceso con el de renovación, sin gastar un turno.
  refreshLogin(configDir: string): Promise<void>;
  // «Reintentar»: relee del disco el estado de login de una cuenta de Claude por suscripción (no renueva nada).
  reloadLogin(configDir: string): Promise<AccountLoginState>;
  confirmCodexAccounts(): Promise<readonly AccountInfo[]>;
  createAccount(name: string): Promise<AccountInfo>;
  // Login por el CLI (Fase 9.2). Tres pasos porque el usuario pega el *code* en medio:
  //   startLogin  -> spawnea el CLI, abre su URL en ventana privada y dice COMO se abrio.
  //   submitLoginCode -> relaya el code por stdin y verifica con `auth status --json`.
  //   cancelLogin -> mata el CLI si el usuario cierra el dialogo.
  // Mage nunca ve el token: lo escribe el CLI. El resultado que cruza el IPC es SEGURO.
  startLogin(params: LoginStartParams): Promise<CliLoginStart>;
  submitLoginCode(code: string): Promise<EmbeddedLoginResult>;
  cancelLogin(): Promise<void>;
  // Copia la sesion de otra cuenta sobre la nueva (9.2): cero clics para quien ya usa ~/.claude.
  // Las dos quedan con la MISMA identidad de Anthropic; lo que no comparten es projects/ ni ajustes.
  adoptLogin(params: AdoptLoginParams): Promise<void>;
  // Elimina una cuenta (desenlaza compartidas + borra su dir). Nunca la principal.
  deleteAccount(configDir: string): Promise<void>;
  // Alta de una cuenta de la matriz (grupo E). La clave sube aqui UNA vez y no vuelve nunca.
  createProviderAccount(params: AccountCreateParams): Promise<AccountInfo>;
  // Login de ChatGPT de una cuenta de Codex: resuelve cuando el CLI lo da por hecho (o falla).
  startCodexLogin(configDir: string): Promise<CodexLoginOutcome>;
  cancelCodexLogin(): Promise<void>;
  readCodexApps(configDir: string): Promise<CodexAccountMetadata>;
  isCodexInstalled(): Promise<boolean>;
  // Login de una cuenta de agy por suscripcion (dos pasos: la URL de Google y el codigo que da su web).
  startAgyLogin(configDir: string): Promise<AgyLoginStart>;
  submitAgyLoginCode(code: string): Promise<CodexLoginOutcome>;
  cancelAgyLogin(): Promise<void>;
  // Uso de la suscripcion de una cuenta de agy («/usage»): grupos y ventanas, o el motivo por el que no hay.
  readAgyUsage(configDir: string): Promise<AgyUsageSnapshot>;
  // Modos de permiso leidos de cada CLI; null en el que no contesto (cae a la lista de Mage).
  listPermissionModes(): Promise<PermissionModesByProviderView>;
  // Selector de carpeta de proyecto (cwd de una pestana); null si el usuario cancela.
  pickDirectory(): Promise<string | null>;
  // Confia el usuario en `cwd` para lanzar un agente? Suma lo autorizado en Mage y lo que el usuario ya
  // autorizo en el CLI de esa cuenta, subiendo por los directorios padre en las dos.
  isFolderTrusted(params: { cwd: string; accountDir: string }): Promise<boolean>;
  // Git (P-026 3.5). Sin git, sin repo o sin confianza, el estado lo dice y no se ejecuta nada.
  gitStatus(params: GitParams): Promise<GitSnapshot>;
  gitRefs(params: GitParams): Promise<GitRefs>;
  gitLog(params: GitParams): Promise<readonly GitCommit[]>;
  // Fetch, pull, publicar, nueva rama, cambiar de rama y seguir una remota. Rechaza con un `UserFacingError`.
  gitAction(params: GitActionParams): Promise<void>;
  gitFileDiff(params: GitFileDiffParams): Promise<GitFileDiff>;
  // PR/CI (grupo D). Sin gh, sin sesion, sin repo de GitHub o sin confianza, el estado lo dice.
  ghBranchPr(params: GitParams): Promise<GhSnapshot>;
  ghWatch(params: GhWatchParams): Promise<void>;
  ghUnwatch(key: string): Promise<void>;
  ghRuns(params: GhRunsParams): Promise<GhRunsSnapshot>;
  ghRunAction(params: GhRunActionParams): Promise<void>;
  ghAutoMerge(params: GhAutoMergeParams): Promise<void>;
  // Panel de PR (F5.5). Las escrituras llevan el head que el usuario vio y devuelven `conflict` si cambio.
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
  // Worktrees (grupo D). `worktreeCreate` da null si la carpeta no es la raiz del repo.
  worktreeCreate(params: WorktreeCreateParams): Promise<{ readonly path: string; readonly branch: string } | null>;
  worktreeRestore(params: GitParams): Promise<void>;
  worktreeRemove(params: GitParams): Promise<WorktreeRemoveResult>;
  worktreeMergeBase(params: WorktreeMergeBaseParams): Promise<'merged' | 'conflict'>;
  // Uso de una cuenta (por configDir). Devuelve datos agregados SEGUROS (sin token). Cacheado en main.
  // null = la cuenta aún no tiene datos de uso (Codex: llegan con su primer turno); no es un error.
  getUsage(configDir: string): Promise<UsageInfo | null>;
  // Consumo por días de los últimos 30 días, por cuenta (P-038 V11). Solo agregados.
  getUsageHistory(): Promise<UsageHistory>;
  // Estado del servicio de Claude (global, no por cuenta). Cacheado en main.
  getStatus(): Promise<StatusInfo>;
  // Version de Mage, para pintarla en la barra de estado. No cambia en caliente.
  getAppVersion(): Promise<string>;
  // Idioma de la interfaz resuelto por main (preferencia guardada, inicial o sistema) y el locale de formato.
  getUiLanguage(): Promise<ResolvedUiLanguage>;
  onUiLanguageChanged(listener: (resolved: ResolvedUiLanguage) => void): () => void;
  // Avisa a main del cambio de opacidad para que ajuste el material de la ventana.
  setWindowOpacity(percent: number): Promise<void>;
  // Abre una transcripcion persistida en streaming. El `transcriptId` lo GENERA el renderer y lo
  // fija en su estado ANTES de invocar: asi ningun lote/error (el error se emite de forma sincrona
  // si el fichero no existe) llega antes de que el store conozca el id y se descarte por la carrera.
  // No espera a terminar de leer: los lotes/errores llegan por onTranscriptBatch.
  openTranscript(transcriptId: string, params: OpenTranscriptParams): Promise<void>;
  // Cancela una lectura en curso (p.ej. al cerrar la pestana de logs antes de terminar).
  cancelTranscript(transcriptId: string): Promise<void>;
  // Suscripcion a lotes de transcripcion; devuelve funcion para desuscribir.
  onTranscriptBatch(listener: (payload: TranscriptBatchPayload) => void): () => void;
  // Lee los ficheros .md de la memoria de un proyecto (crudos; el parseo va en el renderer). Array
  // vacio si el proyecto no tiene memoria. Ficheros pequenos (KB) -> lectura sincrona de una vez.
  readMemory(params: ReadMemoryParams): Promise<readonly MemoryFile[]>;
  // Lista las conversaciones EN DISCO de una cuenta (M2.6, sidebar = historial), mas recientes primero. Solo metadatos (sin contenido).
  listConversations(accountDir: string): Promise<readonly ConversationSummary[]>;
  // Menciones @ (Q05): candidatos de la carpeta, resolucion por motor justo al enviar y vista previa.
  searchMentions(params: MentionSearchParams): Promise<MentionSearchResult>;
  resolveMentions(params: MentionResolveParams): Promise<MentionResolution>;
  previewMention(params: MentionPreviewParams): Promise<MentionPreview>;
  // Dictado por voz (cuentas de Claude por suscripción). `voiceStart` lanza si la cuenta no tiene voz o falta el permiso del
  // micrófono; `voiceChunk` no tiene respuesta (un trozo inválido se descarta en main); lo demás llega por `onVoiceEvent`.
  voiceStart(params: VoiceStartParams): Promise<VoiceStartResult>;
  voiceChunk(params: VoiceChunkParams): void;
  voiceStop(params: VoiceStopParams): Promise<void>;
  onVoiceEvent(listener: (event: VoiceEvent) => void): () => void;
  deleteConversation(params: DeleteConversationParams): Promise<void>;
  moveConversation(params: MoveConversationParams): Promise<MoveConversationResult>;
  // Sigue la MISMA conversación en una cuenta de otro proveedor (formato nativo del destino); la de origen se retira.
  migrateConversation(params: MigrateConversationParams): Promise<MigrateConversationResult>;
  // ¿Está el hilo de Codex en formato legacy? Y su actualización (copia previa en la carpeta de copias de Mage).
  codexLegacyStatus(params: CodexThreadParams): Promise<CodexLegacyStatus>;
  updateLegacyCodexConversation(params: CodexThreadParams): Promise<CodexLegacyUpdateResult>;
  // Persistencia del workspace (M2.5): lista de pestanas + activa. null si nunca se guardo o el
  // fichero esta corrupto (arranque limpio). El contenido de las conversaciones NO se guarda aqui.
  loadWorkspace(): Promise<PersistedWorkspace | null>;
  saveWorkspace(state: PersistedWorkspace): Promise<void>;
  // Catalogo "/" cacheado de una cuenta (2.2). Vacio si nunca se midio: entonces el popover ofrece los
  // comandos curados de siempre. La cache la ESCRIBE main cuando una sesion reporta su catalogo.
  loadCommandCatalog(accountDir: string): Promise<readonly SlashCommandInfo[]>;
  // Modelos cacheados de una cuenta (P-026 2.4). Vacio si nunca se midio: el selector usa la reserva.
  loadModelCatalog(accountDir: string): Promise<readonly ProviderModel[]>;
  // Indice propio de Mage por conversacion (2.1): modelo/esfuerzo/modo de permiso que el CLI no
  // persiste. null si esa conversacion no tiene nada guardado.
  loadConversationPrefs(sessionId: string): Promise<ConversationPrefs | null>;
  saveConversationPrefs(params: SaveConversationPrefsParams): Promise<void>;
  // El usuario se lleva una conversación del host a otra cuenta: la destino pasa a ser su dueña en el índice. LANZA si
  // main no conoce esa cuenta. No-op si la conversación no era del host.
  transferHostOwner(params: TransferHostOwnerParams): Promise<void>;
  // Registro de artifacts publicados (2.4): quien lo publico, para poder reabrirlo con ESA cuenta.
  recordArtifact(params: RecordArtifactParams): Promise<void>;
  // Abre el artifact en una ventana con la sesion de su cuenta. LANZA si no se sabe con cual (ni en el
  // parametro ni en el indice): abrirlo "con la que sea" es justo el fallo que 2.4 viene a arreglar.
  openArtifact(params: OpenArtifactParams): Promise<void>;
  // Cuenta que publico un artifact, o null si no consta (publicado fuera de Mage, o antes de 2.4).
  lookupArtifactPublisher(url: string): Promise<string | null>;
  // Creados y compartidos de cada cuenta de Claude por suscripcion; cada lista falla sola.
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
  // Instrucciones que aplican a la conversacion (2.9.b): CLAUDE.md de proyecto y de usuario. `content`
  // null = el fichero no existe (no es un error).
  readInstructions(params: ReadInstructionsParams): Promise<readonly InstructionsFile[]>;
  // Panel "Ficheros" (2.10): lee y guarda un fichero creado por el agente. `writeProjectFile` LANZA si
  // el fichero cambio en disco desde la lectura (compare-and-swap por mtime) o si la ruta cae fuera de
  // la carpeta de la conversacion.
  readProjectFile(params: ReadProjectFileParams): Promise<ProjectFileContent>;
  writeProjectFile(params: WriteProjectFileParams): Promise<ProjectFileContent>;
  // Pregunta con un dialogo nativo si abrir un fichero de fuera de la carpeta de la conversacion (la
  // ruta la resuelve y la ensena main). true = aprobado para leer y editar hasta cerrar Mage.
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
  // Texto de los bloques de pensamiento de una conversacion, EN ORDEN. El CLI persiste sus bloques
  // `thinking` vacios, asi que este es el unico sitio donde existe el cuerpo al reanudar. Vacio para
  // una conversacion anterior a esto o sin pensamiento ninguno.
  readThinking(sessionId: string): Promise<readonly string[]>;
  // Hooks y reglas de permisos EFECTIVOS, de las tres fuentes, cada uno etiquetado con su origen.
  readEffectiveSettings(params: ReadInstructionsParams): Promise<EffectiveSettings>;
  // Configuracion de la app (M2.3): reglas de notificacion, etc. Defaults si nunca se guardo.
  loadSettings(): Promise<AppSettings>;
  saveSettings(settings: AppSettings): Promise<void>;
  // Muestra una notificacion del SO (M2.3); main la ignora si la ventana tiene el foco.
  notify(params: NotifyParams): Promise<void>;

  // --- Widget flotante (M3) -------------------------------------------------------------------
  // Abre/cierra la ventana del widget (segun `enabled`). La preferencia se persiste aparte via
  // saveSettings; esto solo controla la ventana.
  setWidgetEnabled(enabled: boolean): Promise<void>;
  // Empuja el snapshot a la ventana del widget (fire-and-forget). No-op en main si no esta abierta.
  // Lo llama el renderer PRINCIPAL (fuente de verdad del estado).
  pushWidgetSnapshot(snapshot: WidgetSnapshot): void;
  // Activa una pestana desde el widget: main enfoca la ventana principal y le reenvia el tabId.
  activateWidgetTab(tabId: string): void;
  // Suscripcion al snapshot (la usa la ventana del WIDGET). Devuelve funcion para desuscribir.
  onWidgetSnapshot(listener: (snapshot: WidgetSnapshot) => void): () => void;
  // Suscripcion al "activar pestana" (la usa el renderer PRINCIPAL). Devuelve funcion para desuscribir.
  onWidgetFocusTab(listener: (tabId: string) => void): () => void;
  // El usuario pulso una notificacion de Mage de ESTA ventana (P-028 40).
  onNotificationClicked(listener: (target: NotificationTarget) => void): () => void;
  // Jump list de Windows (Ronda 3, item 10). En el resto de plataformas nunca se emite.
  onJumpListOpen(listener: (payload: JumpListOpenPayload) => void): () => void;
  // Suscripcion al cambio de preferencia hecho fuera del renderer (toggle del tray / cierre de la
  // ventana). El renderer principal actualiza su estado y persiste (unico escritor de settings).
  onWidgetEnabledChanged(listener: (enabled: boolean) => void): () => void;
  // Widget acompañante (F9). Contesta una petición pendiente; la respuesta única la garantiza el coordinador de main.
  answerFromWidget(answer: WidgetAnswer): Promise<AnswerReceipt>;
  // Detiene el turno de una sesión desde el widget (main lo rechaza si hay mensajes en cola).
  interruptFromWidget(sessionId: string): Promise<void>;
  // Lleva a la ventana de Mage a la conversación de esa sesión (fire-and-forget).
  openSessionFromWidget(sessionId: string): void;
  // Preferencias propias del widget (vista expandida y No molestar).
  getWidgetPrefs(): Promise<WidgetPrefs>;
  setWidgetPrefs(patch: Partial<WidgetPrefs>): Promise<WidgetPrefs>;
  // Suscripción a las sesiones que main empuja al widget. Devuelve función para desuscribir.
  onWidgetSessions(listener: (payload: WidgetSessionsPayload) => void): () => void;
  // Suscripción a los cambios de preferencias del widget. Devuelve función para desuscribir.
  onWidgetPrefs(listener: (prefs: WidgetPrefs) => void): () => void;

  // --- Mercado de temas Open VSX (M3) ---------------------------------------------------------
  // Busca temas de color de VS Code en Open VSX. Lanza si la red falla.
  // `offset` salta las N primeras coincidencias: es lo que deja EXPLORAR mas alla de la primera
  // pagina en vez de quedarse siempre en los mas descargados.
  searchThemes(query: string, offset?: number): Promise<readonly ThemeSearchItem[]>;
  // Resuelve TODOS los temas de color de una extension (uno por contribucion, en el orden del manifest, con una sola
  // bajada del .vsix) con los colores CRUDOS de VS Code. Lanza NOT_A_COLOR_THEME si no contribuye ninguno.
  fetchThemes(params: FetchThemeParams): Promise<readonly FetchedVscodeTheme[]>;

  // --- Config compartida entre cuentas (D1 Fase 2) --------------------------------------------
  // Snapshot actual de mcp-common.json/settings-common.json (texto crudo + avisos + nombres de
  // servidor comunes). Se relee cada vez que se abre la seccion de Configuracion o el Inspector.
  loadSharedConfig(): Promise<SharedConfigSnapshot>;
  // Guarda el texto de UNO de los dos ficheros. Lanza si no es JSON valido con la forma esperada.
  // Devuelve `stale` (sin escribir nada) si el fichero cambio en disco desde que el editor lo cargo:
  // estos dos ficheros los lee CUALQUIER lanzamiento de CUALQUIER cuenta y el usuario los edita a mano,
  // asi que pisar en silencio una edicion externa es la peor de las opciones.
  saveSharedConfig(params: SaveSharedConfigParams): Promise<SaveSharedConfigResult>;

  // --- MCP y conectores (P-028 puntos 5 y 34) --------------------------------------------------
  // Todas las fuentes que conoce la maquina, con NOMBRES de clave y nunca valores.
  loadMcpInventory(params: McpInventoryParams): Promise<McpInventory>;
  // Añade/edita/quita/desactiva un comun. `expected` es el `commonVersion` que se leyo: si el fichero
  // cambio desde entonces devuelve `stale` sin escribir. Lanza si el borrador no es valido.
  mutateMcpCommon(params: McpCommonMutateParams): Promise<McpWriteResult>;
  previewMcpImport(params: McpInventoryParams): Promise<McpImportPreview>;
  applyMcpImport(params: McpImportApplyParams): Promise<McpWriteResult>;
  // Estado de los MCP de cada cuenta con login, sin turno (un CLI por cuenta, en serie). Devuelve la
  // cache entera ya actualizada (lo sondeado sustituye a lo guardado de esas cuentas).
  probeMcpStatus(): Promise<McpStatusCache>;
  // Ultimo estado guardado de cada cuenta, con su fecha (sin sondear).
  loadMcpStatusCache(): Promise<McpStatusCache>;
  // --- Extensiones .mcpb ---
  listMcpExtensions(): Promise<McpExtensionList>;
  // Abre el dialogo nativo y valida el paquete elegido. null = cancelado. Lanza si no es instalable.
  pickMcpExtension(): Promise<McpExtensionInstallPreview | null>;
  installMcpExtension(token: string): Promise<void>;
  importDesktopMcpExtension(dirName: string): Promise<void>;
  setMcpExtensionEnabled(id: string, enabled: boolean): Promise<void>;
  setMcpExtensionOnlyIn(id: string, onlyIn: McpScope): Promise<void>;
  // Los sensibles suben una vez y nunca vuelven: el formulario solo sabe si hay valor.
  saveMcpExtensionConfig(params: McpExtensionConfigParams): Promise<void>;
  removeMcpExtension(id: string): Promise<void>;
  // Dialogo nativo de fichero para un campo `file` de user_config. null = cancelado.
  pickMcpFile(): Promise<string | null>;
  // --- Sincronizar con agy ---
  loadMcpAgySync(): Promise<McpAgySyncState>;
  // `secretsConfirmed`: servidores con valores de la boveda que se aceptan copiar en claro a agy.
  previewMcpAgySync(secretsConfirmed?: readonly string[]): Promise<McpAgySyncPreview>;
  applyMcpAgySync(expected: string | null, secretsConfirmed: readonly string[]): Promise<McpAgySyncResult>;
  setMcpAgyAutoSync(auto: boolean): Promise<McpAgySyncState>;
  // OAuth de un MCP con el CLI de esa cuenta: abre el navegador y espera el callback (tope 5 min).
  authenticateMcp(params: McpAuthParams): Promise<McpAuthResult>;

  // --- Layout de paneles acoplables (F6 Fase 2) ------------------------------------------------
  // Carga el layout persistido ya reconciliado contra `params.registry` (el catalogo real del
  // renderer, sin `render`). Nunca lanza ni devuelve null: fichero ausente/corrupto -> el layout por
  // defecto construido desde ese mismo registro (§3.3/§5.3).
  loadPanelLayout(params: LoadPanelLayoutParams): Promise<PanelLayoutState>;
  // Guarda el layout de forma atomica. Lanza si `state` no encaja con el esquema (error de
  // programacion, no un fichero de usuario: el estado ya deberia venir reconciliado).
  savePanelLayout(state: PanelLayoutState): Promise<void>;

  // --- Varias ventanas del workbench ----------------------------------------------------------
  // Abre una ventana NUEVA de Mage (misma instancia, mismo main, mismos ajustes) y devuelve su id.
  // Cierra ESTA ventana como lo haría su X: pasa por el mismo `close` de main, que puede preguntar o esconderla.
  // (Con `sandbox: true`, `window.close()` de la página destruye la ventana sin pasar por ese `close`.)
  closeWindow(): Promise<void>;
  openWindow(): Promise<string>;
  // Ventanas abiertas, en el orden en que se abrieron, con `isCurrent` marcando la que pregunta.
  listWindows(): Promise<readonly MageWindowInfo[]>;
  // Entrega una pestaña a otra ventana. LANZA si esa ventana ya no existe (no se pierde en silencio).
  // El renderer de ORIGEN es quien la quita de su workspace tras resolverse la promesa.
  moveTabToWindow(params: MoveTabToWindowParams): Promise<void>;
  // Abre una ventana nueva con esta pestaña (P-028, 36). Devuelve su id.
  openWindowWithTab(tab: PersistedTab): Promise<string>;
  // Pestañas que esperaban a ESTA ventana al abrirse. Una sola vez: una segunda llamada da [].
  takePendingTabs(): Promise<readonly PersistedTab[]>;
  // Una pestaña se solto fuera de su ventana: main decide por el cursor (otra ventana, nueva o nada).
  dropTabOutside(tab: PersistedTab): Promise<DropTabOutcome>;
  // Un ajuste cambio en OTRA ventana: llega ya guardado en disco, listo para aplicar y reflejar.
  // Devuelve funcion para desuscribir.
  onSettingsChanged(listener: (settings: AppSettings) => void): () => void;
  // El catalogo de modelos de una cuenta cambio (sondeo de arranque o sesion). Devuelve desuscribir.
  onModelCatalogChanged(listener: (change: ModelCatalogChange) => void): () => void;
  // Una skill añadida o quitada desde Mage (`COMMAND_CATALOG_CHANGED_CHANNEL`). Devuelve funcion para desuscribir.
  onCommandCatalogChanged(listener: (change: CommandCatalogChange) => void): () => void;
  // Llega una pestaña movida desde otra ventana. Devuelve funcion para desuscribir.
  onTabReceived(listener: (tab: PersistedTab) => void): () => void;

  // --- Dialogos propios de cierre y de actualizacion (grupo B) ---------------------------------
  // main pide el dialogo de cierre a ESTA ventana. Devuelve funcion para desuscribir.
  onClosePrompt(listener: () => void): () => void;
  // Respuesta al dialogo de cierre. Lanza si esta ventana no tenia una pregunta pendiente.
  answerClose(answer: CloseAnswer): Promise<void>;
  // Emparejamiento del host local: lo pendiente ahora, sus cambios (la lista entera) y la respuesta del diálogo.
  getHostPairRequests(): Promise<readonly HostPairRequestView[]>;
  onHostPairRequests(listener: (pending: readonly HostPairRequestView[]) => void): () => void;
  answerHostPair(answer: HostPairAnswer): Promise<void>;
  listHostClients(): Promise<readonly HostClientView[]>;
  // Revoca y corta sus conexiones. false si ya no existía.
  revokeHostClient(clientId: string): Promise<boolean>;
  getUpdateState(): Promise<UpdateState>;
  onUpdateState(listener: (state: UpdateState) => void): () => void;
  // main pide a ESTA ventana el dialogo de «lista para instalar» de la version dada.
  onUpdatePrompt(listener: (version: string) => void): () => void;
  // Reinicia e instala la actualizacion descargada. Lanza si no hay ninguna lista.
  installUpdate(): Promise<void>;
  // «Buscar actualizaciones» (F1.3, #15): el resultado llega por `onUpdateState`.
  checkForUpdates(): Promise<void>;

  // --- Biblioteca de capacidades (F6) ---
  libraryView(): Promise<LibraryView>;
  libraryPreview(target: LibraryTarget): Promise<LibraryPreviewView>;
  libraryApply(params: LibraryApplyParams): Promise<LibraryActionResult>;
  capabilitiesOverview(accountDir: string): Promise<CapabilitiesOverview>;
  capabilitiesPluginCatalog(accountDir: string): Promise<PluginCatalogView>;
  capabilitiesPluginAction(params: PluginActionParams): Promise<void>;
  capabilitiesSkillFile(params: SkillFileParams): Promise<SkillFileView>;
  // Borra la carpeta de una skill propia o de proyecto (nunca la de una organización ni la de un plugin). No se puede deshacer.
  // Una del catálogo editada a mano devuelve `modifiedByUser` sin tocar nada, salvo con `discardChanges`.
  capabilitiesUninstallSkill(params: SkillUninstallParams): Promise<SkillUninstallResult>;
  // --- Navegador de Mage (F11b.3) ---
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

  // --- Modo de tareas (F8) ---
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

// --- Biblioteca de capacidades (F6) ----------------------------------------------------------------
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
