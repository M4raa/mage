import { resolvedPath as canonicalPath } from './os/resolvedPath';
import { localMageRoot, localScratchRoot, scratchWorkspacePaths, workspaceTrusted, ensureWorkingDirectory } from './os/scratchWorkspace';
import { ConversationLocks, HEARTBEAT_MS } from './locks/conversationLocks';
import { runLockHeartbeatTick } from './locks/conversationLockHeartbeat';
import { lockFileName, nodeLockFs, pidAliveCheck, resolveConversationLocksDir } from './locks/conversationLockEnv';
import { registerConversationLockIpc } from './locks/conversationLockIpc';
import { readOnlyLockMessage } from '@shared/conversationLock';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { McpCallers } from './host/mcpCallers';
import { codexHomeHasMageServer } from './mcpServer/registrationStatus';
import { MAGE_MCP_OFF_NOTICE, mageMcpLaunch, mageMcpServer, withMageReadOnlyAllow } from './mcpServer/registration';
import { McpRegistrationService, type McpRegistrationDeps } from './mcpServer/registrationService';
import { DelegationLog } from './mcpServer/delegationLog';
import { delegateChainOf } from './mcpServer/delegation';
import { HostSessionsPort } from './mcpServer/hostSessionsPort';
import type { CreatorFacts } from './mcpServer/launchCard';
import { registerLaunchCardIpc } from './mcpServer/launchCardIpc';
import { PendingLaunches } from './mcpServer/pendingLaunches';
import { SessionSettingsRegistry, settingsOfLaunch } from './mcpServer/sessionSettingsRegistry';
import { MemoryIdempotencyStore } from './mcpServer/idempotencyStore';
import { createMcpConnector as createHostMcpConnector } from './mcpServer/mcpConnector';
import { execFile, spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  appendFileSync,
  chmodSync,
  accessSync,
  constants as fsConstants,
  copyFileSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { glob, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { accountsFetchFor, accountsHomeFrom, decideTestHome } from './os/testHome';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { isUnderCliScratchpad as isUnderCliScratchpadPure } from './files/cliScratchpad';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  app,
  BrowserWindow,
  Tray,
  Menu,
  nativeImage,
  ipcMain,
  session,
  globalShortcut,
  shell,
  dialog,
  Notification,
  nativeTheme,
  safeStorage,
  screen,
  powerSaveBlocker,
  protocol,
  net,
  systemPreferences,
  webContents,
} from 'electron';
import {
  CLOSE_PROMPT_CHANNEL,
  EVENT_CHANNEL,
  SESSION_ADOPTABLE_CHANNEL,
  IpcChannel,
  JUMP_LIST_OPEN_CHANNEL,
  TASKS_DUE_CHANNEL,
  MODEL_CATALOG_CHANGED_CHANNEL,
  COMMAND_CATALOG_CHANGED_CHANNEL,
  GH_PR_UPDATE_CHANNEL,
  NOTIFICATION_CLICKED_CHANNEL,
  SETTINGS_CHANGED_CHANNEL,
  UI_LANGUAGE_CHANGED_CHANNEL,
  VOICE_EVENT_CHANNEL,
  TRANSCRIPT_BATCH_CHANNEL,
  WIDGET_ENABLED_CHANGED_CHANNEL,
  WIDGET_FOCUS_TAB_CHANNEL,
  WIDGET_PREFS_CHANNEL,
  WINDOW_TAB_RECEIVED_CHANNEL,
  UPDATE_PROMPT_CHANNEL,
  UPDATE_STATE_CHANNEL,
  CONVERSATION_LOCK_LOST_CHANNEL,
  isPermissionMode,
} from '@shared/ipc';
import type {
  ModelCatalogChange,
  CommandCatalogChange,
  CreateSessionParams,
  AdoptableSession,
  CreateSessionResult,
  JumpListOpenPayload,
  TitleBarOverlayColors,
  LoadPanelLayoutParams,
  AdoptLoginParams,
  LoginStartParams,
  OpenTranscriptParams,
  CodexThreadParams,
  CodexLegacyStatus,
  CodexLegacyUpdateResult,
  TranscriptBatchPayload,
  ReadInstructionsParams,
  ReadMemoryParams,
  OpenArtifactParams,
  RecordArtifactParams,
  SaveSharedConfigParams,
  SaveSharedConfigResult,
  SharedConfigSnapshot,
  MageWindowInfo,
  MoveTabToWindowParams,
} from '@shared/ipc';
import { buildAboutInfo } from './about/aboutService';
import type { MemoryFile } from '@shared/memory';
import type { MageEvent, SlashCommandInfo } from '@shared/events';
import { localized, localizedFromError, localizedWithParts, renderForLog, UserFacingError, type LocalizedText } from '@shared/i18n/localizedText';
import type { KeepAliveStats, LibraryTarget, McpRegistrationResult, ProviderProbeParams } from '@shared/ipc';
import { loadDocuments } from './attachments/documentLoader';
import { validateAttachments } from './attachments/ipcAttachments';
import type { EffectiveSettings, InstructionsFile, OpenOutsideResult, ProjectFileContent, ProjectFileMedia, ProjectFileSheet, ReadProjectFileParams, ReadProjectSheetParams, WriteProjectFileParams } from '@shared/ipc';
import type { ConversationSummary, DeleteConversationParams, MigrateConversationResult, MoveConversationParams, MoveConversationResult } from '@shared/conversations';
import type { PersistedWorkspace } from '@shared/state';
import type { AppSettings } from '@shared/settings';
import { IMPORTED_CONTEXT_LIMITS } from '@shared/settings';
import type { PanelLayoutState } from '@shared/panelLayout';
import type { MenuItemConstructorOptions } from 'electron';
import { BACKGROUND_TEST_SWITCHES, isBackgroundTestRun, placeOffscreenInactive } from './windows/backgroundTestWindow';
import { DebugChannel } from '@shared/debug';
import type { LogLevel, RendererLogInput } from '@shared/debug';
import { supportsResumeOnReset } from '@shared/resumeOnReset';
import type { AccountAuthKind, AccountCreateParams, AccountInfo, AccountLoginState, AccountProviderId, AgyLoginStart, CliLoginStart, EmbeddedLoginResult } from '@shared/accounts';
import { BASE_ARGS as CLAUDE_BASE_ARGS, ClaudeAdapter } from './engine/claudeAdapter';
import { probeModelCatalog, probeModelCatalogs, type ProbeProcess } from './engine/modelProbe';
import { registerMcpIpc } from './config/mcpIpc';
import { migrateMcpCommonFile } from './config/mcpCommonSecrets';
import { execFileRunner } from './capabilities/commandRunner';
import { nodeCapabilityFs, nodeSkillDiskFs, nodeSkillRemoveFs } from './capabilities/capabilityFs';
import type { CapabilityEngine } from './capabilities/capabilityPackage';
import { bundledContents, loadBundledCatalog } from './capabilities/catalog/libraryCatalog';
import { registerLibraryIpc } from './capabilities/library/libraryIpc';
import { registerCapabilitiesIpc } from './capabilities/overview/capabilitiesIpc';
import { managedSettingsDir, readCapabilitiesOverview, readPluginCatalog } from './capabilities/overview/capabilitiesOverview';
import { readSkillFile, uninstallSkill } from './capabilities/overview/skillFiles';
import { userSkillCommand, userSkillInFolder } from './capabilities/overview/skillsOnDisk';
import { runNativeCommand } from './capabilities/nativeRunner';
import { BROWSER_STATE_CHANNEL, type BrowserEntryState } from '@shared/browser';
import { registerBrowserIpc } from './browser/browserIpc';
import { BROWSER_SWEEP_INTERVAL_MS, BrowserRegistry } from './browser/browserRegistry';
import { createBrowserAgent } from './browser/browserAgent';
import { createParkingWindow, electronBrowserDeps, electronImageDeps } from './browser/electronBrowserDeps';
import { IsolatedBrowser } from './browser/isolatedBrowser';
import { PenSessions } from './browser/penSession';
import { createParkingHost, ViewPlacement } from './browser/viewPlacement';
import { BrowserPopouts, type PopoutWindow } from './browser/browserPopout';
import { libraryStatePath, loadLibraryState, sameAccountDir } from './capabilities/library/libraryState';
import { LibraryService, type LibraryAccount } from './capabilities/library/libraryService';
import { decideTestLibraryClaudeDir, decideTestLibraryCodexDir, testLibraryAccounts } from './capabilities/library/testLibraryAccount';
import { registerTaskIpc } from './tasks/taskIpc';
import { buildTaskInstructions } from './tasks/taskInstructions';
import { nodeDeliverableFs, nodeDesktopTaskFs, nodeIsDirectory, nodeIsFile, nodeTaskStoreFs } from './tasks/taskNodeFs';
import { listDesktopScheduledTasks } from './tasks/desktopScheduledTasks';
import { KeepAwake } from './tasks/keepAwake';
import { TaskService } from './tasks/taskService';
import { loadTasks, saveTasks } from './tasks/taskStore';
import { withTaskDirectories } from './tasks/taskLaunch';
import { resolveClaudeDesktopDirs, type McpAccountLocation } from './config/mcpInventory';
import { probeMcpStatuses } from './config/mcpStatusProbe';
import { authenticateMcp } from './config/mcpAuthFlow';
import { FAKE_AUTH_URL, spawnFakeMcpCli } from './config/mcpFakeCli';
import type { ProviderModel } from '@shared/providers';
import { AgyAdapter } from './engine/agyAdapter';
import { CodexAdapter } from './engine/codexAdapter';
import { agyProfileSettings, writeAgyProfileSettings, type AgyProfileMode } from './engine/agyProfile';
import { linkAgyProfile, type AgyProfileLinksDeps } from './engine/agyProfileLinks';
import { agyLinkedPaths, toAgyPermissionRules } from '@shared/agyRules';
import { AGY_USAGE_ARGS, readAgyUsage } from './usage/agyUsage';
import type { AgyUsageSnapshot } from '@shared/usage';
import {
  isKnownPermissionModeFor,
  PERMISSION_MODE_ORACLE_VALUE,
  probePermissionModes,
  type PermissionModesByProvider,
} from './engine/permissionModes';
import { codexSpawnCommand, findCodexBinary, type CodexSpawnCommand } from './os/codexBinaryResolver';
import { agySpawnCommand, resolveAgyBinary } from './os/agyBinaryResolver';
import { ProviderAccountService } from './accounts/providerAccounts';
import { CodexLoginService, type CodexLoginResult } from './accounts/codexLoginService';
import { probeCodexAccount } from './accounts/codexAccountProbe';
import { CodexAccountCatalog } from './accounts/codexAccountCatalog';
import { requireCodexSubscription } from './accounts/codexAccountBoundary';
import { defaultProbeDeps, probeProvider } from './engine/providerProbe';
import { findAgyBinary } from './os/agyBinaryResolver';
import { AGY_PROVIDER_ID, CODEX_PROVIDER_ID, runsOnMageRuntime } from '@shared/providers';
import { defaultKillTreeDeps, killProcessTree } from './os/processTree';
import { SessionManager } from './engine/sessionManager';
import { createSessionFor } from './engine/sessionFactory';
import { buildRuntimeSession, type RuntimeEnv } from './runtime/runtimeFactory';
import { nodeRealpath } from './runtime/tools/pathGuard';
import { ModelCatalog } from './runtime/modelCatalog';
import { createMcpConnector } from './runtime/mcp/mcpSdk';
import { McpLoginRegistry } from './runtime/mcp/mcpLogins';
import { parseRuntimeProbeParams, probeRuntimeEndpoint } from './runtime/runtimeProbe';
import type { AccountLayout, ProviderAdapter, SharedLaunchConfig } from './engine/providerAdapter';
import {
  buildSettingsFragment,
  defaultSharedConfigDeps,
  mcpCommonServerNames,
  parseMcpCommonJson,
  parseSettingsCommonJson,
  SharedConfigService,
} from './config/sharedConfigService';
import { createMcpServices, type McpServices } from './config/mcpServices';
import { claudeSharedLaunch } from './config/mcpProviderTranslate';
import { mergeServerLists, selectForTarget, type ResolvedMcpServer } from './config/mcpResolved';
import { mcpFamilyOf, mcpTargetFor } from '@shared/mcp';
import { AccountService } from './accounts/accountService';
import { ConversationsService, withCreator, withHostOwner, withLastAccount, withScheduledTaskRun, type ConversationsDeps } from './conversations/conversationsService';
import { taskRunMarker } from './tasks/taskRunMarker';
import type { TaskRecord } from '@shared/tasks';
import { migratePrivateConversations } from './conversations/privateConversationsMigration';
import { CodexHistoryService } from './conversations/codexHistory';
import { deleteCodexConversation } from './conversations/codexDeletion';
import { forgetDeletedConversation, forgetMigratedSource } from './conversations/deletedConversation';
import { updateLegacyCodexThread } from './conversations/codexLegacyUpdate';
import { ConversationMigrationService } from './conversations/conversationMigration';
import { createMigrationEndpoints } from './conversations/migrationEndpoints';
import { assertNotCompressedRollout, createRolloutStream, isCompressedRollout, readHeadText, readRolloutText, readTailText, rolloutSizeBytes } from './conversations/rolloutFile';
import { codexThreadDelete, codexThreadTurnsList } from './conversations/codexRpc';
import { codexTranscriptSource, codexTurnsBatches } from './conversations/codexTurnsTranscript';
import type { TranscriptSource } from './transcripts/transcriptSource';
import type { TranscriptBatch } from '@shared/transcripts';
import { MIGRATE_CONVERSATION_SCHEMA } from './conversations/migrationParams';
import { AGY_CONVERSATIONS_DIR, AgyHistoryService } from './conversations/agyHistory';
import { createAgySqliteStore, writeAgyConversationDb } from './conversations/agySqliteStore';
import { AGY_TOKEN_PARTS } from './accounts/providerAccounts';
import { AgyLoginService } from './accounts/agyLoginService';
import { sendToConsole } from './accounts/agyConsoleInput';
import { logStdinErrors } from './os/childStdin';
import { AGY_FILE_TOKEN_ENV } from './engine/agyProfile';
import { staticTranscriptBatch } from './transcripts/staticBatch';
import { ConversationAdminService } from './conversations/conversationAdminService';
import { CliLoginService, type CliLoginProcess } from './accounts/cliLoginService';
import { writeCredentials } from './accounts/credentialsStore';
import { TokenRefreshService } from './accounts/tokenRefreshService';
import { parseStoredOauth } from './accounts/oauthFlow';
import { defaultLinkDeps, LinkService } from './os/linkService';
import { resolveClaudeBinary } from './os/claudeBinaryResolver';
import { scrubAgentEnv, TEST_ANTHROPIC_BASE_URL_ENV, TEST_VOICE_URL_ENV } from './os/agentEnv';
import { OpenWithService } from './os/openWithService';
import { buildJumpListCategories, parseJumpListArgs } from './os/jumpList';
import { UsageService } from './usage/usageService';
import { ApiUsageStore } from './usage/apiUsageStore';
import { UsageHistoryService, type TranscriptRoot } from './usage/usageHistoryService';
import { listTranscriptsOf, parseUsageHistoryCache, readRange } from './usage/usageHistoryFs';
import type { UsageInfo } from '@shared/usage';
import { StatusService } from './status/statusService';
import { claudeUserAgent, resolveClaudeVersion } from './os/claudeVersion';
import { LogBus } from './debug/logBus';
import { AUTH_LOG_FILE, AuthLog } from './debug/authLog';
import { LoginStatusTracker } from './accounts/loginStatusTracker';
import { refreshAccountLogin } from './accounts/refreshAccountLogin';
import { DebugWindowController } from './debug/debugWindow';
import { TranscriptService, type BranchReadOptions } from './transcripts/transcriptService';
import { resolveSubagentTranscriptPath, resolveTranscriptPath } from './transcripts/transcriptPath';
import { MemoryService, resolveMemoryDir } from './memory/memoryService';
import { WorkspaceStore } from './state/workspaceStore';
import { CommandCatalogStore } from './state/commandCatalogStore';
import { closeArtifactWindowsOf, openArtifactWindow, partitionForAccount } from './artifacts/artifactWindow';
import { forgetClaudeWebPartition, hardenClaudeWebContents, hardenClaudeWebSession, hasClaudeWebSession, onClaudeWebSessionChange } from './artifacts/claudeWeb';
import { FrameClient } from './artifacts/frameClient';
import { ArtifactsService } from './artifacts/artifactsService';
import { claudeOauthAccountDirs } from './accounts/claudeOauthAccounts';
import { registerArtifactsIpc } from './artifacts/artifactsIpc';
import { ArtifactThumbnails } from './artifacts/artifactThumbnails';
import { ArtifactViewer, type WebSession } from './artifacts/artifactViewer';
import { ARTIFACT_VIEWER_SESSION_ID } from '@shared/artifactLibrary';
import { InstructionsService } from './instructions/instructionsService';
import { agyBridgeSpec, bridgeDocument, codexBridgeSpec, resolveBridge, type BridgeFs, type BridgeSpec } from './instructions/instructionsBridge';
import { EffectiveSettingsService } from './config/effectiveSettingsService';
import { ConversationIndexStore } from './state/conversationIndexStore';
import { registerSessionIpc } from './coordination/sessionIpc';
import type { SessionCommands } from './coordination/sessionIpc';
import { isUuid } from '@shared/sessionInput';
import { RewindCoordinator } from './coordination/rewindCoordinator';
import { RewindStateStore } from './conversations/rewindStateStore';
import { readActiveBranchEntries } from './transcripts/activeBranchReader';
import { canControlSession } from './coordination/sessionAccess';
import type { ConversationSnapshot } from '@shared/coordination';
import { AdoptableSessions } from './host/adoptableSessions';
import { HostOwnership } from './host/hostOwnership';
import { closeFromWindow as closeSessionFromWindow, toAttachTarget, WindowAttachments } from './host/windowAttachments';
import { readHostMode, startLocalHost } from './host/hostBootstrap';
import { cliRelayArgs, cliRelayPlan } from './host/cliRelay';
import { createHostControl, resolveHostLaunchParams } from './host/hostControl';
import type { HostControlDeps } from './host/hostControl';
import { HOST_SESSION_PROVIDERS } from './host/hostProtocol';
import type { HostMode, HostServerHandle } from './host/hostServer';
import { HOST_STOP_DELAY_MS } from './host/hostStop';
import { HEADLESS_GUI_UNAVAILABLE, isHeadlessHost, lockFailureMessage, startupWarnings } from './startupMode';
import { registerConversationPrefsIpc } from './coordination/conversationPrefsIpc';
import { FileIndexService } from './mentions/fileIndex';
import { previewMention } from './mentions/mentionPreview';
import { resolveMentions, type MentionResolverDeps } from './mentions/mentionResolver';
import { registerMentionsIpc } from './mentions/mentionsIpc';
import { nodeReaddir, readHeadBytes, statBytes, walkFiles } from './mentions/walkFiles';
import { SessionCoordinator } from './coordination/sessionCoordinator';
import { ResumeOnReset } from './coordination/resumeOnReset';
import { SessionTitles } from './coordination/sessionTitles';
import { DelegatedCloser } from './mcpServer/delegatedCloser';
import { NEVER_SERVED_FILE_NAMES, ProjectFileService, resolveProjectFilePath } from './files/projectFileService';
import { TouchedPathRegistry } from './files/touchedPaths';
import { countPdfFilePages, isBinaryFile, isRegularFile } from './files/fileProbes';
import { openRegularFile } from './files/openRegularFile';
import { createMediaHandler, MEDIA_SCHEME, MediaTokenRegistry } from './files/mediaProtocol';
import { appliesContentSecurityPolicy, contentSecurityPolicy } from './windows/contentSecurityPolicy';
import { resolvedPath } from './os/resolvedPath';
import { readSnapshot, writeAtomic, type AtomicWriteDeps } from './os/atomicFile';
import { HOST_CLIENTS_FILE, HostClientStore, parseClientId } from './host/hostClients';
import { HostPairing, parseHostPairAnswer } from './host/hostPairing';
import { HOST_PAIR_REQUESTS_CHANNEL } from '@shared/hostClients';
import { SettingsStore } from './state/settingsStore';
import { INSTALLER_LANGUAGE_FILE, readInstallerLanguage } from './i18n/installerLanguage';
import { UiLanguageService } from './i18n/uiLanguageService';
import { SecretStore } from './secrets/secretStore';
import type { VaultStatus } from './secrets/vaultGate';
import { assessVaultForProcess } from './secrets/vaultBootstrap';
import { isCommandOnPath, isExecutableFile } from './os/commandOnPath';
import { installMediaPermissionHandlers } from './os/mediaPermissions';
import { ensureMicrophoneAccess } from './os/microphoneAccess';
import { decideVoiceEndpoint } from './voice/voiceEndpoint';
import { registerVoiceIpc } from './voice/voiceIpc';
import { VoiceService } from './voice/voiceService';
import { createNodeVoiceSocket } from './voice/voiceWebSocket';
import {
  migrateLegacyProviderKeys,
  parseApiKeySetParams,
  parseProviderId,
  providerApiKeySecretId,
  withApiKeyFlags,
} from './secrets/providerSecrets';
import { expiredScratchDirs, SWEEP_INTERVAL_MS } from './state/scratchRetention';
import { ThinkingBuffer, ThinkingStore } from './state/thinkingStore';
import { isTrusted, readCliTrustedFolders } from './os/workspaceTrust';
import { findGitBinary } from './os/gitBinaryResolver';
import { resolveShell } from './os/shellResolver';
import { execCapturingStdout } from './os/execCapture';
import { createGitService, findRepoRootWith, type GitRunner, type GitService } from './git/gitService';
import { createGitActions, parseGitAction, type GitActions } from './git/gitActions';
import { parseFileDiffMode, parseOrigPath } from './git/gitParse';
import type { GitActionParams, GitCommit, GitFileDiff, GitFileDiffParams, GitParams, GitRefs, GitSnapshot } from '@shared/git';
import type { GhAutoMergeParams, GhRunActionParams, GhRunsParams, GhRunsSnapshot, GhSnapshot, GhWatchParams } from '@shared/gh';
import { findGhBinary } from './os/ghBinaryResolver';
import { createGhService, type GhRunner, type GhService } from './gh/ghService';
import { PrMonitor } from './gh/prMonitor';
import { migrateTabPr, PrCatalogStore } from './gh/prCatalogStore';
import { registerPrIpc } from './gh/prIpc';
import { FAKE_GH_BIN, runFakeGh } from './gh/ghFakeRunner';
import { createWorktreeService, nodeWorktreeFs, type WorktreeService } from './git/worktreeService';
import type { WorktreeCreateParams, WorktreeMergeBaseParams, WorktreeRemoveResult } from '@shared/worktree';
import { PanelLayoutStore } from './state/panelLayoutStore';
import { WidgetWindowController } from './widget/widgetWindow';
import { registerWidgetIpc } from './widget/widgetIpc';
import { WidgetPrefsStore } from './widget/widgetPrefsStore';
import { WidgetSessionTracker } from './widget/widgetSessionTracker';
import type { WidgetPrefs, WidgetSnapshot } from '@shared/widget';
import { ThemeMarketService } from './theme/themeMarketService';
import type { FetchThemeParams } from '@shared/themeMarket';
import { checkForUpdatesNow, flushPendingUpdatePrompt, getUpdateState, installUpdate, startAutoUpdate } from './update/autoUpdate';
import { isPathUnder, pathEquals } from './os/pathUtils';
import { isWindowId, MAIN_WINDOW_ID, WindowManager, type WindowPlacement } from './windows/windowManager';
import { installExternalLinkHandler, type ExternalLinkDeps } from './windows/externalLinks';
import { resolveDropTarget } from './windows/dropTarget';
import { installNavigationGuard, isRendererUrl, originForLog } from './windows/navigationGuard';
import { PERSISTED_TAB_SCHEMA } from '@shared/stateSchema';
import type { PersistedTab } from '@shared/state';
import type { DropTabOutcome } from '@shared/ipc';
import {
  CLOSE_DIALOG_BUTTON_KEYS,
  CLOSE_DIALOG_CANCEL_INDEX,
  closeAnswerFromNative,
  interpretCloseAnswer,
  parseCloseAnswer,
  resolveCloseAction,
  type CloseDialogOutcome,
} from './windows/closePolicy';
import type { CloseBehavior } from '@shared/settings';
import { fitSavedBounds, WindowBoundsStore, type SavedWindowBounds } from './windows/windowBounds';
import { NotificationCenter } from './notifications/notificationCenter';
import { parseNotifyParams } from './notifications/notifyParams';
import { developmentUserData } from './os/developmentProfile';

// Antes de construir servicios y de pedir el lock: nunca abrir el perfil de la instalada en dev.
const developmentProfile = developmentUserData(app.isPackaged, process.argv, app.getPath('appData'));
if (developmentProfile !== null) app.setPath('userData', developmentProfile);

// __dirname no existe en modulos ESM: lo derivamos de import.meta.url.
const currentDir = dirname(fileURLToPath(import.meta.url));

// Cada cuanto puede refrescarse la jump list como mucho (P1). El disparador es el foco de ventana, y
// un alt-tab seguido la llamaria varias veces por segundo sobre un escaneo de disco de cientos de ms.
// Un minuto es de sobra: lo que muestra son conversaciones recientes, no algo que cambie por segundo.
// HOME para descubrir y validar cuentas, historial y MCP: el de prueba de verify:gui o el real (ver `os/testHome.ts`).
const accountsHome = (): string => accountsHomeFrom(decideTestHome({ env: process.env, isPackaged: app.isPackaged }), homedir());

// ¿La ruta cuelga del home del usuario? Se compara segmento a segmento con `pathEquals`, que en
// win32 ignora mayusculas y en POSIX no (donde SI son directorios distintos).
function isInsideHome(resolved: string): boolean {
  const home = accountsHome();
  return resolved.length > home.length + 1 && pathEquals(resolved.slice(0, home.length), home) && resolved[home.length] === sep;
}

const JUMP_LIST_MIN_INTERVAL_MS = 60_000;

// Cada cuanto se vuelve a sondear si `agy` esta instalado (P12).
const AGY_PROBE_TTL_MS = 60_000;

// Entorno de desarrollo (no empaquetado): habilita la ventana de debug y una CSP relajada para HMR.
const isDev = !app.isPackaged;
const preloadPath = join(currentDir, '../preload/index.cjs');
const rendererDir = join(currentDir, '../renderer');

// Dimensiones iniciales de la ventana (sin magic numbers dispersos).
const WINDOW = { width: 1200, height: 800, minWidth: 900, minHeight: 600 } as const;

// Ventanas del workbench (peticion del usuario: la app en dos pantallas). UNA instancia, N ventanas:
// todo lo que vive en main —ajustes, temas, permisos, carpetas de confianza, cuentas, sesiones— es el
// mismo objeto para todas, asi que no puede haber discrepancia de configuracion. Lo que cambia por
// ventana es el workspace del renderer (pestañas, paneles, cuenta activa y conversaciones abiertas).
// La configuracion de la ventana (webPreferences incluidas) vive SOLO en `createWorkbenchWindow`.
const windowManager = new WindowManager<BrowserWindow, PersistedTab>({
  createWindow: (windowId, placement) => createWorkbenchWindow(windowId, placement),
  discardState: (windowId) => discardWindowState(windowId),
});

// La app esta saliendo (`before-quit`). Lo lee el `close` de cada ventana para no interponer el dialogo
// de cierre en una salida ya decidida: «Salir» de la bandeja, Cmd+Q y, sobre todo, `quitAndInstall`
// del autoupdater, que se quedaria sin instalar si una ventana cancelara la salida.
let isQuitting = false;
// Ventana con el dialogo de cierre abierto, o null. Uno solo a la vez: dos clics seguidos en la X no abren
// dos. Se libera al contestar y tambien si esa ventana recarga o su renderer cae (ver
// `createWorkbenchWindow`): si no, una recarga con el dialogo abierto dejaria la X muerta para siempre.
let closePromptWindow: BrowserWindow | null = null;

// La ventana principal SOLO si sigue viva. Su X puede ocultarla (segundo plano) o destruirla (ver
// `onWorkbenchClose`) y Mage sigue en el tray. Quien quiera ENSEÑARLA usa `focusMainWindow()`, que ademas
// la recrea; esto es para los que solo la usan si esta.
function liveMainWindow(): BrowserWindow | null {
  return windowManager.get(MAIN_WINDOW_ID);
}

// Ventana que origino un mensaje IPC. Es como main sabe QUIEN habla (para servirle SU workspace o
// para excluirla de una difusion) sin fiarse de un id que mande el renderer.
function senderWindowId(event: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent): string {
  return windowManager.windowIdOf(event.sender.id) ?? MAIN_WINDOW_ID;
}
// Notificaciones del SO con clic que lleva a la conversacion (P-028 40).
const notificationCenter = new NotificationCenter({
  isSupported: () => Notification.isSupported(),
  create: (options) => new Notification(options),
  isWindowFocused: (windowId) => windowManager.get(windowId)?.isFocused() === true,
  focusWindow: (windowId) => {
    if (windowManager.focus(windowId)) return windowId;
    focusMainWindow();
    return MAIN_WINDOW_ID;
  },
  sendClicked: (windowId, target) => windowManager.get(windowId)?.webContents.send(NOTIFICATION_CLICKED_CHANNEL, target),
});

// AppUserModelID de Windows: sin el, las notificaciones salen como «electron.app.Mage» y el Centro de
// actividades no las asocia a la app. Es el `appId` de electron-builder.yml (el acceso directo del
// instalador lo lleva). En desarrollo no hay acceso directo con ese id: se usa el del ejecutable, que es
// lo que Electron recomienda para que se vean.
const WINDOWS_APP_USER_MODEL_ID = 'com.m4raa.mage';

let tray: Tray | null = null;
// Controlador del widget flotante (M3): lazy (necesita app.whenReady para userData/preload).
let widgetWindow: WidgetWindowController | null = null;
// Seguimiento de las sesiones vivas para el widget acompañante (F9) y sus preferencias: también perezosos.
let widgetSessionTracker: WidgetSessionTracker | null = null;
let widgetPrefsSingleton: WidgetPrefsStore | null = null;

const killTreeDeps = defaultKillTreeDeps();

// Bus central de logs (dev): unico punto por el que pasan main + motor + renderer, con redaccion
// de credenciales antes de emitir. La ventana de debug se suscribe a el.
const logBus = new LogBus();
const mainLog = logBus.loggerFor('main');
let debugWindow: DebugWindowController | null = null;

// Eventos de sesión de las cuentas, también en disco (`<userData>/logs/auth.log`): el LogBus muere con el proceso, y
// para medir por qué «se perdió» un login hace falta lo que pasó antes. Perezoso: `userData` se fija al arrancar.
let authLogSingleton: AuthLog | null = null;
let authLogWarned = false;
// El fichero se crea solo para su dueño (en Windows el modo no se aplica): aunque no lleve secretos, cita carpetas y horas.
const AUTH_LOG_FILE_MODE = 0o600;
function getAuthLog(): AuthLog {
  authLogSingleton ??= new AuthLog({
    appendFile: (path, text) => appendFileSync(path, text, { encoding: 'utf-8', mode: AUTH_LOG_FILE_MODE }),
    fileSize: (path) => statSync(path, { throwIfNoEntry: false })?.size ?? null,
    rename: (from, to) => renameSync(from, to),
    mkdir: (dir) => mkdirSync(dir, { recursive: true }),
    now: () => new Date(),
    homeDir: homedir(),
    filePath: join(app.getPath('userData'), 'logs', AUTH_LOG_FILE),
    // Una vez por proceso: un disco lleno no debe inundar el LogBus con un aviso por línea.
    onWriteError: (err) => {
      if (authLogWarned) return;
      authLogWarned = true;
      mainLog('warn', 'No se pudo escribir en auth.log; los eventos de sesión siguen solo en memoria', { error: err instanceof Error ? err.message : String(err) });
    },
  });
  return authLogSingleton;
}

function authLogFn(level: LogLevel, message: string): void {
  mainLog(level, message);
  getAuthLog().write(level, message);
}

// Cambios de estado de login de las cuentas de Claude por suscripción, vistos al listarlas o al releer una.
const loginStatusTracker = new LoginStatusTracker();
function trackLoginStatus(configDir: string, state: AccountLoginState): void {
  const line = loginStatusTracker.observe(configDir, state.loginStatus, state.expiresAt, Date.now());
  if (line !== null) authLogFn('info', line);
}

// Config comun de Mage (D1 Fase 1): dos ficheros propiedad de Mage, FUERA de cualquier
// CLAUDE_CONFIG_DIR (ver PLAN-D1-CONFIGURACION.md). Lazy: app.getPath('userData') solo esta
// disponible tras app.whenReady, igual que SettingsStore/WorkspaceStore (mas abajo).
const SHARED_CONFIG_DIR_NAME = 'shared-config';
const MCP_COMMON_FILE = 'mcp-common.json';
const SETTINGS_COMMON_FILE = 'settings-common.json';

let sharedConfigServiceSingleton: SharedConfigService | null = null;
function getSharedConfigService(): SharedConfigService {
  if (sharedConfigServiceSingleton === null) {
    sharedConfigServiceSingleton = new SharedConfigService(defaultSharedConfigDeps((level, message) => mainLog(level, message)));
  }
  return sharedConfigServiceSingleton;
}

// Rutas fijas de los dos ficheros (lazy: dependen de app.getPath('userData'), tras whenReady).
function mcpCommonPath(): string {
  return join(app.getPath('userData'), SHARED_CONFIG_DIR_NAME, MCP_COMMON_FILE);
}
function settingsCommonPath(): string {
  return join(app.getPath('userData'), SHARED_CONFIG_DIR_NAME, SETTINGS_COMMON_FILE);
}

// Importacion inicial de mcp-common.json (P-026 2.5, D10): Mage pasa a ser la fuente de verdad de los
// MCP compartidos. Solo si el fichero no existe: se crea con `~/.claude/mcp-shared.json` (el que
// regeneraba el script del usuario) + los MCP de ambito usuario del `.claude.json` de cada cuenta. Las
// notas (colisiones de nombre) se enseñan en Ajustes -> MCP y conectores en esta ejecucion.
const LEGACY_SHARED_MCP_FILE = 'mcp-shared.json';
let mcpImportNotes: readonly LocalizedText[] = [];

function importSharedMcpOnce(): void {
  const readIfExists = (path: string): string | null => (existsSync(path) ? readFileSync(path, 'utf8') : null);
  const { mainDirName, stateFileName } = cliLogin.accounts;
  try {
    const accounts = accountService.listAccounts().map((account) => ({
      label: account.name,
      // La principal guarda su estado en HOME, no dentro de `~/.claude` (mismo criterio que AccountService).
      text: readIfExists(account.isMain ? join(accountsHome(), stateFileName) : join(account.configDir, stateFileName)),
    }));
    const shared = { label: LEGACY_SHARED_MCP_FILE, text: readIfExists(join(accountsHome(), mainDirName, LEGACY_SHARED_MCP_FILE)) };
    const notes = getSharedConfigService().importMcpCommonIfMissing(mcpCommonPath(), shared, accounts);
    if (notes === null) return;
    mcpImportNotes = notes;
    mainLog('info', 'mcp-common.json creado con la importacion inicial', { colisiones: notes.length });
  } catch (err) {
    // No tumba el arranque: sin importacion, Mage sigue como antes (sin MCP comunes).
    mainLog('warn', `No se pudo importar mcp-common.json: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// Fuentes FALSAS para `verify:gui` (P-028): con MAGE_MCP_FAKE_SOURCES=<dir>, el inventario lee el
// `.claude.json` de cada cuenta como `<dir>/<nombre de la cuenta>.json`, Claude Desktop como `<dir>/Claude`
// y el legado como `<dir>/mcp-shared.json`. Nunca se lee lo real de la maquina en una verificacion.
function mcpFakeSourcesPath(name: string): string | null {
  const dir = process.env.MAGE_MCP_FAKE_SOURCES;
  return dir === undefined || dir.length === 0 ? null : join(dir, name);
}

// `.claude.json` de cada cuenta de Claude (la principal lo guarda en HOME, como en importSharedMcpOnce).
function mcpAccountLocations(): readonly McpAccountLocation[] {
  const { stateFileName } = cliLogin.accounts;
  return accountService.listAccounts().map((account) => ({
    configDir: account.configDir,
    label: account.name.replace(/^\./, ''),
    stateFile:
      mcpFakeSourcesPath(`${account.name}.json`) ?? (account.isMain ? join(accountsHome(), stateFileName) : join(account.configDir, stateFileName)),
  }));
}

// Sondeo de estado de MCP (mcp_status, sin turno): como el de modelos, pero CON la config comun, que es
// lo que carga una sesion real de Mage. Plazo holgado: los MCP tardan en pasar de `pending`.
const MCP_STATUS_TIMEOUT_MS = 20_000;
const MCP_STATUS_POLL_MS = 1_000;
// «Autenticar» (punto 18): el CLI tiene que seguir vivo hasta que el usuario acabe en el navegador.
const MCP_AUTH_TIMEOUT_MS = 5 * 60_000;
const MCP_AUTH_POLL_MS = 2_000;
// verify:gui: CLI falso en proceso (config/mcpFakeCli.ts). Nunca se spawnea nada ni se abre el navegador.
const MCP_FAKE_CLI = process.env.MAGE_MCP_FAKE_CLI === '1';

// Mismo proceso que el sondeo de modelos, pero con lo compartido de esa cuenta (--mcp-config,
// --settings y el interruptor de conectores): es lo que carga una sesion.
function spawnMcpStatusProbe(configDir: string): ProbeProcess {
  if (MCP_FAKE_CLI) return spawnFakeMcpCli(configDir);
  const shared = claudeSharedLaunch(loadSharedLaunch('claude', configDir, null), configDir, getMcpServices().writeClaudeMcpConfig);
  return spawnModelProbe(configDir, shared.args, shared.env);
}

// Enlaces que un renderer abre en ventana nueva: al navegador por OpenWithService (solo https).
const externalLinkDeps: ExternalLinkDeps = {
  openExternal: (url) => openWithService.openExternal(url),
  logError: (message) => mainLog('warn', 'No se abrio un enlace externo', { message }),
};

// La URL de autorizacion va al navegador del sistema por OpenWithService (solo https, multiplataforma).
function openMcpAuthUrl(url: string): Promise<void> {
  if (MCP_FAKE_CLI) {
    mainLog('info', 'MCP falso: no se abre el navegador', { esLaFalsa: url === FAKE_AUTH_URL });
    return Promise.resolve();
  }
  return openWithService.openExternal(url);
}

// MCP de Mage (extensiones, sincronizacion con agy, cache de estado, --mcp-config generados). Lazy:
// depende de app.getPath('userData').
let mcpServicesSingleton: McpServices | null = null;
function getMcpServices(): McpServices {
  if (mcpServicesSingleton === null) {
    mcpServicesSingleton = createMcpServices({
      userDataDir: app.getPath('userData'),
      homedir: accountsHome(),
      platform: process.platform,
      pathSeparator: sep,
      vault: getSecretStore(),
      isCommandAvailable: isCommandOnPath,
      desktopDirs: mcpDesktopDirs,
      agyConfigPath: agyMcpConfigPath(),
      loadCommon: () => getSharedConfigService().loadMcpCommon(mcpCommonPath()),
      accountDirs: () => accountService.listAccounts().map((account) => account.configDir),
      warn: (message) => mainLog('warn', message),
      loadLibraryInstalls: () => loadLibraryState(nodeCapabilityFs(), libraryStatePath(app.getPath('userData'))).installs,
      caseInsensitivePaths: process.platform === 'win32' || process.platform === 'darwin',
    });
  }
  return mcpServicesSingleton;
}

// mcp_config.json de agy: su raiz sigue al perfil del usuario (medido en 1.2.14, no hay variable para
// moverla). En verify:gui, el falso de MAGE_MCP_FAKE_SOURCES.
function agyMcpConfigPath(): string {
  return mcpFakeSourcesPath(join('agy', 'mcp_config.json')) ?? join(accountsHome(), '.gemini', 'config', 'mcp_config.json');
}

function mcpDesktopDirs(): readonly string[] {
  const fake = mcpFakeSourcesPath('Claude');
  if (fake !== null) return existsSync(fake) ? [fake] : [];
  return resolveClaudeDesktopDirs({ platform: process.platform, env: process.env, homedir: accountsHome(), exists: existsSync, listDir: (path) => readdirSync(path) });
}

// Tras cambiar lo que Mage comparte: sincronizacion automatica con agy (si el usuario la activo). Un
// fallo no tumba el guardado que la disparo: queda en el estado de la sincronizacion y en el LogBus.
function onSharedMcpChanged(): void {
  const result = getMcpServices().agySync.autoSync();
  if (result === null) return;
  if (result.status === 'stale') mainLog('warn', 'Sincronizacion automatica con agy no aplicada', { motivo: result.message });
  else mainLog('info', 'Sincronizado con agy', { cambios: result.changes.length });
}

// Carpetas extra de la tarea que se está lanzando (F8); solo vive durante `sessionCoordinator.create`.
// ponytail: canal por variable de módulo porque create() es síncrono; si deja de serlo, pasar las carpetas por SharedLaunchConfig
let launchingTaskExtras: readonly string[] = [];

// Lo comun de UN lanzamiento (proveedor + cuenta). Se re-lee en CADA lanzamiento (nunca se cachea):
// son ficheros que el usuario puede editar entre una sesion y la siguiente.
function loadSharedLaunch(provider: string, accountDir: string, sessionId: string | null): SharedLaunchConfig {
  const family = mcpFamilyOf(provider);
  const account = accountDir;
  const shared = getMcpServices().sharedMcp();
  for (const warning of shared.warnings) mainLog('warn', warning);
  const settingsCommon = getSharedConfigService().loadSettingsCommon(settingsCommonPath());
  const settings = getSettingsStore().load();
  const caller = mageCallerFor(provider, accountDir, sessionId);
  const servers = withLibraryServers(selectForTarget(shared.servers, mcpTargetFor(family, account)), family, account);
  return {
    mcpServers: withMageServer(servers, settings.mageMcpEnabled, caller.mageCaller),
    settingsFragment: family === 'claude' ? claudeSettingsFragment(withTaskDirectories(buildSettingsFragment(settingsCommon), launchingTaskExtras), settings.mageMcpEnabled && caller.mageCaller !== undefined) : buildSettingsFragment(settingsCommon),
    claudeAiConnectors: !settings.claudeAiConnectorsOff.includes(account),
    // Apagado: el modelo lo sabe y avisa en vez de sustituirlo (solo Claude y Codex, los que hablan con `mage mcp`).
    ...(!settings.mageMcpEnabled && caller.mageCaller !== undefined ? { systemNotice: MAGE_MCP_OFF_NOTICE } : {}),
    // Inyectado, el servidor ya lleva la credencial en su `env`: el `env_vars` aparte de Codex lo pisaría.
    ...(settings.mageMcpEnabled && caller.mageCaller !== undefined ? { mageCaller: { ...caller.mageCaller, forwardToCodexMcp: false } } : caller),
  };
}

// P-038 V14: con el MCP de Mage cargado, sus herramientas de solo lectura no piden permiso.
function claudeSettingsFragment(fragment: Readonly<Record<string, unknown>> | null, mageLoaded: boolean): Readonly<Record<string, unknown>> | null {
  return mageLoaded ? withMageReadOnlyAllow(fragment) : fragment;
}

// P-038 V7: el MCP de Mage por el mismo camino que los demás MCP comunes. Solo con sesión (hay credencial) y solo
// Claude y Codex (D-M6); con el mismo nombre que uno común, gana el de Mage (es el que sabe hablar con este host).
function withMageServer(servers: readonly ResolvedMcpServer[], enabled: boolean, caller: SharedLaunchConfig['mageCaller']): readonly ResolvedMcpServer[] {
  if (!enabled || caller === undefined) return servers;
  const launch = mageMcpLaunch({
    isPackaged: app.isPackaged, execPath: process.execPath, resourcesPath: process.resourcesPath,
    appPath: app.getAppPath(), appImage: process.env['APPIMAGE'], userDataDir: app.getPath('userData'),
  });
  const mage = mageMcpServer(launch, caller.credential);
  return [...servers.filter((server) => server.name !== mage.name), mage];
}

// Degradación registrada a propósito: un library.json corrupto no impide lanzar ninguna sesión
// (la pantalla de la biblioteca sigue mostrando el error).
function libraryMcpOrNull(family: 'claude' | 'codex', account: string): ReturnType<ReturnType<typeof getMcpServices>['libraryMcp']> | null {
  try {
    return getMcpServices().libraryMcp(family, account);
  } catch (error) {
    mainLog('warn', 'MCP de la biblioteca omitidos: no se pudo leer su estado', { error: error instanceof Error ? error.message : String(error) });
    return null;
  }
}

// MCP con clave de la biblioteca (tercera fuente): solo Claude y Codex; con el mismo nombre gana lo común.
function withLibraryServers(servers: readonly ResolvedMcpServer[], family: string, account: string): readonly ResolvedMcpServer[] {
  if (family !== 'claude' && family !== 'codex') return servers;
  const library = libraryMcpOrNull(family, account);
  if (library === null) return servers;
  const merged = mergeServerLists({ servers, warnings: [] }, library);
  for (const warning of merged.warnings) mainLog('warn', warning);
  return merged.servers;
}

// D-M6: solo Claude y Codex hablan con `mage mcp`; los demas proveedores no reciben credencial.
// Sin sesion (sondeos de estado de MCP) no hay llamante: `sessionId` null -> sin credencial.
function mageCallerFor(provider: string, accountDir: string, sessionId: string | null): Pick<SharedLaunchConfig, 'mageCaller'> {
  if (sessionId === null) return {};
  if (provider !== 'claude' && provider !== 'codex') return {};
  const codexHome = provider === 'codex' ? getProviderAccounts().find('codex', accountDir)?.home : undefined;
  const forwardToCodexMcp = codexHome !== undefined && codexHomeHasMageServer(codexHome, {
    exists: existsSync,
    read: (path) => readFileSync(path, 'utf8'),
    join,
    warn: (message, data) => mainLog('warn', message, data),
  });
  return { mageCaller: { credential: mcpCallers.mint(sessionId), forwardToCodexMcp } };
}

// Gestor de sesiones del motor. La fabrica elige el runtime por proveedor (`sessionFactory.ts`): los
// CLI reales (Claude, `agy`, codex) sobre AgentSession y los del usuario por el runtime propio (P-032).
// defaults resuelve cuenta/cwd por defecto contra el FS real; el logger del motor va al LogBus.
const sessionManager = new SessionManager(
  (provider, base) =>
    createSessionFor(provider, base, {
      buildAdapter,
      prepareCwd: cwd => ensureWorkingDirectory(cwd, scratchRoots(), { exists: path => existsSync(path) && statSync(path).isDirectory(), mkdir: path => { mkdirSync(path, { recursive: true }); } }) ? localized('events.workspace.scratchRecreated', { path: cwd }) : null,
      buildRuntime: (id, runtimeBase) => buildRuntimeSession(id, runtimeBase, runtimeEnv()),
    }),
  {
    homedir: accountsHome(),
    fileExists: existsSync,
    listHome: () => readdirSync(accountsHome()),
    resolveShared: loadSharedLaunch,
    hasClaudeLogin,
    isKnownPermissionMode: (provider, mode) => isKnownPermissionMode(provider, mode),
  },
  logBus.loggerFor('engine'),
);

// Coordinacion de sesiones (F2.1): crear y parar pasan por aqui; da a cada evento su conversacion y su
// secuencia y guarda la instantanea de cada sesion viva. El indice se resuelve perezoso (userData).
const sessionCoordinator = new SessionCoordinator({
  sessions: sessionManager,
  index: {
    resolveConversation: (ref) => getConversationIndexStore().resolveConversation(ref),
    recordLastSeq: (conversationId, seq) => getConversationIndexStore().recordLastSeq(conversationId, seq),
  },
  now: () => Date.now(),
  log: logBus.loggerFor('engine'),
  newId: () => randomUUID(),
  // Las reglas «Permitir siempre» viven en las preferencias de la conversacion (las guarda el renderer).
  alwaysAllowTools: (key) => getConversationIndexStore().loadPrefs(key)?.alwaysAllowTools ?? [],
  defer: (fn) => queueMicrotask(fn),
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  // #55 (F2.8): una sesion en segundo plano con turno sigue teniendo su conversacion frente a otras instancias.
  conversationHold: {
    hold: (sessionId, ref) => {
      const status = getConversationLocks().acquire(ref, `session:${sessionId}`);
      if (!status.owner) mainLog('warn', 'La sesion en segundo plano no pudo sujetar su conversacion', { sessionId, profile: renderForLog(status.profile) });
    },
    release: (sessionId) => getConversationLocks().releaseWhere((holder) => holder === `session:${sessionId}`),
  },
  // El navegador de Mage vive lo que su sesión: se cierra con ella (y su ventana propia), sin esperar al barrido.
  onReleased: (sessionId) => { resumeOnReset.forget(sessionId); delegatedCloser.forget(sessionId); sessionTitles.forget(sessionId); void browserRegistry.close(sessionId); },
  // «Continuar al restablecerse»: main reacciona a los `rate_limit` de cada sesión y a cualquier envío que se adelante.
  // Y el título de una conversación nueva de Claude: su primer mensaje lo describe y se pide tras su primer turno.
  onSessionEvent: (sessionId, event) => { resumeOnReset.onEvent(sessionId, event); sessionTitles.onEvent(sessionId, event); },
  onSend: (sessionId, text) => { resumeOnReset.onUserSend(sessionId); delegatedCloser.cancel(sessionId); sessionTitles.onSend(sessionId, text); },
  // A8: el corte pendiente de un rewind de Claude se borra en cuanto sale el siguiente mensaje.
  onUserMessageSent: (ref) => { if (ref.provider === 'claude') getRewindState().clearPendingCut(ref.nativeId); },
  // Keep-alive de la cache (F4.6). Para saber si una cuenta es de API basta su ficha: no se lee la clave de la boveda.
  keepAliveSettings: () => getSettingsStore().load().keepAlive,
  isApiKeyAccount: (dir) => getProviderAccounts().find('claude', dir)?.authKind === 'api-key',
  onKeepAliveDone: (ref, sample, rewound, kaUuid) => {
    getRewindState().recordKeepAlive(ref.nativeId, sample);
    // Tras el rewind el fichero sigue terminando en la respuesta del keep-alive: el corte pendiente (A8) hace que
    // reabrir la conversacion no la ensene; se borra con el siguiente mensaje real.
    if (rewound) getRewindState().setPendingCut(ref.nativeId, kaUuid);
    mainLog('info', 'Keep-alive hecho', { sessionId: ref.nativeId, rewound, ...sample });
  },
});

// Bloqueo de conversacion entre instancias (#55, F2.8): un fichero por conversacion abierta en `<raiz local>/mage/locks`,
// compartido por todos los perfiles. Perezoso: necesita userData. El instanceId es nuevo en cada arranque.
let conversationLocksSingleton: ConversationLocks | null = null;
function getConversationLocks(): ConversationLocks {
  if (conversationLocksSingleton === null) {
    const userData = app.getPath('userData');
    conversationLocksSingleton = new ConversationLocks({
      dir: resolveConversationLocksDir({ localMageRoot: localMageRoot({ platform: process.platform, home: homedir(), env: process.env }), packaged: app.isPackaged, env: process.env }),
      identity: { instanceId: randomUUID(), profile: basename(userData), profileHash: createHash('sha256').update(userData).digest('hex').slice(0, 16), pid: process.pid },
      fileNameOf: (ref) => lockFileName(ref, canonicalPath),
      now: Date.now,
      isPidAlive: pidAliveCheck((pid, signal) => { process.kill(pid, signal); }),
      fs: nodeLockFs({ mkdirSync, writeFileSync, readFileSync, renameSync, rmSync, statSync }, randomUUID),
      log: mainLog,
    });
  }
  return conversationLocksSingleton;
}

// El latido de las conversaciones de esta instancia; las que haya PERDIDO se avisan a las ventanas (solo lectura). El
// tick nunca deja escapar una excepcion.
function startConversationLockHeartbeat(): void {
  setInterval(() => {
    runLockHeartbeatTick({
      heartbeat: () => getConversationLocks().heartbeat(),
      log: mainLog,
      notifyLost: (ref) => windowManager.broadcast(CONVERSATION_LOCK_LOST_CHANNEL, ref),
    });
  }, HEARTBEAT_MS).unref();
}

// Una conversacion que tiene OTRA instancia no se reanuda aqui (la pestaña ya esta en solo lectura; esto lo hace
// cierto aunque el renderer se salte el paso).
function assertConversationNotLockedElsewhere(params: CreateSessionParams): void {
  if (params.resumeSessionId === undefined) return;
  const status = getConversationLocks().peek({ provider: params.provider, accountDir: params.accountDir, nativeId: params.resumeSessionId });
  if (status === null || status.owner) return;
  throw new UserFacingError(localizedWithParts('errors.app.lockedElsewhere', {}, { lock: readOnlyLockMessage(status.profile), hint: localized('errors.app.lockedElsewhereClose') }));
}

// Lo que el runtime propio necesita de main: el proveedor de los ajustes, su clave de la boveda (en
// cada peticion, nunca al renderer) y la red.
function runtimeEnv(): RuntimeEnv {
  return {
    findProvider: (id) => getSettingsStore().load().customProviders.find((provider) => provider.id === id) ?? null,
    apiKeyFor: (id) => getSecretStore().get(providerApiKeySecretId(id)),
    fetch: globalThis.fetch,
    timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout) },
    now: Date.now,
    newId: randomUUID,
    platform: process.platform,
    realpath: nodeRealpath,
    enumerationPlatform: process.platform,
    readDirectory: (dir) => readdirSync(dir),
    fs: runtimeFs,
    editFs: { readFile, writeFile, mkdir, stat },
    shell: () =>
      resolveShell({
        platform: process.platform,
        preference: getSettingsStore().load().runtimeShell,
        fileExists: existsSync,
        commandInPath: isCommandOnPath,
        programFiles: process.env.ProgramFiles,
        gitBinary: findGitBinary(),
        envShell: process.env.SHELL,
      }),
    spawn: (command, args, options) => spawn(command, [...args], options),
    // Los comandos del modelo tampoco ven ninguna clave del usuario (invariante de facturacion).
    commandEnv: () => scrubAgentEnv(process.env),
    killTree: (child) => killProcessTree(child, killTreeDeps),
    transcriptRoot: runtimeTranscriptRoot(),
    appendLine: (path, line) => appendFileSync(path, line, 'utf8'),
    mkdir: (path) => mkdirSync(path, { recursive: true }),
    readText: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    catalog: runtimeModelCatalog,
    mcpConnector: (cwd, broker) =>
      createMcpConnector({
        vault: { get: (id) => getSecretStore().get(id), set: (id, value) => getSecretStore().set(id, value) },
        logins: mcpLogins,
        baseEnv: () => scrubAgentEnv(process.env),
        cwd,
        elicit: (server, params, signal) => broker.request(server, params, signal),
        translate: getUiLanguageService().translate,
      }),
    toolAccess: (id) => getSettingsStore().load().runtimeToolAccess[id] ?? [],
  };
}

// Logins OAuth pendientes de los MCP del runtime propio, uno por servidor para toda la app (D3 de P-033).
const mcpLogins = new McpLoginRegistry({ openUrl: (url) => openOAuthUrl(url), newId: randomUUID });

// La pagina de login de un servidor MCP remoto (OAuth del runtime propio) se abre en el navegador del
// sistema cuando el usuario pulsa «Iniciar sesión». Se abre por OpenWithService: https, o http a esta máquina (H7).
async function openOAuthUrl(url: string): Promise<void> {
  await openWithService.openAuthorizationUrl(url);
}

// Ventana y herramientas de los modelos del runtime propio, con cache compartida entre sesiones (R5).
const runtimeModelCatalog = new ModelCatalog({ fetch: globalThis.fetch, now: Date.now });

// Transcripciones del runtime propio (P-032, ficha D3): de Mage, fuera de las cuentas de Claude.
function runtimeTranscriptRoot(): string {
  return join(app.getPath('userData'), 'runtime');
}

// Donde esta la transcripcion de una conversacion: la de la cuenta si existe y, si no, la del runtime
// propio. Una pestaña del runtime conserva su cuenta de Claude (los paneles que la usan siguen igual) y
// es aqui donde se encuentra su fichero. Los ids son UUID: no hay dos conversaciones con el mismo.
function conversationTranscriptPath(accountDir: string, cwd: string, sessionId: string): string {
  const own = resolveTranscriptPath(accountDir, cwd, sessionId);
  if (existsSync(own)) return own;
  const runtime = resolveTranscriptPath(runtimeTranscriptRoot(), cwd, sessionId);
  return existsSync(runtime) ? runtime : own;
}

// Lo que las herramientas del runtime leen y escriben del disco (fs/promises, asincrono: no bloquea main).
const runtimeFs = { stat, readFile, glob: glob as RuntimeEnv['fs']['glob'] };

// Layout de cuentas de un proveedor. Solo lo tiene quien autentica por CLI con config dir propio;
// pedirselo a un proveedor por api-key o externo es un error de programacion, no un caso a tragar.
function accountLayoutOf(adapter: ProviderAdapter): AccountLayout {
  if (adapter.auth.kind !== 'cli-oauth') {
    throw new Error(`El proveedor no gestiona cuentas por config dir (auth: ${adapter.auth.kind})`);
  }
  return adapter.auth.login.accounts;
}

// Adapter del CLI de un proveedor. Solo hay tres; el resto va por el runtime propio (sessionFactory.ts).
function buildAdapter(provider: string): ProviderAdapter {
  const writeMcpConfig = getMcpServices().writeClaudeMcpConfig;
  // La clave de una cuenta por API la pone SOLO el adapter de su CLI, y solo en el hijo de esa cuenta
  // (agentEnv.ts, excepcion 2). Las de suscripcion resuelven null.
  if (provider === 'claude') {
    return new ClaudeAdapter({
      writeMcpConfig,
      resolveApiKey: claudeApiKeyFor,
      testBaseUrl: () => process.env[TEST_ANTHROPIC_BASE_URL_ENV],
      isPackaged: () => app.isPackaged,
      log: mainLog,
    });
  }
  if (provider === AGY_PROVIDER_ID) return buildAgyAdapter();
  if (provider === CODEX_PROVIDER_ID) return buildCodexAdapter();
  throw new Error(`Proveedor sin CLI: ${JSON.stringify(provider)}`);
}

// Clave de una cuenta de Claude por API (null en las de suscripcion). Una cuenta de API nunca inicia
// sesion: si aparece un login del CLI en su dir, se avisa (no se ha medido que credencial preferiria).
function claudeApiKeyFor(dir: string): string | null {
  const key = getProviderAccounts().apiKeyFor('claude', dir);
  if (key !== null && existsSync(join(dir, '.credentials.json'))) {
    mainLog('warn', 'Una cuenta de Claude por API tiene un login del CLI en su carpeta: se usa su clave', { dir });
  }
  return key;
}

// Carpeta (en userData) del perfil de agy por suscripcion. Las cuentas por clave tienen el suyo.
const AGY_SUBSCRIPTION_PROFILE = 'agy-profile';

// Deja el perfil de agy listo ANTES de lanzar: enlaces a la casa del usuario y settings.json con las
// reglas imprescindibles mas las del usuario. Rutas LARGAS: con la 8.3 las reglas no casan (medido).
function prepareAgyProfile(profileDir: string, mode: AgyProfileMode): void {
  mkdirSync(profileDir, { recursive: true });
  const profile = realpathSync.native(profileDir);
  const settings = getSettingsStore().load();
  const paths = agyLinkedPaths(settings.agyLinkedPaths, process.platform === 'win32');
  linkAgyProfile(agyProfileLinksDeps(), { profileDir: profile, home: homedir(), paths });
  const extra = toAgyPermissionRules(settings.agyCommandRules);
  const content = agyProfileSettings({ mode, profileDir: profile, extra });
  writeAgyProfileSettings({ mkdir: (path) => mkdirSync(path, { recursive: true }), writeFile: (path, text) => writeFileSync(path, text, 'utf8') }, profile, content);
}

function agyProfileLinksDeps(): AgyProfileLinksDeps {
  return {
    links: linkService,
    isDirectory: (path) => existsSync(path) && statSync(path).isDirectory(),
    mkdir: (path) => mkdirSync(path, { recursive: true }),
    rename: renameSync,
    readFile: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    writeFile: (path, content) => writeFileSync(path, content, 'utf8'),
    now: () => Date.now(),
    log: (level, message, data) => mainLog(level, message, data),
  };
}

// --- Puente de instrucciones (grupo H) -------------------------------------------------------------

const instructionsFs: BridgeFs = { exists: existsSync, readFile: (path) => readFileSync(path, 'utf8') };
// El CLAUDE.md global que se puentea: el de la cuenta de Claude principal.
// ponytail: siempre ~/.claude; si el usuario solo tiene cuentas alternativas con su propio CLAUDE.md,
// resolver aqui la cuenta por defecto como sessionDefaults.ts.
const claudeUserDir = (): string => join(accountsHome(), '.claude');

function codexHomeFor(accountDir: string): string {
  return getProviderAccounts().find('codex', accountDir)?.home ?? join(accountsHome(), '.codex');
}

function agyProfileFor(accountDir: string): string {
  const entry = getProviderAccounts().find('agy', accountDir);
  return entry !== null ? entry.home : join(app.getPath('userData'), AGY_SUBSCRIPTION_PROFILE);
}

// Que es "el fichero propio" del CLI de una pestaña; null = el proveedor no lleva puente.
function bridgeSpecFor(provider: string, accountDir: string): BridgeSpec | null {
  if (provider === CODEX_PROVIDER_ID) return codexBridgeSpec(codexHomeFor(accountDir));
  if (provider === AGY_PROVIDER_ID) return agyBridgeSpec(agyProfileFor(accountDir));
  return null;
}

// GEMINI.md de una sesion de agy en una carpeta suya del temporal (nunca en el repo ni en el perfil).
// ponytail: no se barren; las limpia el SO con su temporal. Si pesan, barrerlas con scratchRetention.
function bridgeAgyInstructions(sessionId: string, cwd: string, profileDir: string, projectInstructions?: string): string | null {
  const files = resolveBridge(instructionsFs, { cwd, claudeUserDir: claudeUserDir(), spec: agyBridgeSpec(profileDir) });
  if (files.length === 0 && !projectInstructions) return null;
  const dir = join(tmpdir(), 'mage-agy-instructions', sessionId.replace(/[^A-Za-z0-9-]/g, '_'));
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'GEMINI.md'), [files.length === 0 ? '' : bridgeDocument(files), projectInstructions ?? ''].filter(Boolean).join('\n\n'), 'utf8');
  return realpathSync.native(dir);
}

function buildAgyAdapter(): AgyAdapter {
  return new AgyAdapter({
    spawnCommand: (args) => agySpawnCommand(args, { isPackaged: app.isPackaged, execPath: process.execPath, log: mainLog }),
    resolveApiAccount: (dir) => {
      const entry = getProviderAccounts().find('agy', dir);
      if (entry === null || entry.authKind !== 'api-key') return null;
      const apiKey = getProviderAccounts().apiKeyFor('agy', dir);
      return apiKey === null ? null : { profileDir: entry.home, apiKey };
    },
    // La suscripcion de una cuenta de Mage guarda su login en el fichero de token de SU perfil (ver AGY_FILE_TOKEN_ENV).
    resolveSubscriptionAccount: (dir) => {
      const entry = getProviderAccounts().find('agy', dir);
      return entry !== null && entry.authKind === 'subscription' ? { profileDir: entry.home } : null;
    },
    hasSubscriptionLogin: (profileDir) => existsSync(join(profileDir, ...AGY_TOKEN_PARTS)),
    // Sin cuenta registrada (conversaciones antiguas), el perfil comun de siempre: las reglas de Mage nunca tocan el settings.json real.
    subscriptionProfileDir: () => join(app.getPath('userData'), AGY_SUBSCRIPTION_PROFILE),
    prepareProfile: prepareAgyProfile,
    bridgeInstructions: bridgeAgyInstructions,
  });
}

function buildCodexAdapter(): CodexAdapter {
  return new CodexAdapter({
    spawnCommand: codexSpawn,
    resolveAccount: (dir) => {
      const entry = getProviderAccounts().find('codex', dir);
      if (entry === null) return null;
      mkdirSync(entry.home, { recursive: true }); // codex se niega a arrancar si CODEX_HOME no existe (medido)
      return { home: entry.home, apiKey: getProviderAccounts().apiKeyFor('codex', dir) };
    },
    resolveInstructions: (cwd, codexHome) =>
      resolveBridge(instructionsFs, { cwd, claudeUserDir: claudeUserDir(), spec: codexBridgeSpec(codexHome ?? join(accountsHome(), '.codex')) }),
    codexConfig: {
      path: (codexHome) => join(codexHome ?? join(accountsHome(), '.codex'), 'config.toml'),
      read: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
      warn: (message, data) => mainLog('warn', message, data),
    },
  });
}

// --- Sondeos gratis de los CLI (grupo E): ninguno abre un turno ---------------------------------

const CLI_PROBE_TIMEOUT_MS = 20_000;
const AGY_USAGE_TTL_MS = 180_000;
// Login de agy: la URL aparece en segundos; agy espera 60 s por el codigo (fijo, medido).
const AGY_LOGIN_URL_TIMEOUT_MS = 30_000;
const AGY_LOGIN_AUTH_TIMEOUT_MS = 60_000;
const AGY_LOGIN_POLL_MS = 250;
const AGY_LOGIN_SETTLE_MS = 3_000;
const AGY_LOGIN_EXIT_WAIT_MS = 3_000;
// Borrar la carpeta de una cuenta: Windows tarda en soltar los ficheros de un proceso recien cortado.
const RMRF_RETRIES = 10;
const RMRF_RETRY_DELAY_MS = 300;
const AGY_CONSOLE_INPUT_TIMEOUT_MS = 10_000;
const CODEX_LOGIN_TIMEOUT_MS = 10 * 60_000;
const CLI_PROBE_MAX_BUFFER = 4 * 1024 * 1024;

// stdout+stderr de un CLI lanzado sin shell y con el entorno saneado. Un exit distinto de 0 no es un
// fallo aqui: el oraculo de `--permission-mode` sale con 1 a proposito. null = no se pudo lanzar.
function runCliCapture(command: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<{ stdout: string; output: string } | null> {
  return new Promise((resolveRun) => {
    execFile(command, [...args], { env, timeout: CLI_PROBE_TIMEOUT_MS, windowsHide: true, maxBuffer: CLI_PROBE_MAX_BUFFER }, (err, stdout, stderr) => {
      if (err !== null && (err as NodeJS.ErrnoException).code === 'ENOENT') {
        mainLog('warn', 'No se pudo lanzar el CLI para un sondeo', { command, error: err.message });
        resolveRun(null);
        return;
      }
      resolveRun({ stdout: String(stdout), output: `${String(stdout)}${String(stderr)}` });
    });
  });
}

// `/usage` de una cuenta de agy con TTL (no gasta, pero es un proceso), POR CUENTA: cada una tiene su perfil y su
// login. verify:gui: MAGE_AGY_USAGE_FAKE=<fichero>.
const agyUsageCache = new Map<string, AgyUsageSnapshot>();
async function readAgyUsageCached(accountDir: string): Promise<AgyUsageSnapshot> {
  const cached = agyUsageCache.get(accountDir);
  if (cached !== undefined && Date.now() - cached.fetchedAt < AGY_USAGE_TTL_MS) return cached;
  const fresh = await readAgyUsage({
    now: () => Date.now(),
    runUsage: async () => {
      const fake = process.env.MAGE_AGY_USAGE_FAKE;
      if (fake !== undefined && fake.length > 0) return readFileSync(fake, 'utf8');
      const result = await runCliCapture(resolveAgyBinary(), AGY_USAGE_ARGS, agyAccountEnv(accountDir));
      if (result === null) throw new Error('No se pudo lanzar agy');
      return result.stdout;
    },
  });
  agyUsageCache.set(accountDir, fresh);
  return fresh;
}

// Entorno con el que se lanza agy para una cuenta de suscripcion registrada: su perfil y el marcador de token en fichero.
function agyAccountEnv(accountDir: string): NodeJS.ProcessEnv {
  const entry = getProviderAccounts().find('agy', accountDir);
  if (entry === null || entry.authKind !== 'subscription') throw new Error(`Cuenta de agy por suscripcion no valida: ${accountDir}`);
  return { ...scrubAgentEnv(process.env), USERPROFILE: entry.home, HOME: homedir(), ...AGY_FILE_TOKEN_ENV };
}

// Modos de permiso leidos de cada CLI, una vez por ejecucion de Mage (no cambian sin actualizar el CLI).
let permissionModesPromise: Promise<PermissionModesByProvider> | null = null;
let permissionModesProbed: PermissionModesByProvider | null = null;
function loadPermissionModes(): Promise<PermissionModesByProvider> {
  // verify:gui no lanza ningun CLI (MAGE_SKIP_MODEL_PROBE): ahi manda la lista fija de Mage.
  if (process.env.MAGE_SKIP_MODEL_PROBE === '1') return Promise.resolve({ claude: null, codex: null });
  permissionModesPromise ??= probePermissionModes({
    runClaudeOracle: async () => {
      const result = await runCliCapture(resolveClaudeBinary(), ['-p', '--permission-mode', PERMISSION_MODE_ORACLE_VALUE], scrubAgentEnv(process.env));
      return result?.output ?? null;
    },
    readCodexProfiles: () => readCodexPermissionProfiles(),
  }).then((modes) => {
    permissionModesProbed = modes;
    mainLog('info', 'Modos de permiso leidos de los CLI', modes);
    return modes;
  });
  return permissionModesPromise;
}

function isKnownPermissionMode(provider: string, mode: string): boolean {
  return isKnownPermissionModeFor(provider, mode, permissionModesProbed);
}

// Cómo lanzar el CLI de Codex desde main: `MAGE_CODEX_BIN` puede ser el app-server falso de verify:gui, nunca con la app
// empaquetada.
function codexSpawn(args: readonly string[]): CodexSpawnCommand {
  return codexSpawnCommand(args, { isPackaged: app.isPackaged, execPath: process.execPath, log: mainLog });
}

// `permissionProfile/list` de un app-server de codex con un CODEX_HOME de Mage (nunca el del usuario):
// los perfiles integrados no dependen de la cuenta (medido sin cuenta). null si no hay codex o no contesta.
async function readCodexPermissionProfiles(): Promise<unknown> {
  if (findCodexBinary() === null) return null;
  const home = join(app.getPath('userData'), 'codex-probe');
  mkdirSync(home, { recursive: true });
  const codex = codexSpawn(['app-server']);
  const child = spawn(codex.command, codex.args, { env: { ...scrubAgentEnv(process.env), ...codex.env, CODEX_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  return new Promise((resolveList) => {
    let buffer = '';
    const done = (value: unknown): void => {
      clearTimeout(timer);
      killProcessTree(child, defaultKillTreeDeps());
      resolveList(value);
    };
    const timer = setTimeout(() => done(null), CLI_PROBE_TIMEOUT_MS);
    child.on('error', () => done(null));
    logStdinErrors(child, mainLog, 'codex-permission-probe');
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) answerCodexProbeLine(child.stdin, safeJson(line), done);
    });
    child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'mage', version: app.getVersion() }, capabilities: { experimentalApi: true } } })}\n`);
  });
}

