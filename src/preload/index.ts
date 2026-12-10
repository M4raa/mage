import { BROWSER_STATE_CHANNEL, type BrowserEntryState } from '@shared/browser';
import type { ConversationLockParams, ConversationLockRef } from '@shared/conversationLock';
import type { ArtifactsListParams, ArtifactsMoreParams, ArtifactsOpenParams, ArtifactsThumbnailParams, ArtifactsVisibilityParams, ArtifactsWebLoginParams, ArtifactsWebLogoutParams } from '@shared/artifactLibrary';
import type { MentionPreviewParams, MentionResolveParams, MentionSearchParams } from '@shared/mentions';
import type { VoiceChunkParams, VoiceEvent, VoiceStartParams, VoiceStopParams } from '@shared/voice';
import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import {
  EVENT_CHANNEL,
  SESSION_ADOPTABLE_CHANNEL,
  IpcChannel,
  JUMP_LIST_OPEN_CHANNEL,
  TASKS_DUE_CHANNEL,
  TRANSCRIPT_BATCH_CHANNEL,
  WIDGET_ENABLED_CHANGED_CHANNEL,
  WIDGET_FOCUS_TAB_CHANNEL,
  NOTIFICATION_CLICKED_CHANNEL,
  WIDGET_SNAPSHOT_CHANNEL,
  WIDGET_SESSIONS_CHANNEL,
  WIDGET_PREFS_CHANNEL,
  SETTINGS_CHANGED_CHANNEL,
  UI_LANGUAGE_CHANGED_CHANNEL,
  VOICE_EVENT_CHANNEL,
  MODEL_CATALOG_CHANGED_CHANNEL,
  ACCOUNT_LOGIN_CHANGED_CHANNEL,
  COMMAND_CATALOG_CHANGED_CHANNEL,
  GH_PR_UPDATE_CHANNEL,
  WINDOW_TAB_RECEIVED_CHANNEL,
  CLOSE_PROMPT_CHANNEL,
  UPDATE_PROMPT_CHANNEL,
  UPDATE_STATE_CHANNEL,
  CONVERSATION_LOCK_LOST_CHANNEL,
  type CloseAnswer,
  type LaunchDelegatedParams,
} from '@shared/ipc';
import type { UpdateState } from '@shared/update';
import type { AccountLoginChange } from '@shared/accounts';
import { HOST_PAIR_REQUESTS_CHANNEL, type HostPairAnswer, type HostPairRequestView } from '@shared/hostClients';
import type { ResolvedUiLanguage } from '@shared/i18n/language';
import type { GhPrUpdate } from '@shared/gh';
import type {
  McpAuthParams,
  McpCommonMutateParams,
  McpExtensionConfigParams,
  McpImportApplyParams,
  McpInventoryParams,
  McpScope,
} from '@shared/mcp';
import type {
  AnswerPermissionParams,
  ModelCatalogChange,
  CommandCatalogChange,
  CreateSessionParams,
  JumpListOpenPayload,
  NotificationTarget,
  TitleBarOverlayColors,
  LoadPanelLayoutParams,
  MageApi,
  NotifyParams,
  OpenTranscriptParams,
  TranscriptLocationParams,
  ProviderApiKeySetParams,
  ProviderProbeParams,
  RuntimeProbeParams,
  ReadInstructionsParams,
  ReadProjectFileParams,
  ReadProjectSheetParams,
  WriteProjectFileParams,
  ReadMemoryParams,
  OpenArtifactParams,
  RecordArtifactParams,
  SaveConversationPrefsParams,
  TransferHostOwnerParams,
  SaveSharedConfigParams,
  SendMessageParams,
  QueuedMessageParams,
  UpdateQueuedMessageParams,
  RewindPlanParams,
  RewindApplyParams,
  DivergeParams,
  SessionEventPayload,
  AdoptableSession,
  SetModelParams,
  RenameSessionParams,
  SetEffortParams,
  SetResumeOnResetParams,
  StopTaskParams,
  SetPermissionModeParams,
  TranscriptBatchPayload,
  MoveTabToWindowParams,
  CodexThreadParams,
} from '@shared/ipc';
import type { WidgetAnswer, WidgetPrefs, WidgetSessionsPayload, WidgetSnapshot } from '@shared/widget';
import type { FetchThemeParams } from '@shared/themeMarket';
import { DebugChannel } from '@shared/debug';
import type { LogEntry, MageDebugApi, RendererLogInput } from '@shared/debug';
import type { PersistedTab, PersistedWorkspace } from '@shared/state';
import type { AppSettings } from '@shared/settings';
import type { InstallTask } from '@shared/installOptions';
import type { PanelLayoutState } from '@shared/panelLayout';
import type { DeleteConversationParams, MigrateConversationParams, MoveConversationParams } from '@shared/conversations';
import { CONTENT_SEARCH_CHANNEL, type ContentSearchEvent, type ContentSearchParams } from '@shared/conversationSearch';