function answerCodexProbeLine(stdin: NodeJS.WritableStream, message: { id?: unknown; result?: unknown } | null, done: (value: unknown) => void): void {
  if (message?.id === 1) {
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized' })}\n`);
    stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'permissionProfile/list', params: {} })}\n`);
  }
  if (message?.id === 2) done(message.result ?? null);
}

function safeJson(line: string): { id?: unknown; result?: unknown } | null {
  try {
    return JSON.parse(line) as { id?: unknown; result?: unknown };
  } catch {
    return null; // una linea de aviso del CLI no es una respuesta
  }
}

let codexLoginSingleton: CodexLoginService | null = null;
function getCodexLogin(): CodexLoginService {
  codexLoginSingleton ??= new CodexLoginService({
    spawnAppServer: (codexHome) => {
      const codex = codexSpawn(['app-server']);
      return spawn(codex.command, codex.args, { env: { ...scrubAgentEnv(process.env), ...codex.env, CODEX_HOME: codexHome }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    },
    openUrl: (url) => openWithService.openExternal(url),
    killTree: (child) => {
      killProcessTree(child, defaultKillTreeDeps());
    },
    log: mainLog,
    timeoutMs: CODEX_LOGIN_TIMEOUT_MS,
  });
  return codexLoginSingleton;
}

// Cuentas que no son la suscripcion de Claude (grupo E): registro en userData, claves en la boveda.
let providerAccountsSingleton: ProviderAccountService | null = null;
function getProviderAccounts(): ProviderAccountService {
  if (providerAccountsSingleton === null) {
    providerAccountsSingleton = new ProviderAccountService({
      filePath: join(app.getPath('userData'), 'provider-accounts.json'),
      homedir: accountsHome(),
      userDataDir: app.getPath('userData'),
      vault: getSecretStore(),
      exists: existsSync,
      readFile: (path) => readFileSync(path, 'utf8'),
      writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
      rename: renameSync,
      removeFile: (path) => rmSync(path, { force: true }),
      tempSuffix: () => randomUUID(),
      mkdir: (path) => mkdirSync(path, { recursive: true }),
      rmrf: (path) => rmSync(path, { recursive: true, force: true, maxRetries: RMRF_RETRIES, retryDelay: RMRF_RETRY_DELAY_MS }),
      createClaudeDir: (name) => accountService.createAccount(name),
      deleteClaudeDir: (dir) => accountService.deleteAccount(dir),
    });
  }
  return providerAccountsSingleton;
}

// Todas las cuentas: las de Claude descubiertas en disco (marcadas si son de API) y las del registro.
function listAllAccounts(): readonly AccountInfo[] {
  const accounts = getProviderAccounts().list(accountService.listAccounts());
  for (const account of accounts) {
    if (account.providerId === 'claude' && account.authKind === 'subscription') trackLoginStatus(account.configDir, account);
  }
  return getCodexAccountCatalog().list(accounts);
}

function isAgyInstalledCached(): boolean {
  const nowMs = Date.now();
  if (agyProbe === null || nowMs - agyProbe.atMs > AGY_PROBE_TTL_MS) agyProbe = { atMs: nowMs, installed: findAgyBinary() !== null };
  return agyProbe.installed;
}

let codexAccountCatalog: CodexAccountCatalog | null = null;
function getCodexAccountCatalog(): CodexAccountCatalog {
  codexAccountCatalog ??= new CodexAccountCatalog({
    probe: (home) => probeCodexAccount(codexAccountProbeDeps(), { home, includeApps: false }), now: Date.now,
    onError: (reason) => mainLog('warn', 'No se pudo confirmar el login de Codex', { reason: renderForLog(reason) }),
  });
  return codexAccountCatalog;
}

function codexAccountProbeDeps(): import('./accounts/codexAccountProbe').CodexAccountProbeDeps {
  return { timeoutMs: CLI_PROBE_TIMEOUT_MS, spawnProbe: (home) => {
    const codex = codexSpawn(['app-server']);
    const child = spawn(codex.command, codex.args, {
      env: { ...scrubAgentEnv(process.env), ...codex.env, CODEX_HOME: home }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
    });
    child.stderr.resume(); // Consumir sin registrar: puede llevar detalles OAuth.
    return {
      onStdout: (listener) => { child.stdout.setEncoding('utf8'); child.stdout.on('data', listener); },
      onExit: (listener) => { child.on('exit', listener); child.on('error', listener); },
      onError: (listener) => { child.on('error', listener); child.stdin.on('error', listener); },
      writeLine: (line) => { child.stdin.write(`${line}\n`); }, endInput: () => child.stdin.end(),
      killTree: () => { killProcessTree(child, defaultKillTreeDeps()); },
    };
  } };
}

// ¿Puede una sesion lanzarse con este dir de cuenta? Un config dir de Claude bajo HOME, o una cuenta
// del registro (CODEX_HOME de codex, perfil de agy por clave). Nunca una ruta arbitraria por IPC.
function isLaunchableAccountDir(dir: string): boolean {
  if (isManagedAccountConfigDir(dir)) return true;
  return getProviderAccounts().find('codex', dir) !== null || getProviderAccounts().find('agy', dir) !== null;
}

// Guarda de `SessionCreate`. Un proveedor del runtime propio (P-032) no corre bajo ninguna cuenta: basta
// con que exista en los ajustes; la carpeta, como siempre, tiene que ser de confianza.
function assertLaunchable(params: CreateSessionParams): void {
  if (runsOnMageRuntime(params.provider)) {
    if (!getSettingsStore().load().customProviders.some((provider) => provider.id === params.provider)) {
      throw new UserFacingError(localized('errors.app.providerNotConfigured', { provider: params.provider }));
    }
  } else if (!isLaunchableAccountDir(params.accountDir)) {
    throw new Error(`Cuenta no valida para lanzar un agente: ${params.accountDir}`);
  }
  // Sin cuenta de Claude detras no hay confianzas del CLI que leer: solo las de Mage.
  const ownOnly = runsOnMageRuntime(params.provider) && !isManagedAccountConfigDir(params.accountDir);
  const trusted = isFolderTrusted(params.cwd, ownOnly ? '' : params.accountDir);
  if (!trusted) throw new UserFacingError(localized('errors.app.folderNotTrusted', { cwd: params.cwd }));
}

// ¿Tiene la cuenta de Claude con que autenticar? Login del CLI (.credentials.json) o clave de API en la
// boveda (una cuenta de API nunca inicia sesion).
function hasClaudeLogin(accountDir: string): boolean {
  if (existsSync(join(accountDir, '.credentials.json'))) return true;
  const entry = getProviderAccounts().find('claude', accountDir);
  return entry !== null && entry.authKind === 'api-key' && getProviderAccounts().apiKeyFor('claude', accountDir) !== null;
}

// Servicio "abrir con": revelar en el gestor de archivos y guardar-como (copiar) los ficheros que
// generan las tools. Toda la especificidad de SO/electron queda inyectada aqui (DI, testable).
const openWithService = new OpenWithService({
  reveal: (path) => shell.showItemInFolder(path),
  showSaveDialog: async (defaultName) => {
    const options = { defaultPath: defaultName };
    const parent = liveMainWindow();
    const result = parent !== null ? await dialog.showSaveDialog(parent, options) : await dialog.showSaveDialog(options);
    return result.canceled || !result.filePath ? null : result.filePath;
  },
  copyFile: (src, dest) => copyFileSync(src, dest),
  fileExists: existsSync,
  openPath: (path) => shell.openPath(path),
  openExternal: (url) => shell.openExternal(url),
  platform: process.platform,
  // Solo se leen de aqui las rutas de instalacion de navegadores (ventana privada del alta, 9.2).
  env: process.env,
  // detached + unref: la terminal sobrevive a Mage; stdio ignorado. `cwd` fija el directorio inicial.
  spawnDetached: (command, args, cwd) => {
    const child = spawn(command, [...args], { detached: true, stdio: 'ignore', cwd });
    child.unref();
  },
  isCommandAvailable: isCommandOnPath,
});

// Dialogo nativo de abrir fichero (la ruta la elige main, nunca el renderer). null = cancelado.
async function pickNativeFile(filters: Electron.FileFilter[]): Promise<string | null> {
  const options = { properties: ['openFile' as const], filters };
  const parent = liveMainWindow();
  const result = parent !== null ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled || result.filePaths.length === 0 ? null : (result.filePaths[0] ?? null);
}

// Servicios de cuentas: LinkService (enlaces por SO), AccountService (descubre/crea cuentas en disco;
// solo expone datos seguros). DI con FS real y reloj del sistema. readJson tolera fichero ausente/JSON
// invalido (frontera segura).
// El log va al LogBus: una carpeta compartida que dejo de estar enlazada (p.ej. porque una sesion
// del CLI la recreo como dir real) tiene que ser VISIBLE, no un no-op silencioso.
const linkService = new LinkService(defaultLinkDeps(mainLog));
const accountService = new AccountService({
  // El layout de cuentas ya no vive dentro de AccountService: lo declara el ProviderAdapter (9.1).
  // Hoy el unico proveedor con multicuenta gestionada por Mage es Claude; cuando otro la tenga,
  // aqui se elegira el suyo y AccountService no cambia una linea.
  layout: accountLayoutOf(new ClaudeAdapter()),
  homedir: accountsHome(),
  listHome: () => readdirSync(accountsHome()),
  listDir: (path) => (existsSync(path) ? readdirSync(path) : []),
  isDirectory: (path) => tryIsDirectory(path),
  exists: existsSync,
  readJson: (path) => tryReadJson(path),
  mkdir: (path) => mkdirSync(path, { recursive: true }),
  // Escritura PLANA a proposito (NO writeFileAtomic): trunca in situ y preserva los hard links del
  // settings.json compartido entre instalaciones. Ver la invariante en AccountService.seedSettings.
  writeFile: (path, content) => writeFileSync(path, content),
  rmrf: (path) => rmSync(path, { recursive: true, force: true, maxRetries: RMRF_RETRIES, retryDelay: RMRF_RETRY_DELAY_MS }),
  // Convergencia de credenciales cuenta <-> perfil privado (grupo G). Antes esto era un hard link,
  // sobre la premisa de que el CLI reescribe el fichero in-place sobre el mismo inode: se comprobo en
  // disco que es FALSO (tmp+rename -> inode nuevo -> el enlace muere en silencio y los dos lados
  // divergen). Ahora se COPIA el lado con el token vigente; ver credentialsConvergence.ts.
  copyCredentialsFile: (from, to) => copyCredentialsFile(from, to),
  now: () => Date.now(),
  linkService,
  log: mainLog,
});
// Historial de conversaciones en disco (M2.6). Lee prefijos de los .jsonl bajo projects/ de la cuenta.
// Solo FS de lectura.
const conversationFsDeps: ConversationsDeps = {
  exists: existsSync,
  listDir: (path) => readdirSync(path),
  isDirectory: (path) => tryIsDirectory(path),
  statFile: (path: string) => {
    const stat = statSync(path);
    return { mtimeMs: stat.mtimeMs, sizeBytes: stat.size };
  },
  readPrefix: readHeadText,
  readSuffix: readTailText,
  runtimeProjectsDir: () => join(runtimeTranscriptRoot(), 'projects'),
};
const conversationsService = new ConversationsService(conversationFsDeps);
// Historial de las cuentas de Codex: sus rollouts, medidos con codex-cli 0.160.0.
// El tercer argumento titula una copia de «Guardar una copia antes» (U3) como «Copia de …»; `getRewindState` es lazy y solo se llama al listar.
const codexHistory = new CodexHistoryService(conversationFsDeps, mainLog, (id, title) => (getRewindState().copyOrigin(id) === null ? title : getUiLanguageService().translate('chat.rewind.copyTitle', { title })));
// Historial de agy: las bases SQLite de los perfiles con los que Mage lo lanza (resumibles con `--conversation`).
const agyHistory = new AgyHistoryService(createAgySqliteStore(), mainLog);

// FS del fichero de credenciales, compartido por los DOS escritores del token: el login y la
// renovacion de sesion. 0600 en el tmp ANTES del rename (no tras publicar el fichero final): cierra la
// ventana TOCTOU en la que el token OAuth quedaba mundo-legible en POSIX entre el write y el chmod600.
const credentialsDeps = {
  readJson: (path: string) => tryReadJson(path),
  writeFileAtomic: (path: string, content: string) => writeFileAtomic(path, content, 0o600),
  chmod600,
  exists: existsSync,
};

// Login OAuth EMBEBIDO (M3, Decision 9): ventana propia dentro de Mage + captura del callback en un
// servidor local; TODA la red (exchange/profile/roles) ocurre aqui en main. DI con FS/red/crypto
// reales. SEGURIDAD: es el UNICO writer del token en disco (.credentials.json 0600 + oauthAccount de
// .claude.json), replicando el formato del CLI; nunca loguea/emite el token (el resultado es SAFE).
// Login por el CLI (Fase 9.2): Mage spawnea `claude auth login`, abre su URL en ventana privada y
// relaya el *code*. **Mage ya no toca el token**: lo escribe el CLI, que es lo que exige la pagina
// legal de Anthropic (su puerto seguro esta redactado alrededor del binario sin modificar).
//
// El subcomando y la variable de config dir NO estan cableados aqui: los declara el adapter del
// proveedor en su `AuthModel` (9.1), y estan MEDIDOS contra el binario real.
// Ruta que no existe en ningun SO. `BROWSER` apuntando aqui SUPRIME que el CLI abra el navegador
// (medido el 2026-09-11 y re-medido el 2026-09-14), que es lo que deja a Mage abrir la URL en
// ventana PRIVADA en su lugar.
const NO_BROWSER_PATH =
  process.platform === 'win32' ? 'C:\\mage-no-browser\\nope.exe' : '/nonexistent/mage-no-browser';
const claudeAuth = new ClaudeAdapter().auth;
const cliLogin =
  claudeAuth.kind === 'cli-oauth'
    ? claudeAuth.login
    : (() => {
        throw new Error(`El proveedor de cuentas no autentica por CLI (auth: ${claudeAuth.kind})`);
      })();
// Config dir del login en curso: al confirmarse, se sondean los modelos de esa cuenta (P-026 2.4).
let loginConfigDir: string | null = null;
const cliLoginService = new CliLoginService({
  log: authLogFn,
  spawnLogin: (configDir, email) => spawnCliLogin(configDir, email),
  readAuthStatus: (configDir) => readCliAuthStatus(configDir),
  openPrivate: (url) => openWithService.openPrivate(url),
  validateConfigDir: (configDir) => isManagedAccountConfigDir(configDir),
});

// Entorno del CLI de login: el config dir de la cuenta y NADA de credenciales heredadas. Se usa el
// mismo saneo que para un agente (`scrubAgentEnv`), porque el riesgo es el mismo: un
// `ANTHROPIC_AUTH_TOKEN` o un `ANTHROPIC_BASE_URL` del entorno desactivarian el OAuth o
// redirigirian el Bearer a otro sitio.
//
// `BROWSER` apunta a una ruta inexistente A PROPOSITO (medido el 2026-09-11 y el 2026-09-14): eso
// SUPRIME la apertura del navegador por parte del CLI y deja que Mage abra la URL en ventana
// PRIVADA. Sin esto el CLI abriria el navegador por defecto, donde una sesion ya iniciada daria de
// alta la cuenta equivocada.
function cliLoginEnv(configDir: string): NodeJS.ProcessEnv {
  return {
    ...scrubAgentEnv(process.env),
    [cliLogin.accounts.configDirEnvVar]: configDir,
    BROWSER: NO_BROWSER_PATH,
  };
}

function spawnCliLogin(configDir: string, email: string | null): CliLoginProcess {
  const args = [...cliLogin.loginArgs, ...(email === null ? [] : ['--email', email])];
  const child = spawn(resolveClaudeBinary(), args, {
    env: cliLoginEnv(configDir),
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  logStdinErrors(child, mainLog, 'claude-login');
  return {
    // La URL puede salir por cualquiera de los dos: se escuchan ambos.
    onOutput: (listener: (chunk: string) => void) => {
      child.stdout.on('data', listener);
      child.stderr.on('data', listener);
    },
    onExit: (listener: (code: number | null) => void) => {
      child.on('exit', listener);
    },
    writeLine: (text: string) => {
      child.stdin.write(`${text}\n`);
    },
    kill: () => child.kill(),
  };
}

// `auth status --json` contra un config dir concreto. MEDIDO: responde sin TTY y trae
// {loggedIn, email, orgName}. Nunca lanza hacia fuera: una salida vacia ya significa "no se sabe",
// y el servicio la trata como fallo explicito.
function readCliAuthStatus(configDir: string): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(resolveClaudeBinary(), ['auth', 'status', '--json'], {
      env: cliLoginEnv(configDir),
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => (output += chunk));
    child.on('error', () => resolve(''));
    child.on('close', () => resolve(output));
  });
}

// Renovacion de sesion para el panel de Uso. Quien renueva normalmente es el CLI al correr un turno;
// esto cubre la cuenta inactiva, que es justo la que quieres consultar y la unica que da 401.
// HOME de prueba (verify:gui): las cuentas son de prueba y su token no sale a la red (ver `os/testHome.ts`).
const accountsFetch = accountsFetchFor(decideTestHome({ env: process.env, isPackaged: app.isPackaged }), fetch);
const tokenRefreshService = new TokenRefreshService({
  fetch: accountsFetch,
  readOauthBlock: (configDir) => readOauthBlock(configDir),
  writeOauthBlock: (configDir, oauth) => writeCredentials(configDir, oauth, credentialsDeps),
  now: () => Date.now(),
  log: authLogFn,
});

// Servicios de uso/estado (M1.3). SEGURIDAD: UsageService es el UNICO que lee el token OAuth, y solo
// para el header Authorization del endpoint de uso; nunca lo loguea/emite. readAccessToken se llama en
// cada miss de cache (el CLI puede refrescar el fichero). El User-Agent lleva la version del CLI
// (imprescindible o el endpoint devuelve 429); se resuelve una vez y cachea. fetch es el global de
// Node 22 (toda la red va en main: la CSP del renderer es connect-src 'self').
const usageService = new UsageService({
  fetch: accountsFetch,
  readAccessToken: (configDir) => readAccessToken(configDir),
  now: () => Date.now(),
    // Getter, no valor: `claudeUserAgent()` hace un `execFileSync` del binario para leer su version
    // (27-39 ms medidos) y se evaluaba al CONSTRUIR el servicio, o sea antes de `whenReady`. Con el
    // getter se paga en la primera consulta de uso, y la propia funcion ya cachea.
    get userAgent() {
      return claudeUserAgent();
    },
  // Un 401 (sesion caducada) no falla: se intenta renovar una vez y, si no cuaja, se sirve el ultimo
  // uso conocido. Sin traza, esa degradacion seria invisible — y es justo la que explica por que el
  // panel no se actualiza.
  log: (level, message) => mainLog(level, message),
  // Dev no añade otro renovador de Mage a los tokens de HOME compartidos con la instalada.
  refreshSession: isDev ? undefined : (configDir) => tokenRefreshService.refresh(configDir),
});
// Artifacts de las cuentas de Claude por suscripcion (lista y lectura), con la misma credencial y renovacion que el
// uso. El token solo sale de main en la cabecera hacia api.anthropic.com; con el HOME de prueba, la red esta cerrada.
const frameClient = new FrameClient({
  fetch: accountsFetch,
  readAccessToken: (configDir) => readAccessToken(configDir),
  refreshSession: isDev ? undefined : (configDir) => tokenRefreshService.refresh(configDir),
  get cliVersion() {
    return resolveClaudeVersion();
  },
  sessionId: randomUUID(),
});
const artifactsService = new ArtifactsService({ client: frameClient, now: () => Date.now() });
const artifactThumbnails = new ArtifactThumbnails({ service: artifactsService, client: frameClient });
// Dictado por voz de las cuentas de Claude por suscripción. El token solo sale de main, en las cabeceras hacia
// api.anthropic.com. Con el HOME de prueba no hay red salvo el servidor falso de loopback (`MAGE_TEST_VOICE_URL`).
const voiceEndpointDecision = decideVoiceEndpoint({
  value: process.env[TEST_VOICE_URL_ENV],
  isPackaged: app.isPackaged,
  testHome: decideTestHome({ env: process.env, isPackaged: app.isPackaged }) ?? undefined,
});
if (voiceEndpointDecision.ignored !== undefined) {
  mainLog('warn', 'Se ignora la URL de pruebas del dictado', { reason: voiceEndpointDecision.ignored });
}
function watchWebContents(senderId: number, release: () => void): void {
  const contents = webContents.fromId(senderId);
  if (contents === undefined || contents.isDestroyed()) return release();
  // Destruirse y recargarse sueltan el flujo; el que no ocurra deja de escuchar para no acumular oyentes.
  const once = (): void => {
    contents.off('destroyed', once);
    contents.off('did-start-loading', once);
    release();
  };
  contents.on('destroyed', once);
  contents.on('did-start-loading', once);
}
const voiceService = new VoiceService({
  accountDirs: () => claudeOauthAccountDirs(listAllAccounts()),
  readAccessToken: (configDir) => readAccessToken(configDir),
  readOauthExpiry: (configDir) => readOauthBlock(configDir)?.expiresAt ?? null,
  // Dev no añade otro renovador de Mage a los tokens de HOME compartidos con la instalada.
  refreshSession: isDev ? undefined : (configDir) => tokenRefreshService.refresh(configDir),
  cliVersion: () => resolveClaudeVersion(),
  uiLanguage: () => getUiLanguageService().current().language,
  ensureMicrophoneAccess: () => ensureMicrophoneAccess({ platform: process.platform, systemPreferences }),
  endpoint: voiceEndpointDecision.endpoint,
  fetch,
  createSocket: createNodeVoiceSocket,
  timers: { setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout) },
  now: () => Date.now(),
  newStreamId: () => randomUUID(),
  emit: (senderId, event) => {
    const contents = webContents.fromId(senderId);
    if (contents !== undefined && !contents.isDestroyed()) contents.send(VOICE_EVENT_CHANNEL, event);
  },
  watchSender: watchWebContents,
  log: mainLog,
});
const apiUsageStore = new ApiUsageStore({
  read: () => {
    const path = join(app.getPath('userData'), 'api-usage.json');
    return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) as unknown : null;
  },
  write: (file) => writeAtomic(fileSystemDeps(), join(app.getPath('userData'), 'api-usage.json'), JSON.stringify(file)),
  now: () => Date.now(),
});
const statusService = new StatusService({ fetch, now: () => Date.now() });

// «Cuentas y consumo» (P-038 V11). Caché en userData: por transcripción, hasta qué byte se leyó y lo que sumaba.
const USAGE_HISTORY_FILE = 'usage-history.json';
// Un rollout comprimido que no se puede leer se salta del consumo; se avisa una vez por fichero (el sondeo se repite).
const warnedUsageRollouts = new Set<string>();
function warnUsageRolloutOnce(path: string, error: Error): void {
  if (warnedUsageRollouts.has(path)) return;
  warnedUsageRollouts.add(path);
  mainLog('warn', 'Rollout comprimido ilegible: no cuenta en el consumo', { path, error: error.message });
}
const usageHistoryService = new UsageHistoryService({
  roots: usageHistoryRoots,
  listTranscripts: (root, format) => listTranscriptsOf(root, format, warnUsageRolloutOnce),
  readAgySteps: (path) => createAgySqliteStore().readSteps(path),
  readRange,
  loadCache: () => {
    const path = join(app.getPath('userData'), USAGE_HISTORY_FILE);
    return parseUsageHistoryCache(existsSync(path) ? readFileSync(path, 'utf8') : null, (message, data) => mainLog('warn', message, data));
  },
  saveCache: (cache) => writeAtomic(fileSystemDeps(), join(app.getPath('userData'), USAGE_HISTORY_FILE), JSON.stringify(cache)),
  accountIds: () => listAllAccounts().map((account) => account.configDir),
  accountOf: (sessionId) => {
    const prefs = getConversationIndexStore().loadPrefs(sessionId);
    return prefs?.hostOwnerAccountId ?? prefs?.accountId;
  },
  now: () => Date.now(),
  offsetMinutes: () => -new Date().getTimezoneOffset(),
  log: (level, message, data) => mainLog(level, message, data),
});

// Los `projects/` de Claude: el pozo común (las cuentas lo comparten enlazado: se resuelve para no contarlo dos veces) y
// el perfil privado de cada cuenta, cuyas conversaciones son de esa cuenta.
function usageHistoryRoots(): readonly TranscriptRoot[] {
  const seen = new Set<string>();
  const roots: TranscriptRoot[] = [];
  const add = (dir: string, ownerAccountId?: string, format?: 'codex' | 'agy'): void => {
    if (!existsSync(dir)) return;
    const key = canonicalPath(dir).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    roots.push({ dir, ...(ownerAccountId === undefined ? {} : { ownerAccountId }), ...(format === undefined ? {} : { format }) });
  };
  for (const account of listAllAccounts()) {
    // Codex (P-039 F2): cada cuenta es su CODEX_HOME y sus registros son suyos.
    if (account.providerId === 'codex') add(join(account.configDir, 'sessions'), account.configDir, 'codex');
    // agy (P-039 F3): las conversaciones de su perfil y, si es de suscripción, las del agy propio del usuario, que gastan de
    // la misma suscripción (como el historial). Una carpeta ya vista no se cuenta dos veces.
    const agyProfile = account.providerId === 'agy' ? agyProfileOfAccount(account.configDir) : null;
    if (agyProfile !== null) for (const profile of [agyProfile, ...agyExternalProfileOf(account.configDir)]) add(join(profile, ...AGY_CONVERSATIONS_DIR), account.configDir, 'agy');
    if (account.providerId !== 'claude') continue;
    add(join(account.configDir, 'projects'));
  }
  return roots;
}

// Foto de las ventanas de la suscripción para el histórico. Una ventana a 0 sin hora de reset es «sin dato».
function recordUsageWindows(accountId: string, info: UsageInfo | null): void {
  if (info === null) return;
  const pctOf = (window: UsageInfo['fiveHour']): number | null => (window.resetsAt === null && window.utilization === 0 ? null : window.utilization);
  usageHistoryService.recordWindows(accountId, { fiveHourMax: pctOf(info.fiveHour), sevenDayMax: pctOf(info.sevenDay) });
}

// Mercado de temas Open VSX (M3): busca/trae temas de color de VS Code. Solo lee datos de tema
// (colores); nunca ejecuta codigo de la extension. La red va en main (CSP del renderer 'self').
const themeMarketService = new ThemeMarketService({ fetch, warn: (message) => console.warn(message) });

// Servicio de transcripciones (M2.2.1): lee ~/.claude*/projects/**/*.jsonl en streaming. No
// conoce IPC ni cancelacion por transcriptId: eso lo orquesta registerIpcHandlers con un
// AbortController por lectura en curso (openTranscriptControllers).
const transcriptService = new TranscriptService({
  exists: existsSync,
  sizeOf: (path) => (existsSync(path) ? rolloutSizeBytes(path) : -1),
  // Un rollout de Codex comprimido (.zst) se sirve descomprimido desde memoria; el resto, del disco.
  createReadStream: (path, start) =>
    isCompressedRollout(path) ? createRolloutStream(path, start) : createReadStream(path, { encoding: 'utf8', ...(start === undefined ? {} : { start }) }),
});
// Un AbortController por transcriptId en curso; se limpia solo al terminar o al cancelar.
const openTranscriptControllers = new Map<string, AbortController>();

// Servicio de memoria (M2.2.4): lee los .md de <cuenta>/projects/<cwd-encoded>/memory/. Solo FS; el
// parseo (frontmatter/wikilinks) vive en el renderer (memoryView.ts).
const memoryService = new MemoryService({
  exists: existsSync,
  readdir: (dir) => readdirSync(dir),
  readFile: (path) => readFileSync(path, 'utf8'),
});
// Nombres de dir de config de Claude bajo HOME: .claude, .claude-<algo>, .claude<digitos> (mismo
// patron que accountService.CONFIG_DIR_PATTERN; duplicado aqui a proposito: es el whitelisting de
// IPC, una frontera de seguridad distinta de la logica de cuentas).
const ACCOUNT_DIR_PATTERN = /^\.claude(-.*|\d*)$/;

// Verifica que una ruta (transcripcion o carpeta de memoria) cae bajo <cuenta>/projects/ de alguna
// cuenta gestionada bajo HOME (nunca una ruta arbitraria via IPC). No exige que exista (eso lo validan los servicios al leer).
function isUnderManagedProjects(targetPath: string): boolean {
  const resolved = resolve(targetPath);
  // Las transcripciones del runtime propio (P-032, ficha D3) viven en userData/runtime/projects.
  if (isPathUnder(join(runtimeTranscriptRoot(), 'projects'), resolved)) return true;
  // Comparacion por `pathEquals` y no por `startsWith` crudo (B13f): en Windows las rutas no
  // distinguen mayusculas, asi que una ruta con la unidad en minusculas se rechazaba con
  // `bad_request_invalid_config_dir`. `pathEquals` ya resuelve eso, y solo en win32.
  if (!isInsideHome(resolved)) return false;
  const segments = resolved.slice(accountsHome().length).split(sep).filter(Boolean);
  if (segments.length < 2 || !ACCOUNT_DIR_PATTERN.test(segments[0] ?? '')) return false;
  return segments[1] === 'projects';
}

// Verifica que una ruta cae bajo <cuenta>/plans/ de alguna cuenta
// gestionada bajo HOME. Es donde el CLI escribe los PLANES del modo plan, que no viven bajo el cwd de
// ninguna conversacion: sin esta raiz, el panel de Ficheros listaba el plan y luego se negaba a abrirlo
// ("el fichero está fuera de la carpeta de la conversación" — reporte del usuario).
//
// SOLO `plans`, nunca el config dir entero: ahi tambien vive `.credentials.json`, y abrir un canal de
// lectura de fichero arbitrario sobre el directorio de la cuenta seria regalar las credenciales.
function isUnderManagedPlans(targetPath: string): boolean {
  const rest = segmentsInsideManagedConfigDir(targetPath);
  return rest !== null && rest[0] === 'plans' && rest.length >= 2;
}

// Tercera raiz (P-028, 15): la MEMORIA del CLI, `<cuenta>/projects/<slug>/memory/…`. Un tercio de los ficheros que el panel no abria eran estos `.md`. Anclada por estructura
// como `plans`: solo el subdirectorio `memory` de un proyecto, nunca `projects` entero (ahi viven las
// transcripciones de todas las conversaciones).
function isUnderManagedMemory(targetPath: string): boolean {
  const rest = segmentsInsideManagedConfigDir(targetPath);
  return rest !== null && rest[0] === 'projects' && rest[2] === 'memory' && rest.length >= 4;
}

// Segmentos de la ruta DENTRO del config dir de una cuenta gestionada, o null si no cuelga de ninguna.
// Es la base comun de las raices ancladas por estructura.
function segmentsInsideManagedConfigDir(targetPath: string): readonly string[] | null {
  const resolved = resolve(targetPath);
  if (!isInsideHome(resolved)) return null;
  const segments = resolved.slice(accountsHome().length).split(sep).filter(Boolean);
  if (!ACCOUNT_DIR_PATTERN.test(segments[0] ?? '')) return null;
  return segments.slice(1);
}

// Ficheros de fuera del cwd que el usuario aprobo abrir EN ESTA EJECUCION (P-028, 15). En memoria a
// proposito: la aprobacion es por fichero y por ejecucion. Clave canonica (8.3 resuelto y, en win32,
// sin mayusculas), la misma que se consulta al leer.
const approvedOutsidePaths = new Set<string>();

function approvalKey(targetPath: string): string {
  const canonical = canonicalPath(targetPath);
  return process.platform === 'win32' ? canonical.toLowerCase() : canonical;
}

// Ficheros que las conversaciones de esta ejecucion han tocado con una herramienta (Ficheros los abre sin preguntar).
// Se alimenta de los eventos en vivo y de las transcripciones que main ya lee, antes de que lleguen al renderer.
const touchedPaths = new TouchedPathRegistry({ canonicalKey: approvalKey });

// Esquema de solo lectura con el que Ficheros pinta imágenes y PDF (ver files/mediaProtocol.ts). El registro de
// privilegios tiene que ir ANTES de `ready`; el manejador se instala después, en la sesión por defecto.
const mediaTokens = new MediaTokenRegistry();
protocol.registerSchemesAsPrivileged([
  { scheme: MEDIA_SCHEME, privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
]);

function installMediaProtocol(): void {
  session.defaultSession.protocol.handle(
    MEDIA_SCHEME,
    createMediaHandler({
      registry: mediaTokens,
      realPathOf: resolvedPath,
      // Streaming desde el descriptor del fichero ya resuelto: lo que se comprueba y lo que se sirve es el mismo fichero.
      open: (path) => openRegularFile(path),
    }),
  );
}

function isApprovedOutside(targetPath: string): boolean {
  return approvedOutsidePaths.has(approvalKey(targetPath));
}

// Pregunta con un dialogo nativo si abrir un fichero de fuera de la carpeta de la conversacion. La
// ruta que se ENSEÑA y la que se APRUEBA es la que resuelve main, nunca un texto del renderer.
async function approveOutsideFile(event: Electron.IpcMainInvokeEvent, params: ReadProjectFileParams): Promise<boolean> {
  if (params.cwd.trim().length === 0 || params.path.trim().length === 0) {
    throw new Error(`Carpeta o ruta vacia al aprobar un fichero: ${JSON.stringify(params)}`);
  }
  const path = resolvedPath(resolveProjectFilePath(params));
  if (NEVER_SERVED_FILE_NAMES.has(basename(path).toLowerCase())) {
    throw new UserFacingError(localized('errors.app.credentialFileBlocked', { path }));
  }
  if (isApprovedOutside(path)) return true;
  const translate = getUiLanguageService().translate;
  const options: Electron.MessageBoxOptions = {
    type: 'warning',
    message: translate('dialogs.outsideFile.message'),
    detail: `${path}\n\n${translate('dialogs.outsideFile.detail')}`,
    buttons: [translate('dialogs.outsideFile.open'), translate('dialogs.outsideFile.cancel')],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
  const parent = BrowserWindow.fromWebContents(event.sender);
  const { response } = parent === null ? await dialog.showMessageBox(options) : await dialog.showMessageBox(parent, options);
  if (response !== 0) return false;
  approvedOutsidePaths.add(approvalKey(path));
  return true;
}

// Lleva una ruta a su forma CANONICA del sistema de ficheros. En Windows la misma carpeta se escribe
// de dos maneras —`C:\Users\USUARIO\…` (8.3) y `C:\Users\usuario\…`— segun quien la imprima, y el
// CLI reporta una mientras Electron da la otra: compararlas en crudo da un "fuera del sitio" que no lo
// es. `realpathSync.native` resuelve el 8.3, pero EXIGE QUE LA RUTA EXISTA, y aqui llegan tambien
// ficheros que aun no existen (un guardado nuevo), asi que se canonicaliza el ancestro mas profundo que
// SI exista y se le vuelve a pegar el resto. El bucle esta acotado por la profundidad de la ruta.

// Segunda raiz permitida fuera del cwd, junto a los planes: el SCRATCHPAD del CLI (reporte del usuario
// del 2026-09-21). La decision de que forma vale vive en `files/cliScratchpad.ts`, que es puro y tiene
// sus pruebas; aqui solo se aporta el temp real y la canonicalizacion.
function isUnderCliScratchpad(targetPath: string): boolean {
  return isUnderCliScratchpadPure(canonicalPath(app.getPath('temp')), canonicalPath(targetPath));
}

// Verifica que una ruta es un dir de cuenta gestionado (directamente bajo HOME, patron .claude*),
// para el listado de conversaciones (M2.6). Frontera IPC: nunca listar una ruta arbitraria.
function isManagedAccountConfigDir(dir: string): boolean {
  const resolved = resolve(dir);
  // Comparacion por `pathEquals` y no por `startsWith` crudo (B13f): en Windows las rutas no
  // distinguen mayusculas, asi que una ruta con la unidad en minusculas se rechazaba con
  // `bad_request_invalid_config_dir`. `pathEquals` ya resuelve eso, y solo en win32.
  if (!isInsideHome(resolved)) return false;
  const segments = resolved.slice(accountsHome().length).split(sep).filter(Boolean);
  return segments.length === 1 && ACCOUNT_DIR_PATTERN.test(segments[0] ?? '');
}

// Lee y parsea un JSON del FS; devuelve null si no existe o es invalido (la validacion de forma la
// hace AccountService con guardas de campo). No lanza: es la lectura tolerante de config local.
function tryReadJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return null;
  }
}

// Lee <configDir>/.credentials.json -> claudeAiOauth.accessToken. Se relee en cada consulta de uso
// (el CLI refresca el fichero); el token NUNCA se cachea en memoria ni se loguea. Lanza Error (sin el
// token) si falta el fichero o el campo, para que el renderer muestre "sin login/credenciales".
// Bloque claudeAiOauth completo (incluido el refreshToken) para renovar la sesion. Solo lo consume
// TokenRefreshService, en main; nada de esto cruza el IPC.
function readOauthBlock(configDir: string): ReturnType<typeof parseStoredOauth> {
  return parseStoredOauth(tryReadJson(join(configDir, '.credentials.json')));
}

function readAccessToken(configDir: string): string {
  const credPath = join(configDir, '.credentials.json');
  const parsed = tryReadJson(credPath);
  const token =
    parsed !== null && typeof parsed === 'object'
      ? (parsed as { claudeAiOauth?: { accessToken?: unknown } }).claudeAiOauth?.accessToken
      : undefined;
  if (typeof token !== 'string' || token.length === 0) {
    throw new UserFacingError(localized('errors.app.noOauthToken', { configDir }));
  }
  return token;
}

function tryIsDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// Escritura ATOMICA (tmp + rename): evita dejar un .credentials.json/.claude.json a medias si el
// proceso muere a mitad. El tmp lleva un sufijo unico para no colisionar entre escrituras concurrentes.
// `mode`, si se pasa, se aplica al tmp ANTES del rename (evita la ventana en que el fichero final
// existe con permisos por defecto, mundo-legible en POSIX; mismo patron que copyCredentialsFile).
function writeFileAtomic(path: string, content: string, mode?: number): void {
  const tmp = `${path}.${randomUUID()}.tmp`;
  writeFileSync(tmp, content, 'utf8');
  if (mode !== undefined) chmodSync(tmp, mode);
  renameSync(tmp, path);
}

// Copia un .credentials.json de forma ATOMICA y con permisos restringidos: se escribe en un tmp de
// nombre unico, se le aplican los permisos ANTES de publicarlo y se renombra. Asi nunca queda un
// fichero de credenciales a medias (que dejaria la cuenta sin login) ni una ventana con permisos
// abiertos. Multiplataforma: copyFileSync/renameSync y chmod600 (no-op documentado en win32).
function copyCredentialsFile(from: string, to: string): void {
  if (from === to) throw new Error(`Copia de credenciales con origen y destino iguales: ${from}`);
  const tmp = `${to}.${randomUUID()}.tmp`;
  copyFileSync(from, tmp);
  chmod600(tmp);
  renameSync(tmp, to);
}

// Restringe permisos a 0600 (solo el usuario). En win32 es un no-op documentado: los permisos POSIX no
// aplican y el CLI se comporta igual (los ACL de Windows ya limitan el acceso al perfil del usuario).
function chmod600(path: string): void {
  if (process.platform === 'win32') return;
  chmodSync(path, 0o600);
}

// Idioma de la interfaz (F3.1). Lazy por lo mismo que el SettingsStore. La preferencia inicial es la del instalador
// de Windows (U3, F3.7): `installerLanguage.ts` la lee de userData mientras no haya una guardada en Ajustes.
let uiLanguageServiceSingleton: UiLanguageService | null = null;
function getUiLanguageService(): UiLanguageService {
  uiLanguageServiceSingleton ??= new UiLanguageService({
    savedPreference: () => getSettingsStore().load().uiLanguage,
    initialPreference: () => readInstallerLanguage({
      filePath: join(app.getPath('userData'), INSTALLER_LANGUAGE_FILE),
      readFile: (file) => (existsSync(file) ? readFileSync(file, 'utf8') : null),
      log: mainLog,
    }),
    preferredSystemLanguages: () => app.getPreferredSystemLanguages(),
    broadcast: (resolved) => {
      windowManager.broadcast(UI_LANGUAGE_CHANGED_CHANNEL, resolved);
      widgetWindow?.sendUiLanguage(resolved);
      // Al cambiar el idioma, main rehace lo que pinta él: el menú de la bandeja y la jump list. Los diálogos nativos y los avisos se traducen al construirse.
      tray?.setContextMenu(buildTrayMenu());
      refreshJumpList(true);
    },
  });
  return uiLanguageServiceSingleton;
}

// SettingsStore compartido (M3): lo usan el IPC de settings y createMainWindow (para el tema de
// arranque). Lazy: app.getPath('userData') solo esta disponible tras app.whenReady.
let settingsStoreSingleton: SettingsStore | null = null;
function getSettingsStore(): SettingsStore {
  if (settingsStoreSingleton === null) {
    settingsStoreSingleton = new SettingsStore({
      filePath: join(app.getPath('userData'), 'app-settings.json'),
      exists: existsSync,
      readFile: (path) => readFileSync(path, 'utf8'),
      writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
      rename: renameSync,
      removeFile: (path) => rmSync(path, { force: true }),
      tempSuffix: () => randomUUID(),
      mtimeMs: (path) => statSync(path).mtimeMs,
    });
  }
  return settingsStoreSingleton;
}

// Estado propio del rewind (corte pendiente, forks y copias de Codex). Lazy como SettingsStore: `userData` solo existe tras `ready`.
let rewindStateSingleton: RewindStateStore | null = null;
function getRewindState(): RewindStateStore {
  if (rewindStateSingleton === null) {
    rewindStateSingleton = new RewindStateStore({
      filePath: join(app.getPath('userData'), 'rewind-state.json'),
      exists: existsSync,
      readFile: (path) => readFileSync(path, 'utf8'),
      writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
      rename: renameSync,
      removeFile: (path) => rmSync(path, { force: true }),
      tempSuffix: () => randomUUID(),
      log: (level, message, data) => mainLog(level, message, data),
    });
  }
  return rewindStateSingleton;
}

// Rewind, Reintentar y Divergir (F4.4/F4.5): sobre la coordinacion, con la rama activa leida como la ve el renderer.
function createRewindCoordinator(): RewindCoordinator {
  return new RewindCoordinator({
    coordinator: sessionCoordinator,
    readClaudeBranch: ({ accountDir, cwd, sessionId, pendingCutUuid }) => readActiveBranchEntries(transcriptService, conversationTranscriptPath(accountDir, cwd, sessionId), {
      ...(pendingCutUuid === null ? {} : { pendingCutUuid }),
      onMissingParent: (uuid) => mainLog('warn', 'Transcripcion con un padre inexistente al rebobinar', { uuid }),
    }),
    state: getRewindState(),
    // El buffer en vuelo de esa sesion es de la rama descartada: se suelta antes de recortar.
    forgetDiscardedThinking: (nativeId, count) => {
      thinkingBuffers.delete(nativeId);
      getThinkingStore().dropLast(nativeId, count);
    },
    newId: randomUUID,
    now: Date.now,
    log: (level, message, data) => mainLog(level, message, data),
  });
}

// Boveda de secretos (claves de API de proveedores): cifrada con `safeStorage` (DPAPI en Windows).
// Lazy por el mismo motivo que SettingsStore, y ademas porque `safeStorage` no cifra antes de `ready`.
let secretStoreSingleton: SecretStore | null = null;
function getSecretStore(): SecretStore {
  if (secretStoreSingleton === null) {
    secretStoreSingleton = new SecretStore({
      filePath: join(app.getPath('userData'), 'secrets.json'),
      cipher: safeStorage,
      status: currentVaultStatus,
      exists: existsSync,
      readFile: (path) => readFileSync(path, 'utf8'),
      writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
      rename: renameSync,
      removeFile: (path) => rmSync(path, { force: true }),
      tempSuffix: () => randomUUID(),
    });
  }
  return secretStoreSingleton;
}

// Si la bóveda se puede usar en ESTE proceso (D1, F2.7). Se decide una vez, tras `ready` y antes de admitir sesiones
// (IPC y host); no cambia mientras el proceso viva: para habilitarla después hay que cerrar y volver a abrir Mage.
let vaultStatus: VaultStatus | null = null;
function currentVaultStatus(): VaultStatus {
  if (vaultStatus === null) throw new Error('La bóveda se ha usado antes de comprobarla al arrancar');
  return vaultStatus;
}

async function assessVaultOnce(): Promise<void> {
  const startedAt = Date.now();
  vaultStatus = await assessVaultForProcess({
    platform: process.platform,
    env: process.env,
    cipher: safeStorage,
    execFile,
    isExecutableFile,
    readTextFile: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    now: Date.now,
  });
  // El motivo no lleva secretos: estado del llavero y comandos. Solo su primera línea va al log.
  const reason = vaultStatus.usable ? null : renderForLog(vaultStatus.reason).split('\n')[0];
  mainLog(vaultStatus.usable ? 'info' : 'warn', 'Bóveda comprobada al arrancar', { usable: vaultStatus.usable, ms: Date.now() - startedAt, reason });
}

function readCustomProviderApiKey(providerId: string): string {
  return getSecretStore().get(providerApiKeySecretId(providerId)) ?? '';
}

// La 0.1.1 guardaba la api key de los proveedores del usuario EN CLARO en `app-settings.json`. Al
// arrancar, antes de que exista ningun renderer, se pasan a la boveda y se reescribe el fichero sin
// ellas (el esquema ya no las conserva). Si la boveda falla no se reescribe nada: las claves siguen
// donde estaban y se vuelve a intentar en el proximo arranque.
function migrateLegacyProviderKeysOnce(): void {
  const filePath = join(app.getPath('userData'), 'app-settings.json');
  try {
    const moved = migrateLegacyProviderKeys(existsSync(filePath) ? readFileSync(filePath, 'utf8') : null, getSecretStore());
    if (moved === 0) return;
    const store = getSettingsStore();
    store.save(store.load());
    mainLog('info', 'Claves de proveedor movidas a la boveda cifrada', { count: moved });
  } catch (err) {
    mainLog('error', 'No se pudieron mover las claves de proveedor a la boveda', { error: err instanceof Error ? err.message : String(err) });
  }
}

// Las versiones anteriores descargaban los artifacts a esta carpeta para enseñarlos como ficheros locales. El visor
// ya abre la URL real, así que es un residuo: se borra en cada arranque (con `force`, si no existe no hace nada).
const LEGACY_ARTIFACT_CACHE_DIR = 'artifact-cache';
function removeLegacyArtifactCache(): void {
  try {
    rmSync(join(app.getPath('userData'), LEGACY_ARTIFACT_CACHE_DIR), { recursive: true, force: true, maxRetries: RMRF_RETRIES, retryDelay: RMRF_RETRY_DELAY_MS });
  } catch (err) {
    mainLog('warn', 'No se pudo borrar la caché antigua de artifacts', { error: err instanceof Error ? err.message : String(err) });
  }
}

// Cache del catalogo de comandos "/" (2.2) e indice propio por conversacion (2.1). Lazy por el mismo
// motivo que los otros dos: `app.getPath('userData')` solo vale tras `whenReady`.
let commandCatalogStoreSingleton: CommandCatalogStore | null = null;
function getCommandCatalogStore(): CommandCatalogStore {
  if (commandCatalogStoreSingleton === null) {
    commandCatalogStoreSingleton = new CommandCatalogStore({
      filePath: join(app.getPath('userData'), 'command-catalog.json'),
      ...fileSystemDeps(),
    });
  }
  return commandCatalogStoreSingleton;
}

// Pensamientos del agente (peticion del usuario: "es Mage quien deberia guardar lo que no guarda el
// CLI"). Un fichero por sesion bajo userData/thinking/: se escribe en cada turno y puede pesar, asi que
// no entra en `conversation-index.json`, que esta pensado para lo que se escribe poco.
// Git de la carpeta de cada conversacion (P-026 3.5). Perezoso: el binario se busca la primera vez que
// una pestaña lo pide, y la confianza es la MISMA que decide si arranca un agente.
const GIT_TIMEOUT_MS = 10_000;
// Un fetch, un pull o un push hablan con la red, y el gestor de credenciales del sistema puede abrir su ventana.
const GIT_NETWORK_TIMEOUT_MS = 120_000;
const GIT_MAX_BUFFER_BYTES = 8 * 1024 * 1024;
const runGit: GitRunner = (bin, args, options) => execCapturingStdout(bin, args, { ...options, timeoutMs: options.timeoutMs ?? GIT_TIMEOUT_MS, maxBufferBytes: GIT_MAX_BUFFER_BYTES });
let gitServiceSingleton: GitService | null = null;
function getGitService(): GitService {
  gitServiceSingleton ??= createGitService({
    findBin: () => findGitBinary(),
    run: runGit,
    isTrusted: isFolderTrusted,
    findRepoRoot: (cwd) => findRepoRootWith(cwd, existsSync),
    baseEnv: process.env,
    now: Date.now,
    statMtime: (path) => (existsSync(path) ? statSync(path).mtimeMs : null),
    byteLength: (path) => statSync(path).size,
  });
  return gitServiceSingleton;
}

let gitActionsSingleton: GitActions | null = null;
function getGitActions(): GitActions {
  gitActionsSingleton ??= createGitActions({
    findBin: () => findGitBinary(),
    run: runGit,
    isTrusted: isFolderTrusted,
    findRepoRoot: (cwd) => findRepoRootWith(cwd, existsSync),
    baseEnv: process.env,
    reads: getGitService(),
    localTimeoutMs: GIT_TIMEOUT_MS,
    networkTimeoutMs: GIT_NETWORK_TIMEOUT_MS,
    platform: process.platform,
  });
  return gitActionsSingleton;
}

// Frontera de los canales de git: una ruta absoluta y una cuenta gestionada, como el resto de canales
// con ruta. La cuenta solo se usa para la confianza, pero sin validarla cualquiera podria señalar un
// config dir ajeno que «autoriza» la carpeta.
function assertGitParams(params: GitParams): void {
  if (typeof params?.cwd !== 'string' || !isAbsolute(params.cwd)) throw new Error(`Carpeta no valida para git: ${String(params?.cwd)}`);
  if (typeof params.accountDir !== 'string' || !isLaunchableAccountDir(params.accountDir)) {
    throw new Error(`Cuenta no valida para git: ${String(params.accountDir)}`);
  }
}

function registerGitHandlers(): void {
  ipcMain.handle(IpcChannel.GitStatus, (_e, params: GitParams): Promise<GitSnapshot> => {
    assertGitParams(params);
    return getGitService().status(params.cwd, params.accountDir);
  });
  ipcMain.handle(IpcChannel.GitRefs, (_e, params: GitParams): Promise<GitRefs> => {
    assertGitParams(params);
    return getGitService().refs(params.cwd, params.accountDir);
  });
  ipcMain.handle(IpcChannel.GitLog, (_e, params: GitParams): Promise<readonly GitCommit[]> => {
    assertGitParams(params);
    return getGitService().log(params.cwd, params.accountDir);
  });
  ipcMain.handle(IpcChannel.GitAction, (_e, params: GitActionParams): Promise<void> => {
    assertGitParams(params);
    return getGitActions().run(params.cwd, params.accountDir, parseGitAction(params.action));
  });
  ipcMain.handle(IpcChannel.GitFileDiff, (_e, params: GitFileDiffParams): Promise<GitFileDiff> => {
    assertGitParams(params);
    if (typeof params.path !== 'string') throw new Error(`Ruta no valida para el diff: ${String(params.path)}`);
    return getGitService().fileDiff(params.cwd, params.accountDir, params.path, { mode: parseFileDiffMode(params.mode), origPath: parseOrigPath(params.origPath) });
  });
}

// PR y CI con el GitHub CLI (grupo D). Mismo timeout y buffer que git; `gh` falso en proceso con
// MAGE_GH_FAKE=1 (verify:gui). El runner traduce la salida a un codigo: el «sin sesion» de gh es el 4.
const GH_FAKE = process.env.MAGE_GH_FAKE === '1';
const runRealGh: GhRunner = async (bin, args, options) => {
  try {
    return { code: 0, stdout: await execCapturingStdout(bin, args, { ...options, timeoutMs: GIT_TIMEOUT_MS, maxBufferBytes: GIT_MAX_BUFFER_BYTES }) };
  } catch (err) {
    // Ni stderr ni el mensaje (puede llevar la linea de comandos): solo el codigo, que es lo que se clasifica.
    const { code, stdout } = err as { code?: unknown; stdout?: unknown };
    // `pr diff` pide tolerar el desborde: lo leido hasta el tope vale, el servicio lo corta a su limite.
    if (options.tolerateOverflow === true && code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' && typeof stdout === 'string') return { code: 0, stdout };
    return { code: typeof code === 'number' ? code : -1, stdout: '' };
  }
};
let ghServiceSingleton: GhService | null = null;
function getGhService(): GhService {
  ghServiceSingleton ??= createGhService({
    findBin: () => (GH_FAKE ? FAKE_GH_BIN : findGhBinary()),
    run: GH_FAKE ? runFakeGh : runRealGh,
    git: getGitService(),
    baseEnv: process.env,
    now: Date.now,
  });
  return ghServiceSingleton;
}

// Cada ventana vigila sus pestañas: la clave en main es `<webContents>:<pestaña>` (los ids de pestaña
// son por ventana) y la lectura vuelve SOLO a esa ventana. Al cerrarse o recargarse, sus vigilancias se
// sueltan: una ventana recargada vuelve a pedirlas al restaurar.
const ghWatchers = new Map<number, Electron.WebContents>();
function ghWatchKey(sender: Electron.WebContents, key: string): string {
  if (!ghWatchers.has(sender.id)) {
    ghWatchers.set(sender.id, sender);
    const release = (): void => {
      ghWatchers.delete(sender.id);
      prMonitor.unwatchPrefix(`${sender.id}:`);
    };
    sender.once('destroyed', release);
    sender.once('did-start-loading', release);
  }
  return `${sender.id}:${key}`;
}
const prMonitor = new PrMonitor({
  fetch: (params) => getGhService().prByNumber(params.cwd, params.accountDir, params.number),
  emit: (update) => {
    const separator = update.key.indexOf(':');
    const sender = ghWatchers.get(Number(update.key.slice(0, separator)));
    if (sender !== undefined && !sender.isDestroyed()) sender.send(GH_PR_UPDATE_CHANNEL, { ...update, key: update.key.slice(separator + 1) });
  },
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as NodeJS.Timeout),
  onError: (err) => console.warn('[gh] fallo al vigilar un PR:', err instanceof Error ? err.message : String(err)),
});

function assertPositiveInteger(value: unknown, what: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) throw new Error(`${what} no valido: ${String(value)}`);
}

// Worktrees (grupo D, bloque 3). La confianza es la misma que la de git; `core.hooksPath` apunta a una
// carpeta de userData que nunca se crea, para que el checkout del worktree no ejecute hooks del repo.
let worktreeServiceSingleton: WorktreeService | null = null;
function getWorktreeService(): WorktreeService {
  worktreeServiceSingleton ??= createWorktreeService({
    findBin: () => findGitBinary(),
    run: (bin, args, options) => execCapturingStdout(bin, args, { ...options, timeoutMs: WORKTREE_TIMEOUT_MS, maxBufferBytes: GIT_MAX_BUFFER_BYTES }),
    isTrusted: isFolderTrusted,
    findRepoRoot: (cwd) => findRepoRootWith(cwd, existsSync),
    baseEnv: process.env,
    fs: nodeWorktreeFs,
    noHooksDir: join(app.getPath('userData'), 'worktree-no-hooks'),
    platform: process.platform,
  });
  return worktreeServiceSingleton;
}
// Un checkout de un repo grande o un fetch tardan mas que una lectura de git.
const WORKTREE_TIMEOUT_MS = 120_000;

function registerWorktreeHandlers(): void {
  ipcMain.handle(IpcChannel.WorktreeCreate, (_e, params: WorktreeCreateParams): Promise<{ readonly path: string; readonly branch: string } | null> => {
    assertGitParams(params);
    if (typeof params.base !== 'string' || typeof params.firstMessage !== 'string') throw new Error(`Worktree no valido: ${String(params.base)}`);
    return getWorktreeService().create(params.cwd, params.accountDir, params.base, params.firstMessage);
  });
  ipcMain.handle(IpcChannel.WorktreeRestore, (_e, params: GitParams): Promise<void> => {
    assertGitParams(params);
    return getWorktreeService().restore(params.cwd, params.accountDir);
  });
  ipcMain.handle(IpcChannel.WorktreeRemove, (_e, params: GitParams): Promise<WorktreeRemoveResult> => {
    assertGitParams(params);
    return getWorktreeService().remove(params.cwd, params.accountDir);
  });
  ipcMain.handle(IpcChannel.WorktreeMergeBase, (_e, params: WorktreeMergeBaseParams): Promise<'merged' | 'conflict'> => {
    assertGitParams(params);
    if (typeof params.base !== 'string') throw new Error(`Rama base no valida: ${String(params.base)}`);
    return getWorktreeService().mergeBase(params.cwd, params.accountDir, params.base);
  });
}

function registerGhHandlers(): void {
  ipcMain.handle(IpcChannel.GhBranchPr, (_e, params: GitParams): Promise<GhSnapshot> => {
    assertGitParams(params);
    return getGhService().branchPr(params.cwd, params.accountDir);
  });
  ipcMain.handle(IpcChannel.GhWatch, (e, params: GhWatchParams): void => {
    assertGitParams(params);
    if (typeof params.key !== 'string' || params.key.length === 0) throw new Error(`Clave de vigilancia no valida: ${String(params.key)}`);
    assertPositiveInteger(params.number, 'Numero de PR');
    prMonitor.watch({ key: ghWatchKey(e.sender, params.key), cwd: params.cwd, accountDir: params.accountDir, number: params.number });
  });
  ipcMain.handle(IpcChannel.GhUnwatch, (e, key: string): void => {
    if (typeof key !== 'string') throw new Error(`Clave de vigilancia no valida: ${String(key)}`);
    prMonitor.unwatch(`${e.sender.id}:${key}`);
  });
  ipcMain.handle(IpcChannel.GhRuns, (_e, params: GhRunsParams): Promise<GhRunsSnapshot> => {
    assertGitParams(params);
    if (typeof params.branch !== 'string') throw new Error(`Rama no valida: ${String(params.branch)}`);
    return getGhService().runs(params.cwd, params.accountDir, params.branch);
  });
  ipcMain.handle(IpcChannel.GhRunAction, (_e, params: GhRunActionParams): Promise<void> => {
    assertGitParams(params);
    assertPositiveInteger(params.runId, 'Id de run');
    if (params.action !== 'rerun' && params.action !== 'cancel') throw new Error(`Accion de run no valida: ${String(params.action)}`);
    return getGhService().runAction(params.cwd, params.accountDir, params.runId, params.action);
  });
  ipcMain.handle(IpcChannel.GhAutoMerge, (_e, params: GhAutoMergeParams): Promise<void> => {
    assertGitParams(params);
    assertPositiveInteger(params.number, 'Numero de PR');
    if (typeof params.enabled !== 'boolean') throw new Error(`Auto-merge no valido: ${String(params.enabled)}`);
    return getGhService().setAutoMerge(params.cwd, params.accountDir, params.number, params.enabled);
  });
  registerPrIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener),
    gh: getGhService,
    catalog: getPrCatalogStore,
    migrate: (params) => migrateTabPr(params, { remote: (cwd, accountDir) => getGitService().remote(cwd, accountDir), catalog: getPrCatalogStore() }),
    remote: (cwd, accountDir) => getGitService().remote(cwd, accountDir),
    assertFolder: assertGitParams,
  });
}

let thinkingStoreSingleton: ThinkingStore | null = null;
function getThinkingStore(): ThinkingStore {
  if (thinkingStoreSingleton === null) {
    thinkingStoreSingleton = new ThinkingStore({
      dir: join(app.getPath('userData'), 'thinking'),
      join,
      exists: existsSync,
      mkdir: (path) => mkdirSync(path, { recursive: true }),
      appendFile: (path, data) => appendFileSync(path, data, 'utf8'),
      readFile: (path) => readFileSync(path, 'utf8'),
      removeFile: (path) => rmSync(path, { force: true }),
      // ATOMICA: la compactacion REESCRIBE el fichero entero, y un corte a mitad se llevaria todo el
      // pensamiento de esa conversacion. Aqui no hay hard links ajenos que preservar (es un fichero de
      // userData, solo de Mage), asi que el aviso de `atomicFile` sobre `rename` no aplica.
      writeFile: (path, data) => writeAtomic(fileSystemDeps(), path, data),
    });
  }
  return thinkingStoreSingleton;
}

let conversationIndexStoreSingleton: ConversationIndexStore | null = null;
function getConversationIndexStore(): ConversationIndexStore {
  if (conversationIndexStoreSingleton === null) {
    conversationIndexStoreSingleton = new ConversationIndexStore({
      filePath: join(app.getPath('userData'), 'conversation-index.json'),
      ...fileSystemDeps(),
    });
  }
  return conversationIndexStoreSingleton;
}

// Catalogo de PR por clave con su vinculo a conversaciones (F5.5).
let prCatalogStoreSingleton: PrCatalogStore | null = null;
function getPrCatalogStore(): PrCatalogStore {
  prCatalogStoreSingleton ??= new PrCatalogStore({
    filePath: join(app.getPath('userData'), 'pr-catalog.json'),
    ...fileSystemDeps(),
    log: (level, message) => mainLog(level, message),
  });
  return prCatalogStoreSingleton;
}

// Dependencias de FS que comparten todos los stores con escritura atomica.
function fileSystemDeps(): Omit<AtomicWriteDeps, never> {
  return {
    exists: existsSync,
    readFile: (path: string) => readFileSync(path, 'utf8'),
    writeFile: (path: string, data: string) => writeFileSync(path, data, 'utf8'),
    rename: renameSync,
    removeFile: (path) => rmSync(path, { force: true }),
    tempSuffix: () => randomUUID(),
  };
}

// Escribe la cache del catalogo de una cuenta. Best-effort: un fallo de disco aqui NO puede tumbar la
// sesion (es una cache que se regenera al siguiente turno), pero tampoco se traga en silencio.
// Ultimo catalogo escrito por cuenta, serializado. El catalogo se re-pide al final de CADA turno y
// casi nunca cambia (solo al instalar un plugin), pero se reescribia entero igual: 74 kB con read +
// parse + Zod + stringify + write + rename, todo SINCRONO, justo cuando el usuario espera el
// resultado del turno.
const lastCommandCatalogJson = new Map<string, string>();

// Buffer de pensamiento por sesion. A nivel de modulo y no en el store: es estado en vuelo de un turno
// (lo que aun no se ha cerrado), no algo que deba sobrevivir a un reinicio.
const thinkingBuffers = new Map<string, ThinkingBuffer>();

function captureThinking(sessionId: string, event: MageEvent): void {
  const buffer = thinkingBuffers.get(sessionId) ?? new ThinkingBuffer();
  thinkingBuffers.set(sessionId, buffer);
  const closed = buffer.accept(event);
  if (closed !== null) {
    try {
      getThinkingStore().append(sessionId, closed);
    } catch (err) {
      // Nunca rompe el turno: perder un pensamiento degrada una vista, y el evento tiene que llegar al
      // renderer pase lo que pase.
      const detail = err instanceof Error ? err.message : String(err);
      mainLog('warn', `No se pudo guardar el pensamiento de la sesion: ${detail}`);
    }
  }
  // Fin de turno: el buffer ya quedo vacio en el `accept` de arriba (`result` no es un delta, asi que
  // cierra el bloque), pero la ENTRADA del Map sigue ahi. Se suelta para que no crezca una entrada por
  // sesion durante toda la vida del proceso.
  if (event.kind === 'result') thinkingBuffers.delete(sessionId);
}

// Catalogo de modelos (P-026 2.4). Mismo criterio que el de comandos: solo se escribe si cambia (el
// `initialize` se repite al final de cada turno), y ademas se AVISA a las ventanas, porque el sondeo de
// arranque termina cuando el selector ya esta pintado.
const lastModelCatalogJson = new Map<string, string>();

function cacheModelCatalog(configDir: string, models: readonly ProviderModel[]): void {
  const json = JSON.stringify(models);
  if (lastModelCatalogJson.get(configDir) === json) return;
  lastModelCatalogJson.set(configDir, json);
  try {
    getCommandCatalogStore().saveModels(configDir, models, Date.now());
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    mainLog('warn', `No se pudo cachear el catalogo de modelos de "${configDir}": ${detail}`);
  }
  const change: ModelCatalogChange = { configDir, models };
  windowManager.broadcast(MODEL_CATALOG_CHANGED_CHANNEL, change);
}

// Sondeo del catalogo de modelos SIN turno (D7): al arrancar Mage y al añadir una cuenta. Un proceso por
// cuenta, en serie. Tiempos MEDIDOS en S1 (2.1.283): 0,6–1,6 s hasta la respuesta.
const MODEL_PROBE_START_DELAY_MS = 5_000; // tras abrir la ventana, para no competir con el arranque
const MODEL_PROBE_TIMEOUT_MS = 5_000; // ~3× lo medido; si vence, se mata y se queda la cache anterior
const MODEL_PROBE_EXIT_GRACE_MS = 3_000; // tras cerrar la entrada, antes de matar el arbol

function spawnModelProbe(configDir: string, extraArgs: readonly string[] = [], extraEnv: Readonly<Record<string, string>> = {}): ProbeProcess {
  const child = spawn(resolveClaudeBinary(), [...CLAUDE_BASE_ARGS, ...extraArgs], {
    // HOME como cwd: el sondeo no es de ningun proyecto, y asi no lee la configuracion de una carpeta
    // cualquiera (la del ejecutable de Mage).
    cwd: homedir(),
    env: { ...scrubAgentEnv(process.env), CLAUDE_CONFIG_DIR: configDir, ...extraEnv },
    stdio: ['pipe', 'pipe', 'ignore'],
    windowsHide: true,
  });
  child.stdout.setEncoding('utf8');
  // Un EPIPE al escribir en un CLI que ya murio no puede tumbar main: la salida ya lo trata como fallo.
  child.stdin.on('error', (err) => mainLog('debug', 'Sondeo del CLI: stdin cerrado', { error: err.message }));
  return {
    onStdout: (listener) => child.stdout.on('data', listener),
    onExit: (listener) => {
      child.on('exit', listener);
      child.on('error', listener);
    },
    writeLine: (line) => child.stdin.write(`${line}\n`),
    endInput: () => child.stdin.end(),
    killTree: () => void killProcessTree(child, killTreeDeps),
  };
}

// En segundo plano: un sondeo fallido no se enseña como error, se registra en el log de depuracion.
const MODEL_PROBE_DEPS = { spawnProbe: spawnModelProbe, timeoutMs: MODEL_PROBE_TIMEOUT_MS, exitGraceMs: MODEL_PROBE_EXIT_GRACE_MS };

function probeModelsInBackground(configDirs: readonly string[]): void {
  void probeModelCatalogs(MODEL_PROBE_DEPS, configDirs, (configDir, models) => {
    if (models === null || models.length === 0) {
      mainLog('debug', 'Sondeo de modelos sin resultado: se queda la cache anterior', { configDir });
      return;
    }
    cacheModelCatalog(configDir, models);
  });
}

// Las expiradas TAMBIÉN: tienen token de renovación y el `initialize` del sondeo hace que su CLI lo renueve (medido,
// spike/token-refresh-spike.mjs, 2.1.319). Antes se saltaban y seguían «expiradas» hasta que algo usara la cuenta.
function probeLoggedInAccounts(): void {
  const dirs = accountService
    .listAccounts()
    .filter((account) => account.loginStatus !== 'logged_out')
    .map((account) => account.configDir);
  probeModelsInBackground(dirs);
}

function cacheCommandCatalog(accountDir: string, commands: readonly SlashCommandInfo[], cwd: string): void {
  // Si el catalogo es identico al ultimo escrito, no se toca el disco (P12). Solo cambia al instalar
  // o quitar un plugin; el resto de los turnos reescribia 74 kB para dejarlos igual.
  const json = JSON.stringify({ commands, cwd });
  if (lastCommandCatalogJson.get(accountDir) === json) return;
  lastCommandCatalogJson.set(accountDir, json);
  try {
    getCommandCatalogStore().save(accountDir, commands, Date.now(), cwd);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    mainLog('warn', `No se pudo cachear el catalogo de comandos de "${accountDir}": ${detail}`);
  }
}

// WorkspaceStore: lo usan el IPC de estado y la jump list (Ronda 3, item 10 — las "cuentas mas
// usadas" se aproximan contando `accountId` en las pestañas persistidas, que es la unica señal de uso
// que existe hoy). Lazy, mismo motivo que SettingsStore.
//
// UN fichero de workspace POR VENTANA. La principal conserva `workspace-state.json` tal cual: nadie
// pierde sus pestañas al estrenar la multi-ventana, y el fichero no cambia de FORMA (ni migracion ni
// esquema tolerante que mantener). Las secundarias usan `workspace-state-<windowId>.json`, y como el
// id es estable (se reasigna el hueco libre mas bajo), la segunda ventana recupera lo que tenia la
// segunda ventana la vez anterior en vez de dejar un fichero huerfano por apertura.
const workspaceStoresByWindow = new Map<string, WorkspaceStore>();
function workspaceFilePath(windowId: string): string {
  // Guarda: el id acaba en un nombre de fichero. Todos los ids los acuña el WindowManager, pero esta
  // es la frontera y un id que no reconoce cae a la ventana principal en vez de a una ruta rara.
  const safeId = isWindowId(windowId) ? windowId : MAIN_WINDOW_ID;
  const name = safeId === MAIN_WINDOW_ID ? 'workspace-state.json' : `workspace-state-${safeId}.json`;
  return join(app.getPath('userData'), name);
}
// Tamaño y posicion de cada ventana (P-028, 29 bug 3): un solo fichero con una entrada por id.
let windowBoundsStoreSingleton: WindowBoundsStore | null = null;
function getWindowBoundsStore(): WindowBoundsStore {
  windowBoundsStoreSingleton ??= new WindowBoundsStore({
    filePath: join(app.getPath('userData'), 'window-bounds.json'),
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
    rename: renameSync,
    removeFile: (path) => rmSync(path, { force: true }),
    tempSuffix: () => randomUUID(),
  });
  return windowBoundsStoreSingleton;
}

// Bounds guardados de esa ventana si siguen cayendo en una pantalla conectada; null = por defecto.
// Un fallo de lectura no puede impedir abrir la ventana: se traza y se abre con el tamaño de siempre.
function restoredWindowBounds(windowId: string): SavedWindowBounds | null {
  try {
    const workAreas = screen.getAllDisplays().map((display) => display.workArea);
    return fitSavedBounds(getWindowBoundsStore().load(windowId), workAreas, { width: WINDOW.minWidth, height: WINDOW.minHeight });
  } catch (err) {
    mainLog('warn', 'No se pudieron leer los bounds de la ventana', { windowId, error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

// Se guarda al CERRAR (tambien al salir: `app.quit()` cierra cada ventana, oculta o no). Con la
// ventana maximizada se guardan sus bounds NORMALES, que son a los que vuelve al desmaximizar.
function saveWindowBounds(window: BrowserWindow, windowId: string): void {
  if (window.isDestroyed()) return;
  const normal = window.getNormalBounds();
  const bounds: SavedWindowBounds = {
    x: Math.round(normal.x),
    y: Math.round(normal.y),
    width: Math.round(normal.width),
    height: Math.round(normal.height),
    maximized: window.isMaximized(),
  };
  try {
    getWindowBoundsStore().save(windowId, bounds);
  } catch (err) {
    mainLog('warn', 'No se pudieron guardar los bounds de la ventana', { windowId, error: err instanceof Error ? err.message : String(err) });
  }
}

// Olvida pestañas y disposicion de paneles guardadas de una ventana (ver `WindowManagerDeps.discardState`).
// `force` = no lanza si no existian; cualquier otro fallo (EBUSY...) si, y sube al llamador.
function discardWindowState(windowId: string): void {
  const safeId = isWindowId(windowId) ? windowId : MAIN_WINDOW_ID;
  const suffix = safeId === MAIN_WINDOW_ID ? '' : `-${safeId}`;
  for (const base of ['workspace-state', 'panels-layout']) rmSync(join(app.getPath('userData'), `${base}${suffix}.json`), { force: true });
}

function getWorkspaceStore(windowId: string = MAIN_WINDOW_ID): WorkspaceStore {
  const cached = workspaceStoresByWindow.get(windowId);
  if (cached !== undefined) return cached;
  const store = new WorkspaceStore({
    filePath: workspaceFilePath(windowId),
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
    rename: renameSync,
    removeFile: (path) => rmSync(path, { force: true }),
    tempSuffix: () => randomUUID(),
  });
  workspaceStoresByWindow.set(windowId, store);
  return store;
}

// PanelLayoutStore compartido (F6 Fase 2): lo usa el IPC de panels. Lazy, mismo motivo que
// SettingsStore/WorkspaceStore (app.getPath('userData') solo tras app.whenReady). El registro contra
// el que reconcilia NO vive aqui (ver cabecera de panelLayoutStore.ts): lo manda el renderer en cada
// llamada a `load`.
// POR VENTANA, igual que el workspace y por el mismo motivo: el usuario pidio que la disposicion de
// paneles sea de cada ventana (lo compartido son ajustes, temas, permisos y carpetas de confianza).
// La principal conserva `panels-layout.json`; las secundarias usan `panels-layout-<windowId>.json`.
const panelLayoutStoresByWindow = new Map<string, PanelLayoutStore>();
function getPanelLayoutStore(windowId: string = MAIN_WINDOW_ID): PanelLayoutStore {
  const cached = panelLayoutStoresByWindow.get(windowId);
  if (cached !== undefined) return cached;
  const safeId = isWindowId(windowId) ? windowId : MAIN_WINDOW_ID;
  const fileName = safeId === MAIN_WINDOW_ID ? 'panels-layout.json' : `panels-layout-${safeId}.json`;
  const store = new PanelLayoutStore({
    filePath: join(app.getPath('userData'), fileName),
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
    rename: renameSync,
    removeFile: (path) => rmSync(path, { force: true }),
    tempSuffix: () => randomUUID(),
    log: (level, message) => mainLog(level, message),
  });
  panelLayoutStoresByWindow.set(windowId, store);
  return store;
}

// Color de fondo de la ventana segun el tema persistido: evita el flash al tema equivocado antes de que
// el renderer aplique data-theme. Resuelve 'system' con nativeTheme y fija themeSource (UI nativa:
// menus, scrollbars, dialogos del SO coherentes con el tema de la app). Neutro por tema (M3).
function resolveWindowBackground(): string {
  const pref = getSettingsStore().load().theme;
  nativeTheme.themeSource = pref; // 'system' | 'light' | 'dark'
  return resolveThemeBackgroundColor();
}

// `--color-mg-window` de cada tema base (index.css del renderer): el fondo de la ventana antes de que cargue la UI.
const THEME_WINDOW_DARK = '#161412';
const THEME_WINDOW_LIGHT = '#f5f1e9';

// Solo el color de fondo neutro por tema (sin fijar themeSource): lo usa la ventana del widget, que
// debe adoptar el fondo del tema actual pero no re-configurar la UI nativa (ya lo hace la principal).
function resolveThemeBackgroundColor(): string {
  const pref = getSettingsStore().load().theme;
  const dark = pref === 'system' ? nativeTheme.shouldUseDarkColors : pref === 'dark';
  return dark ? THEME_WINDOW_DARK : THEME_WINDOW_LIGHT;
}

// Alto de la cabecera propia, compartido con TitleBar.tsx (la franja de botones del SO debe medir lo
// MISMO que la cabecera del DOM o queda un escalon).
const TITLE_BAR_HEIGHT_PX = 32;

// Colores de arranque de la franja de botones. Solo conoce los dos temas base: en cuanto el renderer
// aplica el tema real (incluido uno importado) manda los suyos por IPC y estos se sustituyen.
function titleBarOverlayFromTheme(): { color: string; symbolColor: string; height: number } {
  const dark = resolveThemeBackgroundColor() === THEME_WINDOW_DARK;
  return {
    color: dark ? '#1a1815' : '#eee8dd', // --color-mg-rail de cada tema base
    symbolColor: dark ? '#9a9082' : '#71675a', // --color-mg-sec
    height: TITLE_BAR_HEIGHT_PX,
  };
}

// Los `webContents` de las ventanas del workbench: la política de permisos de la sesión por defecto solo da el micrófono a estos.
const workbenchContents = new WeakSet<Electron.WebContents>();

// Crea UNA ventana del workbench con el aislamiento de seguridad obligatorio: contextIsolation
// activado y sin nodeIntegration -> el renderer no toca Node/procesos. Es la UNICA fabrica de
// ventanas del workbench: la principal y las secundarias salen de aqui, asi que comparten
// literalmente las mismas `webPreferences` (no hay forma de abrir una ventana menos aislada).
function createWorkbenchWindow(windowId: string, placement?: WindowPlacement): BrowserWindow {
  // Una ventana abierta al soltar una pestaña nace bajo el cursor con el tamaño por defecto; las demas
  // recuperan sus bounds guardados.
  const saved = placement === undefined ? restoredWindowBounds(windowId) : null;
  const window = new BrowserWindow({
    title: isDev ? 'Mage (dev)' : 'Mage',
    ...windowGeometry(saved, placement),
    minWidth: WINDOW.minWidth,
    minHeight: WINDOW.minHeight,
    show: false,
    // Icono de la marca (circulo de invocacion). En Windows se usa el .ico MULTI-TAMAÑO (los tamaños
    // pequeños llevan un glifo simplificado y grueso, nitido a 16px); en el resto, el PNG de 256. En
    // prod el icono del bundle lo pone electron-builder desde resources/brand/icon-1024.png.
    icon: join(
      currentDir,
      process.platform === 'win32' ? '../../resources/brand/icon.ico' : '../../resources/brand/icon-256.png',
    ),
    backgroundColor: resolveWindowBackground(),
    // Cabecera propia (Ronda 3, item 9): la barra de titulo NATIVA no se puede tematizar — vive fuera
    // del DOM, la pinta el gestor de ventanas. Con `hidden` la dibuja la app (ver TitleBar.tsx) y en
    // Windows/Linux queda solo la franja de botones de sistema, que SI admite color y se recolorea en
    // caliente al cambiar de tema (setTitleBarOverlay, canal window:titleBarOverlay).
    // Contrapartida asumida: en Windows esto oculta ademas la barra de MENU clasica; por eso la
    // cabecera propia trae su propio boton "Editar", que despliega el MISMO Menu nativo con .popup()
    // (conserva los aceleradores del SO en vez de reimplementarlos).
    titleBarStyle: 'hidden',
    // macOS dibuja sus semaforos y no admite overlay: alli basta con `hidden` + el hueco que deja
    // TitleBar.tsx a la izquierda.
    ...(process.platform === 'darwin' ? {} : { titleBarOverlay: titleBarOverlayFromTheme() }),
    webPreferences: {
      additionalArguments: isDev ? ['--mage-development'] : [],
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      // F2.6: el renderer corre en el sandbox de Chromium. El preload es un unico fichero CommonJS que solo pide
      // `electron` (contextBridge, ipcRenderer, webFrame) y habla con main por IPC: no necesita Node.
      sandbox: true,
    },
  });
  workbenchContents.add(window.webContents);
  // La ventana solo carga el renderer de Mage: soltar un enlace o un .html no la lleva a otra página con el preload.
  installNavigationGuard(window.webContents, (url) => isRendererUrl(url, { devUrl: process.env['ELECTRON_RENDERER_URL'], rendererDir }), logBlockedNavigation);

  if (isDev) {
    window.on('page-title-updated', (event, title) => {
      event.preventDefault();
      window.setTitle(`${title.replace(/ \(dev\)$/, '')} (dev)`);
    });
  }
  window.on('ready-to-show', () => {
    if (backgroundTestRun) {
      // Las pruebas no saltan delante de la app del usuario: fuera de la pantalla y sin activarla.
      placeOffscreenInactive(window, screen.getAllDisplays().map((display) => display.bounds));
      return;
    }
    if (saved?.maximized === true) window.maximize();
    window.show();
  });
  window.on('close', (event) => onWorkbenchClose(window, windowId, event));
  // El renderer que tenia que contestar el dialogo de cierre ya no existe (recarga, HMR, caida).
  window.webContents.on('did-start-loading', () => releaseClosePrompt(window));
  window.webContents.on('render-process-gone', () => releaseClosePrompt(window));
  // Una actualizacion lista espera a que alguna ventana tenga el foco para enseñar su dialogo.
  window.on('focus', flushPendingUpdatePrompt);
  // La jump list muestra conversaciones recientes: se refresca cuando CUALQUIER ventana recupera el
  // foco, no solo la principal (el propio `refreshJumpList` ya se limita con su intervalo minimo).
  window.on('focus', () => refreshJumpList());
  // En dev, electron-vite sirve el renderer por URL; en prod, se carga el HTML compilado.
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) {
    void window.loadURL(devUrl);
  } else {
    void window.loadFile(join(currentDir, '../renderer/index.html'));
  }
  return window;
}

// Geometria inicial: bajo el cursor (arrastre), la guardada, o el tamaño por defecto centrado.
function windowGeometry(saved: SavedWindowBounds | null, placement: WindowPlacement | undefined): Electron.Rectangle | { width: number; height: number } {
  if (placement !== undefined) return { x: placement.x, y: placement.y, width: WINDOW.width, height: WINDOW.height };
  if (saved !== null) return { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
  return { width: WINDOW.width, height: WINDOW.height };
}

function logBlockedNavigation(url: string): void {
  mainLog('warn', 'Navegación bloqueada: la ventana solo carga el renderer de Mage', { origin: originForLog(url) });
}

// Una pestaña que llega por IPC se valida con el MISMO esquema con que se lee el workspace: lo que
// cruza a otra ventana acaba persistido en su fichero.
function parsePersistedTab(value: unknown): PersistedTab {
  const result = PERSISTED_TAB_SCHEMA.safeParse(value);
  if (!result.success) throw new Error(`Pestaña no valida para otra ventana: ${result.error.message}`);
  return result.data as PersistedTab;
}

// Cuanto se desplaza la ventana nueva respecto al cursor: que el puntero caiga sobre su barra de
// pestañas y no en la esquina exacta, donde el SO pone el tirador de redimension.
const DROP_WINDOW_OFFSET_PX = { x: 60, y: 16 } as const;

// Se solto una pestaña fuera de su ventana (P-028, 36). Sobre otra ventana visible de Mage -> se le
// entrega; fuera de todas -> ventana nueva bajo el cursor; dentro de la propia -> nada. En Wayland no
// hay posicion global del cursor fiable fuera de la app: se deja el menu contextual (D36-5).
function dropTabOutside(senderId: string, tab: PersistedTab): DropTabOutcome {
  if (process.platform === 'linux' && process.env['XDG_SESSION_TYPE'] === 'wayland') return 'none';
  const cursor = screen.getCursorScreenPoint();
  const windows = windowManager
    .list()
    .map((windowId) => ({ windowId, window: windowManager.get(windowId) }))
    .filter((entry) => entry.window?.isVisible() === true)
    .map((entry) => ({ windowId: entry.windowId, bounds: (entry.window as BrowserWindow).getBounds() }));
  const target = resolveDropTarget(cursor, windows, senderId);
  if (target.kind === 'self') return 'none';
  if (target.kind === 'window') {
    windowManager.sendTo(target.windowId, WINDOW_TAB_RECEIVED_CHANNEL, tab);
    windowManager.focus(target.windowId);
    return 'moved';
  }
  windowManager.openWith(tab, { x: cursor.x - DROP_WINDOW_OFFSET_PX.x, y: cursor.y - DROP_WINDOW_OFFSET_PX.y });
  return 'moved';
}

// Manda un mensaje a la ventana del workbench con el foco. false = ninguna lo tiene (Mage en el tray, o
// el usuario en otra aplicacion).
function sendToFocusedWindow(channel: string, payload: unknown): boolean {
  const focused = windowManager.list().find((windowId) => windowManager.get(windowId)?.isFocused() === true);
  if (focused === undefined) return false;
  windowManager.sendTo(focused, channel, payload);
  return true;
}

// Ventanas del workbench a la vista (una oculta en segundo plano no cuenta; una minimizada si).
function visibleWorkbenchWindowCount(): number {
  return windowManager.list().filter((windowId) => windowManager.get(windowId)?.isVisible() === true).length;
}

// La X de una ventana (P-028, 17). La decision es pura (`resolveCloseAction`); aqui solo se ejecuta.
function onWorkbenchClose(window: BrowserWindow, windowId: string, event: Electron.Event): void {
  saveWindowBounds(window, windowId);
  const action = resolveCloseAction({
    behavior: getSettingsStore().load().closeBehavior,
    isQuitting,
    isMainWindow: windowId === MAIN_WINDOW_ID,
    visibleWindowCount: visibleWorkbenchWindowCount(),
    platform: process.platform,
  });
  if (action === 'close') return;
  event.preventDefault();
  if (action === 'hide') {
    window.hide();
    return;
  }
  if (action === 'quit') {
    app.quit();
    return;
  }
  askCloseBehavior(window);
}

// «¿Cerrar Mage?». Lo pinta el renderer de la ventana (dialogo propio, sabe cuantas conversaciones
// trabajan) y contesta por `IpcChannel.CloseAnswer`. Si ese renderer no puede pintarlo —caido o a
// medio cargar—, el nativo de siempre: la X nunca se queda sin respuesta.
function askCloseBehavior(window: BrowserWindow): void {
  if (closePromptWindow !== null) return;
  closePromptWindow = window;
  if (window.webContents.isCrashed() || window.webContents.isLoading()) {
    void askCloseBehaviorNatively(window);
    return;
  }
  window.webContents.send(CLOSE_PROMPT_CHANNEL);
}

// Respuesta del dialogo propio. Solo la acepta de la ventana a la que se le pregunto.
function answerClosePrompt(event: Electron.IpcMainInvokeEvent, value: unknown): void {
  const window = closePromptWindow;
  if (window === null || window.isDestroyed() || window.webContents.id !== event.sender.id) {
    throw new Error(`Respuesta de cierre sin pregunta pendiente en esta ventana: ${JSON.stringify(value)}`);
  }
  closePromptWindow = null;
  applyCloseOutcome(window, interpretCloseAnswer(parseCloseAnswer(value)));
}

function releaseClosePrompt(window: BrowserWindow): void {
  if (closePromptWindow === window) closePromptWindow = null;
}

async function askCloseBehaviorNatively(window: BrowserWindow): Promise<void> {
  const translate = getUiLanguageService().translate;
  try {
    const answer = await dialog.showMessageBox(window, {
      type: 'question',
      message: translate('dialogs.closeNative.title'),
      detail: translate('dialogs.closeNative.detail'),
      buttons: CLOSE_DIALOG_BUTTON_KEYS.map((key) => translate(key)),
      defaultId: 0,
      cancelId: CLOSE_DIALOG_CANCEL_INDEX,
      checkboxLabel: translate('dialogs.closeNative.remember'),
      noLink: true,
    });
    applyCloseOutcome(window, interpretCloseAnswer(closeAnswerFromNative(answer)));
  } finally {
    releaseClosePrompt(window);
  }
}

// «Recordar mi decisión» lo guarda main (es el unico que lo sabe) y lo difunde a TODAS las ventanas,
// la que pregunto incluida: ninguna lo tiene aplicado todavia.
function applyCloseOutcome(window: BrowserWindow, outcome: CloseDialogOutcome): void {
  if (outcome.remember !== null) rememberCloseBehavior(outcome.remember);
  if (outcome.action === 'hide' && !window.isDestroyed()) window.hide();
  if (outcome.action === 'quit') app.quit();
}

function rememberCloseBehavior(closeBehavior: CloseBehavior): void {
  const store = getSettingsStore();
  const next: AppSettings = { ...store.load(), closeBehavior };
  store.save(next);
  windowManager.broadcast(SETTINGS_CHANGED_CHANNEL, next);
}

// Menu de aplicacion MINIMO propio (D5 §6, prerrequisito): sustituye el menu POR DEFECTO de Electron,
// que trae sus propios acceleradores ocultos (Ctrl+R, Ctrl+Shift+R, Ctrl+Shift+I/F12, Ctrl+W, Ctrl+M,
// Ctrl+Z/X/C/V/A) y podia chocar en silencio con el catalogo de atajos de la app (ver PLAN-D5-KEYBINDINGS.md
// §1.2). Solo "Editar" (deshacer/cortar/copiar/pegar siguen haciendo falta en campos de texto nativos)
// + los roles que macOS espera siempre presentes (appMenu/windowMenu). El diseño completo del menu
// (estilo JetBrains) es un encargo aparte, todavia sin ejecutar (`PROMPT-F6-PANELES-ACOPLABLES.md`):
// esto solo quita la colision, no lo sustituye.
// Menu de aplicacion NATIVO. Mage no pinta ninguna barra de menus dentro de la ventana; el nativo se
// queda SOLO en macOS y solo por una razon concreta: alli la barra de menus es del SISTEMA OPERATIVO
// y, sin `role: 'editMenu'`, los Cmd+C/Cmd+V (y Cmd+Q con `appMenu`) dejan de funcionar.
//
// En Windows/Linux se quita del todo (`null`): Chromium maneja Ctrl+C/V/X/A/Z dentro de campos
// editables sin necesidad de acelerador de menu — y eso NO se da por supuesto, lo mide la comprobacion
// "copiar y pegar siguen funcionando en el prompt sin el menu nativo" de `pnpm verify:gui`.
//
// macOS queda SIN VERIFICAR (no hay maquina; decision ya registrada en el ROADMAP).
function buildApplicationMenu(): Menu | null {
  if (process.platform !== 'darwin') return null;
  const template: MenuItemConstructorOptions[] = [
    { role: 'appMenu' as const },
    { role: 'editMenu' as const },
    { role: 'windowMenu' as const },
  ];
  return Menu.buildFromTemplate(template);
}

// Menú de la bandeja con las etiquetas en el idioma activo; se rehace al cambiar de idioma.
function buildTrayMenu(): Menu {
  const translate = getUiLanguageService().translate;
  return Menu.buildFromTemplate([
    { label: translate('tray.open'), click: () => focusMainWindow() },
    // Widget flotante (M3): alterna la ventana y sincroniza la preferencia via el renderer.
    { label: translate('tray.toggleWidget'), click: () => toggleWidgetFromTray() },
    // Entrada de debug solo en desarrollo (la ventana no existe en produccion).
    ...(isDev ? [{ label: translate('tray.debugWindow'), click: () => openDebugWindow() }] : []),
    { type: 'separator' as const },
    { label: translate('tray.quit'), click: () => app.quit() },
  ]);
}

// Tray con el glifo de la marca; cerrar la ventana no mata la app (patron de app de escritorio).
// En macOS se usa una imagen TEMPLATE (negra) que la barra de menus invierte segun su tema; en el
// resto, el glifo blanco. El @2x lo resuelve Electron solo (busca el fichero hermano @2x).
function createTray(): Tray {
  const brandDir = join(currentDir, '../../resources/brand');
  const isMac = process.platform === 'darwin';
  const icon = nativeImage.createFromPath(join(brandDir, isMac ? 'tray-template.png' : 'tray-32.png'));
  if (isMac) icon.setTemplateImage(true);
  const trayInstance = new Tray(icon);
  trayInstance.setToolTip(isDev ? 'Mage (dev)' : 'Mage');
  trayInstance.setContextMenu(buildTrayMenu());
  trayInstance.on('click', () => focusMainWindow());
  return trayInstance;
}

// Alterna el widget desde el tray y avisa al renderer del nuevo estado (para sincronizar el checkbox
// de Configuracion y que lo persista; el renderer es el unico escritor de settings).
function toggleWidgetFromTray(): void {
  const enabled = !getWidgetWindow().isOpen();
  if (enabled) openWidget();
  else closeWidget();
  notifyWidgetEnabledChanged(enabled);
}

// Menciones @ (Q05): el indice de ficheros usa `git ls-files` (respeta .gitignore) y, sin repo, un
// recorrido propio. Mismo criterio de confianza que git y que el arranque de un agente.
const MENTION_INDEX_MAX_BUFFER_BYTES = 32 * 1024 * 1024;
async function listGitFilesForMentions(cwd: string): Promise<readonly string[] | null> {
  const bin = findGitBinary();
  if (bin === null) return null;
  try {
    const stdout = await execCapturingStdout(bin, ['-c', 'core.fsmonitor=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
      cwd,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' },
      timeoutMs: GIT_TIMEOUT_MS,
      maxBufferBytes: MENTION_INDEX_MAX_BUFFER_BYTES,
    });
    return stdout.split('\0').filter((file) => file.length > 0);
  } catch (err) {
    mainLog('warn', 'git ls-files fallo para las menciones; se recorre la carpeta', { cwd, error: err instanceof Error ? err.message : String(err) });
    return null;
  }
}

let fileIndexSingleton: FileIndexService | null = null;
function getFileIndexService(): FileIndexService {
  fileIndexSingleton ??= new FileIndexService({
    listGitFiles: listGitFilesForMentions,
    walk: (cwd, maxFiles) =>
      walkFiles(cwd, maxFiles, { readdir: nodeReaddir, onUnreadable: (dir, err) => mainLog('warn', 'Carpeta ilegible al indexar menciones', { dir, error: String(err) }) }),
    isTrusted: isFolderTrusted,
    stat: statBytes,
    readHead: readHeadBytes,
    now: Date.now,
  });
  return fileIndexSingleton;
}

function mentionResolverDeps(): MentionResolverDeps {
  return { isTrusted: isFolderTrusted, realpath: nodeRealpath, platform: process.platform, stat: statBytes, readHead: readHeadBytes, readFile };
}

// Confia el usuario en esta carpeta? Suman DOS fuentes, y las dos son decisiones suyas:
//  - `trustedFolders` de los ajustes de Mage: lo que contesto en el dialogo de Mage.
//  - `projects[<ruta>].hasTrustDialogAccepted` del config del CLI de esa cuenta: lo que ya contesto en
//    el CLI. Solo se LEE (ese fichero lo reescribe el CLI mientras corre y ademas guarda credenciales);
//    esta ahi para no volver a preguntar lo que el usuario ya autorizo.
// La comprobacion sube por los directorios padre en las dos, igual que hace el CLI.
function isFolderTrusted(cwd: string, accountDir: string): boolean {
  const settings = getSettingsStore().load();
  if (workspaceTrusted(cwd, [], scratchRoots())) return true;
  if (workspaceTrusted(cwd, settings.distrustedFolders ?? [], [])) return false;
  const own = settings.trustedFolders;
  if (workspaceTrusted(cwd, own, scratchRoots())) return true;
  // Una pestaña del runtime sin cuenta (A6): no hay config del CLI que leer, solo las confianzas de Mage.
  if (accountDir.length === 0) return false;
  const fromCli = readCliTrustedFolders(accountDir, { exists: existsSync, readFile: (path) => readFileSync(path, 'utf8') });
  return workspaceTrusted(cwd, fromCli, []);
}

// Cuantas rutas acepta `existsDirs` de una vez: el renderer pide las tarjetas de proyectos recientes
// (6) y el ultimo proyecto (1). Un tope holgado impide que un mensaje IPC ponga a main a hacer stat
// de miles de rutas.
const EXISTS_DIRS_MAX = 64;

// ¿Existe cada carpeta? Solo dice si/no (ni contenido ni metadatos) y solo de rutas ABSOLUTAS.
function existsDirs(paths: unknown): readonly boolean[] {
  if (!Array.isArray(paths) || paths.length > EXISTS_DIRS_MAX || !paths.every((p) => typeof p === 'string')) {
    throw new Error(`existsDirs espera hasta ${EXISTS_DIRS_MAX} rutas de texto: ${JSON.stringify(paths)?.slice(0, 200)}`);
  }
  return (paths as readonly string[]).map((path) => isAbsolute(path) && existsSync(path) && statSync(path).isDirectory());
}

// Raiz de los directorios de borrador. Un solo sitio: si la calculan dos, un dia divergen y la fila de
// informacion deja de reconocer el scratchpad sin que nada falle.
function scratchPaths(): Parameters<typeof localScratchRoot>[0] {
  const paths = { platform: process.platform, home: homedir(), userData: app.getPath('userData'), temp: app.getPath('temp'), env: process.env };
  return scratchWorkspacePaths(paths, decideTestHome({ env: process.env, isPackaged: app.isPackaged }));
}
function scratchRoot(): string {
  return localScratchRoot(scratchPaths());
}
// La raiz local ENTERA cuenta como borrador: cada perfil (instalada, `pnpm dev`, verify:gui) tiene su
// `<hash>/mage-scratch`, y un chat sin carpeta de OTRO perfil salia en el lateral como proyecto con nombre de uuid.
// Cada raiz va tal cual Y canonizada: el temporal de Windows puede venir en forma 8.3 (`DMARAT~1`) y las
// conversaciones guardan la ruta con la que se lanzaron, no la canonica.
function scratchRoots(): readonly string[] {
  const raw = [scratchRoot(), localMageRoot(scratchPaths()), join(app.getPath('temp'), 'mage-scratch'), join(app.getPath('userData'), 'mage-scratch')];
  return [...new Set([...raw.map(root => canonicalPath(root)), ...raw])];
}

// Barrido de scratchpads (auditoria B.4.2). La POLITICA la elige el usuario y por defecto es 'never':
// esto borra ficheros de su disco, asi que no puede pasar sin que lo haya pedido. Quien decide QUE
// sobra es el modulo puro; aqui solo se lee el directorio y se borra.
//
// Nunca lanza: un barrido que falla (un antivirus reteniendo un handle en Windows, permisos) no puede
// impedir que la app arranque ni que se cierre. Lo que no se pudo borrar se intenta al siguiente pase.
function sweepScratchDirs(): void {
  const retention = getSettingsStore().load().scratchRetention;
  if (retention === 'never') return;
  const root = scratchRoot();
  if (!existsSync(root)) return;
  try {
    const entries = readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => {
        const path = join(root, entry.name);
        // `mtimeMs` de la carpeta: cambia al crear o borrar algo dentro, que es lo que se quiere medir
        // ("¿se uso esto?"). Un stat que falle deja NaN y el modulo puro CONSERVA la carpeta.
        try {
          return { name: entry.name, mtimeMs: statSync(path).mtimeMs };
        } catch {
          return { name: entry.name, mtimeMs: Number.NaN };
        }
      });
    const expired = expiredScratchDirs(entries, retention, Date.now());
    for (const name of expired) rmSync(join(root, name), { recursive: true, force: true });
    if (expired.length > 0) mainLog('info', 'Scratchpads barridos', { retention, borrados: expired.length });
  } catch (err) {
    mainLog('warn', 'No se pudieron barrer los scratchpads', { error: err instanceof Error ? err.message : String(err) });
  }
}

// webContents a los que ya se engancho el `destroyed` (uno por ventana, no uno por sesion).
const sessionOwnersWatched = new Set<number>();

// Las sesiones mueren con la ventana que las creo (P-028, raiz de 17 y 36). Sin esto, cerrar una
// ventana dejaba sus CLI vivos y mudos: los eventos se tiraban (`sender.isDestroyed()`), un permiso
// pendiente se quedaba colgado y reabrir la pestaña chocaba con "ya esta abierta en otra pestaña".
function stopSessionsWhenDestroyed(sender: Electron.WebContents): void {
  if (sessionOwnersWatched.has(sender.id)) return;
  sessionOwnersWatched.add(sender.id);
  const ownerId = sender.id;
  sender.once('destroyed', () => {
    sessionOwnersWatched.delete(ownerId);
    const stopped = sessionCoordinator.stopOwnedBy(ownerId).length;
    if (stopped > 0) mainLog('info', 'Sesiones paradas al cerrarse su ventana', { stopped });
  });
}

// Registro de handlers IPC: puentean el renderer con el SessionManager. Los eventos del motor se
// empujan al webContents que creo la sesion (guardando contra un renderer ya destruido).
function relaySessionEvent(payload: { readonly sessionId: string; readonly event: MageEvent },
  { sender, configDir, accountDir, cwd }: { sender: Electron.WebContents | null; configDir: string; accountDir: string; cwd: string }): void {
  sessionSettings.observe(payload.sessionId, payload.event);
      // Antes del `send`: el renderer nunca tiene un bloque con un fichero que main aun no conoce.
      touchedPaths.recordEvent(cwd, payload.event);
      // Cache del catalogo "/" (2.2): la sesion es la UNICA fuente del catalogo real, y una
      // conversacion recien abierta no tiene sesion. Se escribe con el config dir de la sesion: si no,
      // la cache de una cuenta acabaria con el catalogo de otra.
      if (payload.event.kind === 'commands_available') {
        cacheCommandCatalog(configDir, payload.event.commands, cwd);
      }
      // Y el de modelos (P-026 2.4), del mismo `initialize` y con el mismo config dir.
      if (payload.event.kind === 'models_available') {
        cacheModelCatalog(configDir, payload.event.models);
      }
      // Pensamiento: el CLI lo emite en vivo y luego lo persiste VACIO en su transcripcion (medido), asi
      // que si no lo guarda Mage aqui, se pierde al reanudar. Se acumula por sesion y se cierra el
      // bloque en cuanto llega un evento que no es un delta de pensamiento.
      captureThinking(payload.sessionId, payload.event);
      // Uso por stream (9.3): el CLI regala la foto de consumo en cada turno, sin que Mage gaste una
      // peticion.
      if (payload.event.kind === 'usage_limits') {
        // Con la clave de la CUENTA: `UsageGet` solo sirve cuentas gestionadas.
        usageService.recordStreamUsage(accountDir, {
          fiveHour: payload.event.fiveHour,
          sevenDay: payload.event.sevenDay,
        });
      }
      if (payload.event.kind === 'result' && getProviderAccounts().find('claude', accountDir)?.authKind === 'api-key') {
        try { apiUsageStore.record(accountDir, payload.event.result); }
        catch (err) { mainLog('warn', `No se pudo guardar el uso API de ${accountDir}: ${err instanceof Error ? err.message : String(err)}`); }
      }
      if (sender !== null && !sender.isDestroyed()) sender.send(EVENT_CHANNEL, payload);
    }

// Sin ventana (sender null) la crea el host local (F7.2): nadie es su dueño, no muere con ninguna ventana y sus eventos no van a ningún renderer; las guardas son las mismas.
function launchSession(params: CreateSessionParams, sender: Electron.WebContents | null): CreateSessionResult {
    // FRONTERA DE CONFIANZA. Lanzar el CLI en una carpeta ejecuta lo que esa carpeta traiga (hooks,
    // `.claude/settings.json`, servidores MCP del repo), asi que abrir un repositorio ajeno es ejecutar
    // codigo ajeno. La guarda va AQUI y no en el selector de carpeta porque este es el unico punto por
    // el que pasan TODOS los arranques: pestana nueva, `--resume`, restaurar el workspace al abrir la
    // app y dividir el panel. El renderer pregunta antes para que el usuario vea un dialogo y no un
    // error; esto es lo que lo hace cierto aunque el renderer se salte el paso.
    // Y la CUENTA se valida como en el resto de canales con ruta (`UsageGet`, `ConversationsList`…):
    // este es el unico que LANZA UN PROCESO, asi que un `accountDir` arbitrario seria un CLI corriendo
    // contra un config dir ajeno —con sus credenciales y sus hooks— por un solo mensaje IPC.
    const recreated = ensureWorkingDirectory(params.cwd, scratchRoots(), { exists: path => existsSync(path) && statSync(path).isDirectory(), mkdir: path => { mkdirSync(path, { recursive: true }); } });
    assertLaunchable(params);
    assertConversationNotLockedElsewhere(params);
    prepareAgyResume(params);
    // El config dir vuelve al renderer para localizar transcripciones/memoria de la conversacion.
    const configDir = params.accountDir;
    const project = params.projectId === undefined ? undefined : getSettingsStore().load().chatProjects.find((candidate) => candidate.id === params.projectId);
    const task = params.provider === 'claude' || params.provider === 'codex'
      ? getTaskService().claimForLaunch({ provider: params.provider, accountDir: params.accountDir, cwd: params.cwd, resumeSessionId: params.resumeSessionId, taskId: params.taskId })
      : null;
    const projectInstructions = [task === null ? undefined : buildTaskInstructions(task), project?.instructions.trim().slice(0, 8000), params.contextImport?.slice(0, IMPORTED_CONTEXT_LIMITS.max)]
      .filter((text): text is string => text !== undefined && text.length > 0).join('\n\n') || undefined;
    const effectiveParams = { ...params, accountDir: configDir, projectInstructions };
    launchingTaskExtras = task === null ? [] : getTaskService().launchExtrasFor(task, params.cwd);
    const markTaskRun = taskRunMarkerFor(task, params);
    let sessionId: string;
    try {
      sessionId = sessionCoordinator.create(effectiveParams, (payload) => {
        markTaskRun(payload.conversationId);
        relaySessionEvent(payload, { sender, configDir, accountDir: params.accountDir, cwd: params.cwd });
      }, sender?.id);
    } finally {
      launchingTaskExtras = [];
    }
    sessionSettings.record(sessionId, settingsOfLaunch(params));
    sessionTitles.register(sessionId, params);
    if (task !== null) getTaskService().bindSession(task.id, sessionId, task.provider);
    if (params.forkFrom !== undefined) recordClaudeFork(sessionId, params.forkFrom.sessionId);
    if (sender !== null) stopSessionsWhenDestroyed(sender);
    return { sessionId, configDir, ...(recreated ? { workspaceWarning: localized('events.workspace.scratchRecreatedKept', { path: params.cwd }) } : {}) };
  }

// Una conversación NUEVA que lanza una tarea de Mage queda marcada en el índice en cuanto tiene id. Reanudarla no la vuelve a marcar.
function taskRunMarkerFor(task: TaskRecord | null, params: CreateSessionParams): (conversationId: string | null) => void {
  if (task === null || params.resumeSessionId !== undefined) return () => undefined;
  return taskRunMarker({
    record: (conversationId) => getConversationIndexStore().recordTaskRun(conversationId, task.id),
    warn: (message, data) => mainLog('warn', message, data),
  });
}

// U17: sesiones del host (sin ventana) que la ventana principal puede adoptar, y quién sigue cuál.
const adoptableSessions = new AdoptableSessions();
// Cuenta dueña y modelo de cada sesión del host, guardados en el índice para que la ventana nunca la abra con otra cuenta.
const hostOwnership = new HostOwnership({
  coordinator: sessionCoordinator,
  index: { recordHostSession: (id, record) => getConversationIndexStore().recordHostSession(id, record) },
  log: mainLog,
});
// D-M6: credencial por sesion que identifica al hijo ante `mage mcp`.
const mcpCallers = new McpCallers({ randomBytes, isLive: (id) => sessionCoordinator.ownerOf(id) !== undefined });
// Clientes emparejados del host (la terminal) y las peticiones de emparejar que esperan respuesta en la ventana.
const hostClientStore = new HostClientStore({
  readFile: () => readSnapshot(fileSystemDeps(), hostClientsFile()),
  writeFile: (content) => writeAtomic(fileSystemDeps(), hostClientsFile(), content),
  randomBytes,
  newId: randomUUID,
  now: () => new Date().toISOString(),
  log: mainLog,
});
const hostPairing = new HostPairing({
  canAsk: showWindowForPairing,
  // A todas: cualquier ventana puede contestar, y las demás tienen que cerrar su diálogo.
  publish: (pending) => windowManager.broadcast(HOST_PAIR_REQUESTS_CHANNEL, pending),
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  newId: randomUUID,
});

function hostClientsFile(): string {
  return join(app.getPath('userData'), HOST_CLIENTS_FILE);
}

// Sin interfaz no hay dónde autorizar. Con ella, la ventana principal sale al frente (recreada si estaba en la bandeja):
// quien pide emparejar está en la terminal y el diálogo tiene que verse.
function showWindowForPairing(): boolean {
  if (runsHeadless) return false;
  // `verify:gui` en segundo plano: la ventana existe fuera de la pantalla y no se activa.
  if (backgroundTestRun) windowManager.ensureMain();
  else focusMainWindow();
  return true;
}
// Navegador de Mage (F11b): uno por sesión viva (D-S1), en la ventana de su panel o, sin panel, en la de aparcamiento (D-S3, Z01).
const viewPlacement = new ViewPlacement<PopoutWindow>(createParkingHost(createParkingWindow));
// El visor de artifacts es una entrada más del registro, con su id reservado (ver `artifactViewer.ts`).
const browserRegistry: BrowserRegistry = new BrowserRegistry({
  createBrowser: (instanceId, sessionId) => sessionId === ARTIFACT_VIEWER_SESSION_ID
    ? artifactViewer.createBrowser(instanceId)
    : new IsolatedBrowser(instanceId, electronBrowserDeps, { fileRoot: sessionCoordinator.rewindContext(sessionId).cwd }),
  newId: randomUUID,
  isLive: (sessionId) => sessionId === ARTIFACT_VIEWER_SESSION_ID ? artifactViewer.isOpen() : sessionCoordinator.ownerOf(sessionId) !== undefined,
  onChange: broadcastBrowserStates,
  onOpened: (_sessionId, handle) => viewPlacement.ensureHosted(handle),
  onClosed: (sessionId, handle) => {
    browserPopouts.forget(handle);
    penSessions.discard(sessionId);
    if (sessionId === ARTIFACT_VIEWER_SESSION_ID) artifactViewer.forget();
  },
  isPoppedOut: (handle) => viewPlacement.detachedWindowOf(handle) !== null,
  log: mainLog,
});
// Visor de artifacts: carga la URL real del artifact en un navegador aislado con la sesion web de claude.ai de la cuenta
// (particion persistente propia, endurecida en `claudeWeb.ts`). Sus enlaces https externos van al navegador del sistema.
const artifactViewer: ArtifactViewer = new ArtifactViewer({
  registry: () => browserRegistry,
  createBrowser: (instanceId, accountDir) =>
    new IsolatedBrowser(instanceId, electronBrowserDeps, {
      fileRoot: null,
      claudeWeb: {
        partition: partitionForAccount(accountDir),
        harden: (browserSession, contents) => {
          hardenClaudeWebSession(browserSession);
          hardenClaudeWebContents(contents, openViewerLinkOutside);
        },
      },
    }),
  sessionOf: webSessionOf,
  closeWindowsOf: closeArtifactWindowsOf,
  log: (message, detail) => mainLog('warn', message, { error: detail }),
});

// La sesion web de claude.ai de una cuenta, sobre su particion (se crea al usarla por primera vez).
function webSessionOf(accountDir: string): WebSession {
  const partition = partitionForAccount(accountDir);
  return {
    hasSession: () => hasClaudeWebSession(session.fromPartition(partition)),
    onSessionChange: (callback) => onClaudeWebSessionChange(session.fromPartition(partition), callback),
    forget: async () => void (await forgetWebPartition(accountDir)),
  };
}

// Vacia la particion web de una cuenta si existe (si no, no se crea una vacia). Devuelve si habia algo que olvidar.
function forgetWebPartition(accountDir: string): Promise<boolean> {
  return forgetClaudeWebPartition(partitionForAccount(accountDir), {
    userDataDir: app.getPath('userData'),
    exists: existsSync,
    sessionFor: (partition) => session.fromPartition(partition),
  });
}

// Un enlace del artifact hacia fuera: al navegador del sistema (su guarda solo deja https). Un fallo se registra.
function openViewerLinkOutside(url: string): void {
  openWithService.openExternal(url).catch((error: unknown) => {
    // Solo el esquema y el host: la URL entera de una pagina ajena puede llevar cosas en la query.
    const { protocol, host } = new URL(url);
    mainLog('warn', 'No se pudo abrir fuera un enlace del visor de artifacts', { target: `${protocol}//${host}`, error: error instanceof Error ? error.message : String(error) });
  });
}
// Ventanas propias del navegador (una por navegador como mucho), por el id de su webContents: la IPC del navegador
// las reconoce como ventanas de Mage y reciben su estado. No son del workbench: no salen en `windowManager`.
const browserPopoutWindows = new Map<number, BrowserWindow>();
const browserPopouts = new BrowserPopouts({ registry: browserRegistry, placement: viewPlacement, createWindow: createBrowserPopoutWindow });
const penSessions = new PenSessions({ registry: browserRegistry, imageDeps: electronImageDeps, newId: randomUUID });
const windowAttachments = new WindowAttachments({ coordinator: sessionCoordinator, eventChannel: EVENT_CHANNEL });
// D-M11: registro de main de las delegadas del MCP (uno para todas las conexiones).
const delegationLog = new DelegationLog({ coordinator: sessionCoordinator, now: Date.now, onTurnDone: (child, resultDelivered) => delegatedCloser.turnDone(child.sessionId, resultDelivered) });
// Cierra las delegadas al acabar (o a petición) según su `onDone`; una cerrada deja de ser adoptable hasta que un envío la reabra.
const delegatedCloser = new DelegatedCloser({
  now: Date.now,
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  retire: (sessionId) => delegationLog.retire(sessionId),
  close: (sessionId) => { sessionCoordinator.closeByMage(sessionId); adoptableSessions.remove(sessionId); },
  excludeFromKeepAlive: (sessionId) => sessionCoordinator.excludeFromKeepAlive(sessionId),
  log: logBus.loggerFor('engine'),
});
// «Continuar al restablecerse» (solo Claude por suscripción): el booleano vive en el coordinador; esto programa el «continúa».
const resumeOnReset = new ResumeOnReset({
  store: { get: (sessionId) => sessionCoordinator.resumeOnResetOf(sessionId), set: (sessionId, enabled) => sessionCoordinator.setResumeOnReset(sessionId, enabled) },
  usage: (sessionId) => usageOfAccount(sessionCoordinator.rewindContext(sessionId).accountDir),
  send: (sessionId, text) => { sessionCoordinator.send({ sessionId, text }); },
  notify: (sessionId, text) => sessionCoordinator.announce(sessionId, { kind: 'notice', localized: text }),
  setTimer: (fn, ms) => {
    const timer = setTimeout(fn, ms);
    return () => clearTimeout(timer);
  },
  now: Date.now,
  log: logBus.loggerFor('engine'),
});
// Nombres de las conversaciones de Claude: el título que genera el CLI tras el primer turno y renombrar una viva.
const sessionTitles = new SessionTitles({
  request: (sessionId, request, timeoutMs) => sessionCoordinator.engineRequest(sessionId, request, timeoutMs),
  announce: (sessionId, event) => sessionCoordinator.announce(sessionId, event),
  providerOf: (sessionId) => sessionCoordinator.rewindContext(sessionId).provider,
  nativeIdOf: (sessionId) => sessionCoordinator.rewindContext(sessionId).nativeId,
  log: logBus.loggerFor('engine'),
});
// Modelo, esfuerzo y modo de cada sesión viva: lo hereda una delegada (mage_create_session).
const sessionSettings = new SessionSettingsRegistry();
// Delegadas pedidas sin modelo o sin esfuerzo que esperan a la tarjeta «Lanzar» de su creadora (una para todas las conexiones).
const pendingLaunches = new PendingLaunches();
// D-M11: UN almacén de idempotencia para todas las conexiones MCP.
const mcpIdempotency = new MemoryIdempotencyStore();

// Los ids vivos de una sesión del host; null si el coordinador ya no la sigue.
function liveIdsOf(sessionId: string): { conversationId: string | null; nativeId: string | null } | null {
  if (sessionCoordinator.ownerOf(sessionId) === undefined) return null;
  const snapshot = sessionCoordinator.snapshot(sessionId);
  return { conversationId: snapshot.conversationId, nativeId: snapshot.nativeRef?.nativeId ?? null };
}

// Una sesión del host (sin ventana): se lanza como siempre y queda adoptable por la ventana principal (U17).
function launchHostSession(params: CreateSessionParams, origin: AdoptableSession['origin'], createdBy: AdoptableSession['createdBy'] = null, title?: string): string {
  const { sessionId, configDir } = launchSession(params, null);
  const entry = {
    sessionId, provider: params.provider, accountId: params.accountDir, configDir, cwd: params.cwd, model: params.model,
    ...(params.effort === undefined ? {} : { effort: params.effort }),
    ...(params.permissionMode === undefined ? {} : { permissionMode: params.permissionMode }),
    ...(title === undefined ? {} : { title }),
    origin, createdBy,
  };
  adoptableSessions.add(entry);
  hostOwnership.watch(sessionId, {
    accountId: params.accountDir, provider: params.provider, model: params.model,
    ...(params.effort === undefined ? {} : { effort: params.effort }),
    ...(params.permissionMode === undefined ? {} : { permissionMode: params.permissionMode }),
  });
  const ids = liveIdsOf(sessionId);
  if (ids !== null) liveMainWindow()?.webContents.send(SESSION_ADOPTABLE_CHANNEL, { ...entry, ...ids });
  return sessionId;
}