// Puente único entre renderer y main. El renderer solo ve esta API tipada (window.mage); no tiene acceso a
// Node, FS ni procesos. Cada método reenvía por un canal del contrato IPC.
const api: MageApi = {
  sandboxed: process.sandboxed === true,
  isDevelopment: process.argv.includes('--mage-development'),
  createSession: (params: CreateSessionParams) => ipcRenderer.invoke(IpcChannel.SessionCreate, params),
  sendMessage: (params: SendMessageParams) => ipcRenderer.invoke(IpcChannel.SessionSendMessage, params),
  answerPermission: (params: AnswerPermissionParams) =>
    ipcRenderer.invoke(IpcChannel.SessionAnswerPermission, params),
  answerElicitation: (params) => ipcRenderer.invoke(IpcChannel.SessionAnswerElicitation, params),
  interrupt: (sessionId: string) => ipcRenderer.invoke(IpcChannel.SessionInterrupt, sessionId),
  removeQueuedMessage: (params: QueuedMessageParams) => ipcRenderer.invoke(IpcChannel.SessionQueueRemove, params),
  updateQueuedMessage: (params: UpdateQueuedMessageParams) => ipcRenderer.invoke(IpcChannel.SessionQueueUpdate, params),
  rewindPlan: (params: RewindPlanParams) => ipcRenderer.invoke(IpcChannel.SessionRewindPlan, params),
  rewindApply: (params: RewindApplyParams) => ipcRenderer.invoke(IpcChannel.SessionRewindApply, params),
  keepAliveStats: () => ipcRenderer.invoke(IpcChannel.KeepAliveStats),
  getProcessUsage: (sessionId) => ipcRenderer.invoke(IpcChannel.ProcessUsageGet, sessionId),
  divergeConversation: (params: DivergeParams) => ipcRenderer.invoke(IpcChannel.SessionDiverge, params),
  takeQueuedMessages: (sessionId: string) => ipcRenderer.invoke(IpcChannel.SessionQueueTake, sessionId),
  setModel: (params: SetModelParams) => ipcRenderer.invoke(IpcChannel.SessionSetModel, params),
  setEffort: (params: SetEffortParams) => ipcRenderer.invoke(IpcChannel.SessionSetEffort, params),
  renameSession: (params: RenameSessionParams) => ipcRenderer.invoke(IpcChannel.SessionRename, params),
  setResumeOnReset: (params: SetResumeOnResetParams) => ipcRenderer.invoke(IpcChannel.SessionSetResumeOnReset, params),
  setPermissionMode: (params: SetPermissionModeParams) =>
    ipcRenderer.invoke(IpcChannel.SessionSetPermissionMode, params),
  stopTask: (params: StopTaskParams) => ipcRenderer.invoke(IpcChannel.SessionStopTask, params),
  stop: (sessionId: string) => ipcRenderer.invoke(IpcChannel.SessionStop, sessionId),
  closeSession: (sessionId: string) => ipcRenderer.invoke(IpcChannel.SessionClose, sessionId),
  getSessionSnapshot: (sessionId: string) => ipcRenderer.invoke(IpcChannel.SessionSnapshot, sessionId),
  getSessionIdleState: (sessionId: string) => ipcRenderer.invoke(IpcChannel.SessionIdleState, sessionId),
  listAdoptableSessions: () => ipcRenderer.invoke(IpcChannel.SessionsAdoptable),
  attachSession: (sessionId: string) => ipcRenderer.invoke(IpcChannel.SessionAttach, sessionId),
  launchDelegated: (params: LaunchDelegatedParams) => ipcRenderer.invoke(IpcChannel.DelegationLaunch, params),
  cancelDelegatedLaunch: (conversationId: string) => ipcRenderer.invoke(IpcChannel.DelegationCancelLaunch, conversationId),
  getScratchDir: () => ipcRenderer.invoke(IpcChannel.SessionGetScratchDir),
  getScratchRoot: () => ipcRenderer.invoke(IpcChannel.SessionGetScratchRoot),
  getScratchRoots: () => ipcRenderer.invoke(IpcChannel.SessionGetScratchRoots),
  homeDir: () => ipcRenderer.invoke(IpcChannel.SystemHomeDir),
  existsDirs: (paths: readonly string[]) => ipcRenderer.invoke(IpcChannel.FsExistsDirs, paths),
  isAgyInstalled: () => ipcRenderer.invoke(IpcChannel.AgyInstalled),
  probeProvider: (params: ProviderProbeParams) => ipcRenderer.invoke(IpcChannel.ProviderProbe, params),
  getClaudeCliStatus: () => ipcRenderer.invoke(IpcChannel.ClaudeCliStatusGet),
  recheckClaudeCli: () => ipcRenderer.invoke(IpcChannel.ClaudeCliStatusRecheck),
  detectAgents: () => ipcRenderer.invoke(IpcChannel.AgentsDetect),
  recheckAgents: () => ipcRenderer.invoke(IpcChannel.AgentsRecheck),
  probeRuntime: (params: RuntimeProbeParams) => ipcRenderer.invoke(IpcChannel.RuntimeProbe, params),
  openMcpLogin: (loginId: string) => ipcRenderer.invoke(IpcChannel.McpLoginOpen, loginId),
  setProviderApiKey: (params: ProviderApiKeySetParams) => ipcRenderer.invoke(IpcChannel.ProviderApiKeySet, params),
  deleteProviderApiKey: (providerId: string) => ipcRenderer.invoke(IpcChannel.ProviderApiKeyDelete, providerId),
  revealFile: (path: string) => ipcRenderer.invoke(IpcChannel.FileReveal, path),
  saveFileAs: (path: string) => ipcRenderer.invoke(IpcChannel.FileSaveAs, path),
  openPath: (path: string) => ipcRenderer.invoke(IpcChannel.OpenPath, path),
  openExternal: (url: string) => ipcRenderer.invoke(IpcChannel.OpenExternal, url),
  setTitleBarOverlay: (colors: TitleBarOverlayColors) => ipcRenderer.invoke(IpcChannel.TitleBarOverlay, colors),
  setWelcomeWindowMode: (on: boolean) => ipcRenderer.invoke(IpcChannel.WindowWelcomeMode, on),
  getInstallOptions: () => ipcRenderer.invoke(IpcChannel.InstallOptionsGet),
  applyInstallOptions: (tasks: readonly InstallTask[]) => ipcRenderer.invoke(IpcChannel.InstallOptionsApply, tasks),
  listAccounts: () => ipcRenderer.invoke(IpcChannel.AccountsList),
  refreshLogin: (configDir: string) => ipcRenderer.invoke(IpcChannel.AccountsRefreshLogin, configDir),
  reloadLogin: (configDir: string) => ipcRenderer.invoke(IpcChannel.AccountsReloadLogin, configDir),
  confirmCodexAccounts: () => ipcRenderer.invoke(IpcChannel.AccountsCodexConfirm),
  createAccount: (name: string) => ipcRenderer.invoke(IpcChannel.AccountsCreate, name),
  startLogin: (params) => ipcRenderer.invoke(IpcChannel.AccountsLoginStart, params),
  submitLoginCode: (code: string) => ipcRenderer.invoke(IpcChannel.AccountsLoginSubmitCode, code),
  cancelLogin: () => ipcRenderer.invoke(IpcChannel.AccountsLoginCancel),
  adoptLogin: (params) => ipcRenderer.invoke(IpcChannel.AccountsAdoptLogin, params),
  deleteAccount: (configDir: string) => ipcRenderer.invoke(IpcChannel.AccountsDelete, configDir),
  createProviderAccount: (params) => ipcRenderer.invoke(IpcChannel.AccountsCreateFor, params),
  startCodexLogin: (configDir: string) => ipcRenderer.invoke(IpcChannel.CodexLoginStart, configDir),
  cancelCodexLogin: () => ipcRenderer.invoke(IpcChannel.CodexLoginCancel),
  readCodexApps: (configDir: string) => ipcRenderer.invoke(IpcChannel.CodexAppsRead, configDir),
  isCodexInstalled: () => ipcRenderer.invoke(IpcChannel.CodexInstalled),
  startAgyLogin: (configDir: string) => ipcRenderer.invoke(IpcChannel.AgyLoginStart, configDir),
  submitAgyLoginCode: (code: string) => ipcRenderer.invoke(IpcChannel.AgyLoginSubmit, code),
  cancelAgyLogin: () => ipcRenderer.invoke(IpcChannel.AgyLoginCancel),
  readAgyUsage: (configDir: string) => ipcRenderer.invoke(IpcChannel.AgyUsageRead, configDir),
  listPermissionModes: () => ipcRenderer.invoke(IpcChannel.PermissionModesList),
  pickDirectory: () => ipcRenderer.invoke(IpcChannel.DialogPickDirectory),
  isFolderTrusted: (params) => ipcRenderer.invoke(IpcChannel.TrustIsFolderTrusted, params),
  gitStatus: (params) => ipcRenderer.invoke(IpcChannel.GitStatus, params),
  gitRefs: (params) => ipcRenderer.invoke(IpcChannel.GitRefs, params),
  gitLog: (params) => ipcRenderer.invoke(IpcChannel.GitLog, params),
  gitAction: (params) => ipcRenderer.invoke(IpcChannel.GitAction, params),
  gitFileDiff: (params) => ipcRenderer.invoke(IpcChannel.GitFileDiff, params),
  ghBranchPr: (params) => ipcRenderer.invoke(IpcChannel.GhBranchPr, params),
  ghWatch: (params) => ipcRenderer.invoke(IpcChannel.GhWatch, params),
  ghUnwatch: (key) => ipcRenderer.invoke(IpcChannel.GhUnwatch, key),
  ghRuns: (params) => ipcRenderer.invoke(IpcChannel.GhRuns, params),
  ghRunAction: (params) => ipcRenderer.invoke(IpcChannel.GhRunAction, params),
  ghAutoMerge: (params) => ipcRenderer.invoke(IpcChannel.GhAutoMerge, params),
  listPrs: (params) => ipcRenderer.invoke(IpcChannel.PrList, params),
  prDetail: (params) => ipcRenderer.invoke(IpcChannel.PrDetail, params),
  prDiff: (params) => ipcRenderer.invoke(IpcChannel.PrDiff, params),
  writePr: (params) => ipcRenderer.invoke(IpcChannel.PrWrite, params),
  listPrCatalog: (conversationId) => ipcRenderer.invoke(IpcChannel.PrCatalogList, conversationId),
  linkPr: (params) => ipcRenderer.invoke(IpcChannel.PrCatalogLink, params),
  unlinkPr: (params) => ipcRenderer.invoke(IpcChannel.PrCatalogUnlink, params),
  migrateTabPr: (params) => ipcRenderer.invoke(IpcChannel.PrMigrate, params),
  prRepoOf: (params) => ipcRenderer.invoke(IpcChannel.PrRepoOf, params),
  worktreeCreate: (params) => ipcRenderer.invoke(IpcChannel.WorktreeCreate, params),
  worktreeRestore: (params) => ipcRenderer.invoke(IpcChannel.WorktreeRestore, params),
  worktreeRemove: (params) => ipcRenderer.invoke(IpcChannel.WorktreeRemove, params),
  worktreeMergeBase: (params) => ipcRenderer.invoke(IpcChannel.WorktreeMergeBase, params),
  onGhPrUpdate: (listener: (update: GhPrUpdate) => void) => {
    const handler = (_: unknown, update: GhPrUpdate) => listener(update);
    ipcRenderer.on(GH_PR_UPDATE_CHANNEL, handler);
    return () => ipcRenderer.removeListener(GH_PR_UPDATE_CHANNEL, handler);
  },
  readThinking: (sessionId) => ipcRenderer.invoke(IpcChannel.ThinkingRead, sessionId),
  getUsage: (configDir: string) => ipcRenderer.invoke(IpcChannel.UsageGet, configDir),
  getUsageHistory: () => ipcRenderer.invoke(IpcChannel.UsageHistoryGet),
  getStatus: () => ipcRenderer.invoke(IpcChannel.StatusGet),
  getAppVersion: () => ipcRenderer.invoke(IpcChannel.AppVersionGet),
  getUiLanguage: () => ipcRenderer.invoke(IpcChannel.UiLanguageGet),
  onUiLanguageChanged: (listener: (resolved: ResolvedUiLanguage) => void) => {
    const handler = (_: unknown, resolved: ResolvedUiLanguage) => listener(resolved);
    ipcRenderer.on(UI_LANGUAGE_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(UI_LANGUAGE_CHANGED_CHANNEL, handler);
  },
  getAbout: () => ipcRenderer.invoke(IpcChannel.AboutGet),
  openLogsFolder: () => ipcRenderer.invoke(IpcChannel.LogsFolderOpen),
  getStartupWarnings: () => ipcRenderer.invoke(IpcChannel.StartupWarningsGet),
  acquireConversationLock: (params: ConversationLockParams) => ipcRenderer.invoke(IpcChannel.ConversationLockAcquire, params),
  releaseConversationLock: (params: ConversationLockParams) => ipcRenderer.invoke(IpcChannel.ConversationLockRelease, params),
  onConversationLockLost: (listener: (ref: ConversationLockRef) => void) => {
    const handler = (_: unknown, ref: ConversationLockRef) => listener(ref);
    ipcRenderer.on(CONVERSATION_LOCK_LOST_CHANNEL, handler);
    return () => ipcRenderer.removeListener(CONVERSATION_LOCK_LOST_CHANNEL, handler);
  },
  setWindowOpacity: (percent: number) => ipcRenderer.invoke(IpcChannel.WindowOpacitySet, percent),
  // Escala de la interfaz: el zoom propio de Chromium. Va por `webFrame` y no por IPC porque es del
  // frame que lo pide — asi cada ventana (principal, widget, artifact) escala la suya sin coordinar
  // nada, y no hay un viaje a main por cada paso del deslizador.
  setUiScale: (percent: number) => {
    webFrame.setZoomFactor(percent / 100);
  },
  onSessionEvent: (listener: (payload: SessionEventPayload) => void) => {
    // Envolvemos el listener para no filtrar el objeto `event` de Electron al renderer.
    const handler = (_: unknown, payload: SessionEventPayload) => listener(payload);
    ipcRenderer.on(EVENT_CHANNEL, handler);
    return () => ipcRenderer.removeListener(EVENT_CHANNEL, handler);
  },
  onSessionAdoptable: (listener: (session: AdoptableSession) => void) => {
    const handler = (_: unknown, session: AdoptableSession) => listener(session);
    ipcRenderer.on(SESSION_ADOPTABLE_CHANNEL, handler);
    return () => ipcRenderer.removeListener(SESSION_ADOPTABLE_CHANNEL, handler);
  },
  openTranscript: (transcriptId: string, params: OpenTranscriptParams) => ipcRenderer.invoke(IpcChannel.TranscriptOpen, transcriptId, params),
  cancelTranscript: (transcriptId: string) => ipcRenderer.invoke(IpcChannel.TranscriptCancel, transcriptId),
  continueTranscript: (transcriptId: string) => ipcRenderer.invoke(IpcChannel.TranscriptContinue, transcriptId),
  transcriptLocation: (params: TranscriptLocationParams) => ipcRenderer.invoke(IpcChannel.ConversationTranscriptLocation, params),
  onTranscriptBatch: (listener: (payload: TranscriptBatchPayload) => void) => {
    const handler = (_: unknown, payload: TranscriptBatchPayload) => listener(payload);
    ipcRenderer.on(TRANSCRIPT_BATCH_CHANNEL, handler);
    return () => ipcRenderer.removeListener(TRANSCRIPT_BATCH_CHANNEL, handler);
  },
  readMemory: (params: ReadMemoryParams) => ipcRenderer.invoke(IpcChannel.MemoryRead, params),
  listConversations: (accountDir: string) => ipcRenderer.invoke(IpcChannel.ConversationsList, accountDir),
  searchMentions: (params: MentionSearchParams) => ipcRenderer.invoke(IpcChannel.MentionsSearch, params),
  resolveMentions: (params: MentionResolveParams) => ipcRenderer.invoke(IpcChannel.MentionsResolve, params),
  previewMention: (params: MentionPreviewParams) => ipcRenderer.invoke(IpcChannel.MentionsPreview, params),
  voiceStart: (params: VoiceStartParams) => ipcRenderer.invoke(IpcChannel.VoiceStart, params),
  voiceChunk: (params: VoiceChunkParams) => ipcRenderer.send(IpcChannel.VoiceChunk, params),
  voiceStop: (params: VoiceStopParams) => ipcRenderer.invoke(IpcChannel.VoiceStop, params),
  onVoiceEvent: (listener: (event: VoiceEvent) => void) => {
    const handler = (_: unknown, event: VoiceEvent) => listener(event);
    ipcRenderer.on(VOICE_EVENT_CHANNEL, handler);
    return () => ipcRenderer.removeListener(VOICE_EVENT_CHANNEL, handler);
  },
  deleteConversation: (params: DeleteConversationParams) => ipcRenderer.invoke(IpcChannel.ConversationsDelete, params),
  moveConversation: (params: MoveConversationParams) => ipcRenderer.invoke(IpcChannel.ConversationsMove, params),
  migrateConversation: (params: MigrateConversationParams) => ipcRenderer.invoke(IpcChannel.ConversationsMigrate, params),
  estimateMigration: (params: MigrateConversationParams) => ipcRenderer.invoke(IpcChannel.ConversationsMigrationEstimate, params),
  searchConversationContent: (params: ContentSearchParams) => ipcRenderer.invoke(IpcChannel.ConversationsContentSearch, params),
  cancelConversationContentSearch: (searchId: string) => ipcRenderer.invoke(IpcChannel.ConversationsContentSearchCancel, searchId),
  onContentSearchEvent: (listener: (event: ContentSearchEvent) => void) => {
    const handler = (_: unknown, event: ContentSearchEvent) => listener(event);
    ipcRenderer.on(CONTENT_SEARCH_CHANNEL, handler);
    return () => ipcRenderer.removeListener(CONTENT_SEARCH_CHANNEL, handler);
  },
  codexLegacyStatus: (params: CodexThreadParams) => ipcRenderer.invoke(IpcChannel.ConversationsCodexLegacyStatus, params),
  updateLegacyCodexConversation: (params: CodexThreadParams) => ipcRenderer.invoke(IpcChannel.ConversationsCodexLegacyUpdate, params),
  loadWorkspace: () => ipcRenderer.invoke(IpcChannel.StateLoad),
  saveWorkspace: (state: PersistedWorkspace) => ipcRenderer.invoke(IpcChannel.StateSave, state),
  loadCommandCatalog: (accountDir: string) => ipcRenderer.invoke(IpcChannel.CommandCatalogLoad, accountDir),
  loadModelCatalog: (accountDir: string) => ipcRenderer.invoke(IpcChannel.ModelCatalogLoad, accountDir),
  loadConversationPrefs: (sessionId: string) => ipcRenderer.invoke(IpcChannel.ConversationPrefsLoad, sessionId),
  saveConversationPrefs: (params: SaveConversationPrefsParams) => ipcRenderer.invoke(IpcChannel.ConversationPrefsSave, params),
  transferHostOwner: (params: TransferHostOwnerParams) => ipcRenderer.invoke(IpcChannel.ConversationTransferHostOwner, params),
  recordArtifact: (params: RecordArtifactParams) => ipcRenderer.invoke(IpcChannel.ArtifactRecordSave, params),
  openArtifact: (params: OpenArtifactParams) => ipcRenderer.invoke(IpcChannel.ArtifactOpen, params),
  lookupArtifactPublisher: (url: string) => ipcRenderer.invoke(IpcChannel.ArtifactPublisherLookup, url),
  listArtifacts: (params: ArtifactsListParams) => ipcRenderer.invoke(IpcChannel.ArtifactsList, params),
  moreArtifacts: (params: ArtifactsMoreParams) => ipcRenderer.invoke(IpcChannel.ArtifactsMore, params),
  openArtifactInViewer: (params: ArtifactsOpenParams) => ipcRenderer.invoke(IpcChannel.ArtifactsOpen, params),
  artifactWebLogin: (params: ArtifactsWebLoginParams) => ipcRenderer.invoke(IpcChannel.ArtifactsWebLogin, params),
  artifactWebLogout: (params: ArtifactsWebLogoutParams) => ipcRenderer.invoke(IpcChannel.ArtifactsWebLogout, params),
  artifactVisibility: (params: ArtifactsVisibilityParams) => ipcRenderer.invoke(IpcChannel.ArtifactsVisibility, params),
  artifactThumbnail: (params: ArtifactsThumbnailParams) => ipcRenderer.invoke(IpcChannel.ArtifactsThumbnail, params),
  readInstructions: (params: ReadInstructionsParams) => ipcRenderer.invoke(IpcChannel.InstructionsRead, params),
  readProjectFile: (params: ReadProjectFileParams) => ipcRenderer.invoke(IpcChannel.ProjectFileRead, params),
  writeProjectFile: (params: WriteProjectFileParams) => ipcRenderer.invoke(IpcChannel.ProjectFileWrite, params),
  approveProjectFileOutside: (params: ReadProjectFileParams) => ipcRenderer.invoke(IpcChannel.ProjectFileApproveOutside, params),
  projectFileMediaUrl: (params: ReadProjectFileParams) => ipcRenderer.invoke(IpcChannel.ProjectFileMediaUrl, params),
  projectFileSheet: (params: ReadProjectSheetParams) => ipcRenderer.invoke(IpcChannel.ProjectFileSheet, params),
  openFileOutside: (params: ReadProjectFileParams) => ipcRenderer.invoke(IpcChannel.OpenFileOutside, params),
  readEffectiveSettings: (params: ReadInstructionsParams) => ipcRenderer.invoke(IpcChannel.EffectiveSettingsRead, params),
  loadSettings: () => ipcRenderer.invoke(IpcChannel.SettingsLoad),
  saveSettings: (settings: AppSettings) => ipcRenderer.invoke(IpcChannel.SettingsSave, settings),
  notify: (params: NotifyParams) => ipcRenderer.invoke(IpcChannel.NotifyShow, params),
  setWidgetEnabled: (enabled: boolean) => ipcRenderer.invoke(IpcChannel.WidgetSetEnabled, enabled),
  pushWidgetSnapshot: (snapshot: WidgetSnapshot) => ipcRenderer.send(IpcChannel.WidgetUpdate, snapshot),
  activateWidgetTab: (tabId: string) => ipcRenderer.send(IpcChannel.WidgetActivateTab, tabId),
  onWidgetSnapshot: (listener: (snapshot: WidgetSnapshot) => void) => {
    const handler = (_: unknown, snapshot: WidgetSnapshot) => listener(snapshot);
    ipcRenderer.on(WIDGET_SNAPSHOT_CHANNEL, handler);
    return () => ipcRenderer.removeListener(WIDGET_SNAPSHOT_CHANNEL, handler);
  },
  onWidgetFocusTab: (listener: (tabId: string) => void) => {
    const handler = (_: unknown, tabId: string) => listener(tabId);
    ipcRenderer.on(WIDGET_FOCUS_TAB_CHANNEL, handler);
    return () => ipcRenderer.removeListener(WIDGET_FOCUS_TAB_CHANNEL, handler);
  },
  answerFromWidget: (answer: WidgetAnswer) => ipcRenderer.invoke(IpcChannel.WidgetAnswer, answer),
  interruptFromWidget: (sessionId: string) => ipcRenderer.invoke(IpcChannel.WidgetInterrupt, sessionId),
  openSessionFromWidget: (sessionId: string) => ipcRenderer.send(IpcChannel.WidgetOpenSession, sessionId),
  getWidgetPrefs: () => ipcRenderer.invoke(IpcChannel.WidgetGetPrefs),
  setWidgetPrefs: (patch: Partial<WidgetPrefs>) => ipcRenderer.invoke(IpcChannel.WidgetSetPrefs, patch),
  onWidgetSessions: (listener: (payload: WidgetSessionsPayload) => void) => {
    const handler = (_: unknown, payload: WidgetSessionsPayload) => listener(payload);
    ipcRenderer.on(WIDGET_SESSIONS_CHANNEL, handler);
    return () => ipcRenderer.removeListener(WIDGET_SESSIONS_CHANNEL, handler);
  },
  onWidgetPrefs: (listener: (prefs: WidgetPrefs) => void) => {
    const handler = (_: unknown, prefs: WidgetPrefs) => listener(prefs);
    ipcRenderer.on(WIDGET_PREFS_CHANNEL, handler);
    return () => ipcRenderer.removeListener(WIDGET_PREFS_CHANNEL, handler);
  },
  onNotificationClicked: (listener: (target: NotificationTarget) => void) => {
    const handler = (_: unknown, target: NotificationTarget) => listener(target);
    ipcRenderer.on(NOTIFICATION_CLICKED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(NOTIFICATION_CLICKED_CHANNEL, handler);
  },
  onJumpListOpen: (listener: (payload: JumpListOpenPayload) => void) => {
    const handler = (_: unknown, payload: JumpListOpenPayload) => listener(payload);
    ipcRenderer.on(JUMP_LIST_OPEN_CHANNEL, handler);
    return () => ipcRenderer.removeListener(JUMP_LIST_OPEN_CHANNEL, handler);
  },
  onWidgetEnabledChanged: (listener: (enabled: boolean) => void) => {
    const handler = (_: unknown, enabled: boolean) => listener(enabled);
    ipcRenderer.on(WIDGET_ENABLED_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(WIDGET_ENABLED_CHANGED_CHANNEL, handler);
  },
  searchThemes: (query: string, offset?: number) => ipcRenderer.invoke(IpcChannel.ThemeMarketSearch, query, offset),
  fetchThemes: (params: FetchThemeParams) => ipcRenderer.invoke(IpcChannel.ThemeMarketFetch, params),
  loadSharedConfig: () => ipcRenderer.invoke(IpcChannel.SharedConfigLoad),
  saveSharedConfig: (params: SaveSharedConfigParams) => ipcRenderer.invoke(IpcChannel.SharedConfigSave, params),
  loadMcpInventory: (params: McpInventoryParams) => ipcRenderer.invoke(IpcChannel.McpInventoryLoad, params),
  mutateMcpCommon: (params: McpCommonMutateParams) => ipcRenderer.invoke(IpcChannel.McpCommonMutate, params),
  previewMcpImport: (params: McpInventoryParams) => ipcRenderer.invoke(IpcChannel.McpImportPreview, params),
  applyMcpImport: (params: McpImportApplyParams) => ipcRenderer.invoke(IpcChannel.McpImportApply, params),
  probeMcpStatus: () => ipcRenderer.invoke(IpcChannel.McpStatusProbe),
  authenticateMcp: (params: McpAuthParams) => ipcRenderer.invoke(IpcChannel.McpAuthenticate, params),
  loadMcpStatusCache: () => ipcRenderer.invoke(IpcChannel.McpStatusCacheLoad),
  listMcpExtensions: () => ipcRenderer.invoke(IpcChannel.McpExtensionsList),
  pickMcpExtension: () => ipcRenderer.invoke(IpcChannel.McpExtensionPick),
  installMcpExtension: (token: string) => ipcRenderer.invoke(IpcChannel.McpExtensionInstall, token),
  importDesktopMcpExtension: (dirName: string) => ipcRenderer.invoke(IpcChannel.McpExtensionImportDesktop, dirName),
  setMcpExtensionEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke(IpcChannel.McpExtensionSetEnabled, { id, enabled }),
  setMcpExtensionOnlyIn: (id: string, onlyIn: McpScope) => ipcRenderer.invoke(IpcChannel.McpExtensionSetOnlyIn, { id, onlyIn }),
  saveMcpExtensionConfig: (params: McpExtensionConfigParams) => ipcRenderer.invoke(IpcChannel.McpExtensionSaveConfig, params),
  removeMcpExtension: (id: string) => ipcRenderer.invoke(IpcChannel.McpExtensionRemove, id),
  pickMcpFile: () => ipcRenderer.invoke(IpcChannel.McpPickFile),
  loadMcpAgyCleanup: () => ipcRenderer.invoke(IpcChannel.McpAgyCleanupLoad),
  answerMcpAgyCleanup: (remove: boolean, expected: string | null) => ipcRenderer.invoke(IpcChannel.McpAgyCleanupAnswer, { remove, expected }),
  loadPanelLayout: (params: LoadPanelLayoutParams) => ipcRenderer.invoke(IpcChannel.PanelsLoad, params),
  savePanelLayout: (state: PanelLayoutState) => ipcRenderer.invoke(IpcChannel.PanelsSave, state),
  // Varias ventanas del workbench. `loadWorkspace`/`saveWorkspace` NO cambian de firma: main resuelve
  // por el `event.sender` a que ventana pertenece cada llamada y le sirve SU workspace.
  closeWindow: () => ipcRenderer.invoke(IpcChannel.WindowClose),
  openWindow: () => ipcRenderer.invoke(IpcChannel.WindowsOpen),
  listWindows: () => ipcRenderer.invoke(IpcChannel.WindowsList),
  moveTabToWindow: (params: MoveTabToWindowParams) => ipcRenderer.invoke(IpcChannel.WindowsMoveTab, params),
  openWindowWithTab: (tab: PersistedTab) => ipcRenderer.invoke(IpcChannel.WindowsOpenWithTab, tab),
  takePendingTabs: () => ipcRenderer.invoke(IpcChannel.WindowsTakePendingTabs),
  dropTabOutside: (tab: PersistedTab) => ipcRenderer.invoke(IpcChannel.WindowsDropTab, tab),
  onSettingsChanged: (listener: (settings: AppSettings) => void) => {
    const handler = (_: unknown, settings: AppSettings) => listener(settings);
    ipcRenderer.on(SETTINGS_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(SETTINGS_CHANGED_CHANNEL, handler);
  },
  onModelCatalogChanged: (listener: (change: ModelCatalogChange) => void) => {
    const handler = (_: unknown, change: ModelCatalogChange) => listener(change);
    ipcRenderer.on(MODEL_CATALOG_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(MODEL_CATALOG_CHANGED_CHANNEL, handler);
  },
  onAccountLoginChanged: (listener: (change: AccountLoginChange) => void) => {
    const handler = (_: unknown, change: AccountLoginChange) => listener(change);
    ipcRenderer.on(ACCOUNT_LOGIN_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(ACCOUNT_LOGIN_CHANGED_CHANNEL, handler);
  },
  onCommandCatalogChanged: (listener: (change: CommandCatalogChange) => void) => {
    const handler = (_: unknown, change: CommandCatalogChange) => listener(change);
    ipcRenderer.on(COMMAND_CATALOG_CHANGED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(COMMAND_CATALOG_CHANGED_CHANNEL, handler);
  },
  onTabReceived: (listener: (tab: PersistedTab) => void) => {
    const handler = (_: unknown, tab: PersistedTab) => listener(tab);
    ipcRenderer.on(WINDOW_TAB_RECEIVED_CHANNEL, handler);
    return () => ipcRenderer.removeListener(WINDOW_TAB_RECEIVED_CHANNEL, handler);
  },
  onClosePrompt: (listener: () => void) => {
    const handler = () => listener();
    ipcRenderer.on(CLOSE_PROMPT_CHANNEL, handler);
    return () => ipcRenderer.removeListener(CLOSE_PROMPT_CHANNEL, handler);
  },
  answerClose: (answer: CloseAnswer) => ipcRenderer.invoke(IpcChannel.CloseAnswer, answer),
  getHostPairRequests: () => ipcRenderer.invoke(IpcChannel.HostPairPending),
  onHostPairRequests: (listener: (pending: readonly HostPairRequestView[]) => void) => {
    const handler = (_: unknown, pending: readonly HostPairRequestView[]) => listener(pending);
    ipcRenderer.on(HOST_PAIR_REQUESTS_CHANNEL, handler);
    return () => ipcRenderer.removeListener(HOST_PAIR_REQUESTS_CHANNEL, handler);
  },
  answerHostPair: (answer: HostPairAnswer) => ipcRenderer.invoke(IpcChannel.HostPairAnswer, answer),
  listHostClients: () => ipcRenderer.invoke(IpcChannel.HostClientsList),
  revokeHostClient: (clientId: string) => ipcRenderer.invoke(IpcChannel.HostClientsRevoke, clientId),
  getUpdateState: () => ipcRenderer.invoke(IpcChannel.UpdateGetState),
  onUpdateState: (listener: (state: UpdateState) => void) => {
    const handler = (_: unknown, state: UpdateState) => listener(state);
    ipcRenderer.on(UPDATE_STATE_CHANNEL, handler);
    return () => ipcRenderer.removeListener(UPDATE_STATE_CHANNEL, handler);
  },
  onUpdatePrompt: (listener: (version: string) => void) => {
    const handler = (_: unknown, version: string) => listener(version);
    ipcRenderer.on(UPDATE_PROMPT_CHANNEL, handler);
    return () => ipcRenderer.removeListener(UPDATE_PROMPT_CHANNEL, handler);
  },
  installUpdate: () => ipcRenderer.invoke(IpcChannel.UpdateInstall),
  checkForUpdates: () => ipcRenderer.invoke(IpcChannel.UpdateCheck),
  libraryView: () => ipcRenderer.invoke(IpcChannel.LibraryView),
  libraryPreview: (target) => ipcRenderer.invoke(IpcChannel.LibraryPreview, target),
  libraryApply: (params) => ipcRenderer.invoke(IpcChannel.LibraryApply, params),
  capabilitiesOverview: (accountDir) => ipcRenderer.invoke(IpcChannel.CapabilitiesOverview, accountDir),
  capabilitiesPluginCatalog: (accountDir) => ipcRenderer.invoke(IpcChannel.CapabilitiesPluginCatalog, accountDir),
  capabilitiesProviderPlugins: (params) => ipcRenderer.invoke(IpcChannel.CapabilitiesProviderPlugins, params),
  capabilitiesProviderPluginsCached: (params) => ipcRenderer.invoke(IpcChannel.CapabilitiesProviderPluginsCached, params),
  capabilitiesProviderHooks: (params) => ipcRenderer.invoke(IpcChannel.CapabilitiesProviderHooks, params),
  capabilitiesProviderSkills: (params) => ipcRenderer.invoke(IpcChannel.CapabilitiesProviderSkills, params),
  capabilitiesPluginAction: (params) => ipcRenderer.invoke(IpcChannel.CapabilitiesPluginAction, params),
  capabilitiesSkillFile: (params) => ipcRenderer.invoke(IpcChannel.CapabilitiesSkillFile, params),
  capabilitiesUninstallSkill: (params) => ipcRenderer.invoke(IpcChannel.CapabilitiesUninstallSkill, params),
  browserList: () => ipcRenderer.invoke(IpcChannel.BrowserList),
  browserOpen: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserOpen, sessionId),
  browserNavigate: (params) => ipcRenderer.invoke(IpcChannel.BrowserNavigate, params),
  browserBack: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserBack, sessionId),
  browserForward: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserForward, sessionId),
  browserReload: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserReload, sessionId),
  browserZoom: (params) => ipcRenderer.invoke(IpcChannel.BrowserZoom, params),
  browserOpenExternal: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserOpenExternal, sessionId),
  browserDevTools: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserDevTools, sessionId),
  browserPopOut: (params) => ipcRenderer.invoke(IpcChannel.BrowserPopOut, params),
  browserPopIn: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserPopIn, sessionId),
  browserClose: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserClose, sessionId),
  browserSetBounds: (params) => ipcRenderer.invoke(IpcChannel.BrowserSetBounds, params),
  browserTakeControl: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserTakeControl, sessionId),
  browserReturnControl: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserReturnControl, sessionId),
  browserFreezeFrame: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserFreezeFrame, sessionId),
  browserPenCapture: (sessionId) => ipcRenderer.invoke(IpcChannel.BrowserPenCapture, sessionId),
  browserPenCompose: (params) => ipcRenderer.invoke(IpcChannel.BrowserPenCompose, params),
  onBrowserState: (listener) => {
    const handler = (_: unknown, states: readonly BrowserEntryState[]) => listener(states);
    ipcRenderer.on(BROWSER_STATE_CHANNEL, handler);
    return () => ipcRenderer.removeListener(BROWSER_STATE_CHANNEL, handler);
  },
  getUiZoomFactor: () => webFrame.getZoomFactor(),
  pathForFile: (file) => webUtils.getPathForFile(file),
  listTasks: () => ipcRenderer.invoke(IpcChannel.TasksList),
  createTask: (draft) => ipcRenderer.invoke(IpcChannel.TasksCreate, draft),
  verifyTask: (params) => ipcRenderer.invoke(IpcChannel.TasksVerify, params),
  removeTask: (taskId) => ipcRenderer.invoke(IpcChannel.TasksRemove, taskId),
  pickTaskFolders: () => ipcRenderer.invoke(IpcChannel.TasksPickFolders),
  pickTaskDocuments: () => ipcRenderer.invoke(IpcChannel.TasksPickDocuments),
  saveTaskDeliverableCopy: (params) => ipcRenderer.invoke(IpcChannel.TasksSaveCopy, params),
  editTask: (params) => ipcRenderer.invoke(IpcChannel.TasksEdit, params),
  setTaskEnabled: (params) => ipcRenderer.invoke(IpcChannel.TasksSetEnabled, params),
  runTaskNow: (taskId) => ipcRenderer.invoke(IpcChannel.TasksRunNow, taskId),
  takeDueTaskRuns: () => ipcRenderer.invoke(IpcChannel.TasksTakeDue),
  reportTaskRunFailed: (params) => ipcRenderer.invoke(IpcChannel.TasksRunFailed, params),
  listDesktopScheduledTasks: () => ipcRenderer.invoke(IpcChannel.TasksDesktopList),
  onTasksDue: (listener: () => void) => {
    const handler = (): void => listener();
    ipcRenderer.on(TASKS_DUE_CHANNEL, handler);
    return () => ipcRenderer.removeListener(TASKS_DUE_CHANNEL, handler);
  },
};

contextBridge.exposeInMainWorld('mage', api);

// API del stream de debug. Presente en ambas ventanas; en producción el main no
// crea la ventana de debug ni empuja entradas, pero exponer la API es inocuo (no filtra Node).
const debugApi: MageDebugApi = {
  reportRendererLog: (input: RendererLogInput) => ipcRenderer.send(DebugChannel.RendererLog, input),
  onLog: (listener: (entry: LogEntry) => void) => {
    const handler = (_: unknown, entry: LogEntry) => listener(entry);
    ipcRenderer.on(DebugChannel.Log, handler);
    return () => ipcRenderer.removeListener(DebugChannel.Log, handler);
  },
};

contextBridge.exposeInMainWorld('mageDebug', debugApi);