// Adoptar solo vale para sesiones del host: una con ventana ya tiene su dueño.
function attachWindowToHostSession(sender: Electron.WebContents, sessionId: string): ConversationSnapshot {
  if (!adoptableSessions.has(sessionId)) throw new Error(`SessionAttach: la sesión ${sessionId} no es del host`);
  return windowAttachments.attach(toAttachTarget(sender), sessionId);
}

// Divergir: la sesion ya esta creada; anotar de quien nacio no debe tumbarla si el disco falla.
function recordClaudeFork(childId: string, parentId: string): void {
  try {
    getRewindState().recordFork(childId, parentId, 'claude', Date.now());
  } catch (err) {
    mainLog('warn', 'No se pudo anotar el fork', { childId, parentId, error: err instanceof Error ? err.message : String(err) });
  }
}

function createSessionFromIpc(event: Electron.IpcMainInvokeEvent, params: CreateSessionParams): CreateSessionResult {
  const result = launchSession(params, event.sender);
  if (params.resumeOnReset === true) enableResumeOnResetOnCreate(result.sessionId);
  return result;
}

// Facturación de una cuenta de Claude: las de API están en el registro de cuentas; la principal y las de login, no.
function claudeBillingOf(accountDir: string): AccountAuthKind {
  return getProviderAccounts().find('claude', accountDir)?.authKind === 'api-key' ? 'api-key' : 'subscription';
}

// «Continuar al restablecerse» solo existe en Claude por suscripción: en cualquier otra sesión se rechaza con el motivo.
function setResumeOnResetChecked(sessionId: string, enabled: boolean): void {
  if (enabled) {
    const { provider, accountDir } = sessionCoordinator.rewindContext(sessionId);
    const billing = provider === 'claude' ? claudeBillingOf(accountDir) : undefined;
    if (!supportsResumeOnReset(provider, billing)) throw new Error(`«Continuar al restablecerse» solo existe en Claude por suscripción (recibido: ${provider}/${billing ?? 'sin cuenta de Claude'})`);
  }
  resumeOnReset.set(sessionId, enabled);
}

// Al crear una pestaña con la opción encendida: si la cuenta no la admite se ignora, y queda dicho en el log.
function enableResumeOnResetOnCreate(sessionId: string): void {
  try {
    setResumeOnResetChecked(sessionId, true);
  } catch (error) {
    mainLog('warn', 'Se ignora «Continuar al restablecerse» al crear la sesión', { sessionId, error: error instanceof Error ? error.message : String(error) });
  }
}

function registerIpcHandlers(): void {
  registerConversationLockIpc(ipcMain, getConversationLocks);
  const deps = createIpcDependencies();
  registerEngineIpc(deps);
  registerApplicationIpc(deps);
}

let agyProbe: { atMs: number; installed: boolean } | null = null;

interface IpcDependencies {
  readonly conversationAdminService: ReturnType<typeof createIpcConversationAdminService>;
  readonly requireSafeConversation: ReturnType<typeof createIpcRequireSafeConversation>;
  readonly settingsStore: ReturnType<typeof createIpcSettingsStore>;
  readonly instructionsService: ReturnType<typeof createIpcInstructionsService>;
  readonly effectiveSettingsService: ReturnType<typeof createIpcEffectiveSettingsService>;
  readonly projectFileService: ReturnType<typeof createIpcProjectFileService>;
}

function createIpcDependencies(): IpcDependencies {
  return {
    conversationAdminService: createIpcConversationAdminService(),
    requireSafeConversation: createIpcRequireSafeConversation(),
    settingsStore: createIpcSettingsStore(),
    instructionsService: createIpcInstructionsService(),
    effectiveSettingsService: createIpcEffectiveSettingsService(),
    projectFileService: createIpcProjectFileService(),
  };
}

function createIpcConversationAdminService() {
  return new ConversationAdminService({
    exists: existsSync,
    removeFile: (p) => rmSync(p, { force: true }),
    removeDir: (p) => rmSync(p, { recursive: true, force: true }),
    ensureDir: (p) => mkdirSync(p, { recursive: true }),
    move: (from, to) => renameSync(from, to),
    realpath: (p) => realpathSync(p),
    runtimeRoot: runtimeTranscriptRoot(),
  });
}

function createIpcRequireSafeConversation() {
  return (accountDir: string, sessionId: string): void => {
    if (!isManagedAccountConfigDir(accountDir)) {
      throw new Error(`Cuenta no valida para administrar conversaciones: ${accountDir}`);
    }
    if (!/^[A-Za-z0-9_-]+$/.test(sessionId)) {
      throw new Error(`sessionId no valido: ${JSON.stringify(sessionId)}`);
    }
  };
}

function createIpcSettingsStore() {
  return getSettingsStore();
}

function createIpcInstructionsService() {
  return new InstructionsService({ ...instructionsFs, bridgeSpecFor, claudeUserDir: claudeUserDir() });
}

function createIpcEffectiveSettingsService() {
  return new EffectiveSettingsService({
    exists: existsSync,
    readFile: (path) => readFileSync(path, 'utf8'),
    commonSettingsPath: settingsCommonPath(),
    log: (level, message) => mainLog(level, message),
  });
}

function createIpcProjectFileService() {
  return new ProjectFileService({
    isRegularFile,
    readFile: (path) => readFileSync(path, 'utf8'),
    writeFile: (path, content) => writeFileSync(path, content, 'utf8'),
    mtimeMs: (path) => (existsSync(path) ? statSync(path).mtimeMs : null),
    byteLength: (path) => statSync(path).size,
    // TRES raices fuera del cwd sin pregunta: los planes del CLI, su memoria y su scratchpad. Las tres
    // ancladas por estructura, nunca por prefijo — ver el comentario de cada una. El resto de fuera
    // solo con aprobacion del usuario (dialogo nativo de `approveOutsideFile`).
    isAllowedOutsideCwd: (path: string) => isUnderManagedPlans(path) || isUnderManagedMemory(path) || isUnderCliScratchpad(path),
    isApprovedOutside,
    isTouchedByConversation: (path: string) => touchedPaths.has(path),
    isBinary: isBinaryFile,
    issueMediaUrl: (realPath, mtimeMs) => mediaTokens.issue(realPath, mtimeMs),
    countPages: countPdfFilePages,
    readBytes: (path) => readFileSync(path),
  });
}

function registerEngineIpc(deps: IpcDependencies): void {
  registerSessionIpc1();
  registerSessionIpc2();
  registerRuntimeIpc1();
  registerAccountsIpc1();
  registerAccountsIpc2();
  registerAgyAccountIpc();
  registerDialogIpc1();
  registerAboutIpc1();
  registerWindowIpc1();
  registerTranscriptIpc1();
}

function registerApplicationIpc(deps: IpcDependencies): void {
  registerTranscriptIpc2(deps);
  registerConversationsIpc1(deps);
  registerConversationMigrationIpc();
  registerCodexLegacyIpc(deps.requireSafeConversation);
  registerSettingsIpc1(deps);
  registerThinkingIpc1();
  registerArtifactIpc1(deps);
  registerArtifactsIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener),
    service: artifactsService,
    viewer: artifactViewer,
    thumbnails: artifactThumbnails,
    accountIds: () => claudeOauthAccountDirs(listAllAccounts()),
  });
  registerVoiceIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener),
    listen: (channel, listener) => ipcMain.on(channel, listener),
    service: voiceService,
    log: mainLog,
    isWorkbench: (sender) => workbenchContents.has(sender),
  });
  registerProjectIpc1(deps);
  registerSharedIpc1();
  registerPromptIpc1();
  registerPromptIpc2();
  registerThemeIpc1();
  ipcMain.handle(IpcChannel.KeepAliveStats, (): KeepAliveStats => getRewindState().keepAliveTotals());
  registerMcpRegistrationIpc();
}

// Solo la ventana que creo la sesion y la principal le dan ordenes (F2.6).
function windowControlsSession(senderId: number, sessionId: string): boolean {
  return canControlSession({
    ownerOf: (id) => sessionCoordinator.ownerOf(id),
    isMainWindow: (webContentsId) => windowManager.windowIdOf(webContentsId) === MAIN_WINDOW_ID,
  }, senderId, sessionId);
}

function registerSessionIpc1(): void {
  registerLaunchCardIpc({ handle: (channel, listener) => ipcMain.handle(channel, listener), pending: pendingLaunches, canControl: windowControlsSession });
  registerSessionIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener),
    sessions: trackedSessionCommands(),
    coordinator: sessionCoordinator,
    rewind: createRewindCoordinator(),
    createSession: createSessionFromIpc,
    validateAttachments,
    loadDocuments: (refs, existing) => loadDocuments(refs, { realpath: nodeRealpath, stat: statBytes, readHead: readHeadBytes, readFile }, existing),
    listAdoptable: () => adoptableSessions.list(liveIdsOf),
    attachWindow: (event, sessionId) => attachWindowToHostSession(event.sender, sessionId),
    // D-M11: el registro de delegaciones es un suscriptor más del coordinador; no cuenta como cliente que mantenga viva la sesión; tampoco la marca de la cuenta dueña.
    closeFromWindow: (event, sessionId) => closeSessionFromWindow({
      attachments: windowAttachments,
      coordinator: { subscriberCount: (id) => sessionCoordinator.subscriberCount(id) - delegationLog.watchCount(id) - hostOwnership.watchCount(id), close: (id) => sessionCoordinator.close(id) },
    }, event.sender.id, sessionId),
    canControl: windowControlsSession,
    // Carpeta scratch AISLADA por conversacion (subdir unico y vacio): asi crear un archivo nuevo
    // funciona a la primera, sin el "read first" de Claude Code por ficheros preexistentes.
    newScratchDir: () => {
      const dir = join(scratchRoot(), randomUUID());
      mkdirSync(dir, { recursive: true });
      return canonicalPath(dir);
    },
  });
}

// Los cambios de modelo, esfuerzo y modo desde la ventana quedan anotados para la herencia de las delegadas.
function trackedSessionCommands(): SessionCommands {
  return {
    setModel: (id, model) => { sessionManager.setModel(id, model); sessionSettings.apply(id, 'model', model); },
    setEffort: (id, effort) => { sessionManager.setEffort(id, effort); sessionSettings.apply(id, 'effort', effort); },
    setPermissionMode: (id, mode) => { sessionManager.setPermissionMode(id, mode); sessionSettings.apply(id, 'permissionMode', mode); },
    stopTask: (id, taskId) => sessionManager.stopTask(id, taskId),
    setResumeOnReset: setResumeOnResetChecked,
    renameSession: (id, title) => sessionTitles.rename(id, title),
  };
}

function registerSessionIpc2(): void {
  // La RAIZ, sin crear nada. Existe porque `getScratchDir` no sirve para saberla: acuña un
  // subdirectorio NUEVO en cada llamada, asi que preguntarla para averiguar la raiz devolvia un
  // hermano del que se buscaba —y de paso dejaba una carpeta vacia por cada arranque—. La usa la fila
  // de informacion del chat para saber si la conversacion vive en el scratchpad.
  ipcMain.handle(IpcChannel.SessionGetScratchRoot, () => scratchRoot());
  ipcMain.handle(IpcChannel.SessionGetScratchRoots, () => scratchRoots());
  // Solo lectura: la carpeta de usuario, para marcarla como riesgo en Carpetas de confianza.
  ipcMain.handle(IpcChannel.SystemHomeDir, (): string => accountsHome());
  ipcMain.handle(IpcChannel.FsExistsDirs, (_e, paths: unknown): readonly boolean[] => existsDirs(paths));
  ipcMain.handle(IpcChannel.CodexInstalled, (): boolean => findCodexBinary() !== null);
  // Uso de la suscripcion de agy (`/usage`, gratis: 0 turnos, medido en 1.2.14), con TTL.
  ipcMain.handle(IpcChannel.AgyUsageRead, (_e, accountDir: string): Promise<AgyUsageSnapshot> => readAgyUsageCached(accountDir));
  // Modos de permiso que expone cada CLI (respuesta 18): leidos del propio CLI, no de una lista fija.
  ipcMain.handle(IpcChannel.PermissionModesList, (): Promise<PermissionModesByProvider> => loadPermissionModes());
  ipcMain.handle(IpcChannel.AgyInstalled, () => {
    return isAgyInstalledCached();
  });
  // Sondeo de un proveedor para Configuracion (D2): ruta del binario detectada o URL del endpoint, y
  // los modelos que ofrece de verdad. Sin cache: se pide al abrir la seccion y al pulsar "Reintentar",
  // que es justo cuando el usuario acaba de cambiar algo (instalar el CLI, arrancar Ollama...).
  ipcMain.handle(IpcChannel.ProviderProbe, (_e, params: ProviderProbeParams) =>
    probeProvider(
      params,
      defaultProbeDeps(() => getCommandCatalogStore().loadModels(join(accountsHome(), cliLogin.accounts.mainDirName)), readCustomProviderApiKey),
    ),
  );
  // «Iniciar sesión» del aviso de un MCP del runtime propio (D3 de P-033).
  ipcMain.handle(IpcChannel.McpLoginOpen, (_e, loginId: unknown): Promise<void> => {
    if (typeof loginId !== 'string' || loginId.length === 0) throw new Error(`Id de inicio de sesión MCP inválido: ${JSON.stringify(loginId)}`);
    return mcpLogins.open(loginId);
  });
}

function registerRuntimeIpc1(): void {
  // «Probar conexión» del runtime propio (P-032 R7): la clave, si la hay, sale de la boveda aqui.
  ipcMain.handle(IpcChannel.RuntimeProbe, (_e, raw: unknown) =>
    probeRuntimeEndpoint(parseRuntimeProbeParams(raw), {
      catalog: runtimeModelCatalog,
      apiKeyFor: (id) => getSecretStore().get(providerApiKeySecretId(id)),
      savedBaseUrlFor: (id) => getSettingsStore().load().customProviders.find((provider) => provider.id === id)?.baseUrl ?? null,
    }),
  );
  // Clave de un proveedor del usuario: sube UNA vez, al guardarla, y se cifra en main. No hay canal para
  // leerla de vuelta: el renderer solo ve `hasApiKey` en los ajustes.
  ipcMain.handle(IpcChannel.ProviderApiKeySet, (_e, raw: unknown): void => {
    const { providerId, apiKey } = parseApiKeySetParams(raw);
    getSecretStore().set(providerApiKeySecretId(providerId), apiKey);
  });
  ipcMain.handle(IpcChannel.ProviderApiKeyDelete, (_e, raw: unknown): void => {
    getSecretStore().delete(providerApiKeySecretId(parseProviderId(raw)));
  });
  // Abrir con: revelar en el gestor / guardar-como los archivos generados por las tools.
  ipcMain.handle(IpcChannel.FileReveal, (_e, path: string) => openWithService.reveal(path));
  ipcMain.handle(IpcChannel.FileSaveAs, (_e, path: string) => openWithService.saveAs(path));
  ipcMain.handle(IpcChannel.OpenPath, (_e, path: string) => openWithService.openPath(path));
  ipcMain.handle(IpcChannel.OpenExternal, (_e, url: string) => openWithService.openExternal(url));
  // Cabecera propia (Ronda 3, item 9). setTitleBarOverlay solo existe en Windows/Linux y lanza si la
  // ventana no se creo con titleBarStyle:'hidden' -> guarda explicita, no try/catch mudo.
  // Sobre la ventana QUE LLAMA (no sobre la principal): con varias ventanas abiertas, recolorear la
  // franja de botones de la principal desde otra dejaba la que cambio de tema con los colores viejos.
  ipcMain.handle(IpcChannel.TitleBarOverlay, (event, colors: TitleBarOverlayColors) => {
    if (process.platform === 'darwin') return;
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window === null || window.isDestroyed()) return;
    window.setTitleBarOverlay({ ...colors, height: TITLE_BAR_HEIGHT_PX });
  });
}

// «Volver a comprobar» y fin de turno: relee del disco el login de una cuenta de Claude por suscripción. Ni CLI ni endpoint:
// recoge lo que haya escrito otra instalación. Una cuenta por clave de API no tiene login que releer.
function reloadAccountLogin(configDir: unknown): AccountLoginState {
  if (typeof configDir !== 'string') throw new Error(`Cuenta inválida al releer la sesión: ${JSON.stringify(configDir)}`);
  if (getProviderAccounts().find('claude', configDir)?.authKind === 'api-key') {
    throw new Error(`Una cuenta de Claude por clave de API no tiene sesión que releer: ${configDir}`);
  }
  const { status, expiresAt } = accountService.readLoginStatus(configDir);
  const state: AccountLoginState = { loginStatus: status, expiresAt };
  trackLoginStatus(configDir, state);
  return state;
}

// «Refrescar sesión»: solo cuentas de Claude por suscripción que Mage conoce. Lo renueva su CLI, no Mage, y solo si el
// disco no trae ya una sesión vigente.
async function refreshClaudeLogin(configDir: unknown): Promise<void> {
  const account = accountService.listAccounts().find((candidate) => candidate.configDir === configDir);
  if (account === undefined) throw new Error(`Cuenta desconocida para refrescar la sesión: ${JSON.stringify(configDir)}`);
  const models = await refreshAccountLogin({
    readLoginState: (dir) => accountService.readLoginStatus(dir),
    now: () => Date.now(),
    probeModels: (dir) => probeModelCatalog(MODEL_PROBE_DEPS, dir),
    log: authLogFn,
  }, account.configDir);
  if (models !== null && models.length > 0) cacheModelCatalog(account.configDir, models);
}

function registerAccountsIpc1(): void {
  // Cuentas: listar (datos seguros), crear (dir + enlaces + settings) y lanzar login interactivo
  // en terminal externa (headless no puede loguear). El binario se resuelve por SO.
  ipcMain.handle(IpcChannel.AccountsList, () => listAllAccounts());
  ipcMain.handle(IpcChannel.AccountsRefreshLogin, (_e, configDir: unknown) => refreshClaudeLogin(configDir));
  ipcMain.handle(IpcChannel.AccountsReloadLogin, (_e, configDir: unknown) => reloadAccountLogin(configDir));
  ipcMain.handle(IpcChannel.AccountsCodexConfirm, () => getCodexAccountCatalog().confirm(getProviderAccounts().list(accountService.listAccounts())));
  ipcMain.handle(IpcChannel.AccountsCreate, (_e, name: string): AccountInfo =>
    accountService.createAccount(name),
  );
  // Alta de la matriz (grupo E): Claude por API, Codex (ChatGPT o clave) y agy por clave. La clave sube
  // aqui UNA vez y se cifra; nunca vuelve al renderer.
  ipcMain.handle(IpcChannel.AccountsCreateFor, (_e, params: AccountCreateParams): AccountInfo => getProviderAccounts().create(params));
  // Login de ChatGPT de una cuenta de Codex por su CLI (sin verificar). Solo cuentas del registro.
  ipcMain.handle(IpcChannel.CodexLoginStart, (_e, configDir: unknown): Promise<CodexLoginResult> => {
    const entry = requireCodexSubscription(configDir, (home) => getProviderAccounts().find('codex', home));
    return getCodexLogin().login(entry.home).then((result) => {
      if (result.status === 'ok') getCodexAccountCatalog().invalidate(entry.home);
      return result;
    });
  });
  ipcMain.handle(IpcChannel.CodexLoginCancel, (): void => getCodexLogin().cancel());
  ipcMain.handle(IpcChannel.CodexAppsRead, (_e, configDir: unknown) => {
    const entry = requireCodexSubscription(configDir, (home) => getProviderAccounts().find('codex', home));
    return probeCodexAccount(codexAccountProbeDeps(), { home: entry.home, includeApps: true });
  });
  // Login por el CLI (Fase 9.2), en tres pasos porque el usuario pega el *code* en medio. El
  // whitelisting del configDir vive dentro del servicio (`validateConfigDir`), que es su frontera.
  ipcMain.handle(IpcChannel.AccountsLoginStart, (_e, params: LoginStartParams): Promise<CliLoginStart> => {
    loginConfigDir = params.configDir;
    return cliLoginService.start(params.configDir, params.email);
  });
}

// Login de una cuenta de agy por suscripcion: el CLI imprime una URL de Google y espera el codigo que da su web.
// Solo cuentas del registro (nunca un perfil arbitrario por IPC).
let agyLoginService: AgyLoginService | null = null;
function getAgyLogin(): AgyLoginService {
  agyLoginService ??= new AgyLoginService({
    spawnLogin: (profileDir) => {
      const child = spawn(resolveAgyBinary(), AGY_USAGE_ARGS, {
        cwd: profileDir, env: { ...scrubAgentEnv(process.env), USERPROFILE: profileDir, HOME: homedir(), ...AGY_FILE_TOKEN_ENV }, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
      });
      logStdinErrors(child, mainLog, 'agy-login');
      return child;
    },
    openUrl: (url) => openWithService.openExternal(url),
    killTree: (child) => killProcessTree(child, defaultKillTreeDeps()),
    sendCode: (child, code) => sendAgyLoginCode(child, code),
    tokenExists: (profileDir) => existsSync(join(profileDir, ...AGY_TOKEN_PARTS)),
    urlTimeoutMs: AGY_LOGIN_URL_TIMEOUT_MS,
    authTimeoutMs: AGY_LOGIN_AUTH_TIMEOUT_MS,
    pollMs: AGY_LOGIN_POLL_MS,
    settleMs: AGY_LOGIN_SETTLE_MS,
    exitWaitMs: AGY_LOGIN_EXIT_WAIT_MS,
  });
  return agyLoginService;
}

// agy lee el codigo de su CONSOLA, no de stdin (ver agyConsoleInput.ts): en Windows se le escribe como pulsaciones.
function sendAgyLoginCode(child: ChildProcessWithoutNullStreams, code: string): Promise<void> {
  if (process.platform !== 'win32' || child.pid === undefined) {
    child.stdin.write(`${code}
`);
    return Promise.resolve();
  }
  return sendToConsole({
    timeoutMs: AGY_CONSOLE_INPUT_TIMEOUT_MS,
    log: mainLog,
    spawnHelper: (script, pid) => spawn('powershell', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `& { ${script} } -TargetPid ${pid}`], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }),
  }, child.pid, code);
}

function registerAgyAccountIpc(): void {
  ipcMain.handle(IpcChannel.AgyLoginStart, (_e, configDir: unknown): Promise<AgyLoginStart> => {
    const entry = typeof configDir === 'string' ? getProviderAccounts().find('agy', configDir) : null;
    if (entry === null || entry.authKind !== 'subscription') throw new Error(`Cuenta de agy por suscripcion no valida: ${String(configDir)}`);
    return getAgyLogin().start(entry.home);
  });
  ipcMain.handle(IpcChannel.AgyLoginSubmit, (_e, code: unknown) => getAgyLogin().submitCode(typeof code === 'string' ? code : ''));
  ipcMain.handle(IpcChannel.AgyLoginCancel, (): Promise<void> => getAgyLogin().cancel());
}

function registerAccountsIpc2(): void {
  // Cuenta recien añadida (D7): se sondean sus modelos en cuanto tiene sesion, sin esperar al reinicio.
  ipcMain.handle(IpcChannel.AccountsLoginSubmitCode, async (_e, code: string): Promise<EmbeddedLoginResult> => {
    const result = await cliLoginService.submitCode(code);
    if (result.status === 'ok' && loginConfigDir !== null) probeModelsInBackground([loginConfigDir]);
    return result;
  });
  ipcMain.handle(IpcChannel.AccountsLoginCancel, (): void => cliLoginService.cancel());
  // El whitelisting de las dos rutas lo hace AccountService.adoptLogin, que es su frontera.
  ipcMain.handle(IpcChannel.AccountsAdoptLogin, (_e, params: AdoptLoginParams): void => {
    accountService.adoptLogin(params.sourceConfigDir, params.targetConfigDir);
    probeModelsInBackground([params.targetConfigDir]);
  });
  ipcMain.handle(IpcChannel.ModelCatalogLoad, (_e, accountDir: string): readonly ProviderModel[] =>
    getCommandCatalogStore().loadModels(accountDir),
  );
  // Borrar una cuenta (P-028, punto 30). Antes del borrado se paran sus sesiones en TODAS las ventanas
  // (un CLI vivo recrearia el dir o escribiria en uno borrado). NO se hace `claude auth logout`: las
  // cuentas que adoptaron el login comparten refresh token y revocarlo cerraria las demas.
  // Las guardas de datos (principal, carpeta compartida real con datos, enlace que no se quita) viven
  // en `AccountService.deleteAccount`, que es la frontera.
  ipcMain.handle(IpcChannel.AccountsDelete, async (_e, configDir: string) => {
    if (!isLaunchableAccountDir(configDir)) {
      throw new Error(`Cuenta no valida para borrar: ${configDir}`);
    }
    // Un login de agy a medias tiene el CLI vivo en el perfil que se va a borrar: se espera a que salga.
    if (getProviderAccounts().find('agy', configDir) !== null) await getAgyLogin().cancel();
    const stopped = sessionCoordinator.stopByConfigDir(configDir).length;
    if (stopped > 0) mainLog('info', `Paradas ${stopped} sesiones antes de borrar la cuenta "${configDir}"`);
    // Una cuenta del registro (API, Codex) se borra con su clave; una suscripcion de Claude, como siempre.
    if (!getProviderAccounts().delete(configDir)) accountService.deleteAccount(configDir);
    apiUsageStore.forget(configDir);
    getCommandCatalogStore().forgetAccount(
      configDir,
      (key) => pathEquals(key, configDir) || pathEquals(dirname(key), configDir),
    );
    await forgetArtifactWebSession(configDir);
  });
}

// Olvida la sesion web de claude.ai de una cuenta borrada: cierra sus ventanas de artifact y vacia su particion (solo si
// existe). La cuenta ya esta borrada: un fallo aqui se registra, no deshace el borrado.
async function forgetArtifactWebSession(configDir: string): Promise<void> {
  closeArtifactWindowsOf(configDir);
  try {
    await forgetWebPartition(configDir);
  } catch (error) {
    mainLog('warn', 'No se pudo olvidar la sesion web de claude.ai de una cuenta borrada', { error: error instanceof Error ? error.message : String(error) });
  }
}

// Uso de una cuenta para `UsageGet`, con la foto de sus ventanas para «Cuentas y consumo» (P-038 V11).
async function usageOfAccount(configDir: string): Promise<UsageInfo | null> {
  if (getProviderAccounts().find('claude', configDir)?.authKind === 'api-key') {
    const apiUsage = apiUsageStore.get(configDir);
    return { fiveHour: { utilization: 0, resetsAt: null }, sevenDay: { utilization: 0, resetsAt: null },
      limits: [], apiCreditsMinor: null, fetchedAt: Date.now(), ...(apiUsage === null ? {} : { apiUsage }) };
  }
  // Una cuenta de Codex no tiene endpoint de uso de Mage: lo que trajo su sesion (grupo E).
  if (getProviderAccounts().find('codex', configDir) !== null) {
    const stream = usageService.getStreamUsage(configDir);
    recordUsageWindows(configDir, stream);
    return stream;
  }
  if (!isManagedAccountConfigDir(configDir)) {
    throw new Error(`Cuenta no valida para consultar uso: ${configDir}`);
  }
  const info = await usageService.getUsage(configDir);
  recordUsageWindows(configDir, info);
  return info;
}

function registerDialogIpc1(): void {
  // Selector de carpeta de proyecto (cwd de una pestana). Devuelve null si el usuario cancela.
  ipcMain.handle(IpcChannel.DialogPickDirectory, async (): Promise<string | null> => {
    const options = { properties: ['openDirectory' as const] };
    const parent = liveMainWindow();
    const result = parent !== null ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return result.canceled || result.filePaths.length === 0 ? null : (result.filePaths[0] ?? null);
  });
  // Uso por cuenta (datos agregados seguros; el token no sale de main) y estado del servicio.
  // Whitelisting IPC (auditoria de seguridad, 2026-08-10): sin esto, un configDir arbitrario haria que
  // main leyera .credentials.json de CUALQUIER ruta y usara ese token contra la API de uso — mismo
  // patron que ConversationsList/AccountsDelete.
  ipcMain.handle(IpcChannel.UsageGet, (_e, configDir: string) => usageOfAccount(configDir));
  ipcMain.handle(IpcChannel.UsageHistoryGet, () => usageHistoryService.history());
  ipcMain.handle(IpcChannel.StatusGet, () => statusService.getStatus());
  // `app.getVersion()` lee el package.json de la app EMPAQUETADA, que es la version que el usuario
  // tiene instalada — no la del arbol de fuentes.
  ipcMain.handle(IpcChannel.AppVersionGet, () => app.getVersion());
  ipcMain.handle(IpcChannel.UiLanguageGet, () => getUiLanguageService().current());
  // Grupo B: dialogos propios de cierre y de actualizacion.
  ipcMain.handle(IpcChannel.CloseAnswer, (event, answer: unknown) => answerClosePrompt(event, answer));
  ipcMain.handle(IpcChannel.HostPairPending, () => hostPairing.pending());
  ipcMain.handle(IpcChannel.HostPairAnswer, (_event, answer: unknown) => {
    const { requestId, approve } = parseHostPairAnswer(answer);
    hostPairing.answer(requestId, approve);
  });
  ipcMain.handle(IpcChannel.HostClientsList, () => hostClientStore.list());
  ipcMain.handle(IpcChannel.HostClientsRevoke, (_event, clientId: unknown) => hostClientStore.revoke(parseClientId(clientId)));
  ipcMain.handle(IpcChannel.UpdateGetState, () => getUpdateState());
  ipcMain.handle(IpcChannel.UpdateInstall, () => installUpdate());
  ipcMain.handle(IpcChannel.UpdateCheck, () => checkForUpdatesNow());
}

function registerAboutIpc1(): void {
  // «Acerca de» (B.2/B.3): versiones del runtime y los avisos de terceros. Las rutas se calculan aqui
  // —es lo unico que sabe de Electron— y el servicio decide que existe y que se puede enseñar.
  // Avisos persistentes de inicio (F2.6, D-AppImage): hoy, Linux arrancado con el switch `no-sandbox`.
  // Espera a que el host local arranque o falle: así su aviso no depende de quién llega antes.
  ipcMain.handle(IpcChannel.StartupWarningsGet, async () =>
    startupWarnings({ platform: process.platform, hasNoSandboxSwitch: app.commandLine.hasSwitch('no-sandbox'), hostFailure: await hostFailure }));
  ipcMain.handle(IpcChannel.AboutGet, () =>
    buildAboutInfo(
      {
        appPath: app.getAppPath(),
        exeDir: dirname(app.getPath('exe')),
        electronDistDir: join(app.getAppPath(), 'node_modules', 'electron', 'dist'),
      },
      {
        app: app.getVersion(),
        electron: process.versions.electron,
        chromium: process.versions.chrome,
        node: process.versions.node,
      },
    ),
  );
}

function registerWindowIpc1(): void {
  // Opacidad de fondo (peticion del usuario): el alfa de las superficies lo pinta el renderer, pero
  // sin material detras el resultado seria alfa sobre NEGRO, no translucidez. En Windows 11 se activa
  // el acrilico del sistema, que es lo unico que hace que se vea el escritorio; y para que asome, el
  // color de fondo de la ventana tiene que ser transparente.
  //
  // Es win32 y punto: `setBackgroundMaterial` no existe en macOS/Linux (alli el equivalente es
  // `vibrancy`, que no se puede verificar sin maquina — riesgo asumido y escrito, como el resto del
  // empaquetado de esos dos SO). Fuera de Windows el ajuste sigue funcionando, pero mezcla contra el
  // color de fondo en vez de contra el escritorio.
  ipcMain.handle(IpcChannel.WindowOpacitySet, (_e, percent: number) => {
    if (process.platform !== 'win32') return;
    const translucida = percent < 100;
    // A TODAS las ventanas: la opacidad es un ajuste compartido, asi que el material del SO tiene que
    // quedar igual en las dos pantallas (el que llama incluido: ahi el cambio es de main, no del DOM).
    for (const windowId of windowManager.list()) {
      const window = windowManager.get(windowId);
      if (window === null) continue;
      window.setBackgroundColor(translucida ? '#00000000' : resolveWindowBackground());
      window.setBackgroundMaterial(translucida ? 'acrylic' : 'none');
    }
  });
}

function registerTranscriptIpc1(): void {
  // Transcripciones (M2.2.1): abre en streaming y empuja lotes por TRANSCRIPT_BATCH_CHANNEL sin
  // bloquear el invoke (devuelve el transcriptId de inmediato). Whitelisting de ruta: solo
  // ~/.claude*/projects/** (nunca una ruta arbitraria via IPC).
  ipcMain.handle(IpcChannel.TranscriptOpen, (event, transcriptId: string, params: OpenTranscriptParams): void => {
    if (params.provider === 'agy') openAgyTranscript(event.sender, transcriptId, params);
    else streamTranscript(event.sender, transcriptId, params);
  });
}

// Ruta de la transcripción y, si el CLI no es Claude, cómo traducir sus líneas. Con `agentId` se abre el
// transcript del SUBAGENTE (drill-down, M2.2.3b). Los resolvers de Claude validan sus segmentos
// (anti path-traversal) y su ruta cae bajo projects/; la de Codex sale de su cuenta registrada y de un id.
// null: la conversación de Codex no existe en esa cuenta (ver `sendMissingConversation`).
function resolveTranscriptSource(params: OpenTranscriptParams): TranscriptSource | null {
  if (params.provider === 'codex') return codexSourceOf(params);
  const filePath =
    params.agentId !== undefined
      ? resolveSubagentTranscriptPath(params.accountDir, params.cwd, params.sessionId, params.agentId)
      : conversationTranscriptPath(params.accountDir, params.cwd, params.sessionId);
  if (!isUnderManagedProjects(filePath)) {
    throw new Error(`Ruta de transcripcion no permitida (debe caer bajo ~/.claude*/projects): ${filePath}`);
  }
  // Solo la conversacion principal de Claude se lee por rama activa (los subagentes son todo isSidechain; Codex trae sus turnos de otro sitio).
  return { kind: 'file', filePath, activeBranch: params.agentId === undefined };
}

// Opciones de la lectura por rama activa: respeta el corte pendiente de un rewind de Claude (A8).
function branchOptions(sessionId: string, transcriptId: string): BranchReadOptions {
  const pendingCutUuid = isUuid(sessionId) ? getRewindState().pendingCut(sessionId) : null;
  return {
    ...(pendingCutUuid === null ? {} : { pendingCutUuid }),
    onMissingParent: (uuid) => mainLog('warn', 'Transcripcion con un padre inexistente: la rama se corta ahi', { transcriptId, uuid }),
  };
}

// Abre en streaming y empuja lotes por TRANSCRIPT_BATCH_CHANNEL sin bloquear el invoke.
function streamTranscript(sender: Electron.WebContents, transcriptId: string, params: OpenTranscriptParams): void {
  const source = resolveTranscriptSource(params);
  if (source === null) {
    sendMissingConversation(sender, transcriptId, localized('errors.transcripts.conversationMissing', { provider: 'Codex', sessionId: params.sessionId }));
    return;
  }
  const controller = new AbortController();
  openTranscriptControllers.set(transcriptId, controller);

  void (async () => {
    try {
      let batches: AsyncIterable<TranscriptBatch>;
      if (source.kind === 'codexTurns') batches = codexTurnsBatches(() => codexThreadTurnsList({ spawnProbe: codexAccountProbeDeps().spawnProbe, timeoutMs: CLI_PROBE_TIMEOUT_MS }, source.home, source.threadId));
      else if (source.activeBranch) batches = transcriptService.openBranchStream(source.filePath, controller.signal, params.resumeFrom, branchOptions(params.sessionId, transcriptId));
      else batches = transcriptService.openStream(source.filePath, controller.signal, params.resumeFrom, source.adapt);
      for await (const batch of batches) {
        if (sender.isDestroyed()) break;
        touchedPaths.recordBatch(params.cwd, batch);
        sender.send(TRANSCRIPT_BATCH_CHANNEL, { transcriptId, batch });
      }
    } catch (err) {
      const error = localizedFromError(err);
      mainLog('error', 'Fallo leyendo transcripcion', { transcriptId, error: renderForLog(error) });
      // Propaga el fallo al renderer (no solo al log): sin esto el panel se queda "Cargando…"
      // para siempre. Es terminal (cierra la lectura igual que un lote final).
      if (!sender.isDestroyed()) sender.send(TRANSCRIPT_BATCH_CHANNEL, { transcriptId, error });
    } finally {
      openTranscriptControllers.delete(transcriptId);
    }
  })();
}

// Perfil (`USERPROFILE`) con el que Mage lanza agy para esa cuenta, o null si no es una cuenta de agy.
function agyProfileOfAccount(accountDir: string): string | null {
  return getProviderAccounts().find('agy', accountDir)?.home ?? null;
}

// Una conversación de agy que viene del CLI propio del usuario se copia al perfil de Mage antes de reanudarla.
function prepareAgyResume(params: CreateSessionParams): void {
  if (params.provider !== AGY_PROVIDER_ID || params.resumeSessionId === undefined || params.resumeSessionId.length === 0) return;
  agyHistory.ensureInProfile(agyProfileFor(params.accountDir), agyExternalProfileOf(params.accountDir), params.resumeSessionId, (from, to) => {
    mkdirSync(dirname(to), { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) if (existsSync(`${from}${suffix}`)) copyFileSync(`${from}${suffix}`, `${to}${suffix}`);
  });
}

// Perfiles de agy ajenos a la cuenta, solo para las de suscripción: el REAL del usuario (`~/.gemini`) y el común antiguo
// de Mage. Sus conversaciones salen en el historial y se copian al perfil de Mage al reanudarlas (ver `AgyHistoryService.ensureInProfile`).
function agyExternalProfileOf(accountDir: string): readonly string[] {
  return getProviderAccounts().find('agy', accountDir)?.authKind === 'subscription' ? [homedir(), join(app.getPath('userData'), AGY_SUBSCRIPTION_PROFILE)] : [];
}

// Transcripción de una conversación de agy: sale de su base SQLite, así que va en un único lote final.
function openAgyTranscript(sender: Electron.WebContents, transcriptId: string, params: OpenTranscriptParams): void {
  const profile = agyProfileOfAccount(params.accountDir);
  if (profile === null) throw new Error(`Cuenta de agy no valida para abrir una transcripcion: ${params.accountDir}`);
  const dbPath = agyHistory.findDb(profile, params.sessionId, agyExternalProfileOf(params.accountDir));
  if (dbPath === null) {
    sendMissingConversation(sender, transcriptId, localized('errors.transcripts.conversationMissing', { provider: 'agy', sessionId: params.sessionId }));
    return;
  }
  try {
    const batch = staticTranscriptBatch(agyHistory.readLines(dbPath));
    touchedPaths.recordBatch(params.cwd, batch);
    if (!sender.isDestroyed()) sender.send(TRANSCRIPT_BATCH_CHANNEL, { transcriptId, batch });
  } catch (err) {
    const error = localizedFromError(err);
    mainLog('error', 'Fallo leyendo la conversacion de agy', { transcriptId, error: renderForLog(error) });
    if (!sender.isDestroyed()) sender.send(TRANSCRIPT_BATCH_CHANNEL, { transcriptId, error });
  }
}

// De dónde sale una conversación de Codex: solo de una cuenta registrada y por su id (nunca una ruta del renderer). null si
// esa cuenta no tiene ninguna conversación con ese id.
function codexSourceOf(params: OpenTranscriptParams): TranscriptSource | null {
  const account = getProviderAccounts().find('codex', params.accountDir);
  if (account === null) throw new Error(`Cuenta de Codex no valida para abrir una transcripcion: ${params.accountDir}`);
  return codexTranscriptSource(codexHistory, account.home, params.sessionId);
}

// La conversación que se pidió no existe en la cuenta: fallo terminal, marcado `missing` para que el renderer lo distinga
// de un error de lectura. Es el caso de un workspace de 0.1.2 que guardó el UUID de la sesión de Mage en vez del hilo
// (devolución 19): la pestaña lo dice y deja de reanudar ese id.
function sendMissingConversation(sender: Electron.WebContents, transcriptId: string, error: LocalizedText): void {
  mainLog('warn', 'Conversacion inexistente al abrir su transcripcion', { transcriptId, error: renderForLog(error) });
  const payload: TranscriptBatchPayload = { transcriptId, error, missing: true };
  if (!sender.isDestroyed()) sender.send(TRANSCRIPT_BATCH_CHANNEL, payload);
}

// Historial de una cuenta de Claude, con la última cuenta usada y la dueña (conversaciones creadas fuera de la ventana)
// que sabe el índice de Mage.
function listClaudeConversations(accountDir: string): readonly ConversationSummary[] {
  if (!isManagedAccountConfigDir(accountDir)) {
    throw new Error(`Cuenta no valida para listar conversaciones: ${accountDir}`);
  }
  const listed = withLastAccount(conversationsService.listConversations(accountDir), (id) => {
    const prefs = getConversationIndexStore().loadPrefs(id);
    return prefs?.hostOwnerAccountId ?? prefs?.accountId;
  });
  return withHostOwner(listed, (id) => getConversationIndexStore().loadPrefs(id)?.hostOwnerAccountId);
}

// Lo que sabe el índice de Mage y no el disco: quién creó cada conversación por delegación y cuáles creó una tarea suya.
function withIndexMarks(items: readonly ConversationSummary[]): ConversationSummary[] {
  const index = getConversationIndexStore();
  const withCreators = withCreator(items, (id) => index.delegationOf(id).createdBy?.conversationId);
  return withScheduledTaskRun(withCreators, (id) => index.taskRunOf(id));
}

function registerTranscriptIpc2(deps: IpcDependencies): void {
  const { conversationAdminService, requireSafeConversation } = deps;
  ipcMain.handle(IpcChannel.TranscriptCancel, (_e, transcriptId: string) => {
    openTranscriptControllers.get(transcriptId)?.abort();
    openTranscriptControllers.delete(transcriptId);
  });
  // Memoria del proyecto (M2.2.4): lee los .md crudos de <cuenta>/projects/<cwd-encoded>/memory/.
  // Whitelisting de ruta como en transcripciones (solo bajo <cuenta>/projects). Ficheros pequenos
  // (KB) -> lectura sincrona y respuesta directa por invoke (no hace falta streaming).
  ipcMain.handle(IpcChannel.MemoryRead, (_e, params: ReadMemoryParams): readonly MemoryFile[] => {
    const dir = resolveMemoryDir(params.accountDir, params.cwd);
    if (!isUnderManagedProjects(dir)) {
      throw new Error(`Ruta de memoria no permitida (debe caer bajo ~/.claude*/projects): ${dir}`);
    }
    return memoryService.read(dir);
  });
  // Historial de conversaciones de una cuenta (M2.6, sidebar = historial). Whitelisting: la ruta debe
  // ser un dir de cuenta gestionado bajo HOME (nunca una ruta arbitraria via IPC).
  ipcMain.handle(IpcChannel.ConversationsList, (_e, accountDir: string): readonly ConversationSummary[] => {
    const codex = getProviderAccounts().find('codex', accountDir);
    if (codex !== null) return withIndexMarks(codexHistory.list(codex.home));
    const agyProfile = agyProfileOfAccount(accountDir);
    if (agyProfile !== null) return withIndexMarks(agyHistory.list(agyProfile, accountDir, agyExternalProfileOf(accountDir)));
    return withIndexMarks(listClaudeConversations(accountDir));
  });
  ipcMain.handle(IpcChannel.ConversationsDelete, async (_e, params: DeleteConversationParams): Promise<void> => {
    requireSafeConversation(params.accountDir, params.sessionId);
    const codex = getProviderAccounts().find('codex', params.accountDir);
    // Codex borra por su app-server (y primero los hijos de review); el resto, por los ficheros de Claude.
    if (codex === null) conversationAdminService.deleteConversation(params);
    else await deleteCodexConversation(codexDeletionDeps(), codex.home, params.sessionId);
    forgetDeletedConversation({ index: getConversationIndexStore(), prCatalog: getPrCatalogStore(), thinking: getThinkingStore(), rewindState: getRewindState() }, params.sessionId);
  });
}

function codexDeletionDeps(): Parameters<typeof deleteCodexConversation>[0] {
  return {
    history: codexHistory,
    deleteThread: (home, id) => codexThreadDelete({ spawnProbe: codexAccountProbeDeps().spawnProbe, timeoutMs: CLI_PROBE_TIMEOUT_MS }, home, id),
    forget: (id) => getRewindState().forgetThread(id),
    log: mainLog,
  };
}

// Un CLI de una sola pasada (U13, H4): tope de 60 s, al vencer mata SU árbol de procesos. Solo captura stderr.
const CLI_ONESHOT_TIMEOUT_MS = 60_000;
function runCliForStderr(command: string, args: readonly string[], env: NodeJS.ProcessEnv): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  const child = spawn(command, args, { env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
  return new Promise((resolveRun, rejectRun) => {
    let stderr = '';
    const timer = setTimeout(() => killProcessTree(child, defaultKillTreeDeps()), CLI_ONESHOT_TIMEOUT_MS);
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => { stderr += chunk; });
    child.on('error', (error) => { clearTimeout(timer); rejectRun(error); });
    child.on('close', (exitCode) => { clearTimeout(timer); resolveRun({ exitCode, stderr }); });
  });
}

// `codex migrate-rollouts` (U13).
function runCodex(home: string, args: readonly string[]): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  const launch = codexSpawn(args);
  return runCliForStderr(launch.command, launch.args, { ...scrubAgentEnv(process.env), ...launch.env, CODEX_HOME: home });
}

// `claude mcp add|remove` (H4) en el config dir de una cuenta.
function runClaudeCli(configDir: string, args: readonly string[]): Promise<{ readonly exitCode: number | null; readonly stderr: string }> {
  return runCliForStderr(resolveClaudeBinary(), args, { ...scrubAgentEnv(process.env), CLAUDE_CONFIG_DIR: configDir });
}

// Registro del servidor MCP de Mage en las cuentas de Claude y Codex (H4, D-M10). Nunca perfiles privados.
type McpAccount = ReturnType<McpRegistrationDeps['accounts']>[number];
function mcpRegistrationAccounts(): readonly McpAccount[] {
  const result: McpAccount[] = [];
  for (const account of listAllAccounts()) {
    const base = { id: account.configDir, name: account.name };
    if (account.providerId === 'claude') result.push({ ...base, provider: 'claude', configHome: account.configDir });
    const codex = account.providerId === 'codex' ? getProviderAccounts().find('codex', account.configDir) : null;
    if (codex !== null) result.push({ ...base, provider: 'codex', configHome: codex.home });
  }
  return result;
}

let mcpRegistrationSingleton: McpRegistrationService | null = null;
function getMcpRegistration(): McpRegistrationService {
  mcpRegistrationSingleton ??= new McpRegistrationService({
    accounts: mcpRegistrationAccounts,
    readText: (path) => (existsSync(path) ? readFileSync(path, 'utf8') : null),
    runCli: (provider, configHome, args) => (provider === 'codex' ? runCodex(configHome, args) : runClaudeCli(configHome, args)),
    launch: () => mageMcpLaunch({
      isPackaged: app.isPackaged, execPath: process.execPath, resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(), appImage: process.env['APPIMAGE'], userDataDir: app.getPath('userData'),
    }),
    log: (level, message, data) => mainLog(level, message, data),
  });
  return mcpRegistrationSingleton;
}

function registerMcpRegistrationIpc(): void {
  const requireMain = (event: Electron.IpcMainInvokeEvent): void => {
    const windowId = senderWindowId(event);
    if (windowId !== MAIN_WINDOW_ID) throw new Error(`Solo la ventana principal puede cambiar el registro MCP: ${windowId}`);
  };
  ipcMain.handle(IpcChannel.McpRegistrationStatus, (): McpRegistrationResult => getMcpRegistration().status());
  ipcMain.handle(IpcChannel.McpRegister, (event): Promise<McpRegistrationResult> => { requireMain(event); return getMcpRegistration().registerAll(); });
  ipcMain.handle(IpcChannel.McpUnregister, (event): Promise<McpRegistrationResult> => { requireMain(event); return getMcpRegistration().unregisterAll(); });
}

// Cuenta de Codex de un hilo pedido por el renderer: solo cuentas registradas y ids validados.
function codexHomeOfThread(params: CodexThreadParams): string {
  const codex = getProviderAccounts().find('codex', params.accountDir);
  if (codex === null) throw new Error(`La cuenta no es de Codex: ${params.accountDir}`);
  return codex.home;
}

function registerCodexLegacyIpc(requireSafeConversation: (accountDir: string, sessionId: string) => void): void {
  ipcMain.handle(IpcChannel.ConversationsCodexLegacyStatus, (_e, params: CodexThreadParams): CodexLegacyStatus => {
    requireSafeConversation(params.accountDir, params.threadId);
    return { legacy: codexHistory.historyModeOf(codexHomeOfThread(params), params.threadId) === 'legacy' };
  });
  ipcMain.handle(IpcChannel.ConversationsCodexLegacyUpdate, (_e, params: CodexThreadParams): Promise<CodexLegacyUpdateResult> => {
    requireSafeConversation(params.accountDir, params.threadId);
    return updateLegacyCodexThread({
      history: codexHistory,
      backupRoot: join(app.getPath('userData'), 'codex-backups'),
      mkdir: (dir) => { mkdirSync(dir, { recursive: true }); },
      copyFile: copyFileSync,
      runCodex,
      now: Date.now,
    }, codexHomeOfThread(params), params.threadId);
  });
}

// Migración de una conversación a una cuenta de otro proveedor (formato nativo del destino). La frontera valida la
// forma y que cada cuenta sea REALMENTE del proveedor que dice el renderer; el servicio lo demás.
function registerConversationMigrationIpc(): void {
  ipcMain.handle(IpcChannel.ConversationsMigrate, async (_e, input: unknown): Promise<MigrateConversationResult> => {
    const params = MIGRATE_CONVERSATION_SCHEMA.parse(input);
    for (const [dir, provider] of [[params.sourceAccountDir, params.sourceProvider], [params.destAccountDir, params.destProvider]] as const) {
      if (accountProviderOf(dir) !== provider) throw new Error(`La cuenta ${dir} no es de ${provider}`);
    }
    const result = await conversationMigration().migrate(params);
    forgetMigratedSource({ index: getConversationIndexStore(), prCatalog: getPrCatalogStore(), thinking: getThinkingStore(), rewindState: getRewindState() }, params.sessionId, result.sessionId);
    return result;
  });
}

// Proveedor al que pertenece un directorio de cuenta, o null si no es una cuenta de Mage.
function accountProviderOf(dir: string): AccountProviderId | null {
  if (getProviderAccounts().find('codex', dir) !== null) return 'codex';
  if (agyProfileOfAccount(dir) !== null) return 'agy';
  return isManagedAccountConfigDir(dir) ? 'claude' : null;
}

let conversationMigrationService: ConversationMigrationService | null = null;
function conversationMigration(): ConversationMigrationService {
  conversationMigrationService ??= new ConversationMigrationService(createMigrationEndpoints({
    // Lee también los rollouts de Codex comprimidos (.zst); escribir en uno nunca: lanza con la ruta.
    readText: readRolloutText,
    writeText: (path, text) => { assertNotCompressedRollout(path); mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text, 'utf8'); },
    copyFile: (from, to) => { assertNotCompressedRollout(to); mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); },
    removeFile: (path) => rmSync(path, { force: true }),
    nowMs: Date.now,
    newId: randomUUID,
    claude: {
      deleteConversation: (ref) => createIpcConversationAdminService().deleteConversation({ accountDir: ref.accountDir, sessionId: ref.sessionId, cwd: ref.cwd }),
    },
    codex: {
      homeOf: (accountDir) => getProviderAccounts().find('codex', accountDir)?.home ?? failMigration(`Cuenta de Codex no valida: ${accountDir}`),
      history: codexHistory,
      deleteThread: (home, threadId) => codexThreadDelete({ spawnProbe: codexAccountProbeDeps().spawnProbe, timeoutMs: CLI_PROBE_TIMEOUT_MS }, home, threadId),
      listTurns: (home, threadId) => codexThreadTurnsList({ spawnProbe: codexAccountProbeDeps().spawnProbe, timeoutMs: CLI_PROBE_TIMEOUT_MS }, home, threadId),
    },
    agy: { profileOf: (accountDir) => agyProfileOfAccount(accountDir) ?? failMigration(`Cuenta de agy no valida: ${accountDir}`), externalOf: agyExternalProfileOf, history: agyHistory, writeDb: writeAgyConversationDb },
  }));
  return conversationMigrationService;
}

function failMigration(message: string): never {
  throw new Error(message);
}

function registerConversationsIpc1(deps: IpcDependencies): void {
  const { conversationAdminService, requireSafeConversation, settingsStore } = deps;
  ipcMain.handle(IpcChannel.ConversationsMove, (_e, params: MoveConversationParams): MoveConversationResult => {
    requireSafeConversation(params.accountDir, params.sessionId);
    if (!isManagedAccountConfigDir(params.destAccountDir)) {
      throw new Error(`Cuenta destino no valida: ${params.destAccountDir}`);
    }
    return conversationAdminService.moveConversation(params);
  });
  // Persistencia del workspace (M2.5): lista de pestanas + activa, en un JSON bajo userData. Escritura
  // atomica (tmp + rename); lectura tolerante (corrupto -> null). NO guarda credenciales ni el
  // contenido de las conversaciones (eso vive en las transcripciones del CLI).
  // POR VENTANA (multi-ventana): la firma del canal no cambia, main resuelve a que ventana pertenece
  // la llamada por su `event.sender`. El renderer nunca manda su windowId (podria mentir, y ademas no
  // tiene por que conocerlo para guardar lo suyo).
  ipcMain.handle(IpcChannel.StateLoad, (event): PersistedWorkspace | null =>
    getWorkspaceStore(senderWindowId(event)).load(),
  );
  ipcMain.handle(IpcChannel.StateSave, (event, state: PersistedWorkspace) => {
    getWorkspaceStore(senderWindowId(event)).save(state);
    // NO se refresca la jump list aqui (P1). Este handler lo dispara el store en 16 sitios (abrir,
    // cerrar y cambiar de pestaña, cambiar de modelo o de cwd...), y `refreshJumpList` escanea el
    // disco entero de forma SINCRONA: medido, 319 ms de main bloqueado por cambio de pestaña.
    // La jump list se sigue refrescando al arrancar y al recuperar el foco, que es cuando de verdad
    // puede haber cambiado lo que muestra. Lo mide `verify:gui` 0.3.
  });
  // Las claves de los proveedores no viajan: solo `hasApiKey`, que dice la boveda.
  ipcMain.handle(IpcChannel.SettingsLoad, (): AppSettings => withApiKeyFlags(settingsStore.load(), getSecretStore()));
}

function registerSettingsIpc1(deps: IpcDependencies): void {
  const { settingsStore } = deps;
  // Los ajustes son COMPARTIDOS entre ventanas (ajustes, temas, permisos y carpetas de confianza viven
  // todos en `app-settings.json`): tras guardar, se avisa a TODAS las demas para que apliquen lo mismo.
  // Se excluye a la que lo origino —ya lo tiene aplicado— para no devolverle un eco que pisaria una
  // edicion en curso suya. Esto es el nucleo de "que no surjan discrepancias entre configuraciones".
  ipcMain.handle(IpcChannel.SettingsSave, (event, settings: AppSettings) => {
    const trustedFolders = settings.trustedFolders.filter(folder => folder.trim().length > 0).map(folder => canonicalPath(folder));
    const distrustedFolders = (settings.distrustedFolders ?? []).map(folder => canonicalPath(folder)).filter(folder => !trustedFolders.some(own => (process.platform === 'win32' ? own.toLowerCase() === folder.toLowerCase() : own === folder)));
    settingsStore.save({ ...settings, trustedFolders, distrustedFolders });
    syncScheduledKeepAwake();
    windowManager.broadcast(SETTINGS_CHANGED_CHANNEL, settings, event.sender.id);
    getUiLanguageService().refresh();
  });
  registerWindowsIpc();
}

// Varias ventanas del workbench: abrir, cerrar, listar y mover pestañas entre ellas.
function registerWindowsIpc(): void {
  // Abrir una ventana NUEVA: misma instancia, mismo main, mismos ajustes; workspace propio.
  ipcMain.handle(IpcChannel.WindowsOpen, (): string => windowManager.open().windowId);
  // Solo la ventana del workbench que lo pide, y solo ELLA (nunca la principal por defecto, como `senderWindowId`).
  ipcMain.handle(IpcChannel.WindowClose, (event): void => {
    const windowId = windowManager.windowIdOf(event.sender.id);
    if (windowId === null || !windowManager.close(windowId)) throw new Error(`Esta ventana no es del workbench y no se puede cerrar por aqui (webContents ${event.sender.id})`);
  });
  // Ventanas abiertas, marcando cual es la que pregunta (para que el menu de "mover a..." no se
  // ofrezca a si misma).
  ipcMain.handle(IpcChannel.WindowsList, (event): readonly MageWindowInfo[] => {
    const current = senderWindowId(event);
    return windowManager.list().map((windowId) => ({ windowId, isCurrent: windowId === current }));
  });
  // Mover una pestaña a otra ventana. El ARRASTRE es DOM (renderer); esto es el transporte: se entrega
  // el estado persistido de la pestaña a la ventana destino y se la trae al frente. Lanza si esa
  // ventana ya no existe, para que el origen NO borre su pestaña (perderla en silencio seria lo peor).
  ipcMain.handle(IpcChannel.WindowsMoveTab, (_e, params: MoveTabToWindowParams): void => {
    windowManager.sendTo(params.targetWindowId, WINDOW_TAB_RECEIVED_CHANNEL, params.tab);
    windowManager.focus(params.targetWindowId);
  });
  // P-028, 36: la ventana NUEVA no recibe la pestaña empujada (su renderer aun no escucha): la espera
  // en main y la recoge ella con WindowsTakePendingTabs.
  ipcMain.handle(IpcChannel.WindowsOpenWithTab, (_e, tab: unknown): string => windowManager.openWith(parsePersistedTab(tab)));
  ipcMain.handle(IpcChannel.WindowsTakePendingTabs, (event): readonly PersistedTab[] => windowManager.takePending(senderWindowId(event)));
  ipcMain.handle(IpcChannel.WindowsDropTab, (event, tab: unknown): DropTabOutcome =>
    dropTabOutside(senderWindowId(event), parsePersistedTab(tab)),
  );
}

function registerThinkingIpc1(): void {
  ipcMain.handle(IpcChannel.ThinkingRead, (_e, sessionId: string): readonly string[] => {
    if (sessionId.length === 0) return [];
    return getThinkingStore().read(sessionId);
  });
  // Consulta de confianza para el renderer (que pregunta ANTES de arrancar, para poder mostrar un
  // dialogo). No concede nada: conceder es guardar `trustedFolders` por SettingsSave, como cualquier
  // otro ajuste.
  ipcMain.handle(IpcChannel.TrustIsFolderTrusted, (_e, params: { cwd: string; accountDir: string }): boolean =>
    isFolderTrusted(params.cwd, params.accountDir),
  );
  registerGitHandlers();
  registerGhHandlers();
  registerWorktreeHandlers();
  // Cache del catalogo "/" (2.2) e indice propio por conversacion (2.1). La cache solo se LEE por IPC:
  // la escribe main en el sink de la sesion, que es quien ve el catalogo real.
  ipcMain.handle(IpcChannel.CommandCatalogLoad, (_e, accountDir: string): readonly SlashCommandInfo[] =>
    getCommandCatalogStore().load(accountDir),
  );
  registerConversationPrefsIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener), index: getConversationIndexStore, coordinator: sessionCoordinator,
    accountExists: (accountId) => listAllAccounts().some((account) => account.configDir === accountId),
    releaseHostWatch: (conversationId) => hostOwnership.releaseConversation(conversationId),
  });
  registerMentionsIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener),
    index: getFileIndexService,
    resolve: (params) => resolveMentions(params, mentionResolverDeps()),
    preview: (params) => previewMention(params, mentionResolverDeps()),
  });
  ipcMain.handle(IpcChannel.ArtifactRecordSave, (_e, params: RecordArtifactParams): void =>
    getConversationIndexStore().recordArtifact(params.url, params.record),
  );
}

function registerArtifactIpc1(deps: IpcDependencies): void {
  const { instructionsService, effectiveSettingsService, projectFileService } = deps;
  // Abrir un artifact (2.4). La cuenta la manda el renderer o sale del indice; si no hay ninguna, se
  // LANZA: abrirlo con una cuenta arbitraria es exactamente el fallo que este punto viene a arreglar.
  ipcMain.handle(IpcChannel.ArtifactOpen, (_e, params: OpenArtifactParams): void => {
    const accountDir = params.accountDir ?? getConversationIndexStore().loadArtifact(params.url)?.accountDir;
    if (accountDir === undefined || accountDir.length === 0) {
      throw new UserFacingError(localized('errors.app.artifactAccountUnknown', { url: JSON.stringify(params.url) }));
    }
    if (!isManagedAccountConfigDir(accountDir)) {
      throw new Error(`Cuenta no gestionada por Mage para abrir un artifact: ${JSON.stringify(accountDir)}`);
    }
    openArtifactWindow(params.url, accountDir, { onExternal: openViewerLinkOutside, backgroundTest: backgroundTestRun });
  });
  ipcMain.handle(IpcChannel.ArtifactPublisherLookup, (_e, url: string): string | null =>
    getConversationIndexStore().loadArtifact(url)?.accountDir ?? null,
  );
  ipcMain.handle(IpcChannel.InstructionsRead, (_e, params: ReadInstructionsParams): readonly InstructionsFile[] => {
    // Whitelisting, igual que el resto de canales que reciben una ruta: el config dir tiene que ser
    // una cuenta gestionada bajo HOME, nunca una ruta arbitraria por IPC.
    // Con codex o agy vale tambien una cuenta de su registro (CODEX_HOME, perfil de agy por clave).
    if (!isLaunchableAccountDir(params.accountDir)) {
      throw new Error(`Cuenta no valida para leer instrucciones: ${params.accountDir}`);
    }
    return instructionsService.read(params);
  });
  ipcMain.handle(IpcChannel.EffectiveSettingsRead, (_e, params: ReadInstructionsParams): EffectiveSettings => {
    if (!isManagedAccountConfigDir(params.accountDir)) {
      throw new Error(`Cuenta no valida para leer los ajustes efectivos: ${params.accountDir}`);
    }
    return effectiveSettingsService.read(params);
  });
  ipcMain.handle(IpcChannel.ProjectFileRead, (_e, params: ReadProjectFileParams): ProjectFileContent =>
    projectFileService.read(params),
  );
}

function registerProjectIpc1(deps: IpcDependencies): void {
  const { projectFileService } = deps;
  ipcMain.handle(IpcChannel.ProjectFileWrite, (_e, params: WriteProjectFileParams): ProjectFileContent =>
    projectFileService.write(params),
  );
  ipcMain.handle(IpcChannel.ProjectFileApproveOutside, (event, params: ReadProjectFileParams): Promise<boolean> =>
    approveOutsideFile(event, params),
  );
  ipcMain.handle(IpcChannel.ProjectFileMediaUrl, (_e, params: ReadProjectFileParams): ProjectFileMedia =>
    projectFileService.media(params),
  );
  ipcMain.handle(IpcChannel.ProjectFileSheet, (_e, params: ReadProjectSheetParams): ProjectFileSheet =>
    projectFileService.sheet(params),
  );
  // Abre fuera de Mage SOLO lo que Ficheros ya puede leer, y solo un documento de la lista blanca; lo demás se muestra
  // en su carpeta, no se abre.
  ipcMain.handle(IpcChannel.OpenFileOutside, (_e, params: ReadProjectFileParams): Promise<OpenOutsideResult> =>
    openWithService.openOutside(projectFileService.openablePath(params)),
  );
  // Layout de paneles acoplables (F6 Fase 2): userData/panels-layout.json, global (§5.3). El
  // renderer manda su catalogo real (sin `render`) en cada `load`; ver cabecera de panelLayoutStore.ts.
  // POR VENTANA (como el workspace): main resuelve la ventana por el `event.sender`, la firma del
  // canal no cambia.
  ipcMain.handle(IpcChannel.PanelsLoad, (event, params: LoadPanelLayoutParams): PanelLayoutState =>
    getPanelLayoutStore(senderWindowId(event)).load(params.registry),
  );
  ipcMain.handle(IpcChannel.PanelsSave, (event, state: PanelLayoutState) =>
    getPanelLayoutStore(senderWindowId(event)).save(state),
  );
}

function registerSharedIpc1(): void {
  // Config compartida entre cuentas (D1 Fase 2): editor de mcp-common.json/settings-common.json.
  // Los avisos del snapshot (formas descartadas) salen de re-parsear el texto ya guardado, NO de
  // loadMcpCommon/loadSettingsCommon (esos van al LogBus en cada lanzamiento real, no a la UI).
  ipcMain.handle(IpcChannel.SharedConfigLoad, (): SharedConfigSnapshot => {
    const service = getSharedConfigService();
    // El TEXTO de mcp-common.json no sale de main (P-028): lleva los `env` de los servidores.
    const mcpParsed = parseMcpCommonJson(service.readMcpCommonText(mcpCommonPath()));
    const settingsCommonText = service.readSettingsCommonText(settingsCommonPath());
    const settingsParsed = parseSettingsCommonJson(settingsCommonText);
    return {
      settingsCommonText,
      mcpCommonWarnings: mcpParsed.warnings,
      settingsCommonWarnings: settingsParsed.warnings,
      mcpCommonServerNames: mcpCommonServerNames(mcpParsed.value),
      mcpCommonImportNotes: mcpImportNotes,
      // Base del compare-and-swap al guardar: los bytes reales, no el texto de arranque que devuelve
      // read*Text cuando el fichero no existe.
      settingsCommonBaseline: service.readBaseline(settingsCommonPath()),
    };
  });
  ipcMain.handle(IpcChannel.SharedConfigSave, (_e, params: SaveSharedConfigParams): SaveSharedConfigResult => {
    if (params.file !== 'settings-common') throw new Error(`Fichero de config compartida desconocido: ${String(params.file)}`);
    return getSharedConfigService().saveSettingsCommonText(settingsCommonPath(), params.text, params.expected);
  });
}

// Biblioteca de capacidades (F6): perezosa porque depende de app.getPath('userData').
let librarySingleton: LibraryService | null = null;

function codexBinaryOrThrow(): string {
  const binary = findCodexBinary();
  if (binary === null) throw new UserFacingError(localized('errors.capabilities.cliMissing', { engine: 'codex' }));
  return binary;
}

function libraryAccounts(): readonly LibraryAccount[] {
  const real = listAllAccounts().flatMap((a): LibraryAccount[] =>
    a.providerId === 'claude' || a.providerId === 'codex' ? [{ configDir: a.configDir, engine: a.providerId satisfies CapabilityEngine }] : [],
  );
  const input = { env: process.env, isPackaged: app.isPackaged, userDataDir: app.getPath('userData') };
  return [...real, ...testLibraryAccounts({ claude: decideTestLibraryClaudeDir(input), codex: decideTestLibraryCodexDir(input) })];
}

// Modo de tareas (F8): perezoso porque depende de app.getPath('userData').
let taskSingleton: TaskService | null = null;

function getTaskService(): TaskService {
  if (taskSingleton !== null) return taskSingleton;
  const file = join(app.getPath('userData'), 'tasks', 'tasks.json');
  const storeFs = nodeTaskStoreFs((message, data) => mainLog('warn', message, data));
  taskSingleton = new TaskService({
    load: () => loadTasks(storeFs, file),
    save: (tasks) => saveTasks(storeFs, file, tasks),
    now: Date.now,
    newId: randomUUID,
    listAccounts: () => listAllAccounts().flatMap((a) => (a.providerId === 'claude' || a.providerId === 'codex' ? [{ provider: a.providerId, configDir: a.configDir }] : [])),
    isDirectory: nodeIsDirectory,
    isFile: nodeIsFile,
    deliverableFs: nodeDeliverableFs,
    caseInsensitive: process.platform === 'win32' || process.platform === 'darwin',
    nativeIdOf: (id) => liveIdsOf(id)?.nativeId ?? null,
  });
  return taskSingleton;
}

// Diálogo nativo de rutas del modo de tareas; cancelado = [].
async function pickTaskPaths(kind: 'folders' | 'documents'): Promise<readonly string[]> {
  const options = { properties: [kind === 'folders' ? 'openDirectory' as const : 'openFile' as const, 'multiSelections' as const] };
  const parent = liveMainWindow();
  const result = parent !== null ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
  return result.canceled ? [] : result.filePaths;
}

async function pickTaskSavePath(defaultPath: string): Promise<string | null> {
  const parent = liveMainWindow();
  const result = parent !== null ? await dialog.showSaveDialog(parent, { defaultPath }) : await dialog.showSaveDialog({ defaultPath });
  return result.canceled || !result.filePath ? null : result.filePath;
}

function wireTaskIpc(): void {
  registerTaskIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener as Parameters<typeof ipcMain.handle>[1]),
    service: getTaskService,
    pickPaths: pickTaskPaths,
    showSaveDialog: pickTaskSavePath,
    copyFile: (from, to) => copyFileSync(from, to),
    isMainWindowSender: (event) => senderWindowId(event as Electron.IpcMainInvokeEvent) === MAIN_WINDOW_ID,
    listDesktopTasks: () => listDesktopScheduledTasks(listAllAccounts().filter((a) => a.providerId === 'claude').map((a) => a.configDir), nodeDesktopTaskFs),
  });
}

// Planificador de tareas programadas: solo corre con Mage abierto. Cada vuelta avisa a la ventana principal si hay
// pendientes (el renderer las recoge con takeDueTaskRuns) y sincroniza «Mantener activo».
const TASK_SCHEDULER_TICK_MS = 30_000;
let scheduledKeepAwake: KeepAwake | null = null;

function syncScheduledKeepAwake(): void {
  scheduledKeepAwake?.sync(getSettingsStore().load().scheduledTasksKeepAwake && getTaskService().hasActiveSchedule());
}

function tickTaskScheduler(): void {
  syncScheduledKeepAwake();
  if (getTaskService().hasDue()) liveMainWindow()?.webContents.send(TASKS_DUE_CHANNEL);
}

function startTaskScheduler(): void {
  scheduledKeepAwake = new KeepAwake({ start: () => powerSaveBlocker.start('prevent-app-suspension'), stop: (id) => powerSaveBlocker.stop(id) });
  // Registra y sigue: una vuelta rota no debe tumbar main.
  const tick = (): void => {
    try {
      tickTaskScheduler();
    } catch (err) {
      mainLog('error', 'El planificador de tareas falló en esta vuelta', { error: err instanceof Error ? err.message : String(err) });
    }
  };
  tick();
  setInterval(tick, TASK_SCHEDULER_TICK_MS).unref();
}

function getLibraryService(): LibraryService {
  librarySingleton ??= new LibraryService({
    catalog: loadBundledCatalog(),
    contentsOf: bundledContents,
    fs: nodeCapabilityFs(),
    userDataDir: app.getPath('userData'),
    platform: process.platform,
    caseInsensitivePaths: process.platform === 'win32' || process.platform === 'darwin',
    listAccounts: libraryAccounts,
    binaryFor: (engine) => (engine === 'claude' ? resolveClaudeBinary() : codexBinaryOrThrow()),
    runner: execFileRunner,
    baseEnv: () => process.env,
    isCommandAvailable: isCommandOnPath,
    vault: getSecretStore(),
  });
  return librarySingleton;
}

function registerPromptIpc1(): void {
  // MCP y conectores (P-028 puntos 5 y 34).
  registerMcpIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener as Parameters<typeof ipcMain.handle>[1]),
    service: getSharedConfigService(),
    fs: { exists: existsSync, readFile: (path) => readFileSync(path, 'utf8'), listDir: (path) => readdirSync(path) },
    commonPath: mcpCommonPath,
    accounts: mcpAccountLocations,
    legacySharedPath: () => mcpFakeSourcesPath(LEGACY_SHARED_MCP_FILE) ?? join(accountsHome(), cliLogin.accounts.mainDirName, LEGACY_SHARED_MCP_FILE),
    desktopDirs: mcpDesktopDirs,
    agyConfigPath: agyMcpConfigPath,
    extensions: getMcpServices().extensions,
    agySync: getMcpServices().agySync,
    loadStatusCache: () => getMcpServices().loadStatusCache(),
    saveStatuses: (fresh) => getMcpServices().saveStatuses(fresh),
    pickArchive: () => pickNativeFile([{ name: getUiLanguageService().translate('dialogs.mcpExtensionFilter'), extensions: ['mcpb', 'dxt'] }]),
    pickFile: () => pickNativeFile([]),
    onSharedChanged: onSharedMcpChanged,
    commonSecrets: { vault: getSecretStore(), usable: () => currentVaultStatus().usable, newId: randomUUID },
    probeStatuses: () => {
      const dirs = accountService.listAccounts().filter((a) => a.loginStatus === 'logged_in').map((a) => a.configDir);
      return probeMcpStatuses({ spawnProbe: spawnMcpStatusProbe, timeoutMs: MCP_STATUS_TIMEOUT_MS, pollMs: MCP_STATUS_POLL_MS, exitGraceMs: MODEL_PROBE_EXIT_GRACE_MS }, dirs);
    },
    authenticate: (accountDir, serverName) =>
      authenticateMcp({ spawnProbe: spawnMcpStatusProbe, openUrl: openMcpAuthUrl, timeoutMs: MCP_AUTH_TIMEOUT_MS, pollMs: MCP_AUTH_POLL_MS, exitGraceMs: MODEL_PROBE_EXIT_GRACE_MS }, accountDir, serverName),
  });
  registerLibraryIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener as Parameters<typeof ipcMain.handle>[1]),
    service: getLibraryService,
    afterApply: refreshCachedLibrarySkillLogged,
  });
  registerCapabilitiesIpcFromMain();
  registerBrowserIpcFromMain();
  wireTaskIpc();
}

// La instalación de la biblioteca que dejó la carpeta `<cuenta>/skills/<base>`: si la hay, quitarla pasa por la biblioteca
// para que su registro de propiedad no quede colgando.
function libraryTargetOfSkill(accountDir: string, base: string): LibraryTarget | null {
  const caseInsensitive = process.platform === 'win32' || process.platform === 'darwin';
  const install = getLibraryService()
    .view()
    .installs.find((item) => item.packageId === base && item.engine === 'claude' && sameAccountDir(item.accountDir, accountDir, caseInsensitive));
  return install === undefined ? null : { packageId: install.packageId, engine: 'claude', accountDir: install.accountDir };
}

// Capacidades: skills, plugins y políticas de cada cuenta de Claude. Solo las skills propias y de proyecto se pueden quitar. Con
// el HOME de prueba, los ajustes gestionados se leen de una carpeta dentro de él (managedSettingsDir).
function registerCapabilitiesIpcFromMain(): void {
  const managedDir = managedSettingsDir(process.platform, decideTestHome({ env: process.env, isPackaged: app.isPackaged }));
  registerCapabilitiesIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener as Parameters<typeof ipcMain.handle>[1]),
    overview: (accountDir) => readCapabilitiesOverview({ fs: nodeSkillDiskFs(), managedDir, projectDir: getCommandCatalogStore().loadCwd(accountDir) }, accountDir),
    claudeAccountDirs: () => listAllAccounts().filter((account) => account.providerId === 'claude').map((account) => account.configDir),
    pluginCatalog: (accountDir) => readPluginCatalog({ fs: nodeCapabilityFs(), managedDir }, accountDir),
    // D-4 de la 094: el CLI de la cuenta con el entorno saneado (buildNativeEnv); ninguna clave llega al hijo.
    runPluginCommand: async (accountDir, command) => {
      await runNativeCommand({ engine: 'claude', binary: resolveClaudeBinary(), configDir: accountDir, runner: execFileRunner, baseEnv: process.env }, command);
    },
    skillFile: (params) => readSkillFile({ fs: nodeCapabilityFs(), projectDir: getCommandCatalogStore().loadCwd(params.accountDir) }, params),
    // Tras quitarla se saca también del catálogo cacheado (solo se reescribe cuando una sesión lo reporta) y se avisa.
    uninstallSkill: async (params) => {
      const libraryRemove = (target: LibraryTarget, discard: boolean) => (discard ? getLibraryService().removeDiscardingChanges(target) : getLibraryService().apply('remove', target));
      const deps = { fs: nodeSkillRemoveFs(), projectDir: getCommandCatalogStore().loadCwd(params.accountDir), libraryTarget: libraryTargetOfSkill, libraryRemove };
      const result = await uninstallSkill(deps, params);
      if (result.status !== 'uninstalled') return result;
      getCommandCatalogStore().removeCommand(params.accountDir, params.name);
      announceSkillChange({ configDir: params.accountDir, skill: params.name, change: 'removed' });
      return result;
    },
  });
}

// Una skill añadida o quitada desde Mage: las ventanas releen la caché del catálogo «/» de esa cuenta y su lista de Skills.
function announceSkillChange(change: CommandCatalogChange): void {
  windowManager.broadcast(COMMAND_CATALOG_CHANGED_CHANNEL, change);
}

// La acción de la biblioteca ya está hecha: un fallo al poner al día la caché se registra, no se le devuelve como error al usuario.
function refreshCachedLibrarySkillLogged(target: LibraryTarget): void {
  try {
    refreshCachedLibrarySkill(target);
  } catch (err) {
    mainLog('warn', `No se pudo poner al día el catálogo de comandos tras ${target.packageId}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// Tras una acción de la biblioteca sobre una skill de Claude: el CLI no relee sus skills a mitad de sesión
// (spike/claude-skills-reload-spike.mjs), así que la caché del catálogo «/» de esa cuenta la añade si su carpeta tiene
// SKILL.md o la quita si no, sin tocar el resto. Así la ve el «/» de una pestaña sin sesión sin reiniciar Mage.
function refreshCachedLibrarySkill(target: LibraryTarget): void {
  if (target.engine !== 'claude') return;
  const kind = getLibraryService().view().entries.find((entry) => entry.id === target.packageId)?.kind;
  if (kind !== 'skill') return;
  const store = getCommandCatalogStore();
  const skill = userSkillInFolder(nodeCapabilityFs(), target.accountDir, target.packageId);
  if (skill === null) {
    const removed = store.removeSkill(target.accountDir, target.packageId);
    announceSkillChange({ configDir: target.accountDir, skill: removed[0] ?? target.packageId, change: 'removed' });
    return;
  }
  store.addSkill(target.accountDir, userSkillCommand(skill));
  announceSkillChange({ configDir: target.accountDir, skill: skill.name, change: 'added' });
}

// Navegador de Mage (F11b.3): su IPC va aparte para no engordar el registro de arriba.
function registerBrowserIpcFromMain(): void {
  registerBrowserIpc({
    handle: (channel, listener) => ipcMain.handle(channel, listener as Parameters<typeof ipcMain.handle>[1]),
    registry: browserRegistry,
    placement: viewPlacement,
    pens: penSessions,
    windowOf: browserIpcWindowOf,
    openExternal: (url) => openWithService.openExternal(url),
    isPackaged: app.isPackaged,
    popouts: browserPopouts,
  });
}

// Quien habla con la IPC del navegador: una ventana del workbench o una ventana propia del navegador.
function browserIpcWindowOf(webContentsId: number): BrowserWindow | null {
  const windowId = windowManager.windowIdOf(webContentsId);
  if (windowId !== null) return windowManager.get(windowId);
  const popout = browserPopoutWindows.get(webContentsId);
  return popout === undefined || popout.isDestroyed() ? null : popout;
}

function broadcastBrowserStates(states: readonly BrowserEntryState[]): void {
  windowManager.broadcast(BROWSER_STATE_CHANNEL, states);
  for (const popout of browserPopoutWindows.values()) {
    if (!popout.isDestroyed()) popout.webContents.send(BROWSER_STATE_CHANNEL, states);
  }
}

// Tamaño de la ventana propia del navegador al abrirse.
const BROWSER_POPOUT_SIZE = { width: 1100, height: 800, minWidth: 480, minHeight: 360 } as const;

// La ventana propia del navegador: una ventana de Mage (su preload, su sandbox y su CSP) que carga el renderer en su
// modo «solo navegador» de una sesión (`?browserWindow=`). Sin barra de pestañas ni chat; la barra de título es la del SO.
function createBrowserPopoutWindow(sessionId: string, title: string): BrowserWindow {
  const window = new BrowserWindow({
    ...BROWSER_POPOUT_SIZE,
    show: false,
    backgroundColor: resolveThemeBackgroundColor(),
    webPreferences: { additionalArguments: isDev ? ['--mage-development'] : [], preload: preloadPath, contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const contentsId = window.webContents.id;
  browserPopoutWindows.set(contentsId, window);
  window.on('closed', () => browserPopoutWindows.delete(contentsId));
  installNavigationGuard(window.webContents, (url) => isRendererUrl(url, { devUrl: process.env['ELECTRON_RENDERER_URL'], rendererDir }), logBlockedNavigation);
  window.on('ready-to-show', () => showBrowserPopout(window));
  const query = { browserWindow: sessionId, title };
  const devUrl = process.env['ELECTRON_RENDERER_URL'];
  if (devUrl) void window.loadURL(`${devUrl}?${new URLSearchParams(query).toString()}`);
  else void window.loadFile(join(currentDir, '../renderer/index.html'), { query });
  return window;
}

// Como las ventanas del workbench: en las pruebas, fuera de la pantalla y sin robar el foco.
function showBrowserPopout(window: BrowserWindow): void {
  if (!backgroundTestRun) {
    window.show();
    return;
  }
  placeOffscreenInactive(window, screen.getAllDisplays().map((display) => display.bounds));
}

function registerPromptIpc2(): void {
  // Notificacion del SO (M2.3): solo si la ventana NO tiene el foco (si el usuario ya esta mirando,
  // seria ruido). Requiere soporte del SO (Notification.isSupported).
  // P-028 40: el foco que cuenta es el de la ventana QUE LA PIDIO, y el clic lleva a su conversacion.
  ipcMain.handle(IpcChannel.NotifyShow, (e, params: unknown) => {
    notificationCenter.show(parseNotifyParams(params), senderWindowId(e));
  });
  // Widget flotante (M3). SetEnabled abre/cierra la ventana (la preferencia la persiste el renderer).
  // Update recibe el snapshot del renderer principal y lo empuja a la ventana (no-op si no existe).
  // ActivateTab (desde el widget) enfoca la principal y le reenvia el tabId para activar la pestana.
  ipcMain.handle(IpcChannel.WidgetSetEnabled, (_e, enabled: boolean) => {
    if (enabled) openWidget();
    else closeWidget();
    // Se avisa SIEMPRE del nuevo estado, no solo cuando la ventana se cierra por fuera: el ✕ del propio
    // widget llega por aqui, y sin este eco Configuracion seguia mostrando el widget como activo (E4).
    notifyWidgetEnabledChanged(enabled);
  });
  ipcMain.on(IpcChannel.WidgetUpdate, (_e, snapshot: WidgetSnapshot) => {
    getWidgetWindow().pushSnapshot(snapshot);
  });
  ipcMain.on(IpcChannel.WidgetActivateTab, (_e, tabId: string) => {
    // El widget refleja el estado del renderer PRINCIPAL, asi que la pestaña se activa alli.
    if (!windowManager.focus(MAIN_WINDOW_ID)) return;
    liveMainWindow()?.webContents.send(WIDGET_FOCUS_TAB_CHANNEL, tabId);
  });
  registerWidgetCompanionIpc();
}

// Widget acompañante (F9): contestar, detener, ir a la conversación y preferencias (lógica en widgetIpc.ts).
// Función aparte para que `registerPromptIpc2` no supere las 40 líneas del estándar.
function registerWidgetCompanionIpc(): void {
  registerWidgetIpc({
    handle: ipcMain.handle.bind(ipcMain),
    on: ipcMain.on.bind(ipcMain),
    sessions: sessionCoordinator,
    prefs: { load: () => getWidgetPrefs().load(), update: (patch) => getWidgetPrefs().update(patch) },
    isWidget: (id) => widgetWindow?.webContentsId() === id,
    openSession: openSessionFromWidget,
    onPrefsChanged: applyWidgetPrefs,
  });
}

// Preferencias propias del widget (vista expandida, No molestar). Lazy: `userData` solo existe tras `ready`.
function getWidgetPrefs(): WidgetPrefsStore {
  if (widgetPrefsSingleton === null) {
    widgetPrefsSingleton = new WidgetPrefsStore({
      filePath: join(app.getPath('userData'), 'widget-prefs.json'),
      exists: existsSync,
      readFile: (path) => readFileSync(path, 'utf8'),
      writeFile: (path, data) => writeFileSync(path, data, 'utf8'),
      rename: renameSync,
      removeFile: (path) => rmSync(path, { force: true }),
      tempSuffix: () => randomUUID(),
      log: (level, message, data) => mainLog(level, message, data),
    });
  }
  return widgetPrefsSingleton;
}

// Seguimiento de las sesiones vivas del coordinador para el widget. Una petición nueva lo expande sin foco.
function getWidgetSessionTracker(): WidgetSessionTracker {
  if (widgetSessionTracker === null) {
    widgetSessionTracker = new WidgetSessionTracker({
      sessions: sessionCoordinator,
      defer: queueMicrotask,
      every: (fn, ms) => {
        const timer = setInterval(fn, ms);
        return () => clearInterval(timer);
      },
      onChange: (payload) => widgetWindow?.pushSessions(payload),
      onNewRequest: () => revealWidgetForRequest(),
    });
  }
  return widgetSessionTracker;
}

// U-N3: al llegar un permiso o pregunta el widget se expande SIN foco; con «No molestar» no se toca.
function revealWidgetForRequest(): void {
  const prefs = getWidgetPrefs().load();
  if (prefs.doNotDisturb) return;
  if (!prefs.expanded) applyWidgetPrefs(getWidgetPrefs().update({ expanded: true }));
  widgetWindow?.reveal();
}

// Aplica unas preferencias nuevas: tamaño de la ventana, widget y Ajustes de cada ventana.
function applyWidgetPrefs(prefs: WidgetPrefs): void {
  widgetWindow?.setExpanded(prefs.expanded);
  widgetWindow?.pushPrefs(prefs);
  windowManager.broadcast(WIDGET_PREFS_CHANNEL, prefs);
}

// Abre el widget y arranca el seguimiento de sesiones; lo usan el IPC, el tray y el arranque.
function openWidget(): void {
  const widget = getWidgetWindow();
  widget.open();
  getWidgetSessionTracker().start();
  widget.pushPrefs(getWidgetPrefs().load());
}

// Cierra el widget y para el seguimiento; lo usan el IPC, el tray, el cierre por fuera y la salida.
function closeWidget(): void {
  widgetWindow?.close();
  widgetSessionTracker?.stop();
}

// Lleva a la ventana de Mage a la conversación de esa sesión (el renderer sabe llevar el aviso a su pestaña).
function openSessionFromWidget(sessionId: string): void {
  getWidgetSessionTracker().acknowledge(sessionId);
  const owner = sessionCoordinator.ownerOf(sessionId);
  const windowId = owner === null || owner === undefined ? MAIN_WINDOW_ID : (windowManager.windowIdOf(owner) ?? MAIN_WINDOW_ID);
  if (!windowManager.focus(windowId)) return;
  windowManager.sendTo(windowId, NOTIFICATION_CLICKED_CHANNEL, { sessionId });
}

function registerThemeIpc1(): void {
  // Mercado de temas Open VSX (M3): buscar y traer un tema de color de VS Code (colores crudos; el
  // mapeo a los tokens de Mage lo hace el renderer).
  ipcMain.handle(IpcChannel.ThemeMarketSearch, (_e, query: string, offset?: number) => themeMarketService.search(query, offset ?? 0));
  ipcMain.handle(IpcChannel.ThemeMarketFetch, (_e, params: FetchThemeParams) => themeMarketService.fetchThemes(params));
  // Renderer principal -> LogBus: reenvio de su consola/errores (source 'renderer').
  ipcMain.on(DebugChannel.RendererLog, (_e, input: RendererLogInput) => {
    logBus.publish('renderer', input.level, input.message, input.data);
  });
}


// CSP como cabecera de respuesta (recomendacion de seguridad de Electron); la politica y a que respuestas no se
// les pone estan en windows/contentSecurityPolicy.ts.
// Desde la Fase 9.2 Mage ya NO aloja ninguna pagina de login: el alta la hace el CLI y la pagina de
// Anthropic se abre en el navegador del usuario, fuera de la app. Asi que aqui no hay excepcion que
// hacer — la CSP de `session.defaultSession` cubre todo lo que Mage renderiza.
function applyContentSecurityPolicy(): void {
  const policy = contentSecurityPolicy(isDev);

  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    if (!appliesContentSecurityPolicy(details.url)) {
      callback({});
      return;
    }
    callback({
      responseHeaders: { ...details.responseHeaders, 'Content-Security-Policy': [policy] },
    });
  });
}

// Controlador del widget flotante (M3), perezoso. onClosed: si la ventana se cierra por fuera del
// renderer (cierre del SO), avisa al renderer principal para apagar la preferencia (unico escritor
// de settings). El fondo se resuelve por tema (sin re-fijar la UI nativa, ya lo hace la principal).
function getWidgetWindow(): WidgetWindowController {
  if (widgetWindow === null) {
    widgetWindow = new WidgetWindowController({
      preloadPath,
      rendererBaseUrl: process.env['ELECTRON_RENDERER_URL'],
      rendererDir,
      resolveBackgroundColor: () => resolveThemeBackgroundColor(),
      onClosed: () => {
        widgetSessionTracker?.stop();
        notifyWidgetEnabledChanged(false);
      },
      initiallyExpanded: () => getWidgetPrefs().load().expanded,
      backgroundTest: backgroundTestRun,
    });
  }
  return widgetWindow;
}

// Notifica al renderer principal que la preferencia del widget cambio fuera de el (toggle del tray o
// cierre de la ventana). El renderer actualiza su estado y persiste; asi hay un unico escritor de
// settings (evita una carrera de escritura del fichero entre main y renderer).
function notifyWidgetEnabledChanged(enabled: boolean): void {
  // A TODAS las ventanas: `widgetEnabled` es un ajuste compartido y el checkbox de Configuracion
  // existe en cada una.
  windowManager.broadcast(WIDGET_ENABLED_CHANGED_CHANNEL, enabled);
}

// Abre (o enfoca) la ventana de debug. Solo tiene efecto en dev: se crea perezosamente.
function openDebugWindow(): void {
  if (!isDev) return;
  if (debugWindow === null) {
    debugWindow = new DebugWindowController(
      logBus,
      preloadPath,
      process.env['ELECTRON_RENDERER_URL'],
      rendererDir,
      backgroundTestRun,
    );
  }
  debugWindow.open();
}

// --- Jump list de Windows (Ronda 3, item 10) -----------------------------------------------------
//
// No-op fuera de Windows con el mismo patron que chmod600: es una afordancia de la barra de tareas de
// Windows y no se ha pedido el equivalente de macOS (app.dock.setMenu). Nunca lanza hacia fuera: una
// jump list que no se puede pintar no puede tumbar el arranque ni un guardado de estado.
// Ultimo refresco de la jump list (ms epoch). El foco de ventana la dispara, y en un alt-tab seguido
// eso son varias pasadas por segundo sobre un escaneo de disco que cuesta cientos de ms.
let lastJumpListAtMs = 0;

function refreshJumpList(force = false): void {
  if (isDev || process.platform !== 'win32') return;
  const nowMs = Date.now();
  if (!force && nowMs - lastJumpListAtMs < JUMP_LIST_MIN_INTERVAL_MS) return;
  lastJumpListAtMs = nowMs;
  try {
    const accounts = accountService.listAccounts().map((account) => ({ configDir: account.configDir, alias: account.name }));
    // Las cuentas comparten `projects/` por junction: sin deduplicar, el mismo directorio se
    // escanea una vez POR CUENTA (medido: 4 cuentas, 868 ficheros, 3/4 del trabajo repetido). Se
    // resuelve la ruta real y se salta la que ya se vio; un fallo de realpath no puede tumbar la
    // jump list, asi que esa cuenta se escanea sin deduplicar en vez de perderse.
    const seenProjectDirs = new Set<string>();
    const conversations = accounts.flatMap((account) => {
      const projectsDir = join(account.configDir, 'projects');
      let key = projectsDir;
      try {
        key = realpathSync(projectsDir);
      } catch {
        key = projectsDir;
      }
      if (seenProjectDirs.has(key)) return [];
      seenProjectDirs.add(key);
      return conversationsService.listConversations(account.configDir).map((conversation) => ({
        sessionId: conversation.sessionId,
        title: conversation.title,
        accountDir: account.configDir,
        updatedAtMs: conversation.updatedAtMs,
      }));
    });
    // Las "cuentas mas usadas" se aproximan contando `accountId` en las pestañas persistidas de TODAS
    // las ventanas abiertas: con varias, mirar solo la principal daba una cuenta por vista.
    const tabAccountIds = windowManager
      .list()
      .flatMap((windowId) => (getWorkspaceStore(windowId).load()?.tabs ?? []).map((tab) => tab.accountId));
    const categories = buildJumpListCategories({ accounts, conversations, tabAccountIds }, process.execPath, getUiLanguageService().translate);
    // Cast: el modulo puro declara su propia forma (sin importar electron) — es estructuralmente la
    // que espera setJumpList, pero con arrays readonly.
    app.setJumpList(categories as unknown as Electron.JumpListCategory[]);
  } catch (err) {
    mainLog('warn', 'No se pudo actualizar la jump list', { error: err instanceof Error ? err.message : String(err) });
  }
}

// Atiende el clic en una entrada de la jump list: el proceso relanzado se rinde por el lock de
// instancia unica y su argv llega aqui. Main RESUELVE la conversacion en disco antes de mandarla, asi
// que el renderer nunca tiene que fiarse de lo que venia en la linea de comandos.
function handleJumpListArgv(argv: readonly string[]): void {
  const request = parseJumpListArgs(argv);
  if (request === null) return;
  // El argv viene de FUERA (cualquier proceso local puede lanzar `Mage.exe --mage-account=<ruta>`, y
  // la instancia unica lo reenvia a la viva), asi que la cuenta se valida aqui — si no, main se ponia
  // a escanear `<ruta>/projects/**` de un directorio arbitrario y luego se lo mandaba al renderer.
  if (!isManagedAccountConfigDir(request.accountDir)) return;
  focusMainWindow();
  const conversation =
    request.sessionId === undefined
      ? undefined
      : conversationsService.listConversations(request.accountDir).find((c) => c.sessionId === request.sessionId);
  const payload: JumpListOpenPayload = { accountDir: request.accountDir, ...(conversation === undefined ? {} : { conversation }) };
  liveMainWindow()?.webContents.send(JUMP_LIST_OPEN_CHANNEL, payload);
}

// Trae la ventana principal al frente (restaurandola o recreandola si hacia falta).
function focusMainWindow(): void {
  windowManager.ensureMain();
  windowManager.focus(MAIN_WINDOW_ID);
}

// El cliente hereda la terminal (stdin, stdout y stderr) y su código de salida es el de este proceso.
function runCliRelay(args: readonly string[]): void {
  const plan = cliRelayPlan({ execPath: process.execPath, resourcesPath: process.resourcesPath, args, env: process.env });
  const child = spawn(plan.command, [...plan.args], { stdio: 'inherit', env: plan.env });
  child.on('error', (err) => {
    console.error(`[mage] No se pudo ejecutar el cliente de terminal: ${err.message}`);
    app.exit(1);
  });
  child.on('exit', (code) => app.exit(code ?? 1));
}

// `Mage.AppImage --cli …` (F7.4): solo releva al cliente de terminal; no pide el lock ni arranca nada más.
const cliRelay = cliRelayArgs(process.argv);
if (cliRelay !== null) runCliRelay(cliRelay);

// INSTANCIA UNICA (grupo G). Dos instancias de Mage escriben a la vez los mismos ficheros de estado
// bajo userData (workspace-state.json, app-settings.json): la ultima en renombrar gana y el usuario
// pierde pestanas o configuracion sin ver un error. Ademas duplicaria tray y widget. Si ya hay una
// instancia, esta se cierra y la existente se enfoca (comportamiento estandar de escritorio).
// El lock se pide ANTES de whenReady: cuanto menos haya arrancado la segunda instancia, mejor.
const gotSingleInstanceLock = cliRelay === null && app.requestSingleInstanceLock();
// Host sin pantalla (F2.6, §3.4): Linux sin DISPLAY ni WAYLAND_DISPLAY, o `--headless`. No crea ventanas.
const runsHeadless = isHeadlessHost({ platform: process.platform, argv: process.argv, env: process.env });
// Linux sin pantalla: sin `--password-store`, Chromium elige basic_text aunque haya un llavero desbloqueado (medido en la
// validación de F2.7), y la bóveda no se podría usar nunca. Se pide el Secret Service salvo que el
// usuario haya elegido otro; antes de `ready`, que es cuando Chromium lo lee (medido: vale para este switch). Con
// pantalla, Chromium elige como siempre (kwallet en KDE): forzarlo dejaría ilegibles las bóvedas que ya existen.
if (runsHeadless && process.platform === 'linux' && !app.commandLine.hasSwitch('password-store')) {
  app.commandLine.appendSwitch('password-store', 'gnome-libsecret');
}
// `pnpm verify:gui` en segundo plano (solo sin empaquetar): la ventana vive fuera de la pantalla y sin foco, y Chromium
// no la trata como tapada. Antes de `ready`, que es cuando lee los switches.
const backgroundTestRun = isBackgroundTestRun(app.isPackaged, process.env);
if (backgroundTestRun) {
  for (const [name, value] of BACKGROUND_TEST_SWITCHES) app.commandLine.appendSwitch(name, value);
}

// El host local (F2.6): terminal, widget y MCP hablan con el por un socket privado. Vive en los dos modos.
let localHost: HostServerHandle | null = null;
// Las dependencias del host (terminal y MCP): la frontera de `session.create` es la misma para los dos.
function hostControlDeps(): HostControlDeps {
  return {
    listAccounts: listAllAccounts,
    listProjects: () => getSettingsStore().load().chatProjects,
    defaultModels: () => getSettingsStore().load().defaultModelByProvider,
    isTrusted: isFolderTrusted,
    canonicalPath,
    launch: (params) => launchHostSession(params, 'terminal'),
    conversationIdOf: (sessionId) => sessionCoordinator.conversationIdOf(sessionId),
    // Lo que se cambia desde la terminal también queda en el índice (la ventana reabre con ello).
    options: {
      setModel: (id, model) => {
        sessionManager.setModel(id, model);
        hostOwnership.updateOptions(id, { model });
        sessionSettings.apply(id, 'model', model);
      },
      setEffort: (id, effort) => {
        sessionManager.setEffort(id, effort);
        hostOwnership.updateOptions(id, { effort });
        sessionSettings.apply(id, 'effort', effort);
      },
      setPermissionMode: (id, mode) => {
        sessionManager.setPermissionMode(id, mode);
        if (isPermissionMode(mode)) hostOwnership.updateOptions(id, { permissionMode: mode });
        sessionSettings.apply(id, 'permissionMode', mode);
      },
    },
    createAccount: (params) => getProviderAccounts().create(params),
    requestQuit: () => { setTimeout(() => app.quit(), HOST_STOP_DELAY_MS); },
    permissionAnswersAllowed: () => getSettingsStore().load().hostPermissionAnswers,
  };
}

// El puerto del MCP de UNA conexión (la M07 lo conecta): null si la sesión que llama aún no tiene conversationId.
export function createHostSessionsPort(callerSessionId: string): HostSessionsPort | null {
  const conversationId = sessionCoordinator.conversationIdOf(callerSessionId);
  if (conversationId === null) return null;
  const deps = hostControlDeps();
  return new HostSessionsPort({
    caller: { sessionId: callerSessionId, conversationId, accountId: sessionCoordinator.rewindContext(callerSessionId).accountDir },
    log: delegationLog,
    index: getConversationIndexStore(),
    coordinator: sessionCoordinator,
    accounts: () => listAllAccounts().filter((account) => (HOST_SESSION_PROVIDERS as readonly string[]).includes(account.providerId))
      .map((account) => ({ id: account.configDir, provider: account.providerId })),
    projects: () => getSettingsStore().load().chatProjects,
    // Una subsesión nueva nace con su nombre (`-n`, solo Claude; en una línea, que el MCP no la exige); reabrirla no
    // lo reescribe (pudo renombrarse).
    launch: (request, createdBy, title, resumeSessionId) => launchHostSession(
      { ...resolveHostLaunchParams(deps, request, { cliDefaultModel: true }), ...(resumeSessionId === undefined ? { title: title.replace(/\s*[\r\n]+\s*/g, ' ') } : { resumeSessionId }) }, 'mcp', createdBy, title),
    creatorSettings: () => sessionSettings.get(callerSessionId),
    modelCatalog: (accountDir) => getCommandCatalogStore().loadModels(accountDir),
    setPermissionMode: (sessionId, mode) => { sessionManager.setPermissionMode(sessionId, mode); sessionSettings.apply(sessionId, 'permissionMode', mode); },
    setTimer: (fn, ms) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
    creatorFacts: () => creatorFactsOf(callerSessionId, conversationId),
    pending: pendingLaunches,
    newId: randomUUID,
    usage: {
      accounts: () => listAllAccounts().map((account) => ({ id: account.configDir, provider: account.providerId, name: account.name, billing: account.authKind })),
      read: usageOfAccount,
    },
    setResumeOnReset: (sessionId, enabled) => resumeOnReset.set(sessionId, enabled),
    closer: delegatedCloser,
  });
}

// Lo que main sabe de una creadora para decidir la tarjeta «Lanzar»: el índice (tarea y cadena) y su arranque (Ultracode).
function creatorFactsOf(sessionId: string, conversationId: string): CreatorFacts {
  const index = getConversationIndexStore();
  return {
    isTaskRun: index.taskRunOf(conversationId) !== undefined,
    creatorChain: delegateChainOf(index.delegationOf(conversationId)),
    ultracode: sessionSettings.get(sessionId)?.ultracode === true,
  };
}
// Motivo por el que el host no arrancó (null si escucha): el renderer lo enseña como aviso persistente (H1, devolución 16).
let hostFailure: Promise<LocalizedText | null> = Promise.resolve(null);
function startHost(mode: HostMode): Promise<void> {
  return startLocalHost({
    platform: process.platform,
    userDataDir: app.getPath('userData'),
    xdgRuntimeDir: process.env['XDG_RUNTIME_DIR'],
    mode,
    fs: { mkdirSync, chmodSync, statSync, writeFileSync, rmSync },
    getuid: process.getuid?.bind(process),
    sessions: sessionCoordinator,
    rewind: createRewindCoordinator(),
    control: createHostControl(hostControlDeps()),
    mcp: createHostMcpConnector({
      resolveCaller: (credential) => mcpCallers.resolve(credential ?? undefined),
      createPort: (sessionId) => {
        const port = createHostSessionsPort(sessionId);
        const conversationId = sessionCoordinator.conversationIdOf(sessionId);
        return port === null || conversationId === null ? null : { port, conversationId };
      },
      creatorChainOf: (conversationId) => getConversationIndexStore().delegationOf(conversationId).creatorChain,
      accountIds: () => listAllAccounts().filter((account) => account.providerId === 'claude' || account.providerId === 'codex').map((account) => account.configDir),
      maxDepth: () => getSettingsStore().load().delegation.maxDepth,
      browserFor: (sessionId) => createBrowserAgent({ registry: browserRegistry, sessionId, imageDeps: electronImageDeps }),
      store: mcpIdempotency,
      now: () => new Date().toISOString(),
      log: mainLog,
    }),
    isMageCaller: (credential) => mcpCallers.resolve(credential) !== null,
    clients: hostClientStore,
    pairing: hostPairing,
    hostVersion: app.getVersion(),
    log: mainLog,
    newId: randomUUID,
    translate: getUiLanguageService().translate,
    setTimer: (fn, ms) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
  }).then((handle) => { localHost = handle; });
}

// Con qué modo corre el Mage que tiene el lock de este perfil (lo deja dicho su host).
function lockHolderMode(): HostMode | null {
  return readHostMode({
    platform: process.platform,
    userDataDir: app.getPath('userData'),
    readFile: (file) => (existsSync(file) ? readFileSync(file, 'utf8').trim() : null),
  });
}

if (cliRelay !== null) {
  // El relevo sale con el código del cliente (`runCliRelay`).
} else if (!gotSingleInstanceLock) {
  // Se dice EN VOZ ALTA por que se cierra. Sin esta linea, la segunda instancia se rendia en silencio y
  // lo unico que se veia era la ventana de la instancia VIEJA saltando al frente: quien lanzaba
  // `pnpm dev` con la app instalada abierta concluia "el dev no aplica mis cambios" (paso de verdad).
  // El perfil dev por defecto es propio; dos arranques con el MISMO perfil siguen compartiendo lock.
  console.error(lockFailureMessage(lockHolderMode()));
  app.quit();
} else {
  app.on('second-instance', (_event, argv) => {
    // Otro proceso intento arrancar Mage: traer al frente la ventana de esta instancia (restaurando
    // si estaba minimizada, y recreandola si el usuario la habia cerrado al tray). Si ademas venia de
    // la jump list, su argv dice QUE abrir.
    // Sin pantalla NO se crea una ventana, no se reinicia y no se mata ninguna sesion por esta peticion (§3.4).
    if (runsHeadless) {
      mainLog('warn', HEADLESS_GUI_UNAVAILABLE);
      return;
    }
    focusMainWindow();
    handleJumpListArgv(argv);
  });
}

// Las conversaciones privadas ya no existen: las que hubiera en el perfil privado de su cuenta pasan al historial
// normal de su cuenta, antes de listar nada o lanzar una sesión. Idempotente; no borra ninguna carpeta.
function movePrivateConversationsOnce(): void {
  const claudeDirs = listAllAccounts().filter((account) => account.providerId === 'claude').map((account) => account.configDir);
  migratePrivateConversations(claudeDirs, {
    exists: existsSync,
    listDir: (path) => readdirSync(path),
    isDirectory: (path) => statSync(path).isDirectory(),
    ensureDir: (path) => { mkdirSync(path, { recursive: true }); },
    move: renameSync,
    log: (level, message) => mainLog(level, message),
  });
}

// Los valores de los MCP comunes pasan de mcp-common.json a la bóveda, y un «Solo en…» que el diálogo antiguo guardó
// como `claude|<cuenta de Codex>` se corrige al destino de Codex. Idempotente; sin bóveda no mueve ningún valor y lo
// avisa una vez (aquí y en la sección MCP de Ajustes). Si falla, el fichero se queda como estaba.
function migrateMcpCommonSecretsOnce(): void {
  const codexAccountDirs = listAllAccounts().filter((account) => account.providerId === 'codex').map((account) => account.configDir);
  try {
    migrateMcpCommonFile({
      path: mcpCommonPath(),
      service: getSharedConfigService(),
      vault: currentVaultStatus().usable ? getSecretStore() : null,
      newId: randomUUID,
      codexAccountDirs,
      log: (level, message, data) => mainLog(level, message, data),
    });
  } catch (err) {
    mainLog('error', 'No se pudieron mover los valores de los MCP comunes a la bóveda', { error: renderForLog(localizedFromError(err)) });
  }
}

// Lo que las sesiones necesitan con ventana y sin ella: el latido de los bloqueos de conversación, las claves de
// proveedor antiguas ya en la bóveda, la caché antigua de artifacts fuera y los MCP compartidos importados (con sus valores en la bóveda) antes de la
// primera sesión.
function prepareSessionServices(): void {
  movePrivateConversationsOnce();
  startConversationLockHeartbeat();
  migrateLegacyProviderKeysOnce();
  removeLegacyArtifactCache();
  importSharedMcpOnce();
  migrateMcpCommonSecretsOnce();
  // Y a agy, lo que haya cambiado mientras Mage estaba cerrado (si la sincronizacion automatica esta activa).
  onSharedMcpChanged();
}

app.whenReady().then(async () => {
  // Guarda: si no se obtuvo el lock ya se llamo a app.quit(); no se arranca nada mas (registrar IPC o
  // ventanas desde una instancia que se esta cerrando solo crea efectos a medias).
  if (!gotSingleInstanceLock) return;
  if (runsHeadless) {
    // Solo el host: sin ventanas, ni tray, ni widget, ni actualizador, ni IPC del renderer (no hay renderer).
    mainLog('info', 'Mage arrancado sin pantalla', { platform: process.platform });
    await assessVaultOnce();
    prepareSessionServices();
    await startHost('headless').catch((err: unknown) => {
      mainLog('error', 'No se pudo arrancar el host local; se cierra el proceso sin pantalla', { error: renderForLog(localizedFromError(err)) });
      app.exit(1);
    });
    return;
  }

  if (process.platform === 'win32') app.setAppUserModelId(app.isPackaged ? WINDOWS_APP_USER_MODEL_ID : process.execPath);
  applyContentSecurityPolicy();
  installMediaProtocol();
  installMediaPermissionHandlers(
    session.defaultSession,
    (contents) => workbenchContents.has(contents),
    (url) => isRendererUrl(url, { devUrl: process.env['ELECTRON_RENDERER_URL'], rendererDir }),
    mainLog,
  );
  // TODAS las ventanas (workbench, widget, debug y las que vengan): un enlace `target="_blank"` va al
  // navegador del sistema y nunca crea otra ventana. El artifact pone despues su propio `deny` y manda.
  app.on('web-contents-created', (_event, contents) => installExternalLinkHandler(contents, externalLinkDeps));
  Menu.setApplicationMenu(buildApplicationMenu());
  // La bóveda, antes de admitir sesiones y de migrar nada a ella (D1).
  await assessVaultOnce();
  // Antes de la primera ventana: la primera sesion ya tiene que recibir los MCP importados.
  prepareSessionServices();
  registerIpcHandlers();

  const mainWindow = windowManager.ensureMain();
  tray = createTray();
  startTaskScheduler();
  // Catalogo de modelos real de cada cuenta con sesion (P-026 2.4, D7), con la ventana ya abierta.
  // `pnpm verify:gui` lo apaga: su contrato es no lanzar nunca el CLI.
  if (process.env.MAGE_SKIP_MODEL_PROBE !== '1') setTimeout(probeLoggedInAccounts, MODEL_PROBE_START_DELAY_MS).unref();
  mainLog('info', 'Mage arrancado', { isDev, platform: process.platform });
  // El host local de este perfil. Si no arranca (ruta del socket demasiado larga, dirección ocupada...) la interfaz
  // sigue funcionando: el motivo queda en el log y la ventana lo enseña como aviso persistente.
  hostFailure = startHost('gui').then(
    () => null,
    (err: unknown) => {
      const reason = localizedFromError(err);
      mainLog('error', 'No se pudo arrancar el host local', { error: renderForLog(reason) });
      return reason;
    },
  );

  // Widget flotante (M3): reabrir al arrancar si la preferencia persistida estaba activa.
  if (getSettingsStore().load().widgetEnabled) openWidget();

  if (isDev) {
    // La ventana de debug NO se auto-abre al arrancar (molesta); se abre a demanda con el atajo.
    globalShortcut.register('CommandOrControl+Shift+L', openDebugWindow);
  }

  // Scratchpads (B.4.2): un pase al arrancar y otro cada 24 h, como hace Claude Code con sus propias
  // limpiezas (reprograma cada 24 h para las sesiones que duran dias). No-op con la politica por
  // defecto ('never'). `unref` para que el temporizador no sea motivo de que el proceso siga vivo.
  sweepScratchDirs();
  setInterval(sweepScratchDirs, SWEEP_INTERVAL_MS).unref();
  setInterval(() => browserRegistry.sweep(), BROWSER_SWEEP_INTERVAL_MS).unref();

  // Auto-update (B2): no-op si la app no esta empaquetada. Comprueba con margen tras el arranque,
  // descarga en segundo plano y solo entonces avisa: indicador en todas las ventanas y dialogo propio
  // en la enfocada. Sus fallos van al LogBus (nunca rompen el arranque ni pintan nada en la UI).
  startAutoUpdate(mainLog, {
    broadcast: (state) => windowManager.broadcast(UPDATE_STATE_CHANNEL, state),
    promptFocused: (version) => sendToFocusedWindow(UPDATE_PROMPT_CHANNEL, version),
  });

  // Jump list (Ronda 3, item 10): al arrancar, y de nuevo cada vez que la ventana recupera el foco
  // (las conversaciones recientes cambian mientras el usuario trabaja). El clic que abrio ESTA
  // instancia, si vino de la jump list, se atiende cuando el renderer ya esta cargado.
  refreshJumpList();
  mainWindow.webContents.once('did-finish-load', () => handleJumpListArgv(process.argv));
  // El refresco al recuperar el foco lo engancha `createWorkbenchWindow` para CADA ventana.

  app.on('activate', () => {
    // macOS: la app sigue viva sin ventanas (el dock la reabre). Solo se trae la principal si no
    // queda ninguna A LA VISTA —el boton rojo la oculta, no la destruye—; con varias abiertas esto no
    // toca nada.
    if (visibleWorkbenchWindowCount() === 0) focusMainWindow();
  });
});

// En macOS es habitual seguir vivo sin ventanas; en Win/Linux el tray mantiene la app.
app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    // No salimos: el tray mantiene Mage residente. (El menu del tray ofrece "Salir".)
  }
});

// Al salir, matar todos los procesos hijo del motor (no dejar agentes huerfanos) y limpiar dev.
app.on('before-quit', () => {
  prMonitor.dispose();
  // Lo primero: a partir de aqui ninguna ventana pregunta al cerrarse (ver `resolveCloseAction`).
  isQuitting = true;
  // El token, la direccion y el socket salen del disco ya: `before-quit` no espera a nada asincrono.
  localHost?.closeFilesSync();
  void localHost?.close().catch((err: unknown) => mainLog('warn', 'El host local no cerro limpio', { error: err instanceof Error ? err.message : String(err) }));
  sessionCoordinator.stopAll();
  // Los navegadores mueren con sus sesiones; sus particiones están en memoria.
  void browserRegistry.closeAll();
  // #55: las conversaciones de esta instancia quedan libres para las demas (despues de parar las sesiones).
  conversationLocksSingleton?.releaseAll();
  // Incognito ('session'): las carpetas de trabajo no sobreviven a la ejecucion. Se barre aqui ADEMAS
  // de al arrancar, porque si no quedarian en el temp todo el tiempo que la app este cerrada — que es
  // justo lo que esa politica promete evitar.
  sweepScratchDirs();
  for (const controller of openTranscriptControllers.values()) controller.abort();
  openTranscriptControllers.clear();
  debugWindow?.dispose();
  widgetSessionTracker?.stop();
  widgetWindow?.dispose();
  if (isDev) globalShortcut.unregisterAll();
});

// Referencia para que el linter no marque `tray` como no usado; el tray debe vivir toda la sesion.
void tray;
