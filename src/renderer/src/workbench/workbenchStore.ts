import { create } from 'zustand';
import { defaultEffortForProvider, defaultModelForProvider, defaultPermissionForProvider, providerFallbackModel, providerModels, type ApiKeyUpdate } from './models';
import type { PersistedTab } from '@shared/state';
import { disposeTranscriptStore, transcriptStoreForTab } from './transcriptStore';
import type { ContextUsage, MageEvent, McpServerStatus, PermissionDecision, PermissionRequest, SlashCommandInfo, SubagentInfo, TurnUsage } from '@shared/events';
import { buildUpdatedInput, parseAskUserQuestion } from '@shared/askUserQuestion';
import { nextTurnStart } from '@shared/turnClock';
import type { AdoptableSession, AgentDetection, CloseAnswer, DivergeResult, DocumentRef, LocalServer, NotificationTarget, PermissionMode, PermissionModesByProviderView, RewindAction, RewindPlan, RewindPointRef, SessionEventPayload } from '@shared/ipc';
import type { TranscriptBatch } from '@shared/transcripts';
import { divergeTitle, rewindPointOf } from './rewindActions';
import { discardedBranchOf } from './discardedBranch';
import { TRANSCRIPT_BLOCK_ID_PREFIX, transcriptToBlocks } from './transcriptToBlocks';
import { stoppedTurnExpired, stoppedTurnVerdict } from './stoppedTurn';
import { EarlyEventBuffer } from './earlySessionEvents';
import { defaultModeOf, hasPermissionModes, permissionCycleForProvider } from './stepSliderModel';
import { IDLE_UPDATE_STATE, type UpdateState } from '@shared/update';
import { isPermissionMode, MAIN_WINDOW_ID, PERMISSION_MODES } from '@shared/ipc';
import { RELEASE_NOTES_TAB_ID, releaseNotesDecision } from './releaseNotes';
import { ACCOUNTS_USAGE_TAB_ID, remainingViewTab, VIEW_TAB_IDS } from './viewTabs';
import { withoutViewState, withViewState, type ViewStateId, type ViewStateMap, type ViewStates } from './viewState';
import type { AgyUsageSnapshot, UsageInfo } from '@shared/usage';
import type { StatusInfo } from '@shared/status';
import { aliasFromConfigDir, applyAccountOverrides } from './accountView';
import { offersResumeOnReset, withResumeOnReset } from './resumeOnResetTab';
import { nextIndexForArrow } from './a11y/keyboardNav';
import { canChangeCwd } from './cwdChange';
import { applySkillChange, type SkillChanges } from './skillCatalogChanges';
import {
  answerQuestionBlock,
  appendSubagentBlock,
  appendThinkingDelta,
  applySubagentResult,
  applySubagentUpdate,
  closeThinking,
  appendDelta,
  appendErrorBlock,
  appendQuestionBlock,
  appendSystemBlock,
  appendCommandOutputBlock,
  appendToolUse,
  appendUserBlock,
  applyToolResult,
  cancelQuestionBlock,
  closeStreaming,
  hasQuestionBlock,
  appendPermissionBlock,
  hasPermissionBlock,
  mapPermissionToView,
  resolvePermissionBlock,
  restartingText,
  type NewUserBlock,
} from './engineBlocks';
import { removeAlwaysAllow } from './permissionRules';
import { createSettingsActions } from './settingsActions';
import { createHistoryActions, settingsWithRenamedConversation, settingsWithoutConversation, withIdPresence } from './historyActions';
import { EMPTY_SIDEBAR_FILTER, type AccountConversation, type SidebarFilter } from './sidebarModel';
import { clearUnseenTurn, markTurnEnded, type UnseenTurns } from './unseenTurn';
import { createAccountsActions } from './accountsActions';
import { createPrActions, resetPrActionsState, type PrActions, type PrState } from './prActions';
import { createPrPanelActions, resetPrPanelState, type PrPanelActions, type PrPanelStoreState } from './prPanelActions';
import { isPrCreateCommand, prNumberFromCreatedTag, prNumberFromUrl } from './prBinding';
import { worktreeOfCwd } from '@shared/worktree';
import type { DocAnchor } from './planReferences';

// Destino pedido por una referencia del chat. `at` distingue dos pulsaciones seguidas en la misma.
export interface DocumentTarget {
  readonly tabId: string;
  readonly docId: string;
  readonly key: string;
  // Línea (1-based) a la que ir en un fichero de texto; null = sin línea.
  readonly line: number | null;
  readonly at: number;
}
import { mergeIntoDraft, type QueuedMessage } from './messageQueue';
import { draftPartsOf } from './quotedMessage';
import { documentRefsOf, draftDocumentsOf, sentDocumentsOf, type SentDocuments } from './documentDraft';
import type { ConversationSnapshot, SendMode, SendReceipt } from '@shared/coordination';
import {
  adoptedTab,
  adoptionTarget,
  adoptsWithoutTab,
  backgroundStateOf,
  chatStatusOf,
  delegatedBackgroundEntry,
  delegatedSessionToOpen,
  pinnedAccountMissing,
  snapshotEvents,
} from './adoptSession';
import { deliveryNotices } from './sendNow';
import { readOnlyLockMessage, type ConversationLockStatus } from '@shared/conversationLock';
import { lockRefOf } from './conversationLockSync';
import { conversationIdOfTab } from './conversationId';
import { popClosedTab, pushClosedTab, summaryOfClosedTab, type ClosedTabEntry } from './closedTabsStack';
import type { Account, AccountSwitchPrompt, Block, ChatStatus, ContextInfo, ImageAttachment, PermissionView, PromptDraft, RateLimitNotice, SessionExtensions, Tab } from './types';
import type { ConversationSummary, MigrateConversationParams, MigrationEstimate } from '@shared/conversations';
import { planOpenConversation, tabFromConversation } from './conversationList';
import { hasConversationBlocks, modelForReassignedTab, planAccountSwitch } from './accountSwitch';
import { accumulateProviderUsage, countsAsLastTurn, type ProviderUsageTotals } from '@shared/providerUsage';
import {
  AUTO_CONTINUE_POLL_MS,
  AUTO_CONTINUE_TEXT,
  effectiveResetMs,
  mergeRateLimitNotice,
  rateLimitLine,
  rateLimitLineText,
  shouldAutoContinue,
} from './rateLimit';
import { restoreTabs, toPersistedWorkspace } from './workspaceView';
import { orderTabsForDisplay, tabsToCloseAll, tabsToCloseInactive } from './tabActions';
import {
  backgroundMetaPatch,
  backgroundMoveBlockedReason,
  backgroundOfConversation,
  nextBackgroundState,
  tabCloseDecision,
  tabMoveBlockedReason,
  endsBackgroundEntry,
  type BackgroundSession,
} from './backgroundWork';
import type { DropZone, SplitPath, TabDropSide } from './splitLayout';
import {
  activateTab,
  activeTabReplacingLeaf,
  addTabToLeaf,
  applyDrop,
  dropTabBeside,
  findLeafPath,
  firstLeafPath,
  leafAt,
  neighborOf,
  reconcileSplitLayoutAfterClose,
  replaceTabInPlace,
  resizeAt,
  singleLeaf,
  visibleTabIds,
} from './splitLayout';
import type { SplitLayout } from '@shared/state';
import { inAppNoticeForEvent, notificationForEvent, toNotifyParams } from './notify';
import { notify, reportActionError } from './notificationStore';
import { base64ByteLength } from '@shared/attachments';
import { bypassActivatedTabs, bypassPermissionsAdvice } from './bypassActivation';
import { resolveNotificationTarget } from './notificationTarget';
import { noticeTextFor } from './cliNotices';
import { SUBAGENT_TOOL_NAMES } from './toolSummary';
import { classifySystemWrapper } from '@shared/systemWrappers';
import type {
  AppSettings,
  ChatProject,
  CloseBehavior,
  RunningTabCloseBehavior,
  DefaultPermissionMode,
  ImportedTheme,
  NewConversationFolder,
  NotificationRule,
  ScratchRetention,
  ThemePreference,
  AccountAvatarsPlacement,
  SeparatorContrast,
} from '@shared/settings';
import { DEFAULT_APP_SETTINGS, type AccountLayoutItem, type KeepAliveSettings, type ProviderFilter, type RuntimeShell } from '@shared/settings';
import type { UiLanguagePreference } from '@shared/i18n/language';
import type { ToolAccessRule } from '@shared/toolAccess';
import type { AgyCommandVerdict } from '@shared/agyRules';
import { AGY_PROVIDER_ID, CLAUDE_PROVIDER_ID, CODEX_PROVIDER_ID, isAcceptableModelId, ownsConversation, runsOnMageRuntime, writesClaudeTranscript, type CustomProvider, type ProviderModel } from '@shared/providers';
import { isExternalActionAskStale } from '@shared/externalActionAsk';
import { decideStaleLaunchRelease, idleFactsOf, mainAllowsRelease } from './idleSessions';
import { applyThemeFromSettings, findActiveImportedTheme, resolveTheme, systemPrefersDark } from './theme';
import { toWidgetSnapshot } from './widgetView';
import { deriveTitleFromPrompt, displayTitle, isSlashCommandText, renamedTitleFrom, typedRenameTitle } from './conversationTitle';
import { isPlaceholderTitle } from '@shared/conversationTitle';
import { resolveDefaultModel } from './modelDefaults';
import { reopenedProviderModel, resolveReopenedTabPrefs, seedSavedProviderUsage, toConversationPrefs } from './conversationPrefs';
import type { ConversationPrefs } from '@shared/conversationIndex';
import type { MageApi } from '@shared/ipc';
import type { AccountLoginChange, AccountProviderId, RefreshLoginOutcome } from '@shared/accounts';
import type { ElicitationAnswer, ElicitationRequest } from '@shared/elicitation';
import type { GitAction, GitActionKind, GitCommit, GitParams, GitRefs, GitSnapshot } from '@shared/git';
import { gitActionRefusal } from './gitActionsModel';
import { recentProjects, RECENT_PROJECTS_LIMIT } from './recentProjects';
import { usableConversationFolder } from './folderExistence';
import { isInside } from './chatInfoView';
import { projectForRow } from './chatProjects';
import { isWindowsPlatform } from './keybindings/platform';
import { describeError } from './describeError';
import { shouldCloseWindowAfterMove } from './windowAfterMove';
import { localized, renderLocalized } from '@shared/i18n/localizedText';
import { t } from '../i18n/uiLanguage';
import { applyLaunchEvent, launchCardIpc, launchParamsOf, patchLaunchCard } from './launchCards';
import type { LaunchCards, LaunchRequest } from './launchCards';
import { mergeBackgroundTasks, type BackgroundTaskRow } from './backgroundTasks';
import { formatClockTime } from '../i18n/format';

// El uso y el contexto reales llegan por UsageService; mientras tanto, este valor de reserva.
const CONTEXT_PLACEHOLDER: ContextInfo = { usedTokens: '—', maxTokens: '200k', usedPct: 0, tokensOut: '—' };

export type ToolDialog = 'scheduledTasks' | 'artifacts';

// Con qué se abre Ajustes › Cuentas: el alta de una cuenta nueva, o una cuenta ya elegida. Solo en memoria.
export type SettingsIntent = { readonly kind: 'addAccount' } | { readonly kind: 'account'; readonly accountId: string };

// Opciones de un envío: el modo (cola o directo) y la ruta de cada adjunto, alineada por índice con `attachments`.
// Las rutas solo llegan a la burbuja propia, para copiarla: nunca viajan a main.
export interface SendOptions {
  readonly mode?: SendMode;
  readonly attachmentPaths?: readonly (string | null)[];
  // Documentos por ruta (PDF y Office de las menciones): main los lee del disco al enviar y los une al mensaje.
  readonly documents?: readonly DocumentRef[];
}

// Estado del workbench. El estado del motor va indexado por id de pestaña (un chat = una pestaña).
// Exportado junto con `reduceEvent` para poder probar el reductor con un estado de mentira.
export interface WorkbenchState extends PrState, PrActions, PrPanelStoreState, PrPanelActions {
  accounts: readonly Account[];
  tabs: readonly Tab[];
  activeAccountId: string;
  activeTabId: string;
  // Árbol de división del centro. `activeTabId` está SIEMPRE visible en alguna hoja.
  splitLayout: SplitLayout;
  readonly context: ContextInfo;
  newTabOpen: boolean;
  settingsOpen: boolean;
  // La herramienta abierta en su ventana emergente (Tareas programadas o Artifacts); null = ninguna. Una a la vez.
  toolDialog: ToolDialog | null;
  // Lo elegido en cada vista del centro y en cada herramienta, solo en memoria de la sesión; cerrar la pestaña de una
  // vista lo olvida, cerrar la ventana de una herramienta no.
  viewStates: ViewStateMap;
  // El espacio de trabajo terminó de restaurarse (bien o mal): a partir de aquí se pueden abrir conversaciones de tareas programadas.
  workspaceReady: boolean;
  // Sección con la que se abre Ajustes; null = la de siempre. La valida SettingsView contra su lista.
  settingsSection: string | null;
  // Lo que Ajustes abre dentro de su sección (el alta de una cuenta, o una cuenta elegida). Se limpia al cerrar.
  settingsIntent: SettingsIntent | null;
  // Versión que enseña la pestaña de novedades; null = la instalada.
  releaseNotesVersion: string | null;
  // Versión de Mage instalada ('' hasta que el arranque la pregunta a main).
  appVersion: string;
  // Las IAs del equipo que midió main (null hasta que contesta) y si hay una recomprobación en curso. Solo la ventana
  // principal las pide: la bienvenida no sale en una secundaria.
  isMainWindow: boolean;
  agentDetection: AgentDetection | null;
  agentsChecking: boolean;
  // Se carga en init(); valores por defecto hasta entonces.
  readonly settings: AppSettings;
  // Modos de permiso que expone cada CLI; null hasta leerlos (o si no contestan).
  readonly permissionModes: PermissionModesByProviderView | null;
  // Modos que ofrece agy en esta máquina (los dice el `session_init` de una pestaña de agy); null hasta que arranque una.
  readonly agyPermissionModes: readonly string[] | null;
  // Cada incremento pide foco para el input del prompt. Un contador y no un booleano: no hay que «consumir» el flag.
  promptFocusToken: number;
  // Punto de un documento al que el usuario pidió ir desde una referencia del chat: el panel Ficheros lo consume y lo limpia.
  readonly documentTarget: DocumentTarget | null;

  // --- Uso y estado ---
  // Uso real por cuenta (clave: configDir). null mientras no se ha cargado.
  readonly usageByAccount: Readonly<Record<string, UsageInfo | null>>;
  // Último error de consulta de uso por cuenta (p. ej. «sin login»), para mostrarlo en el dashboard.
  readonly usageErrorByAccount: Readonly<Record<string, string | null>>;
  // `/usage` de cada cuenta de agy por suscripción (su CLI da cuotas por grupo de modelos, no ventanas de Mage), por id de cuenta.
  readonly agyUsageByAccount: Readonly<Record<string, AgyUsageSnapshot>>;
  // Uso acumulado de las conversaciones de Codex y agy desde que Mage las abrió (sus CLI no dejan transcripción de Claude).
  readonly providerUsageByChat: Readonly<Record<string, ProviderUsageTotals>>;
  // Uso del ÚLTIMO turno de cada pestaña (lo que reportó su `result`), para la fila del panel Contexto.
  readonly lastTurnUsageByChat: Readonly<Record<string, TurnUsage>>;
  // Estado del servicio de Claude (global). null mientras no se ha cargado.
  readonly status: StatusInfo | null;

  // --- Estado del motor (indexado por id de pestaña) ---
  readonly blocksByChat: Readonly<Record<string, readonly Block[]>>;
  readonly sessionIdByChat: Readonly<Record<string, string>>;
  readonly streamingIdByChat: Readonly<Record<string, string | null>>;
  readonly statusByChat: Readonly<Record<string, ChatStatus>>;
  // Peticiones de permiso PENDIENTES, en orden de llegada: una cola, no un hueco (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
  // Cada tarjeta contesta la SUYA por requestId; el panel y los atajos, la primera (`headPermission`).
  readonly pendingByChat: Readonly<Record<string, readonly PendingPermission[]>>;
  // Si esta instancia tiene la conversación de la pestaña o la ve en solo lectura. Lo mantiene `startConversationLockSync`;
  // sin entrada, la pestaña aún no tiene conversación.
  readonly lockByChat: Readonly<Record<string, ConversationLockStatus>>;
  // La otra instancia soltó la conversación y esta pasó a ser la dueña: la pestaña lo dice un momento.
  readonly lockReclaimedByChat: Readonly<Record<string, true>>;
  // Pestañas de Codex o agy restauradas con un id que no es de ninguna conversación de su cuenta (un espacio de trabajo
  // antiguo guardó el UUID de la sesión de Mage): proveedor, para el aviso del chat.
  readonly missingConversationByChat: Readonly<Record<string, string>>;
  // Inicio del turno y última señal del motor, por pestaña (ms epoch). El indicador de «pensando» muestra el tiempo
  // transcurrido y detecta inactividad (posible cuelgue).
  readonly turnStartByChat: Readonly<Record<string, number>>;
  readonly lastActivityByChat: Readonly<Record<string, number>>;
  // Pestañas donde se pidió parar antes de que existiera la sesión del CLI: la parada se manda en cuanto sale el mensaje.
  // No se pinta: la pestaña ya está parada a ojos del usuario (`stoppedTurnByChat`).
  readonly stoppingByChat: Readonly<Record<string, true>>;
  // Pestañas cuyo turno el usuario paró y el agente aún no ha cerrado: la pestaña está en reposo desde el momento de
  // parar, y lo que siga llegando de ese turno no la reabre (`stoppedTurnVerdict`). El valor es el instante (ms) de la
  // parada. Lo cierra su `result`, o el aviso de un turno nuevo, o `STOPPED_TURN_TTL_MS` si el agente no cierra.
  readonly stoppedTurnByChat: Readonly<Record<string, number>>;
  // «Tu turno»: pestañas que acabaron un turno fuera de la vista y no se han mirado desde entonces. No se persiste.
  readonly unseenTurnByChat: UnseenTurns;
  // Comandos «/» REALES que la sesión declaró en su arranque, por pestaña: los nombres del `session_init`, enriquecidos
  // con las descripciones de la respuesta al `initialize`. Vacío hasta entonces; el autocompletado cae a la lista curada.
  readonly slashCommandsByChat: Readonly<Record<string, readonly SlashCommandInfo[]>>;
  // Modelos que el CLI publicó para cada config dir: la sesión viva y, antes, la caché del sondeo de arranque.
  // Vacío -> el selector usa la lista de reserva.
  readonly modelCatalogByAccount: Readonly<Record<string, readonly ProviderModel[]>>;
  // Skills añadidas o quitadas desde Mage por config dir, desde que arrancó esta ventana (`skillCatalogChanges.ts`). Cada
  // cambio relee la caché del «/» y la lista de Ajustes › Skills, y marca las de las sesiones vivas que el CLI aún no ve.
  readonly skillChangesByAccount: Readonly<Record<string, SkillChanges>>;
  // Subagentes que el CLI declara en la respuesta al `initialize`, por pestaña.
  readonly subagentsByChat: Readonly<Record<string, readonly SubagentInfo[]>>;
  // Ocupación REAL de la ventana de contexto que reporta el CLI al cerrar cada turno, por pestaña. Ausente hasta el
  // primer `result`; el Inspector la prefiere al cálculo derivado de la transcripción (que no ve el system prompt,
  // las tools, las skills ni la memoria).
  readonly contextUsageByChat: Readonly<Record<string, ContextUsage>>;
  // Tareas vivas en segundo plano que no son subagentes, por pestaña: las pinta su dock encima del input.
  readonly backgroundTasksByChat: Readonly<Record<string, readonly BackgroundTaskRow[]>>;
  // Servidores MCP que la sesión REALMENTE cargó (`mcp_servers` del `session_init`), por pestaña.
  readonly mcpServersByChat: Readonly<Record<string, readonly McpServerStatus[]>>;
  // Herramientas que la sesión cargó de verdad (`tools` del `session_init`), por pestaña.
  readonly toolsByChat: Readonly<Record<string, readonly string[]>>;
  // Skills y plugins que la sesión cargó DE VERDAD, para el Inspector.
  readonly extensionsByChat: Readonly<Record<string, SessionExtensions>>;
  // Subagente (su `tool_use_id`) por el que filtra el panel de Actividad en cada pestaña. Sin entrada, enseña todos los pasos.
  readonly activitySubagentByChat: Readonly<Record<string, string>>;
  // Rama descartada del último rebobinado, por pestaña: Actividad la pinta atenuada. Sin persistir.
  readonly discardedBranchByChat: Readonly<Record<string, readonly Block[]>>;
  // Abre el panel de Actividad, filtrado a un subagente o sin filtro (null).
  openActivity: (tabId: string, subagentToolUseId: string | null) => void;
  // Git de la carpeta de cada conversación, por CARPETA: dos pestañas del mismo repo ven lo mismo. Se refresca por
  // eventos (activar, acabar un turno, volver el foco, cambiar de rama).
  readonly gitByCwd: Readonly<Record<string, GitView>>;
  refreshGit: (tabId: string) => Promise<void>;
  // Ramas y remotos / últimos commits de la carpeta de la pestaña, bajo demanda. Sin estado de git leído, no hacen nada.
  loadGitRefs: (tabId: string) => Promise<void>;
  loadGitLog: (tabId: string) => Promise<void>;
  // Fetch, pull, publicar, nueva rama, cambiar de rama o seguir una remota. Revalida con el modelo (no se fía de la
  // interfaz): si no procede lanza el motivo SIN llamar a main; si main falla, guarda el error en la vista y lo lanza.
  runGitAction: (tabId: string, action: GitAction) => Promise<void>;
  // El fallo de la última acción se queda en la vista hasta que empiece la siguiente acción de esa carpeta o el
  // usuario lo cierre; un refresco del estado no lo borra.
  dismissGitError: (tabId: string) => void;
  // Deja en el input el prompt de commit, SIN enviarlo.
  insertCommitPrompt: (tabId: string) => void;
  // Worktrees: la casilla de antes del primer mensaje y «Traer {base}» (merge, nunca rebase).
  setWorktreeOff: (tabId: string, off: boolean) => void;
  mergeBaseIntoWorktree: (tabId: string, base: string) => Promise<'merged' | 'conflict'>;
  // Lo que el usuario lleva escrito y aún no ha enviado, POR PESTAÑA. No se persiste entre arranques: los adjuntos son
  // imágenes en base64 y engordarían el estado del espacio de trabajo.
  readonly draftByChat: Readonly<Record<string, PromptDraft>>;
  // Mensajes enviados con un turno en marcha, por pestaña: esperan aquí, no en el stdin del CLI, y salen de uno en uno
  // al acabar cada turno. No se persisten, como el borrador.
  readonly queuedByChat: Readonly<Record<string, readonly QueuedMessage[]>>;
  // Directos de ESTE cliente esperando su destino: pestaña -> commandId -> id de su burbuja.
  readonly steeringByChat: Readonly<Record<string, Readonly<Record<string, string>>>>;
  // El turno en marcha no admite directos (review/compact) hasta su `result`: su tipo, por pestaña.
  readonly notSteerableByChat: Readonly<Record<string, string>>;
  // Modelo REAL con el que arrancó la sesión (`session_init.model`, p. ej. `claude-sonnet-5`), por pestaña. Los ids de
  // Claude son alias de la última versión de su familia: esto es lo único que dice la versión de verdad.
  readonly resolvedModelByChat: Readonly<Record<string, string>>;
  // RAÍZ de los borradores de la app, resuelta una vez y cacheada: reconoce que el cwd de una conversación «sin fricción» es
  // el scratchpad. La raíz y no `getScratchDir`, que acuña una carpeta NUEVA en cada llamada y devolvería un hermano.
  readonly scratchDir: string | null;
  readonly scratchRoots: readonly string[];

  // Límite de uso alcanzado en esta conversación, por pestaña. Ausente = no hay límite pendiente. Se guarda APARTE de la línea
  // de sistema que ya va al hilo: mientras está puesto, el chat ofrece continuar en otra cuenta.
  readonly rateLimitByChat: Readonly<Record<string, RateLimitNotice>>;

  // Carpetas esperando a que el usuario diga si confía en ellas (una por diálogo, en orden). Se pinta la primera; el resto
  // espera. Ver `ensureFolderTrusted`.
  readonly trustRequests: readonly string[];

  // --- Historial de conversaciones en disco ---
  readonly conversationHistory: readonly ConversationSummary[];
  // Historial de TODAS las cuentas con historial, fusionado: cada conversación una vez, con su cuenta.
  readonly allConversationHistory: readonly AccountConversation[];
  readonly elicitationsByChat: Readonly<Record<string, readonly { readonly request: ElicitationRequest; readonly state: 'pending' | 'accept' | 'decline' | 'cancel' }[]>>;
  answerElicitation: (tabId: string, answer: Omit<ElicitationAnswer, 'sessionId'>) => Promise<void>;
  saveChatProject: (project: ChatProject) => Promise<void>;
  deleteChatProject: (projectId: string) => void;
  assignChatProject: (sessionId: string | undefined, tabId: string | undefined, projectId: string | null) => void;

  // Sesiones que siguen VIVAS sin pestaña (cerrar no corta el trabajo), por sessionId. NO se persiste: al cerrar Mage
  // mueren todos los CLI y un mapa restaurado solo prometería procesos que ya no existen.
  readonly backgroundSessions: Readonly<Record<string, BackgroundSession>>;
  // Tarjetas «Lanzar» de las delegadas que esperan a que el usuario confirme modelo y esfuerzo, por el id que recibió la
  // creadora. NO se persiste: tras reiniciar Mage la pendiente está interrumpida en main.
  readonly launchCards: LaunchCards;

  // main pidió a esta ventana el diálogo «¿Cerrar Mage?» y espera la respuesta.
  closePromptOpen: boolean;
  // Estado de la actualización que difunde main (el indicador de la barra de estado lo pinta).
  updateState: UpdateState;
  // Versión cuyo diálogo de «lista para instalar» está abierto en esta ventana; null = cerrado.
  updatePromptVersion: string | null;

  // --- Acciones de UI ---
  setActiveAccount: (accountId: string) => void;
  // Clic en otra cuenta de la cabecera: decide con `planAccountSwitch` si solo cambia, si abre un chat nuevo en la
  // destino (turno en marcha) o si pregunta si migrar la conversación.
  requestAccountSwitch: (destAccountId: string) => void;
  // Pregunta pendiente de «¿migrar la conversación?»; null sin diálogo.
  readonly accountSwitchPrompt: AccountSwitchPrompt | null;
  closeAccountSwitchPrompt: () => void;
  setActiveTab: (tabId: string) => void;
  // Resuelve cuando el CLI de esa pestaña YA ha parado: quien borre o mueva la conversación después tiene que
  // esperarla o correría contra un fichero aún abierto.
  // `moved`: la pestaña se va a otra ventana, así que su worktree NO se archiva.
  closeTab: (tabId: string, options?: { readonly moved?: boolean; readonly stop?: boolean }) => Promise<void>;
  // Cierra la pestaña ACTIVA: resuelve el id activo y delega en closeTab.
  closeActiveTab: () => void;
  // Pestañas cerradas de esta ventana (la cima es la última), para reabrirlas. No se persiste.
  closedTabs: readonly ClosedTabEntry[];
  // Reabre la última pestaña cerrada; si su conversación ya está abierta aquí, la activa en vez de duplicarla. Pila vacía: no hace nada.
  reopenClosedTab: () => void;
  // Cierre a mano de UNA pestaña (✕, clic central, menú, atajo): si trabaja, según `runningTabClose` pregunta,
  // la deja en segundo plano o la para; si no, cierra sin más.
  requestCloseTab: (tabId: string) => void;
  // Pestaña cuyo diálogo «¿Cerrar una conversación que está trabajando?» está abierto; null = cerrado.
  closeTabPrompt: { readonly tabId: string } | null;
  answerCloseTabPrompt: (answer: { readonly action: 'cancel' | 'background' | 'stop'; readonly remember: boolean }) => void;
  // Cierres en masa: respetan SIEMPRE las ancladas (ver tabActions.ts) y reutilizan closeTab una a una.
  closeAllTabs: () => void;
  closeInactiveTabs: () => void;
  // Saca una sesión del segundo plano y PARA su CLI: al reabrir la conversación se reanuda con `--resume`; también la
  // usan el borrado y el movido de conversación (nadie puede seguir escribiendo el .jsonl) y el temporizador de la semana.
  discardBackgroundSession: (sessionId: string) => Promise<void>;
  discardBackgroundConversation: (conversationId: string) => Promise<void>;
  // Abre como pestaña ACTIVA una subsesión del MCP que seguía sin pestaña, enganchada a su sesión viva. Devuelve
  // `false` si main ya no la sigue (se cerró sola): quita la entrada y recarga el historial, donde queda su
  // conversación. Lanza solo si no hay entrada con sesión (error de programación).
  openDelegatedSession: (sessionId: string) => Promise<boolean>;
  // Tarjeta «Lanzar» de una conversación independiente ya lanzada: lleva a su pestaña (o la reabre del historial).
  openLaunchedConversation: (conversationId: string) => Promise<void>;
  // Tarjeta «Lanzar»: arranca la delegada con lo elegido («» = el de la cuenta) o la descarta. Un fallo queda en la tarjeta.
  launchDelegated: (childId: string, choice: { readonly model: string; readonly effort: string }) => Promise<void>;
  cancelDelegatedLaunch: (childId: string) => Promise<void>;
  // La transcripción de la conversación de una pestaña de Codex o agy no existe en su cuenta: la pestaña deja de
  // reanudar ese id (su primer turno abre un hilo nuevo) y el chat lo dice. Ver `missingConversationPatch`.
  forgetMissingConversation: (tabId: string, conversationId: string) => void;
  // División del centro en N paneles. INVARIANTE: `activeTabId` es SIEMPRE la pestaña del panel ENFOCADO, con cualquier
  // número de divisiones: para el dock, el lateral, los atajos y el widget «la conversación activa» no cambia de significado.
  // Suelta `draggedTabId` sobre el panel de `targetTabId` en `zone` (arrastre o menú contextual «Dividir a…»). La
  // pestaña arrastrada pasa a ser la enfocada. El destino es el CAMINO del panel, no una pestaña: con grupos, soltar
  // sobre un panel significa «a esta barra», y el panel puede tener varias.
  movePaneTab: (draggedTabId: string, targetPath: SplitPath, zone: DropZone) => void;
  // Soltar una pestaña sobre otra de una barra (reordenar o reunir paneles).
  dropTabOnTab: (draggedTabId: string, targetTabId: string, side: TabDropSide) => void;
  // Pestaña nueva en ESA barra (el + de cada panel dividido).
  addTabToPane: (path: SplitPath) => Promise<void>;
  resizeSplitAt: (path: SplitPath, ratio: number, totalPx?: number) => void;
  toggleTabPinned: (tabId: string) => void;
  // `colorIndex` undefined -> vuelve al acento de la cuenta.
  setTabColor: (tabId: string, colorIndex: number | undefined) => void;
  // Cicla la pestaña activa entre TODAS las abiertas, en el orden en que las pinta TabBar (sin filtrar por cuenta).
  // No cambia la cuenta activa, igual que clicar una pestaña.
  cycleTab: (direction: 'next' | 'previous') => void;
  // Alternan la visibilidad de 'conversations'/'permissions' EN SU ZONA ACTUAL del panelLayoutStore: delegan en el
  // store de layout, así que siguen funcionando aunque el usuario mueva esos paneles a otra zona o borde.
  toggleSidebar: () => void;
  toggleInspector: () => void;
  // Pide foco para el input del prompt (nueva conversación, cambio de pestaña…).
  focusPrompt: () => void;
  // Abre el panel Ficheros en el documento de la referencia y fija el destino.
  openDocumentAnchor: (tabId: string, anchor: DocAnchor) => void;
  openFileInPanel: (tabId: string, docId: string, line?: number | null) => void;
  // Lo que se ha pedido abrir en Ficheros desde el hilo, por pestaña y sin repetir: Ficheros lo lista aunque ninguna
  // herramienta lo haya tocado (una ruta en código del modelo). Sin persistir.
  readonly openedFromChatByChat: Readonly<Record<string, readonly string[]>>;
  clearDocumentTarget: () => void;
  // Clic en una notificación del SO: lleva a su pestaña y al prompt o, si la pestaña ya no está, RESALTA su fila del
  // historial (reabrirla cortaría la sesión viva en segundo plano).
  focusNotificationTarget: (target: NotificationTarget) => void;
  readonly highlightedSessionId: string | null;
  // Pestaña cuya fila pidió «localizar» el usuario: Conversaciones la despliega, la trae a la vista y la marca; la propia
  // fila lo limpia al pasar el resaltado.
  readonly locatedTabId: string | null;
  locateConversation: (tabId: string) => void;

  // --- Shell (cuentas y pestañas reales) ---
  init: () => void;
  refreshAccounts: () => Promise<void>;
  // Renueva el token caducado de una cuenta de Claude (main, sin turno), relee su estado y dice cómo fue.
  refreshLogin: (accountId: string) => Promise<RefreshLoginOutcome>;
  // Relee del disco el login de una cuenta de Claude por suscripción («Reintentar», fin de turno).
  reloadLogin: (accountId: string) => Promise<void>;
  // Estado de login que main publica tras renovar o intentar renovar una sesión. Cuenta desconocida: nada.
  applyAccountLoginChange: (change: AccountLoginChange) => void;
  // Guarda un acento (el menos usado) para cada cuenta que aún no tiene uno. Solo con los ajustes ya cargados: antes,
  // persistir pisaría los colores elegidos a mano.
  assignAccountAccents: () => void;
  // Lee de la caché de main el catálogo de modelos de un config dir, si aún no está en memoria.
  loadModelCatalog: (configDir: string) => Promise<void>;
  restoreWorkspace: () => Promise<void>;
  // Multiventana: la configuración es compartida; el espacio de trabajo (pestañas, paneles, cuenta activa) es de cada
  // ventana. Ver `src/main/windows/windowManager.ts`.
  openInNewWindow: (tabId: string) => Promise<void>;
  moveTabToWindow: (tabId: string, targetWindowId: string) => Promise<void>;
  adoptTab: (persisted: PersistedTab) => void;
  // Una sesión viva creada por el host entra como pestaña en segundo plano (nunca arranca otra). Las del MCP sin
  // pestaña previa no abren pestaña: se siguen en `backgroundSessions`.
  adoptLiveSession: (session: AdoptableSession) => Promise<void>;
  // Se soltó la pestaña fuera de su ventana: main decide por el cursor (otra ventana, una nueva o nada) y, si se movió, se cierra aquí.
  dropTabOutside: (tabId: string) => Promise<void>;
  // Una fila del HISTORIAL en otra ventana (menú y arrastre). Si ya tiene pestaña aquí, se mueve esa.
  openConversationInNewWindow: (item: ConversationSummary) => Promise<void>;
  dropConversationOutside: (item: ConversationSummary) => Promise<void>;
  // Recoge lo que esperaba a esta ventana al abrirse. Tras restaurar el espacio de trabajo.
  adoptPendingTabs: () => Promise<void>;
  // Pestaña nueva POR DEFECTO: carpeta temporal y valores por defecto, sin diálogo.
  openNewTab: () => void;
  // Camino secundario: el diálogo de nueva conversación (cuenta, carpeta, proveedor, modelo). Con `path`, la
  // pestaña que salga aterriza en ESE panel.
  openNewTabDialog: (path?: SplitPath) => void;
  // Ancla del panel que pidió la pestaña nueva: el `activeTabId` de esa hoja. Se guarda la pestaña y no el camino
  // porque un camino se invalida si el árbol cambia con el diálogo abierto. `null` = la pidió la barra del panel enfocado.
  newTabAnchorTabId: string | null;
  closeNewTab: () => void;
  // El alta de cuenta vive en Ajustes › Cuentas: abrirla es abrir Ajustes allí con el alta abierta.
  openAddAccount: () => void;
  openSettings: (section?: string, intent?: SettingsIntent) => void;
  // Pide a main si esta es la ventana principal y, si lo es, la detección de IAs (la que ya midió al arrancar) / la
  // vuelve a medir. Un fallo se registra y no cambia nada.
  loadAgentDetection: () => Promise<void>;
  recheckAgents: () => Promise<void>;
  // «Cuentas y consumo» es una vista del centro: abrirla es activar su pestaña, y se cierra con `closeTab`. Con una
  // cuenta, abre su página (sin ella se queda la que estaba elegida).
  openAccountsUsage: (accountId?: string) => void;
  // «Tareas programadas» y Artifacts se abren cada una en su ventana emergente; abrir una cierra la otra.
  openScheduledTasks: () => void;
  openArtifactsLibrary: () => void;
  closeToolDialog: () => void;
  // Cambia lo elegido en una vista del centro o en una herramienta (cuenta, periodo, búsqueda, filtros).
  patchViewState: <K extends ViewStateId>(id: K, patch: Partial<ViewStates[K]>) => void;
  closeSettings: () => void;
  // Abre (o enfoca) la pseudo-pestaña de novedades en `version`, o en la instalada sin argumento.
  openReleaseNotes: (version?: string) => void;
  // Contesta el diálogo de cierre a main (que es quien oculta, sale o guarda «recordar»).
  answerClosePrompt: (answer: CloseAnswer) => void;
  // Abre el diálogo de «lista para instalar» de la actualización descargada (desde el indicador).
  openUpdatePrompt: () => void;
  // «Más tarde»: cierra el diálogo; el indicador sigue y se instala al cerrar Mage.
  dismissUpdatePrompt: () => void;
  // «Reiniciar ahora»: main cierra Mage e instala.
  installUpdate: () => void;
  // El estado vuelve por `onUpdateState`.
  checkForUpdates: () => void;
  // Arranque: si Mage se ha actualizado desde la última vez, abre las novedades (ver releaseNotes.ts).
  // `isDev` se inyecta para poder probar la regla (en Vitest `import.meta.env.DEV` siempre es true).
  showReleaseNotesIfUpdated: (isDev: boolean) => Promise<void>;
  // Sustituye las reglas de notificación y persiste (con debounce, como el espacio de trabajo).
  saveNotificationRules: (rules: readonly NotificationRule[]) => void;
  // Cambia la preferencia de tema: aplica al DOM al instante, recalcula resolvedTheme y persiste.
  setTheme: (pref: ThemePreference) => void;
  setAccountAvatarsPlacement: (placement: AccountAvatarsPlacement) => void;
  setSeparatorContrast: (level: SeparatorContrast) => void;
  setDockDefaultsVersion: (version: number) => void;
  // true cuando ya llegaron los ajustes reales del disco (antes, `settings` son los valores por defecto).
  settingsLoaded: boolean;
  // Opacidad de los fondos, 50..100 (%). Aplica al DOM al instante y avisa a main para que ajuste el material
  // translúcido de la ventana; persiste con el mismo debounce que el resto de ajustes.
  setBackgroundOpacity: (percent: number) => void;
  // Solo persiste: quien barre los scratchpads es main, al arrancar, cada 24 h y al salir.
  setScratchRetention: (retention: ScratchRetention) => void;
  // Qué hace la X de la ventana principal. También lo escribe main desde su diálogo.
  setCloseBehavior: (behavior: CloseBehavior) => void;
  setRunningTabClose: (behavior: RunningTabCloseBehavior) => void;
  // Carpeta con la que nace «Nuevo chat».
  setNewConversationFolder: (folder: NewConversationFolder) => void;
  // Escala de la interfaz (80..150 %). Se aplica al frame al instante y se persiste con debounce.
  setUiScale: (percent: number) => void;
  setUiLanguage: (preference: UiLanguagePreference) => void;
  // Proveedor con el que se abre «Nueva conversación».
  setDefaultProvider: (providerId: string) => void;
  setAccountAccent: (accountId: string, colorIndex: number | undefined) => void;
  // Conectores de claude.ai de una cuenta: aplica a las sesiones que se abran después.
  setClaudeAiConnectorsEnabled: (accountId: string, enabled: boolean) => void;
  // Nombre propio de una cuenta (null = el de su carpeta) y ocultarla o no.
  renameAccount: (accountId: string, alias: string | null) => void;
  setPlanPrice: (accountId: string, microUsd: number | null) => void;
  // Tope de aviso de la ventana semanal de una cuenta, en % entero; null vuelve al de por defecto.
  setWeeklyWarnPct: (accountId: string, pct: number | null) => void;
  setAdminMode: (enabled: boolean) => void;
  setAccountHidden: (accountId: string, hidden: boolean) => void;
  // Orden y carpetas de la barra de cuentas, ya calculados con las operaciones de accountLayout.ts.
  setAccountLayout: (layout: readonly AccountLayoutItem[]) => void;
  // MCP de Mage en todas las conversaciones: aplica a las que se lancen o reabran después.
  setMageMcpEnabled: (enabled: boolean) => void;
  // «Mantener activo» de las tareas programadas: se guarda al momento (main sincroniza el bloqueo de suspensión).
  setScheduledTasksKeepAwake: (enabled: boolean) => void;
  // Comando de agy permitido, denegado o quitado (null). Se guarda al momento: agy lee sus reglas al lanzar.
  setAgyCommandVerdict: (command: string, verdict: AgyCommandVerdict | null) => void;
  // Regla de «Siempre» de una cuenta de Codex permitida, denegada o quitada (null). Se guarda al momento: el adapter la lee
  // en cada petición, así que quitarla la revoca ya, también en las pestañas abiertas.
  setCodexAlwaysVerdict: (accountDir: string, rule: string, verdict: AgyCommandVerdict | null) => void;
  // Modo de permiso con el que arrancan las conversaciones nuevas de Claude; '' = el de la cuenta.
  setDefaultPermissionMode: (mode: DefaultPermissionMode) => void;
  // `mage chat` puede contestar permisos (apagado por defecto).
  setHostPermissionAnswers: (enabled: boolean) => void;
  // Enlaces del chat: el clic normal abre fuera (true) o en el navegador de Mage (false).
  setLinksOpenExternally: (enabled: boolean) => void;
  // Keep-alive de la caché de Claude: fusiona el parche con los ajustes; valida tipos y rangos.
  setKeepAlive: (patch: Partial<KeepAliveSettings>) => void;
  setIdleCloseMinutes: (minutes: number) => void;
  // Shell de `Bash` en los proveedores del runtime propio. Aplica a sesiones nuevas.
  setRuntimeShell: (shell: RuntimeShell) => void;
  // Filtro por proveedor de las secciones de Ajustes; se recuerda entre arranques.
  setSettingsProviderFilter: (filter: ProviderFilter) => void;
  // Reglas de acceso a herramientas por modelo de un proveedor del runtime. [] las borra.
  setRuntimeToolAccess: (providerId: string, rules: readonly ToolAccessRule[]) => void;
  // Da por visto el asistente de primer arranque (o lo vuelve a abrir, con `completed=false`).
  setOnboardingCompleted: (completed: boolean) => void;
  // Activa o desactiva el widget flotante: abre/cierra su ventana (main) y persiste la preferencia.
  setWidgetEnabled: (enabled: boolean) => void;
  // Modelo por defecto de un proveedor. Un modelo vacío BORRA la preferencia (vuelve a resolverse por el último
  // usado o el de reserva del proveedor).
  setDefaultModelForProvider: (providerId: string, model: string) => void;
  // Fija el override de un atajo y persiste; `keys === null` deja la acción SIN combinación (no vuelve a la de serie).
  // Sustituye cualquier override previo de la MISMA acción (una acción tiene como mucho un override activo).
  setKeybindingOverride: (actionId: string, keys: string | null) => void;
  // Borra el override de un atajo: la acción vuelve a su combinación de serie.
  resetKeybinding: (actionId: string) => void;
  // Borra TODOS los overrides de atajos: vuelve al catálogo por defecto.
  resetAllKeybindings: () => void;
  // Proveedores del usuario: guarda uno (sustituye el que tenga el MISMO id, si no lo añade) o lo elimina. Ya llegan
  // validados por validateCustomProviderDraft. La clave va aparte, a la bóveda de main, ANTES de tocar el estado: si
  // main la rechaza (sin cifrado), la promesa rechaza y el proveedor no se guarda como si la tuviera.
  saveCustomProvider: (provider: CustomProvider, apiKeyUpdate?: ApiKeyUpdate) => Promise<void>;
  // Da de alta como proveedor un servidor local detectado, con los modelos que listó.
  registerLocalServer: (server: LocalServer) => Promise<void>;
  removeCustomProvider: (id: string) => void;
  // Temas Open VSX: añade y activa un tema YA descargado y mapeado por la UI (que necesita los colores para pintar la
  // miniatura, así que no hace falta volver a bajar el .vsix).
  applyImportedTheme: (imported: ImportedTheme) => void;
  // Sustituye un tema ya importado (mismo id) sin activarlo; reaplica el tema si era el activo.
  replaceImportedTheme: (imported: ImportedTheme) => void;
  removeImportedTheme: (id: string) => void;
  selectImportedTheme: (id: string | null) => void;
  deleteAccount: (configDir: string) => Promise<void>;
  newTab: (params: NewTabParams) => Promise<void>;
  // Crea una conversación SIN fricción: cuenta activa implícita, modelo auto-resuelto, título pendiente del primer prompt.
  // Carpeta: `cwd` la fija (un proyecto elegido en la pantalla sin pestañas); `scratch` fuerza la temporal;
  // sin ninguna de las dos, la que diga el ajuste `newConversationFolder`.
  createConversation: (folder?: ConversationFolderChoice) => Promise<void>;
  // Renombra una pestaña: título editable a mano; ignora un título vacío. Persiste.
  renameTab: (tabId: string, title: string) => void;
  // Renombrado hecho por el USUARIO: título local y nombre al CLI. `renameTab` es el que también usan el
  // auto-título y el título que llega del CLI, y no manda nada.
  renameConversation: (tabId: string, title: string) => void;
  // Guarda el borrador de UNA pestaña. `null` lo borra: es lo que hace el envío.
  setDraft: (tabId: string, draft: PromptDraft | null) => void;
  // La cola es de main: quitar la descarta.
  removeQueuedMessage: (tabId: string, id: string) => Promise<void>;
  // Cambia el texto de un mensaje de la cola de main sin moverlo.
  updateQueuedMessage: (tabId: string, id: string, text: string) => Promise<void>;
  // Rebobinar, reintentar y divergir desde una burbuja del usuario. El diálogo pide el plan SIEMPRE por `getRewindPlan`
  // y nunca a `mage` directamente, para que verify:gui pueda sustituirlo por un plan sintético sin CLI.
  getRewindPlan: (tabId: string, blockId: string, action: RewindAction) => Promise<RewindPlan>;
  // Aplica «rewind» o «retry». Si falla avisa y RELANZA, para que el diálogo no se cierre.
  rewindTo: (tabId: string, blockId: string, options: RewindOptions) => Promise<void>;
  // Abre una pestaña nueva con la conversación hasta ese mensaje y su respuesta; la original no cambia.
  divergeFrom: (tabId: string, blockId: string) => Promise<void>;
  // Actualiza una conversación legacy de Codex (copia previa incluida) y devuelve la carpeta de la copia. Si
  // tenía pestaña, la cierra antes y la reabre después.
  updateLegacyCodex: (tabId: string | null, accountDir: string, threadId: string) => Promise<string>;
  // Carga el historial de conversaciones en disco de la cuenta activa.
  loadConversationHistory: () => Promise<void>;
  // Abre (reanuda) una conversación del historial: activa su pestaña si ya está abierta, o crea una.
  // `accountId` (opcional) sustituye a la cuenta activa: el lateral de todas las cuentas abre con la de la fila.
  // `explicitAccount`: el usuario pidió ESA cuenta (migrar a otra): manda sobre la dueña guardada de una conversación
  // creada fuera y la pestaña deja de estar fijada. Sin él, `accountId` es solo la preferida (el lateral, una tarea…).
  openConversation: (item: ConversationSummary, accountId?: string, options?: { readonly explicitAccount?: boolean }) => void;
  // Elimina una conversación en disco: cierra su pestaña si está abierta, borra el .jsonl y refresca el historial.
  // `accountDir` (opcional) sustituye a la cuenta activa: la cuenta de la fila del lateral.
  deleteConversation: (sessionId: string, cwd: string, accountDir?: string) => Promise<void>;
  // Filtro y búsqueda del lateral. Viven aquí (no en el componente) para que la barra de título pueda activar el chip
  // «Trabajando». No se persisten.
  sidebarFilter: SidebarFilter;
  setSidebarFilter: (filter: SidebarFilter) => void;
  // Fija o desfija una conversación del lateral (y su pestaña abierta, si la hay).
  togglePinnedConversation: (sessionId: string) => void;
  // Fija o desfija un proyecto del lateral (sale arriba de los proyectos).
  togglePinnedProject: (projectId: string) => void;
  // Orden manual de las carpetas del lateral: `ensureProjectOrder` guarda arriba las claves que aún no estaban y
  // `moveProject` pone `key` justo antes de `beforeKey` (null = al final).
  ensureProjectOrder: (keys: readonly string[]) => void;
  moveProject: (key: string, beforeKey: string | null) => void;
  // Pliega o despliega la tarjeta de un proyecto del lateral (clave de grupo); lo plegado se guarda en los ajustes.
  toggleProjectCollapsed: (key: string) => void;
  // Pliega o despliega las subsesiones de una creadora (id de conversación); lo plegado se guarda en los ajustes.
  toggleBranchCollapsed: (conversationId: string) => void;
  // Archiva o desarchiva una conversación del lateral.
  setConversationArchived: (sessionId: string, archived: boolean) => void;
  // Mueve una conversación entre cuentas: cierra su pestaña si está abierta, reubica el .jsonl y refresca el historial.
  moveConversation: (
    sessionId: string,
    cwd: string,
    destAccountDir: string,
    // Cuenta ORIGEN. Por defecto la activa, que es lo que quiere el menú del lateral (lista la activa). Explícita
    // para `continueInAccount`: con el espacio de trabajo dividido, el panel que agota el límite no tiene por qué
    // ser el de la cuenta seleccionada.
    sourceAccountDir?: string,
  ) => Promise<void>;
  // Mueve ESTA conversación a `destAccountId`, activa esa cuenta y la reabre, de forma que el usuario siga escribiendo
  // donde lo dejó cuando se le agota el uso.
  continueInAccount: (tabId: string, destAccountId: string) => Promise<void>;
  // Copia ligera: una conversación NUEVA en la cuenta destino que arranca con un resumen de esta y la ruta de su
  // transcripción entera (main las escribe); esta se queda como estaba. Abre la copia.
  copyLightIn: (tabId: string, destAccountId: string) => Promise<void>;
  // Coste estimado del primer turno al migrar esta conversación entera o como copia ligera. Main la lee; no escribe nada.
  estimateMigration: (tabId: string, destAccountId: string) => Promise<MigrationEstimate>;
  // Respuesta del usuario al diálogo de confianza de una carpeta. `granted` la guarda en los ajustes (y con ella
  // todo lo que cuelgue de esa carpeta); si no, la sesión que la pedía no arranca.
  answerTrustRequest: (folder: string, granted: boolean, trustParent?: boolean) => Promise<void>;
  // Resuelve (una vez) la carpeta de borradores. Idempotente: si ya se sabe, no vuelve a preguntar.
  ensureScratchDir: () => Promise<void>;
  // Retira una carpeta de la lista de confianza. La siguiente sesión que se lance ahí volverá a preguntar (las que ya
  // están corriendo no se paran: el proceso ya leyó lo que tenía que leer).
  revokeTrustedFolder: (folder: string) => Promise<void>;

  // --- Uso y estado ---
  refreshUsage: (configDir: string) => Promise<void>;
  refreshActiveUsage: () => Promise<void>;
  refreshStatus: () => Promise<void>;

  // --- Acciones del motor ---
  // Rellena los bloques de una pestaña desde su transcripción (al reanudar): SOLO si aún no tiene bloques (no pisa
  // una conversación viva). Idempotente.
  hydrateBlocks: (tabId: string, blocks: readonly Block[]) => void;
  ensureSession: (tabId: string) => Promise<string>;
  // Suelta el proceso de una pestaña inactiva; la pestaña se queda.
  releaseIdleSession: (tabId: string) => Promise<void>;
  // Reinicia la conversación de una pestaña para que su CLI cargue las skills añadidas desde Mage: suelta su proceso como
  // `releaseIdleSession` (el siguiente mensaje la reanuda con su historial) y su «/» pasa a la caché, que ya las trae.
  restartSessionForSkills: (tabId: string) => Promise<void>;
  // Apunta el id de la tarea que viajará en el `createSession` de la pestaña (solo el primero).
  attachTaskToTab: (tabId: string, taskId: string) => void;
  // `attachments`: imágenes del mensaje. Vacío o ausente = mensaje de solo texto, y el adapter manda el payload de siempre.
  sendActiveMessage: (text: string, attachments?: readonly ImageAttachment[], options?: SendOptions) => Promise<void>;
  // Lo mismo contra una pestaña concreta (la activa o no): el continuar automático escribe en pestañas que pueden
  // no estar a la vista.
  sendMessageToTab: (tabId: string, text: string, attachments?: readonly ImageAttachment[], options?: SendOptions) => Promise<void>;
  // Continuar automático al restablecerse el límite de esa pestaña (opt-in desde el banner).
  setRateLimitAutoContinue: (tabId: string, enabled: boolean) => void;
  // Cambio de modelo de la pestaña activa. Si hay sesión viva envía set_model (aplica al siguiente turno); si no,
  // solo actualiza la Tab (`--model` aplicará al arrancar).
  setActiveModel: (model: string) => void;
  // Modo de permiso de la pestaña activa: fija el modo y, si hay sesión viva, envía set_permission_mode;
  // `cyclePermissionMode` rota default→acceptEdits→plan (shift+tab / chip).
  // Claude: un modo de su CLI; Codex: un perfil de `permissionProfile/list` (aplica al siguiente turno).
  setActivePermissionMode: (mode: string) => void;
  cyclePermissionMode: () => void;
  // Nivel de esfuerzo (`--effort`) de la pestaña activa. Es un parámetro de ARRANQUE del CLI: se guarda en la Tab y
  // aplica al arrancar o reanudar la sesión (no hay control_request para cambiarlo).
  setActiveEffort: (effort: string) => void;
  // Ultracode de la pestaña activa (solo Claude): de ARRANQUE, como el esfuerzo.
  setActiveUltracode: (on: boolean) => void;
  // «Continuar al restablecerse» de la pestaña activa (solo Claude por suscripción). Con sesión viva avisa a main; sin
  // ella queda como borrador y se pasa al crearla. Si main lo rechaza, vuelve al valor anterior y el error sube.
  setActiveResumeOnReset: (on: boolean) => Promise<void>;
  // Cambia la carpeta (cwd) de la pestaña. Solo tiene sentido ANTES de que arranque la sesión: la regla vive en
  // `canChangeCwd` (módulo puro), que comparten la UI y esta acción.
  // `tabId` = la pestaña del panel que lo pide (con el espacio dividido no tiene por qué ser la activa); sin él, la activa.
  setActiveCwd: (cwd: string, tabId?: string) => void;
  // Devuelve la pestaña a una carpeta temporal nueva (scratchpad) tras haber elegido un proyecto. Misma regla que `setActiveCwd`;
  // si la pestaña ya está en el scratchpad no hace nada (no se acuña otra carpeta).
  resetActiveCwdToScratch: (tabId?: string) => Promise<void>;
  // Interrumpe el turno en curso de la pestaña activa (botón «Parar»): control_request interrupt.
  interruptActiveSession: () => void;
  // Para UN subagente en segundo plano: `taskId` es su `agentId`. El «Detenido» llega con el `task_notification stopped`
  // del CLI, no se pinta aquí.
  stopSubagent: (tabId: string, taskId: string) => void;
  // Compactación del contexto de la sesión activa (solo Claude): envía /compact.
  compactActiveSession: () => Promise<void>;
  answerActivePermission: (decision: PermissionDecision) => void;
  // Contesta el permiso pendiente de UNA pestaña concreta. Existe porque el auto-permitido no ocurre por un clic: llega
  // con el evento, que puede ser de una pestaña que no es la activa; contestar «la activa» ahí sería responder por la
  // conversación equivocada.
  // Sin `requestId` contesta la PRIMERA de la cola; con él, esa petición concreta (la de una tarjeta).
  answerPermissionFor: (tabId: string, decision: PermissionDecision, requestId?: string) => void;
  // «Permitir siempre» pide confirmación (aviso de peligro): pestaña -> petición cuyo aviso está abierto.
  alwaysPromptByChat: Readonly<Record<string, string>>;
  // Abre el aviso de «Permitir siempre» para una petición que lo admite (sin requestId: la primera de la cola). No contesta.
  requestAlwaysAllow: (tabId: string, requestId?: string) => void;
  // Confirma el aviso abierto: contesta «permitir» con alcance `always` y lo cierra.
  confirmAlwaysAllow: (tabId: string) => void;
  cancelAlwaysAllow: (tabId: string) => void;
  // Quita desde el panel una regla ya guardada.
  revokeAlwaysAllow: (tabId: string, toolName: string) => void;
  // Contesta una tarjeta de pregunta del chat: construye el `updatedInput` con las respuestas y responde el MISMO
  // can_use_tool que tendría el panel de permiso.
  answerQuestion: (requestId: string, answers: Readonly<Record<string, string>>) => void;
  // `seq` es la secuencia que main pone a cada evento; sin ella (instantáneas, pruebas) el evento se aplica siempre.
  handleEvent: (sessionId: string, event: MageEvent, seq?: number) => void;
}

// Parámetros para abrir una pestaña. `title` opcional: si falta se deriva del último segmento del cwd.
export interface NewTabParams {
  readonly accountId: string;
  readonly cwd: string;
  readonly model: string;
  readonly provider: string;
  readonly title?: string;
  readonly effort?: string; // undefined -> el del CLI por defecto
  readonly ultracode?: boolean; // solo Claude; undefined/false -> apagado
  readonly maxBudgetUsdCents?: number; // tope `--max-budget-usd` en centavos enteros
  // Modo de permiso inicial; ausente -> el `defaultPermissionMode` de Ajustes (solo Claude), y '' = el de la cuenta.
  readonly permissionMode?: PermissionMode;
  readonly projectId?: string;
  // «Divergir» en Claude: la PRIMERA sesión de la pestaña se crea como fork de esta conversación, y solo esa.
  // Después es una conversación normal.
  readonly forkFrom?: { readonly sessionId: string; readonly atUuid: string };
}

export interface RewindOptions {
  readonly restoreFiles: boolean;
  readonly saveCopy: boolean;
  readonly action: 'rewind' | 'retry';
}

// Contadores monótonos para los ids de bloque y de pestaña (sin Date.now ni random).
let blockSeq = 0;
const nextBlockId = (): string => `blk${(blockSeq += 1)}`;
let tabSeq = 0;
const nextTabId = (): string => `tab${(tabSeq += 1)}`;

// Tras restaurar pestañas, avanza el contador por encima del mayor sufijo restaurado: `nextTabId` reinicia a 0 en
// cada arranque y una pestaña nueva colisionaría con una restaurada «tabN».
function advanceTabSeqPast(tabs: readonly Tab[]): void {
  for (const tab of tabs) {
    const match = /^tab(\d+)$/.exec(tab.id);
    if (match !== null) tabSeq = Math.max(tabSeq, Number(match[1]));
  }
}

// Suscripción única al stream del motor (evita oyentes duplicados con HMR).
let engineSubscribed = false;
let adoptableSubscribed = false;

// El espacio de trabajo se guarda con debounce: agrupa ráfagas de cambios en una sola escritura.
const PERSIST_DEBOUNCE_MS = 400;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

// Cancela la escritura pendiente, si la hay. La llama `createWorkbenchStore` al crear un store nuevo: el temporizador
// es de MÓDULO y el de un store viejo seguiría apuntando a su `getState`.
export function cancelPendingPersist(): void {
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = null;
  if (settingsPersistTimer !== null) clearTimeout(settingsPersistTimer);
  settingsPersistTimer = null;
}

function schedulePersist(mage: MageClient, getState: () => WorkbenchState): void {
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    const s = getState();
    // `saveWorkspace` es inyectada y este callback corre desde un temporizador: se normaliza lo que devuelve (una
    // promesa, `undefined` o una excepción síncrona) y se traza el fallo. Ver docs/arquitectura/interfaz.md#invariantes-y-trampas.
    try {
      void Promise.resolve(
        mage.saveWorkspace(toPersistedWorkspace(s.tabs, s.activeTabId, s.sessionIdByChat, s.splitLayout)),
      ).catch((err: unknown) => reportActionError(t('errors.workbench.saveWorkspaceFailed'), err, 'persist', SAVE_FAILED_KEY.workspace));
    } catch (err: unknown) {
      reportActionError(t('errors.workbench.saveWorkspaceFailed'), err, 'persist', SAVE_FAILED_KEY.workspace);
    }
  }, PERSIST_DEBOUNCE_MS);
}

// Evento de una sesión SIN pestaña: si está en segundo plano, actualiza su estado (trabajando → pendiente de
// acción o de revisión) y avisa. Corre por CADA token de una sesión cerrada: la mayoría de eventos salen sin tocar el store.
function applyBackgroundEvent(
  mage: MageClient,
  get: () => WorkbenchState,
  set: (partial: (s: WorkbenchState) => Partial<WorkbenchState>) => void,
  sessionId: string,
  event: MageEvent,
): void {
  const entry = get().backgroundSessions[sessionId];
  if (entry === undefined) return; // sesión ya parada: evento rezagado, se ignora
  // Cerrada antes de que Codex o agy dieran su hilo, o subsesión que espera a su creadora: se apunta y nada más.
  const patched = backgroundMetaPatch(entry, event);
  if (patched !== null) {
    set((s) => ({ backgroundSessions: { ...s.backgroundSessions, [sessionId]: patched } }));
    return;
  }
  // Caducada o cerrada por main, que la para: su fila desaparece y el historial se refresca.
  if (endsBackgroundEntry(event)) {
    set((s) => ({ backgroundSessions: without(s.backgroundSessions, sessionId) }));
    void get().loadConversationHistory();
    return;
  }
  // La notificación va ANTES del corte por «estado sin cambio»: las reglas del usuario se disparan con eventos que no
  // cambian el estado de segundo plano. Main solo la enseña con la ventana sin foco; el título es el que tenía la pestaña al cerrar.
  const isSubsession = (entry.hostSession?.createdBy ?? null) !== null;
  const content = notificationForEvent(event, { tabTitle: displayTitle(entry.title), rules: get().settings.notificationRules, isSubsession });
  if (content !== null) void mage.notify(toNotifyParams(content, { sessionId })).catch(() => undefined);
  toastIfHidden(get, event, { tabId: null, tabTitle: displayTitle(entry.title), target: { sessionId }, isSubsession });
  const state = nextBackgroundState(entry.state, event);
  if (state === entry.state) return;
  set((s) => ({ backgroundSessions: { ...s.backgroundSessions, [sessionId]: { ...entry, state } } }));
  // Al acabar el turno la transcripción en disco ya tiene lo nuevo: se refresca el historial para que su fila se date bien.
  if (state === 'done') void get().loadConversationHistory();
}

// Registra en el índice los artifacts que ACABAN de publicarse en este parche de bloques (se compara antes y después
// para no reescribir en cada tool_result). Un fallo de disco no puede tumbar la conversación, pero se traza.
function recordPublishedArtifacts(
  mage: MageClient,
  state: WorkbenchState,
  tabId: string,
  before: readonly Block[],
  after: readonly Block[],
): void {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined) return;
  const accountDir = tab.resolvedConfigDir ?? tab.accountId;
  const publishedBefore = new Set(before.filter((b) => b.kind === 'tool' && b.artifact !== null).map((b) => b.id));
  for (const block of after) {
    if (block.kind !== 'tool' || block.artifact === null || publishedBefore.has(block.id)) continue;
    const { url, title, favicon } = block.artifact;
    void mage
      .recordArtifact({ url, record: { accountDir, title, favicon, publishedAtMs: Date.now() } })
      .catch((err: unknown) => console.warn('No se pudo registrar el artifact:', describeError(err)));
  }
}

// Uso de Codex o agy que Mage guardó con la conversación de una pestaña restaurada (el CLI no lo guarda en su historial).
// La pestaña puede haberse cerrado mientras se leía: entonces no se siembra nada.
async function seedSavedUsageOfRestoredTab(
  mage: MageClient,
  get: () => WorkbenchState,
  set: (partial: (s: WorkbenchState) => Partial<WorkbenchState>) => void,
  tab: Tab,
): Promise<void> {
  const conversationId = conversationIdOfTab(tab, undefined);
  if (!ownsConversation(tab.provider) || conversationId === undefined) return;
  const saved = (await loadConversationPrefsSafely(mage, conversationId))?.providerUsage;
  if (saved === undefined || !get().tabs.some((t) => t.id === tab.id)) return;
  set((s) => seedSavedProviderUsage(s, tab.id, saved));
}

// Lee el índice de preferencias sin dejar que un fallo impida abrir la conversación: sin ellas se abre con los valores por defecto.
async function loadConversationPrefsSafely(mage: MageClient, sessionId: string): Promise<ConversationPrefs | null> {
  try {
    return await mage.loadConversationPrefs(sessionId);
  } catch (err) {
    console.warn('No se pudieron leer las preferencias de la conversacion:', describeError(err));
    return null;
  }
}

// Escribe en el índice propio de Mage lo que el CLI no persiste de una conversación: modelo, esfuerzo y modo de permiso.
// Un fallo de disco no puede tumbar un cambio de modelo, pero se traza.
function persistConversationPrefs(mage: MageClient, state: WorkbenchState, tabId: string): void {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined) return;
  // Las preferencias son de la conversación: Codex o agy sin hilo todavía no tienen dónde guardarlas (las escribe su
  // `session_init`), y no se dejan bajo el UUID de la sesión de Mage.
  const sessionId = conversationIdOfTab(tab, state.sessionIdByChat[tabId]);
  if (sessionId === undefined || sessionId.length === 0) return;
  void mage
    .saveConversationPrefs({ sessionId, prefs: toConversationPrefs(tab) })
    .catch((err: unknown) => console.warn('No se pudieron guardar las preferencias de la conversacion:', describeError(err)));
}

// Un guardado con debounce que falla lo haría en cada cambio: la clave deja un solo aviso con contador.
const SAVE_FAILED_KEY = { workspace: 'save-failed:workspace', settings: 'save-failed:settings' } as const;

// Los ajustes se guardan con el mismo debounce que el espacio de trabajo (agrupa ráfagas de edición de reglas).
let settingsPersistTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleSettingsPersist(mage: MageClient, getState: () => WorkbenchState): void {
  if (settingsPersistTimer !== null) clearTimeout(settingsPersistTimer);
  settingsPersistTimer = setTimeout(() => {
    settingsPersistTimer = null;
    // Mismo contrato que `schedulePersist`: se normaliza lo que devuelve la dependencia inyectada y se traza el fallo.
    try {
      void Promise.resolve(mage.saveSettings(getState().settings)).catch((err: unknown) =>
        reportActionError(t('errors.workbench.saveSettingsFailed'), err, 'persist', SAVE_FAILED_KEY.settings),
      );
    } catch (err: unknown) {
      reportActionError(t('errors.workbench.saveSettingsFailed'), err, 'persist', SAVE_FAILED_KEY.settings);
    }
  }, PERSIST_DEBOUNCE_MS);
}

// Sin debounce: lo que main lee al lanzar un CLI (las reglas de agy) tiene que estar en disco antes del siguiente
// mensaje. Cancela un guardado pendiente: este ya lleva el estado entero.
function persistSettingsNow(mage: MageClient, getState: () => WorkbenchState): void {
  if (settingsPersistTimer !== null) clearTimeout(settingsPersistTimer);
  settingsPersistTimer = null;
  void mage
    .saveSettings(getState().settings)
    .catch((err: unknown) => reportActionError(t('errors.workbench.saveSettingsFailed'), err, 'persist', SAVE_FAILED_KEY.settings));
}

// Como `persistSettingsNow`, pero ESPERA a que main confirme el guardado y propaga su fallo. Lo usan las acciones tras
// las que se puede arrancar una sesión que main resuelve con esos ajustes (alta o cambio de un proveedor): resolver
// antes dejaba una ventana con «Proveedor no configurado».
async function saveSettingsConfirmed(mage: MageClient, getState: () => WorkbenchState): Promise<void> {
  if (settingsPersistTimer !== null) clearTimeout(settingsPersistTimer);
  settingsPersistTimer = null;
  await mage.saveSettings(getState().settings);
}

// De dónde sale la carpeta de una conversación nueva (ver `createConversation`).
export interface ConversationFolderChoice {
  readonly cwd?: string;
  readonly scratch?: boolean;
  readonly projectId?: string;
}

// La pestaña cuyo cwd se va a cambiar; lanza si no existe o si cambiarlo ya no es seguro. No se confía en que la UI haya
// deshabilitado el botón: entre el clic y el diálogo del SO puede haber arrancado una sesión, y mover el cwd entonces
// partiría la conversación en dos carpetas.
function tabWithChangeableCwd(state: WorkbenchState, tabId: string): Tab {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined) throw new Error(`No hay pestana activa al cambiar la carpeta (id=${JSON.stringify(tabId)})`);
  const verdict = canChangeCwd({ hasLiveSession: state.sessionIdByChat[tabId] !== undefined, hasResumeTarget: tab.resumeSessionId !== undefined });
  if (!verdict.allowed) throw new Error(`No se puede cambiar la carpeta: ${verdict.reason}`);
  return tab;
}

function isInsideScratch(state: WorkbenchState, cwd: string): boolean {
  const roots = state.scratchDir === null ? state.scratchRoots : [...state.scratchRoots, state.scratchDir];
  return roots.some((root) => root.length > 0 && isInside(cwd, root, isWindowsPlatform()));
}

function resolveNewConversationCwd(mage: MageClient, state: WorkbenchState, folder: ConversationFolderChoice): Promise<string> {
  if (folder.cwd !== undefined) return existingOrScratch(mage, folder.cwd);
  if (folder.scratch === true) return mage.getScratchDir();
  return newConversationCwd(mage, state);
}

// La carpeta pedida (la de un proyecto o una elegida) si existe; si ya no, la temporal con un aviso, y la conversación
// conserva su proyecto (lo pone quien llama).
async function existingOrScratch(mage: MageClient, cwd: string): Promise<string> {
  return (await usableConversationFolder(cwd, (paths) => mage.existsDirs(paths))) ? cwd : mage.getScratchDir();
}

// Carpeta de «Nuevo chat». Con 'lastProject', la del proyecto más reciente del historial que siga existiendo; si no
// hay ninguno (o el historial aún no ha cargado, o falla la consulta), la temporal. Un proyecto sin confianza se
// abre igual: la pregunta llega al primer envío, como con cualquier carpeta elegida a mano.
async function newConversationCwd(mage: MageClient, state: WorkbenchState): Promise<string> {
  if (state.settings.newConversationFolder !== 'lastProject') return mage.getScratchDir();
  const candidates = recentProjects({
    history: state.conversationHistory,
    scratchRoot: state.scratchDir,
    scratchRoots: state.scratchRoots,
    limit: RECENT_PROJECTS_LIMIT,
    caseInsensitive: isWindowsPlatform(),
  });
  if (candidates.length === 0) return mage.getScratchDir();
  try {
    const exists = await mage.existsDirs(candidates.map((p) => p.cwd));
    const found = candidates.find((_, index) => exists[index] === true);
    if (found !== undefined) return found.cwd;
  } catch (err) {
    console.warn('No se pudo comprobar el ultimo proyecto; se usa una carpeta temporal:', describeError(err));
  }
  return mage.getScratchDir();
}

// La forma persistida de una pestaña que se va a otra ventana, o lanza con el motivo si no puede irse: con un turno
// en marcha, moverla la dejaría en segundo plano aquí con el CLI vivo y la otra ventana no podría reanudarla. La UI
// ya desactiva mover y arrastrar con ese motivo.
function movableTab(state: WorkbenchState, tabId: string): PersistedTab {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined) throw new Error(`No hay ninguna pestaña con id ${JSON.stringify(tabId)} que mover`);
  const blocked = tabMoveBlockedReason(state.statusByChat[tabId]);
  if (blocked !== null) throw new Error(blocked);
  // Se manda la forma PERSISTIDA: es el contrato del IPC y lo único que la otra ventana sabe leer.
  const [persisted] = toPersistedWorkspace([tab], tab.id, state.sessionIdByChat).tabs;
  if (persisted === undefined) throw new Error(`No se pudo serializar la pestaña ${JSON.stringify(tabId)}`);
  return persisted;
}

// La entrada de la pila de cerradas de una pestaña: la misma serialización que `movableTab` pero SIN el bloqueo por
// turno en marcha (cerrar una que trabaja también se puede reabrir). `null` si la pestaña no existe o aún no tiene
// conversación (nada que reanudar).
function closedTabEntry(state: WorkbenchState, tabId: string): ClosedTabEntry | null {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined) return null;
  const conversationId = conversationIdOfTab(tab, state.sessionIdByChat[tabId]);
  if (conversationId === undefined) return null;
  const [persisted] = toPersistedWorkspace([tab], tab.id, state.sessionIdByChat).tabs;
  return persisted === undefined ? null : { persisted, conversationId };
}

// La pestaña abierta de una conversación (viva o por reanudar), si la hay.
function tabOfConversation(state: WorkbenchState, sessionId: string): Tab | undefined {
  return state.tabs.find((t) => conversationIdOfTab(t, state.sessionIdByChat[t.id]) === sessionId);
}

// La fila con la que `openConversation` abre una pestaña cerrada: la del historial, o la que sale de la propia pestaña
// si el historial aún no la lista.
function historyRowOfClosedTab(state: WorkbenchState, entry: ClosedTabEntry): ConversationSummary {
  return state.conversationHistory.find((row) => row.sessionId === entry.conversationId) ?? summaryOfClosedTab(entry, Date.now());
}

// Una fila del historial como pestaña para OTRA ventana: la misma que abriría `openConversation` aquí. Si seguía en
// segundo plano ya terminada, su sesión se corta antes (dos CLI no pueden escribir la misma transcripción);
// trabajando todavía, no se mueve.
async function conversationForOtherWindow(
  mage: MageClient,
  get: () => WorkbenchState,
  item: ConversationSummary,
): Promise<PersistedTab> {
  const blocked = backgroundMoveBlockedReason(backgroundOfConversation(get().backgroundSessions, item.sessionId));
  if (blocked !== null) throw new Error(blocked);
  await get().discardBackgroundConversation(item.sessionId);
  const state = get();
  const account = state.accounts.find((a) => a.id === state.activeAccountId);
  const prefs = resolveReopenedTabPrefs({
    indexPrefs: await loadConversationPrefsSafely(mage, item.sessionId),
    accountDefaultModel: account?.defaultModel ?? null,
    providerDefaultModel: state.settings.defaultModelByProvider.claude ?? null,
  });
  const tab = tabFromConversation({ id: nextTabId(), item, accountId: state.activeAccountId, accountAlias: account?.alias ?? state.activeAccountId, prefs });
  const [persisted] = toPersistedWorkspace([tab], tab.id, {}).tabs;
  if (persisted === undefined) throw new Error(`No se pudo serializar la conversacion ${JSON.stringify(item.sessionId)}`);
  return persisted;
}

// Empuje del snapshot al widget flotante: el renderer principal calcula un snapshot compacto y lo envía a main, que
// lo reenvía a la ventana del widget. La suscripción es única (evita oyentes duplicados con HMR).
const WIDGET_PUSH_DEBOUNCE_MS = 150;
let widgetSubscribed = false;
let widgetPushTimer: ReturnType<typeof setTimeout> | null = null;

// Calcula y empuja el snapshot AHORA, sin esperar al temporizador.
function pushWidgetSnapshotNow(mage: MageClient, state: WorkbenchState): void {
  // Con un tema importado activo, el widget usa su tipo como base y recibe sus colores; si no, el tema base resuelto.
  const active = findActiveImportedTheme(state.settings);
  const resolved = active !== null ? active.type : resolveTheme(state.settings.theme, systemPrefersDark());
  mage.pushWidgetSnapshot(
    toWidgetSnapshot(
      { tabs: state.tabs, accounts: state.accounts, activeAccountId: state.activeAccountId, statusByChat: state.statusByChat, sessionIdByChat: state.sessionIdByChat, lockByChat: state.lockByChat, weeklyWarnPctByAccount: state.settings.weeklyWarnPctByAccount },
      resolved,
      active?.tokens,
    ),
  );
}

// Es un *throttle* y no un *debounce*: los deltas llegan a menos de 150 ms y reiniciar el temporizador en cada uno
// impediría empujar el snapshot durante el turno (el widget se quedaría en «idle» mientras el agente trabaja). El
// primer evento arma el temporizador y no se toca: 150 ms de latencia máxima.
function scheduleWidgetPush(mage: MageClient, getState: () => WorkbenchState): void {
  if (widgetPushTimer !== null) return;
  widgetPushTimer = setTimeout(() => {
    widgetPushTimer = null;
    const state = getState();
    if (state.settings.widgetEnabled) pushWidgetSnapshotNow(mage, state);
  }, WIDGET_PUSH_DEBOUNCE_MS);
}

// Cliente IPC del store. Se INYECTA al crear el store en vez de alcanzar `window.mage` desde dentro, para poder
// probar la orquestación con un mock.
export type MageClient = MageApi;

// Creaciones de sesión EN VUELO, por pestaña. Vive a nivel de módulo y no en el estado porque nadie lo pinta: cada
// `set` tendría que arrastrarlo.
const sessionCreationInFlight = new Map<string, Promise<string>>();

// Secuencia del último evento de ARRANQUE de cada sesión recién creada (`CreateSessionResult.startSeq`). Electron no
// ordena un evento respecto a la respuesta de `createSession`: los de arranque (`session_state: idle`) pueden llegar
// con la pestaña ya ligada y el turno en marcha, y lo apagarían. Se descartan los de `seq <= startSeq`; en cuanto llega
// uno posterior no puede venir ninguno más (los eventos van en orden) y la entrada se retira.
const startSeqBySession = new Map<string, number>();

// Modo de permiso con el que arrancó cada sesión (el que se pasó a `createSession`; undefined si no se pasó ninguno).
// Decide si su proceso lleva las reglas de acciones externas que no tocan (`isExternalActionAskStale`). Una sesión sin
// entrada (adoptada del host, que nunca arranca en «Omitir permisos») cuenta como arrancada sin modo.
const launchModeBySession = new Map<string, string | undefined>();

// La suelta en curso del proceso desfasado de una pestaña: los envíos que llegan detrás la esperan y salen en orden.
const staleReleaseByTab = new Map<string, Promise<void>>();

// Apunta el modo de arranque de una sesión recién creada y olvida el de las que ya no tiene ninguna pestaña. Se llama
// justo antes de ligarla, sin espera por medio: ninguna otra creación en vuelo tiene aún entrada.
function rememberLaunchMode(state: WorkbenchState, sessionId: string, launchMode: string | undefined): void {
  const live = new Set(Object.values(state.sessionIdByChat));
  for (const known of [...launchModeBySession.keys()]) {
    if (!live.has(known)) launchModeBySession.delete(known);
  }
  launchModeBySession.set(sessionId, launchMode);
}

// `/clear` deja el mismo proceso con otro id de sesión: su modo de arranque sigue siendo el mismo.
function carryLaunchMode(fromSessionId: string, toSessionId: string): void {
  if (!launchModeBySession.has(fromSessionId)) return;
  launchModeBySession.set(toSessionId, launchModeBySession.get(fromSessionId));
  launchModeBySession.delete(fromSessionId);
}

// Eventos de sesiones sin pestaña ni entrada de segundo plano mientras hay alguna creación en vuelo: pueden ser de la
// que se está creando, que se liga al volver `createSession` (ver `earlySessionEvents.ts`).
const earlyEvents = new EarlyEventBuffer();

// Reproduce, ya ligada la pestaña, lo que llegó de su sesión antes; `handleEvent` sigue descartando lo de arranque.
function replayEarlyEvents(get: () => WorkbenchState, sessionId: string): void {
  for (const { event, seq } of earlyEvents.take(sessionId, Date.now())) get().handleEvent(sessionId, event, seq);
}

function isStartupEvent(sessionId: string, seq: number | undefined): boolean {
  const startSeq = startSeqBySession.get(sessionId);
  if (startSeq === undefined || seq === undefined) return false;
  if (seq > startSeq) {
    startSeqBySession.delete(sessionId);
    return false;
  }
  return true;
}

// `forkFrom` pendiente de la primera sesión de una pestaña abierta con «Divergir». Mismo motivo para vivir a nivel de
// módulo. Se consume al crear la sesión con éxito, así que solo viaja en el PRIMER `createSession`; si éste falla, el
// reintento lo vuelve a llevar.
const forkFromByTab = new Map<string, NonNullable<NewTabParams['forkFrom']>>();

// Id de la tarea cuya PRIMERA sesión es la de esta pestaña; se consume igual que `forkFromByTab`.
const taskIdByTab = new Map<string, string>();

// Main decide si la sesión se para o queda en segundo plano, y lleva su caducidad. Un id que main ya no sigue (sesión
// parada o sintética) es una ausencia idempotente; cualquier otro fallo se avisa y la pestaña se cierra igual.
async function closeSessionInMain(mage: MageClient, sessionId: string): Promise<boolean> {
  try {
    return (await mage.closeSession(sessionId)).background;
  } catch (err) {
    // Se mira el `message` crudo, que lleva el castellano base antes de la marca (no el texto pintado, que cambia con el idioma).
    const raw = err instanceof Error ? err.message : String(err);
    if (!raw.includes(`Sesion inexistente: ${sessionId}`)) reportActionError(t('errors.workbench.closeSessionFailed'), err, 'chat');
    return false;
  }
}

// Para la sesión de una pestaña que se cierra con «Cerrar y parar». Si main falla, se avisa y la pestaña se cierra igual.
async function stopSessionReportingErrors(mage: MageClient, sessionId: string): Promise<void> {
  try {
    await mage.stop(sessionId);
  } catch (err) {
    reportActionError(t('errors.workbench.closeSessionFailed'), err, 'chat');
  }
}

// La sesión viva de un chat sin conversación que cambia de cuenta era de la cuenta vieja y no tiene turnos. Se olvida
// su estado de motor y se cierra en main; el primer mensaje arranca otra con la cuenta nueva (`ensureSession`).
function dropLiveSessionOfTab(mage: MageClient, set: SetFn, target: { readonly tabId: string; readonly sessionId: string }): void {
  const { tabId, sessionId } = target;
  set((s) => ({
    sessionIdByChat: without(s.sessionIdByChat, tabId),
    statusByChat: without(s.statusByChat, tabId),
    slashCommandsByChat: without(s.slashCommandsByChat, tabId),
    toolsByChat: without(s.toolsByChat, tabId),
    mcpServersByChat: without(s.mcpServersByChat, tabId),
    extensionsByChat: without(s.extensionsByChat, tabId),
    resolvedModelByChat: without(s.resolvedModelByChat, tabId),
    contextUsageByChat: without(s.contextUsageByChat, tabId),
    backgroundTasksByChat: without(s.backgroundTasksByChat, tabId),
    providerUsageByChat: without(s.providerUsageByChat, tabId),
    rateLimitByChat: without(s.rateLimitByChat, tabId),
  }));
  void closeSessionInMain(mage, sessionId);
}

// Chat NUEVO que sigue a la cuenta pulsada: reescribe cuenta, alias y modelo de la pestaña y olvida su config dir
// resuelto (el de la cuenta vieja). Conserva cwd, privacidad y borrador. Solo se llama con el plan 'reassign': no hay
// conversación que migrar. Si había sesión viva (sin turnos), se para.
function reassignNewChat(
  mage: MageClient,
  get: () => WorkbenchState,
  set: SetFn,
  target: { readonly tabId: string; readonly destAccountId: string },
): void {
  const state = get();
  const liveSessionId = state.sessionIdByChat[target.tabId];
  const dest = state.accounts.find((a) => a.id === target.destAccountId);
  if (dest === undefined) throw new Error(`Cuenta destino inexistente al reasignar el chat: ${target.destAccountId}`);
  const catalog = state.modelCatalogByAccount[dest.id]?.map((m) => m.id);
  const reresolve = (): string =>
    resolveDefaultModel({
      lastUsedModel: null,
      accountDefaultModel: dest.defaultModel,
      providerDefaultModel: state.settings.defaultModelByProvider.claude ?? null,
    });
  set((s) => ({
    tabs: s.tabs.map((t) => {
      if (t.id !== target.tabId) return t;
      if (t.provider !== dest.providerId) {
        // Cuenta de OTRO proveedor: el chat pasa a ser de ese proveedor, con su modelo, esfuerzo y modo por defecto.
        // Conservar `provider` lanzaría Codex como Claude.
        const { resolvedConfigDir: _olvidado, effort: _e, ultracode: _u, permissionMode: _p, ...base } = t;
        const fresh = dest.providerId === 'claude'
          ? { provider: 'claude', model: reresolve(), effort: defaultEffortForProvider(state.settings.defaultModelByProvider, 'claude'), permissionMode: state.settings.defaultPermissionMode }
          : newTabForProviderAccount(dest, t.cwd, state.settings);
        return {
          ...base,
          accountId: dest.id,
          accountAlias: dest.alias,
          provider: fresh.provider,
          model: fresh.model,
          ...(fresh.effort === undefined || fresh.effort.length === 0 ? {} : { effort: fresh.effort }),
          ...(fresh.permissionMode === undefined || fresh.permissionMode.length === 0 ? {} : { permissionMode: fresh.permissionMode }),
        };
      }
      const model = t.provider === 'claude' ? modelForReassignedTab(t.model, catalog, reresolve) : t.model;
      const { resolvedConfigDir: _olvidado, ...rest } = t;
      return { ...rest, accountId: dest.id, accountAlias: dest.alias, model };
    }),
  }));
  if (liveSessionId !== undefined) dropLiveSessionOfTab(mage, set, { tabId: target.tabId, sessionId: liveSessionId });
  schedulePersist(mage, get);
}

// Continuar automático: UN intervalo para todas las pestañas y solo mientras alguna lo tenga activado (un
// `setTimeout` de horas no sobrevive a suspender el equipo, un sondeo corto sí). No se persiste: al reiniciar
// Mage no continúa solo.
let autoContinueTimer: ReturnType<typeof setInterval> | null = null;

function clearAutoContinueTimer(): void {
  if (autoContinueTimer === null) return;
  clearInterval(autoContinueTimer);
  autoContinueTimer = null;
}

function syncAutoContinueTimer(get: () => WorkbenchState): void {
  const pending = Object.values(get().rateLimitByChat).some((notice) => notice.autoContinue === true);
  if (!pending) {
    clearAutoContinueTimer();
    return;
  }
  if (autoContinueTimer === null) autoContinueTimer = setInterval(() => runAutoContinue(get), AUTO_CONTINUE_POLL_MS);
}

// Envía «Continúa» a cada pestaña marcada cuyo límite ya se restableció. `sendMessageToTab` retira la marca: cada
// límite dispara una sola vez y el intervalo se apaga al quedar ninguna.
function runAutoContinue(get: () => WorkbenchState): void {
  const state = get();
  const now = Date.now();
  for (const [tabId, notice] of Object.entries(state.rateLimitByChat)) {
    const tab = state.tabs.find((t) => t.id === tabId);
    if (tab === undefined) continue;
    const resetsAtMs = effectiveResetMs(notice, state.usageByAccount[tab.accountId]);
    if (!shouldAutoContinue({ now, notice, status: state.statusByChat[tabId], resetsAtMs })) continue;
    void state.sendMessageToTab(tabId, AUTO_CONTINUE_TEXT);
  }
  syncAutoContinueTimer(get);
}

// Diálogos de confianza EN VUELO, por carpeta: no es estado de UI (lo que se pinta es `trustRequests`), es la promesa
// que espera a que el usuario conteste. Por CARPETA y no por pestaña: dos pestañas del mismo proyecto preguntan una
// vez y las dos arrancan —o no— con la misma respuesta.
const trustAnswersInFlight = new Map<string, { readonly promise: Promise<boolean>; readonly answer: (granted: boolean) => void }>();

// Frontera de confianza en el renderer: PREGUNTA antes de arrancar, para que el usuario vea un diálogo en vez de un
// error. Quien decide de verdad es main (la guarda de `SessionCreate`), que no se fía de que esto se haya
// ejecutado; esto es la cortesía, no la cerradura.
async function ensureFolderTrusted(
  mage: MageClient,
  get: () => WorkbenchState,
  set: (partial: Partial<WorkbenchState> | ((s: WorkbenchState) => Partial<WorkbenchState>)) => void,
  tab: Tab,
): Promise<void> {
  if (!(await requestFolderTrust(mage, set, tab))) throw new Error(`Carpeta no autorizada: ${tab.cwd}`);
}

// ¿Es de confianza la carpeta de la pestaña? Si no lo es, abre el diálogo (uno por carpeta aunque pregunten dos a la
// vez) y espera la respuesta. Lo usan el arranque de sesión y git.
async function requestFolderTrust(
  mage: MageClient,
  set: (partial: Partial<WorkbenchState> | ((s: WorkbenchState) => Partial<WorkbenchState>)) => void,
  tab: Tab,
): Promise<boolean> {
  if (await mage.isFolderTrusted({ cwd: tab.cwd, accountDir: tab.accountId })) return true;
  const pending = trustAnswersInFlight.get(tab.cwd);
  if (pending !== undefined) return pending.promise;
  let answer!: (granted: boolean) => void;
  const promise = new Promise<boolean>((resolve) => {
    answer = resolve;
  });
  trustAnswersInFlight.set(tab.cwd, { promise, answer });
  set((s) => ({ trustRequests: [...s.trustRequests, tab.cwd] }));
  return promise;
}

// Carpetas a las que git ya preguntó la confianza en esta ejecución (una vez). Si el usuario dijo que no, no se le
// vuelve a preguntar hasta reiniciar; el agente, al arrancar, sí pregunta.
const gitTrustAsked = new Set<string>();

// `Bash` con `gh pr create` en vuelo, por `tabId:toolUseId`: su resultado trae la URL del PR.
const prCreateToolUses = new Set<string>();

export interface GitView {
  readonly snapshot: GitSnapshot;
  // Ramas y commits se leen bajo demanda (al abrir el selector o el panel), no con cada refresco del estado.
  readonly refs: GitRefs | null;
  readonly log: readonly GitCommit[] | null;
  readonly busy: GitActionKind | null; // la acción de escritura en curso en esa carpeta
  readonly error: string | null; // la última acción que falló, con el mensaje de main
}

// Vista nueva tras releer el estado: ramas, commits, la acción en curso y el fallo de la última acción se conservan
// mientras siga habiendo repo (el fallo solo lo borra la siguiente acción o cerrarlo).
function keepLoadedGit(previous: GitView | undefined, snapshot: GitSnapshot): GitView {
  const kept = snapshot.kind === 'repo' ? previous : undefined;
  return { snapshot, refs: kept?.refs ?? null, log: kept?.log ?? null, busy: kept?.busy ?? null, error: kept?.error ?? null };
}

// Carpeta y parámetros de git de una pestaña cuyo estado ya se leyó y es un repo; null en otro caso.
function gitTargetOf(state: WorkbenchState, tabId: string): { readonly cwd: string; readonly params: GitParams } | null {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined || tab.cwd.length === 0 || state.gitByCwd[tab.cwd]?.snapshot.kind !== 'repo') return null;
  return { cwd: tab.cwd, params: { cwd: tab.cwd, accountDir: tab.accountId } };
}

function patchGitView(state: WorkbenchState, cwd: string, patch: Partial<GitView>): Partial<WorkbenchState> {
  const view = state.gitByCwd[cwd];
  return view === undefined ? {} : { gitByCwd: { ...state.gitByCwd, [cwd]: { ...view, ...patch } } };
}

// Por qué no se puede lanzar la acción en esa carpeta (null si se puede). Cuenta cualquier pestaña del agente trabajando en ella.
function gitRefusalOf(state: WorkbenchState, cwd: string, action: GitAction): string | null {
  const view = state.gitByCwd[cwd];
  if (view?.snapshot.kind !== 'repo') return null;
  const turnActive = state.tabs.some((t) => t.cwd === cwd && isTurnLive(state.statusByChat[t.id]));
  return gitActionRefusal(action, { snapshot: view.snapshot, refs: view.refs, turnActive, busy: view.busy, worktree: worktreeOfCwd(cwd) !== null });
}

// Tras una acción (con o sin éxito) se relee el estado y solo lo que la interfaz ya había cargado: no se piden ramas
// ni commits que nadie está mirando.
async function reloadGitAfterAction(get: () => WorkbenchState, tabId: string, cwd: string): Promise<void> {
  await get().refreshGit(tabId);
  const view = get().gitByCwd[cwd];
  await Promise.all([view?.refs ? get().loadGitRefs(tabId) : undefined, view?.log ? get().loadGitLog(tabId) : undefined]);
}

export const COMMIT_PROMPT =
  'Haz commit de los cambios pendientes con un mensaje descriptivo. Revisa el diff antes y no incluyas ficheros que no deban ir.';

export function isTurnLive(status: string | undefined): boolean {
  return status === 'streaming' || status === 'needs_permission';
}

// Deja un prompt en el input SIN enviarlo. Lo que el usuario ya tuviera escrito se conserva: el prompt va detrás.
function insertPromptIntoDraft(get: () => WorkbenchState, tabId: string, prompt: string): void {
  const draft = get().draftByChat[tabId];
  const text = draft === undefined || draft.text.trim().length === 0 ? prompt : `${draft.text.trimEnd()}\n\n${prompt}`;
  get().setDraft(tabId, { text, attachments: draft?.attachments ?? [], mentions: draft?.mentions ?? [], documents: draft?.documents ?? [], quotes: draft?.quotes ?? [] });
}

// Arranca (o reanuda) la sesión del CLI de una pestaña y deja su id en el estado. Está fuera de la acción
// `ensureSession` para que la guarda de reentrada pueda memoizar ESTA promesa entera.
async function createSessionFor(
  mage: MageClient,
  get: () => WorkbenchState,
  set: (partial: Partial<WorkbenchState> | ((s: WorkbenchState) => Partial<WorkbenchState>)) => void,
  tabId: string,
): Promise<string> {
    const tab = get().tabs.find((t) => t.id === tabId);
    if (tab === undefined) throw new Error(`Pestana inexistente: ${tabId}`);
    // Antes de arrancar nada la carpeta tiene que estar autorizada: arrancar y luego preguntar sería preguntar tarde
    // (el CLI ya habría leído los hooks del proyecto).
    await ensureFolderTrusted(mage, get, set, tab);
    // Una conversación nueva en la raíz de un repo trabaja en su worktree, y una que ya vivía en uno lo recrea si se
    // archivó. El cwd cambia ANTES de arrancar: la transcripción nace allí.
    await prepareWorktree(mage, get, set, tabId);
    const projectId = projectForRow({ kind: 'tab', tab }, get().settings.chatProjects, get().sessionIdByChat)?.id;
    const forkFrom = forkFromByTab.get(tabId);
    const taskId = taskIdByTab.get(tabId);
    // Claude: un nombre puesto sin sesión viva sale con el arranque (`-n`, que con `--resume` también lo escribe).
    const launchTitle = tab.provider === CLAUDE_PROVIDER_ID ? tab.pendingCliTitle : undefined;
    const launchMode = isPermissionMode(tab.permissionMode) ? tab.permissionMode : undefined;
    const { sessionId, configDir, workspaceWarning, startSeq } = await mage.createSession({
      accountDir: tab.accountId,
      model: tab.model,
      provider: tab.provider,
      cwd: get().tabs.find((t) => t.id === tabId)?.cwd ?? tab.cwd,
      ...(tab.resumeSessionId === undefined ? {} : { resumeSessionId: tab.resumeSessionId }),
      ...(tab.effort === undefined ? {} : { effort: tab.effort }),
      ...(tab.provider === 'claude' && tab.ultracode === true ? { ultracode: true } : {}),
      ...(offersResumeOnReset(tab, get().accounts) && tab.resumeOnReset === true ? { resumeOnReset: true } : {}),
      ...(tab.maxBudgetUsdCents === undefined ? {} : { maxBudgetUsdCents: tab.maxBudgetUsdCents }),
      ...(launchMode === undefined ? {} : { permissionMode: launchMode }),
      ...(projectId === undefined ? {} : { projectId }),
      ...(forkFrom === undefined ? {} : { forkFrom }),
      ...(taskId === undefined ? {} : { taskId }),
      ...(launchTitle === undefined ? {} : { title: launchTitle }),
    });
    startSeqBySession.set(sessionId, startSeq);
    rememberLaunchMode(get(), sessionId, launchMode);
    forkFromByTab.delete(tabId);
    taskIdByTab.delete(tabId);
  // La pestaña puede haberse CERRADO mientras iba la creación de la sesión: sin esta guarda se resucitaba
  // `sessionIdByChat` de una pestaña que ya no existe y el CLI se quedaba sin nadie que lo parase.
  if (get().tabs.find((t) => t.id === tabId) === undefined) {
    earlyEvents.take(sessionId, Date.now());
    await mage.stop(sessionId).catch(() => undefined);
    throw new Error(`La pestana se cerro mientras arrancaba su sesion: ${tabId}`);
  }
    // Guarda el config dir en la pestaña (localiza sus transcripciones y su memoria, y se persiste). El nombre que salió
    // con el arranque ya no está pendiente, si no lo cambiaron mientras tanto.
    set((s) => ({
      sessionIdByChat: { ...s.sessionIdByChat, [tabId]: sessionId },
      tabs: s.tabs.map((t) => (t.id === tabId ? launchedTab(t, configDir, launchTitle) : t)),
    }));
    replayEarlyEvents(get, sessionId);
    if (workspaceWarning !== undefined) patchBlocks(set, tabId, blocks => [...blocks, { kind: 'system', id: nextBlockId(), text: renderLocalized(t, workspaceWarning) }]);
    // Runtime propio: el nombre puesto antes de que hubiera sesion se manda ahora por el control (Claude lo llevó en `-n`).
    const pendingTitle = get().tabs.find((t) => t.id === tabId)?.pendingCliTitle;
    if (pendingTitle !== undefined && runsOnMageRuntime(tab.provider)) renameLiveSession(mage, get, set, { tabId, sessionId, title: pendingTitle });
    schedulePersist(mage, get); // ya hay sesión viva: se persiste su id para poder reanudar
    // Una conversación NUEVA estrena aquí su `sessionId`: antes no había a qué asociar sus preferencias.
    persistConversationPrefs(mage, get(), tabId);
    // El proyecto guarda el id de la CONVERSACIÓN, que es el que usa el historial. En Codex y agy aún no existe: lo
    // guarda `handleEvent` cuando llega el hilo.
    if (projectId !== undefined) get().assignChatProject(conversationIdOfTab(tab, sessionId), tabId, projectId);
  return sessionId;
}

// Auto-título: el primer PROMPT de una pestaña sin título elegido. Ni un comando «/» ni un mensaje posterior a otro
// prompt real titulan.
function shouldAutoTitle(tab: Tab, blocks: readonly Block[], text: string): boolean {
  if (!isPlaceholderTitle(tab.title) || isSlashCommandText(text)) return false;
  return !blocks.some((b) => b.kind === 'user' && !isSlashCommandText(b.text) && classifySystemWrapper(b.text).kind !== 'command');
}

// `/rename` resuelto por el CLI: la pestaña toma el nombre en cuanto llega su salida, esté o no en marcha un turno.
// Sin nombre legible en la salida se relee la transcripción, que trae el `custom-title` y lo aplica `useTranscriptLifecycle`.
function applyCliRename(get: () => WorkbenchState, tabId: string, output: { readonly args: string; readonly text: string }): void {
  const title = renamedTitleFrom(output);
  if (title === null) {
    transcriptStoreForTab(tabId).getState().refresh();
    return;
  }
  get().renameTab(tabId, title);
}

// Solo la ventana principal adopta las sesiones del host que ya existían al arrancar. Un fallo se dice, no rompe el arranque.
async function adoptHostSessionsIfMain(mage: MageClient, get: () => WorkbenchState): Promise<void> {
  try {
    const windows = await mage.listWindows();
    if (windows.find((w) => w.isCurrent)?.windowId !== MAIN_WINDOW_ID) return;
    for (const session of await mage.listAdoptableSessions()) await get().adoptLiveSession(session);
  } catch (err) {
    console.warn('No se pudieron listar las sesiones del host:', describeError(err));
  }
}

// Tras mover la última pestaña, una ventana secundaria vacía se cierra. Un fallo se dice y deja la ventana abierta: el movimiento ya está hecho.
async function closeWindowIfEmptyAfterMove(mage: MageClient, get: () => WorkbenchState): Promise<void> {
  const remainingTabs = get().tabs.length;
  if (remainingTabs > 0) return;
  try {
    const current = (await mage.listWindows()).find((w) => w.isCurrent);
    // Sin ventana actual en la lista se trata como principal: ante la duda no se cierra.
    const isMainWindow = current === undefined || current.windowId === MAIN_WINDOW_ID;
    if (shouldCloseWindowAfterMove({ remainingTabs, isMainWindow })) await mage.closeWindow();
  } catch (err) {
    console.warn('No se pudo cerrar la ventana que se quedó vacía:', describeError(err));
  }
}

// Pestañas con un rewind pedido desde aquí: su `conversation_rewound` ya lo trata `applyRewind` con la proyección.
const rewindsInFlight = new Set<string>();

// Pestañas adoptadas del host. Hasta hidratarse solo tienen lo que llegó en vivo. No se poda al cerrar (los ids no se reutilizan).
const adoptedTabIds = new Set<string>();

// Alta de la pestaña adoptada SIN robar el foco: entra en el panel enfocado pero ni su pestaña activa ni la cuenta
// activa cambian. Sin ninguna pestaña, pasa a ser la activa.
function addBackgroundTab(s: WorkbenchState, tab: Tab): Partial<WorkbenchState> {
  if (s.activeTabId === '') return { tabs: [...s.tabs, tab], activeTabId: tab.id, splitLayout: singleLeaf(tab.id) };
  const path = findLeafPath(s.splitLayout, s.activeTabId) ?? firstLeafPath(s.splitLayout);
  const layout = addTabToLeaf(s.splitLayout, path, tab.id);
  return { tabs: [...s.tabs, tab], splitLayout: activateTab(layout, s.activeTabId) };
}

// Deshace el alta de una pestaña adoptada cuyo `attachSession` falló: como `closeTab`, pero sin cerrar la
// sesión de main (sigue viva para la terminal).
function removeAdoptedTab(set: SetFn, tabId: string): void {
  adoptedTabIds.delete(tabId);
  disposeTranscriptStore(tabId);
  set((s) => {
    const activeTabId = s.activeTabId === tabId ? nextActiveAfterClose(s.tabs, s.splitLayout, tabId) : s.activeTabId;
    return {
      tabs: s.tabs.filter((t) => t.id !== tabId),
      activeTabId,
      splitLayout: reconcileSplitLayoutAfterClose(s.splitLayout, tabId, activeTabId),
      ...clearedSessionState(s, tabId),
    };
  });
}

function clearedSessionState(s: WorkbenchState, tabId: string): Partial<WorkbenchState> {
  return {
    sessionIdByChat: without(s.sessionIdByChat, tabId),
    blocksByChat: without(s.blocksByChat, tabId),
    statusByChat: without(s.statusByChat, tabId),
    pendingByChat: without(s.pendingByChat, tabId),
    elicitationsByChat: without(s.elicitationsByChat, tabId),
  };
}

// Una sesión viva del host entra como pestaña. `sessionIdByChat` se pone ANTES de pedir la instantánea para que los
// eventos que lleguen entretanto ya se enruten a la pestaña. Nunca crea otra sesión.
async function adoptLiveSessionInto(mage: MageClient, get: () => WorkbenchState, set: SetFn, session: AdoptableSession): Promise<void> {
  const target = adoptionTarget(get(), session);
  if (target.kind === 'bound') return;
  const account = get().accounts.find((a) => a.id === session.accountId);
  if (account === undefined) {
    console.warn('Sesión del host de una cuenta que esta ventana no conoce:', session.accountId);
    return;
  }
  const isNew = target.kind === 'new';
  let tabId = isNew ? '' : target.tabId;
  if (isNew) {
    advanceTabSeqPast(get().tabs);
    const tab = adoptedTab(session, { tabId: nextTabId(), accountAlias: account.alias, title: session.title ?? deriveTitle(session.cwd), nowMs: Date.now() });
    tabId = tab.id;
    set((s) => addBackgroundTab(s, tab));
  }
  set((s) => ({ sessionIdByChat: { ...s.sessionIdByChat, [tabId]: session.sessionId } }));
  adoptedTabIds.add(tabId);
  let snapshot: ConversationSnapshot;
  try {
    snapshot = await mage.attachSession(session.sessionId);
  } catch (err) {
    console.warn('No se pudo adoptar la sesión del host:', describeError(err));
    if (isNew) removeAdoptedTab(set, tabId);
    else set((s) => ({ sessionIdByChat: without(s.sessionIdByChat, tabId) }));
    return;
  }
  // El turno en marcha cuenta desde cuando lo vio empezar main; sin ese dato (main anterior), la línea no da cifra.
  const status = chatStatusOf(snapshot.state);
  const turnStart = isTurnLive(status) ? (snapshot.turnStartedAtMs ?? null) : null;
  set((s) => ({ statusByChat: { ...s.statusByChat, [tabId]: status }, turnStartByChat: withTurnStart(s.turnStartByChat, tabId, turnStart) }));
  for (const event of snapshotEvents(snapshot)) get().handleEvent(session.sessionId, event);
  // El nombre que dio la creadora: en Claude el CLI ya nació con él (`-n`), así que solo es el título local.
  if (isNew && session.title !== undefined) get().renameTab(tabId, session.title);
  placeAdoptedTab(get, session, tabId);
  schedulePersist(mage, get);
}

// Una conversación independiente entra en su proyecto (sin id de conversación todavía, en Codex y agy, lo apunta su
// `session_init`) y, si la lanzó el usuario desde su tarjeta, queda enfocada con su cuenta.
function placeAdoptedTab(get: () => WorkbenchState, session: AdoptableSession, tabId: string): void {
  const tab = get().tabs.find((candidate) => candidate.id === tabId);
  if (tab === undefined) return;
  if (session.projectId !== undefined) get().assignChatProject(conversationIdOfTab(tab, session.sessionId), tabId, session.projectId);
  if (session.focus === true) activateTabWithAccount(get, tab);
}

function activateTabWithAccount(get: () => WorkbenchState, tab: Tab): void {
  if (get().activeAccountId !== tab.accountId) get().setActiveAccount(tab.accountId);
  get().setActiveTab(tab.id);
}

// «Abrir conversación» de una tarjeta lanzada: su pestaña si sigue abierta; si se cerró, se reabre desde el historial.
async function openLaunchedConversationInto(get: () => WorkbenchState, conversationId: string): Promise<void> {
  const { tabs, sessionIdByChat } = get();
  const tab = tabs.find((candidate) => conversationIdOfTab(candidate, sessionIdByChat[candidate.id]) === conversationId);
  if (tab !== undefined) {
    activateTabWithAccount(get, tab);
    return;
  }
  try {
    await openConversationById(get, conversationId);
  } catch (err: unknown) {
    reportActionError(t('errors.workbench.openLaunchedFailed'), err, 'chat');
  }
}

// Una subsesión del MCP no abre pestaña: la ventana se engancha a su sesión para recibir sus eventos y la apunta en
// `backgroundSessions`. La entrada va ANTES de la instantánea, para que los eventos de entretanto no se pierdan.
async function trackDelegatedSession(mage: MageClient, get: () => WorkbenchState, set: SetFn, session: AdoptableSession): Promise<void> {
  if (get().backgroundSessions[session.sessionId] !== undefined) return;
  if (!get().accounts.some((a) => a.id === session.accountId)) {
    console.warn('Subsesión de una cuenta que esta ventana no conoce:', session.accountId);
    return;
  }
  set((s) => ({ backgroundSessions: { ...s.backgroundSessions, [session.sessionId]: delegatedBackgroundEntry(session, 'working', Date.now()) } }));
  let snapshot: ConversationSnapshot;
  try {
    snapshot = await mage.attachSession(session.sessionId);
  } catch (err) {
    console.warn('No se pudo seguir la subsesión del MCP:', describeError(err));
    set((s) => ({ backgroundSessions: without(s.backgroundSessions, session.sessionId) }));
    return;
  }
  const state = backgroundStateOf(snapshot);
  set((s) => {
    const current = s.backgroundSessions[session.sessionId];
    return current === undefined ? {} : { backgroundSessions: { ...s.backgroundSessions, [session.sessionId]: { ...current, state } } };
  });
}

// Una subsesión sin pestaña pasa a pestaña ACTIVA enganchada a su sesión viva. La instantánea repone permisos y
// preguntas pendientes. Nunca crea otra sesión ni corta la que hay.
// Contesta una tarjeta «Lanzar»: apunta lo pedido hasta que llegue su resultado y, si main falla, la devuelve al
// formulario con el motivo.
async function answerLaunchCard(set: SetFn, childId: string, request: { readonly kind: LaunchRequest; readonly call: () => Promise<void> }): Promise<void> {
  set((s) => ({ launchCards: patchLaunchCard(s.launchCards, childId, { requested: request.kind, error: null }) }));
  try {
    await request.call();
  } catch (err: unknown) {
    set((s) => ({ launchCards: patchLaunchCard(s.launchCards, childId, { requested: null, error: t('chat.launchCard.failed', { reason: describeError(err) }) }) }));
  }
}

async function openDelegatedSessionInto(mage: MageClient, get: () => WorkbenchState, set: SetFn, sessionId: string): Promise<boolean> {
  const entry = get().backgroundSessions[sessionId];
  if (entry?.hostSession === undefined) throw new Error(`No hay ninguna subsesión sin pestaña con la sesión ${JSON.stringify(sessionId)}`);
  set((s) => ({ backgroundSessions: without(s.backgroundSessions, sessionId) }));
  await adoptLiveSessionInto(mage, get, set, delegatedSessionToOpen(entry));
  const tabId = tabIdForSession(get(), sessionId);
  if (tabId === null) {
    await get().loadConversationHistory();
    return false;
  }
  if (entry.awaitingCreator === true) set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, awaitingCreator: true } : t)) }));
  get().setActiveTab(tabId);
  get().focusPrompt();
  return true;
}

function launchedTab(tab: Tab, configDir: string, launchTitle: string | undefined): Tab {
  const launched = { ...tab, resolvedConfigDir: configDir };
  return launchTitle !== undefined && tab.pendingCliTitle === launchTitle ? withoutPendingCliTitle(launched) : launched;
}

function setPendingCliTitle(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string, title: string): void {
  set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, pendingCliTitle: title } : t)) }));
  schedulePersist(mage, get);
}

// Renombra la conversación viva (Claude o runtime propio) por el control del motor (escribe `custom-title`), también
// con un turno en marcha. Si main no puede (la sesión ya no está o el motor lo rechaza), el nombre queda pendiente para
// el siguiente arranque, salvo que otro posterior lo haya pisado.
function renameLiveSession(mage: MageClient, get: () => WorkbenchState, set: SetFn, target: { readonly tabId: string; readonly sessionId: string; readonly title: string }): void {
  const { tabId, sessionId, title } = target;
  if (get().tabs.find((t) => t.id === tabId)?.pendingCliTitle !== undefined) set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? withoutPendingCliTitle(t) : t)) }));
  mage.renameSession({ sessionId, title }).catch((err: unknown) => {
    console.warn(`No se pudo renombrar la conversación en el motor (${tabId}):`, describeError(err));
    if (get().tabs.find((t) => t.id === tabId)?.title === title) setPendingCliTitle(mage, get, set, tabId, title);
  });
}

function withoutPendingCliTitle(tab: Tab): Tab {
  const { pendingCliTitle: _sent, ...rest } = tab;
  return rest;
}

export function createWorkbenchStore(mage: MageClient) {
  // Un store nuevo invalida la escritura pendiente del anterior: ese temporizador apunta al `getState` y al cliente del
  // store viejo. Es la única puerta por la que pasan todos los stores.
  cancelPendingPersist();
  // Mismo motivo: el intervalo del continuar automático lee el `get` del store anterior.
  clearAutoContinueTimer();
  adoptedTabIds.clear();
  gitTrustAsked.clear();
  resetPrActionsState();
  resetPrPanelState();
  prCreateToolUses.clear();
  // Los ajustes reales ya están en el store (los cargó `init`): hasta entonces no se asignan acentos.
  let settingsReady = false;
  // `api` es el store QUE SE ESTÁ CREANDO. Se suscribe a sí mismo: con el singleton global, un store creado con un
  // cliente de pruebas cablearía el espejo del widget contra el store real de la app.
  const store = create<WorkbenchState>((set, get, api) => ({
    accounts: [],
    tabs: [],
    activeAccountId: '',
    activeTabId: '',
    newTabAnchorTabId: null,
    splitLayout: singleLeaf(''),
    context: CONTEXT_PLACEHOLDER,
    newTabOpen: false,
    accountSwitchPrompt: null,
    settingsOpen: false,
    toolDialog: null,
    viewStates: {},
    workspaceReady: false,
    settingsSection: null,
    settingsIntent: null,
    releaseNotesVersion: null,
    appVersion: '',
    isMainWindow: false,
    agentDetection: null,
    agentsChecking: false,
    settings: DEFAULT_APP_SETTINGS,
    promptFocusToken: 0,
    documentTarget: null,

    usageByAccount: {},
    usageErrorByAccount: {},
    agyUsageByAccount: {},
    providerUsageByChat: {},
    lastTurnUsageByChat: {},
    permissionModes: null,
    agyPermissionModes: null,
    status: null,

    blocksByChat: {},
    sessionIdByChat: {},
    alwaysPromptByChat: {},
    streamingIdByChat: {},
    statusByChat: {},
    pendingByChat: {},
    lockByChat: {},
    lockReclaimedByChat: {},
    missingConversationByChat: {},
    turnStartByChat: {},
    lastActivityByChat: {},
    stoppingByChat: {},
    stoppedTurnByChat: {},
    unseenTurnByChat: {},
    slashCommandsByChat: {},
    modelCatalogByAccount: {},
    skillChangesByAccount: {},
    subagentsByChat: {},
    contextUsageByChat: {},
    backgroundTasksByChat: {},
    toolsByChat: {},
    extensionsByChat: {},
    activitySubagentByChat: {},
    discardedBranchByChat: {},
    openedFromChatByChat: {},
    highlightedSessionId: null,
    locatedTabId: null,
    gitByCwd: {},
    draftByChat: {},
    queuedByChat: {},
    steeringByChat: {},
    notSteerableByChat: {},
    resolvedModelByChat: {},
    scratchDir: null,
    scratchRoots: [],
    rateLimitByChat: {},
    trustRequests: [],
    mcpServersByChat: {},
    conversationHistory: [],
    allConversationHistory: [],
    elicitationsByChat: {},
    backgroundSessions: {},
    launchCards: {},
    sidebarFilter: EMPTY_SIDEBAR_FILTER,
    settingsLoaded: false,
    setSidebarFilter: (filter) => set({ sidebarFilter: filter }),
    closePromptOpen: false,
    closeTabPrompt: null,
    updateState: IDLE_UPDATE_STATE,
    updatePromptVersion: null,

    // Cambiar de cuenta refresca su uso (cacheado en main; barato) para reflejarlo al instante.
    setActiveAccount: (accountId) => {
      set({ activeAccountId: accountId });
      void get().refreshUsage(accountId);
      void get().loadConversationHistory(); // refresca el historial de la nueva cuenta activa
    },

    requestAccountSwitch: (destAccountId) => {
      const state = get();
      const tab = state.tabs.find((t) => t.id === state.activeTabId);
      const plan = planAccountSwitch({
        activeTab: tab,
        status: state.statusByChat[state.activeTabId],
        liveSessionId: state.sessionIdByChat[state.activeTabId],
        destAccountId,
        destLoggedIn: state.accounts.find((a) => a.id === destAccountId)?.loginStatus === 'logged_in',
        hasBlocks: hasConversationBlocks(state.blocksByChat[state.activeTabId] ?? []),
        ownerMissing: tab !== undefined && pinnedAccountMissing(tab, state.accounts),
      });
      if (plan === 'ask' && tab !== undefined) {
        set({ accountSwitchPrompt: { tabId: tab.id, destAccountId, sourceAccountId: tab.accountId } });
        return;
      }
      if (plan === 'reassign' && tab !== undefined) reassignNewChat(mage, get, set, { tabId: tab.id, destAccountId });
      get().setActiveAccount(destAccountId);
      // El turno sigue en su cuenta; en la destino se empieza de cero.
      if (plan === 'switch-and-new-chat') void get().createConversation();
    },

    closeAccountSwitchPrompt: () => set({ accountSwitchPrompt: null }),

    openActivity: (tabId, subagentToolUseId) => {
      set((s) => ({
        activitySubagentByChat:
          subagentToolUseId === null ? without(s.activitySubagentByChat, tabId) : { ...s.activitySubagentByChat, [tabId]: subagentToolUseId },
      }));
      // Import dinámico: `panelLayoutStore` importa este módulo (ver docs/arquitectura/interfaz.md#invariantes-y-trampas).
      void import('./panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().revealPanelById('activity'));
    },

    refreshGit: async (tabId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab === undefined || tab.cwd.length === 0) return;
      const params = { cwd: tab.cwd, accountDir: tab.accountId };
      try {
        const snapshot = await mage.gitStatus(params);
        // Solo el estado: lo ya leido de ramas y commits se conserva mientras siga habiendo repo.
        set((s) => ({ gitByCwd: { ...s.gitByCwd, [tab.cwd]: keepLoadedGit(s.gitByCwd[tab.cwd], snapshot) } }));
        // Repo en una carpeta sin confianza: se pregunta UNA vez con el diálogo de siempre.
        if (snapshot.kind === 'untrusted' && !gitTrustAsked.has(tab.cwd)) {
          gitTrustAsked.add(tab.cwd);
          if (await requestFolderTrust(mage, set, tab)) await get().refreshGit(tabId);
        }
      } catch (err) {
        // Sin estado nuevo la fila se queda como estaba (o sin chips): peor, pero no roto.
        console.warn('No se pudo leer el estado de git:', describeError(err));
      }
    },

    loadGitRefs: async (tabId) => {
      const target = gitTargetOf(get(), tabId);
      if (target === null) return;
      try {
        const refs = await mage.gitRefs(target.params);
        set((s) => patchGitView(s, target.cwd, { refs }));
      } catch (err) {
        // Sin ramas nuevas el selector se queda con la rama actual: peor, pero no roto.
        console.warn('No se pudieron leer las ramas de git:', describeError(err));
      }
    },

    loadGitLog: async (tabId) => {
      const target = gitTargetOf(get(), tabId);
      if (target === null) return;
      try {
        const log = await mage.gitLog(target.params);
        set((s) => patchGitView(s, target.cwd, { log }));
      } catch (err) {
        console.warn('No se pudieron leer los commits de git:', describeError(err));
      }
    },

    runGitAction: async (tabId, action) => {
      const target = gitTargetOf(get(), tabId);
      if (target === null) return;
      // Revalida lo que la interfaz ya aplicó (las reglas de las acciones): el modelo es el mismo.
      const refusal = gitRefusalOf(get(), target.cwd, action);
      if (refusal !== null) {
        set((s) => patchGitView(s, target.cwd, { error: refusal })); // el panel Git lo pinta; quien lanzó la acción no lo repite
        throw new Error(refusal);
      }
      set((s) => patchGitView(s, target.cwd, { busy: action.kind, error: null }));
      let error: string | null = null;
      try {
        await mage.gitAction({ ...target.params, action });
      } catch (err) {
        error = describeError(err); // se guarda en la vista y se vuelve a lanzar abajo, tras releer el estado
      }
      set((s) => patchGitView(s, target.cwd, { busy: null }));
      await reloadGitAfterAction(get, tabId, target.cwd);
      if (error === null) return;
      const failed = error;
      set((s) => patchGitView(s, target.cwd, { error: failed }));
      throw new Error(failed);
    },

    dismissGitError: (tabId) => {
      const cwd = get().tabs.find((t) => t.id === tabId)?.cwd ?? '';
      set((s) => patchGitView(s, cwd, { error: null }));
    },

    insertCommitPrompt: (tabId) => insertPromptIntoDraft(get, tabId, COMMIT_PROMPT),

    // La elección se guarda en el espacio de trabajo: sin persistir, un reinicio la devolvería al valor por defecto.
    setWorktreeOff: (tabId, off) => {
      set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, worktreeOff: off } : t)) }));
      schedulePersist(mage, get);
    },

    mergeBaseIntoWorktree: async (tabId, base) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab === undefined) throw new Error(`Pestana inexistente: ${tabId}`);
      const result = await mage.worktreeMergeBase({ cwd: tab.cwd, accountDir: tab.accountId, base });
      await get().refreshGit(tabId);
      return result;
    },

    // PR y CI: estado y acciones en `prActions.ts`.
    prByTab: {},
    ghRunsByTab: {},
    ciFixOfferByTab: {},
    ...createPrActions({
      mage,
      get,
      set,
      persistTabs: () => schedulePersist(mage, get),
      persistSettings: () => scheduleSettingsPersist(mage, get),
      sendToTab: (tabId, text) => get().sendMessageToTab(tabId, text),
      archiveTab: (tabId) => get().closeTab(tabId),
    }),
    prPanelByTab: {},
    prDetailByKey: {},
    prDiffByKey: {},
    prCatalog: [],
    prMergeOptionsByRepo: {},
    ...createPrPanelActions({
      mage,
      get,
      set,
      insertPrompt: (tabId, prompt) => insertPromptIntoDraft(get, tabId, prompt),
    }),

    setActiveTab: (tabId) => {
      // `activeTabId` es el panel ENFOCADO y ningún tabId aparece dos veces en el árbol. La guarda vive aquí y no en cada
      // llamador (TabBar, widget, jump list, historial…): todos pasan por esta acción.
      const { activeTabId, splitLayout } = get();
      if (tabId === activeTabId) return;
      // Si la pestaña YA es visible en un panel, solo cambia el foco y se ACTIVA dentro de su propia barra (así cada
      // panel recuerda cuál de sus pestañas enseña); no se toca el árbol. Mirarla borra su «Tu turno» (las dos ramas).
      if (findLeafPath(splitLayout, tabId) !== null) {
        set((s) => ({ activeTabId: tabId, splitLayout: activateTab(splitLayout, tabId), unseenTurnByChat: clearUnseenTurn(s.unseenTurnByChat, tabId) }));
        schedulePersist(mage, get);
        return;
      }
      // No estaba en ningún panel: entra en la barra del panel ENFOCADO.
      const destino = findLeafPath(splitLayout, activeTabId) ?? firstLeafPath(splitLayout);
      set((s) => ({ activeTabId: tabId, splitLayout: addTabToLeaf(splitLayout, destino, tabId), unseenTurnByChat: clearUnseenTurn(s.unseenTurnByChat, tabId) }));
      schedulePersist(mage, get);
    },

    // Cierra una pestaña: para su sesión (sin procesos huérfanos) y limpia su estado de motor. Si el agente está
    // trabajando o esperando un permiso, cerrar NO corta el trabajo: la sesión queda viva en segundo plano y la
    // conversación sale marcada en el panel de Conversaciones (`backgroundSessions`). Lo decide main en un solo paso,
    // con la cola descartada; aquí queda la fila que se pinta.
    // Se ESPERA a que el CLI pare: borrar o mover la conversación justo después necesita que nadie siga escribiendo su
    // .jsonl (con `void`, en Windows el borrado fallaba contra un proceso vivo).
    closeTab: async (tabId, options) => {
      const sessionId = get().sessionIdByChat[tabId];
      const tab = get().tabs.find((t) => t.id === tabId);
      const keptAlive = sessionId !== undefined && (await closeSessionInMain(mage, sessionId));
      // «Cerrar y parar»: main la habría dejado en segundo plano; se para como al migrar una pestaña.
      if (keptAlive && options?.stop === true) await stopSessionReportingErrors(mage, sessionId);
      const background = keptAlive && options?.stop !== true;
      if (background && sessionId !== undefined && tab !== undefined) {
        const entry: BackgroundSession = {
          sessionId,
          conversationId: conversationIdOfTab(tab, sessionId),
          title: tab.title,
          accountId: tab.accountId,
          state: get().statusByChat[tabId] === 'needs_permission' ? 'needs_action' : 'working',
          sinceMs: Date.now(),
        };
        set((s) => ({ backgroundSessions: { ...s.backgroundSessions, [sessionId]: entry } }));
      }
      // Su almacén de transcripción (con el oyente del canal y las entradas ya leídas) se libera con el resto de su
      // estado por pestaña.
      disposeTranscriptStore(tabId);
      taskIdByTab.delete(tabId);
      // Antes de quitarla: una pestaña que se va a otra ventana (`moved`) no se apila, vive allí.
      const closed = options?.moved === true ? null : closedTabEntry(get(), tabId);
      set((s) => {
        const tabs = s.tabs.filter((t) => t.id !== tabId);
        const activeTabId = s.activeTabId === tabId ? nextActiveAfterClose(s.tabs, s.splitLayout, tabId) : s.activeTabId;
        // El panel de la pestaña cerrada colapsa al hermano (o, si era el enfocado, la nueva activa ocupa su sitio
        // exacto): ver `reconcileSplitLayoutAfterClose`.
        const splitLayout = reconcileSplitLayoutAfterClose(s.splitLayout, tabId, activeTabId);
        return {
          tabs,
          activeTabId,
          splitLayout,
          ...(closed === null ? {} : { closedTabs: pushClosedTab(s.closedTabs, closed) }),
          blocksByChat: without(s.blocksByChat, tabId),
          sessionIdByChat: without(s.sessionIdByChat, tabId),
          streamingIdByChat: without(s.streamingIdByChat, tabId),
          statusByChat: without(s.statusByChat, tabId),
          pendingByChat: without(s.pendingByChat, tabId),
          elicitationsByChat: without(s.elicitationsByChat, tabId),
          slashCommandsByChat: without(s.slashCommandsByChat, tabId),
          subagentsByChat: without(s.subagentsByChat, tabId),
          contextUsageByChat: without(s.contextUsageByChat, tabId),
          backgroundTasksByChat: without(s.backgroundTasksByChat, tabId),
          providerUsageByChat: without(s.providerUsageByChat, tabId),
          lastTurnUsageByChat: without(s.lastTurnUsageByChat, tabId),
          missingConversationByChat: without(s.missingConversationByChat, tabId),
          rateLimitByChat: without(s.rateLimitByChat, tabId),
          mcpServersByChat: without(s.mcpServersByChat, tabId),
          toolsByChat: without(s.toolsByChat, tabId),
          extensionsByChat: without(s.extensionsByChat, tabId),
          activitySubagentByChat: without(s.activitySubagentByChat, tabId),
          discardedBranchByChat: without(s.discardedBranchByChat, tabId),
          openedFromChatByChat: without(s.openedFromChatByChat, tabId),
          draftByChat: without(s.draftByChat, tabId),
          queuedByChat: without(s.queuedByChat, tabId),
          steeringByChat: without(s.steeringByChat, tabId),
          notSteerableByChat: without(s.notSteerableByChat, tabId),
          resolvedModelByChat: without(s.resolvedModelByChat, tabId),
          turnStartByChat: without(s.turnStartByChat, tabId),
          lastActivityByChat: without(s.lastActivityByChat, tabId),
          stoppingByChat: without(s.stoppingByChat, tabId),
          stoppedTurnByChat: without(s.stoppedTurnByChat, tabId),
          unseenTurnByChat: clearUnseenTurn(s.unseenTurnByChat, tabId),
          prByTab: without(s.prByTab, tabId),
          ghRunsByTab: without(s.ghRunsByTab, tabId),
          ciFixOfferByTab: without(s.ciFixOfferByTab, tabId),
          // Cerrar la vista con su ✕ olvida lo que el usuario había elegido en ella.
          viewStates: withoutViewState(s.viewStates, tabId),
        };
      });
      releaseStopHold(tabId);
      // Su worktree se archiva: se borra si está limpio; con cambios se queda y se reabre con la conversación. La rama
      // se queda siempre. En segundo plano el CLI sigue trabajando allí: no se toca.
      if (tab !== undefined && !background && options?.moved !== true) archiveWorktree(mage, tab);
      // Su PR deja de vigilarse aquí; si la pestaña se fue a otra ventana, allí se vuelve a pedir.
      if (tab?.prNumber !== undefined) void mage.ghUnwatch(tabId).catch((err: unknown) => console.warn('No se pudo dejar de vigilar el PR:', describeError(err)));
      schedulePersist(mage, get);
      // Cerrar una pestaña NO borra la conversación (sigue en disco): se recarga el historial para que reaparezca.
      // Se ESPERA cuando la sesión se fue a segundo plano: la fila que informa de ese trabajo se pinta SOLO sobre una
      // fila de historial, y sin esperar el CLI quedaba vivo sin pestaña ni fila. Esto cierra la carrera del listado,
      // no el caso de cambiar de cuenta (el historial solo carga la activa).
      if (background) await get().loadConversationHistory();
      else void get().loadConversationHistory();
    },

    closeActiveTab: () => {
      const tabId = get().activeTabId;
      if (tabId.length > 0) get().requestCloseTab(tabId);
    },

    closedTabs: [],

    reopenClosedTab: () => {
      const popped = popClosedTab(get().closedTabs);
      if (popped === null) return;
      set({ closedTabs: popped.rest });
      const { entry } = popped;
      const open = tabOfConversation(get(), entry.conversationId);
      // Cerrada trabajando: su sesión sigue viva en segundo plano y `adoptTab` pondría un segundo proceso sobre la misma
      // transcripción. Se abre por el camino de la lista de conversaciones, que se engancha a la viva o la reanuda (y
      // ya enfoca el prompt).
      if (open === undefined && backgroundOfConversation(get().backgroundSessions, entry.conversationId) !== undefined) {
        void get().openConversation(historyRowOfClosedTab(get(), entry));
        return;
      }
      if (open === undefined) get().adoptTab(entry.persisted);
      else get().setActiveTab(open.id);
      get().focusPrompt();
    },

    requestCloseTab: (tabId) => {
      const state = get();
      const decision = tabCloseDecision(state.statusByChat[tabId], state.sessionIdByChat[tabId] !== undefined, state.settings.runningTabClose);
      if (decision === 'ask') {
        set({ closeTabPrompt: { tabId } });
        return;
      }
      void state.closeTab(tabId, decision === 'stop' ? { stop: true } : undefined);
    },

    answerCloseTabPrompt: (answer) => {
      const prompt = get().closeTabPrompt;
      set({ closeTabPrompt: null });
      if (prompt === null || answer.action === 'cancel') return;
      if (!get().tabs.some((tab) => tab.id === prompt.tabId)) return;
      if (answer.remember) get().setRunningTabClose(answer.action);
      void get().closeTab(prompt.tabId, answer.action === 'stop' ? { stop: true } : undefined);
    },

    closeAllTabs: () => {
      for (const tab of tabsToCloseAll(get().tabs)) void get().closeTab(tab.id);
      // Las vistas (novedades, cuentas y consumo) no estan en `tabs`: «cerrar todas» tambien se las lleva.
      for (const viewId of VIEW_TAB_IDS) {
        if (findLeafPath(get().splitLayout, viewId) !== null) void get().closeTab(viewId);
      }
    },

    closeInactiveTabs: () => {
      for (const tab of tabsToCloseInactive(get().tabs, get().statusByChat)) void get().closeTab(tab.id);
    },

    forgetMissingConversation: (tabId, conversationId) => {
      const patch = missingConversationPatch(get(), tabId, conversationId);
      if (patch === null) return;
      set(patch);
      schedulePersist(mage, get);
    },

    discardBackgroundSession: async (sessionId) => {
      if (get().backgroundSessions[sessionId] === undefined) return;
      set((s) => ({ backgroundSessions: without(s.backgroundSessions, sessionId) }));
      await mage.stop(sessionId).catch(() => undefined);
    },

    // El historial (abrir, mover, borrar, migrar) parte del id de CONVERSACION; se para la sesion viva que la lleva.
    discardBackgroundConversation: async (conversationId) => {
      const entry = backgroundOfConversation(get().backgroundSessions, conversationId);
      if (entry !== undefined) await get().discardBackgroundSession(entry.sessionId);
    },

    openDelegatedSession: (sessionId) => openDelegatedSessionInto(mage, get, set, sessionId),
    openLaunchedConversation: (conversationId) => openLaunchedConversationInto(get, conversationId),
    launchDelegated: (childId, choice) => answerLaunchCard(set, childId, { kind: 'launch', call: () => launchCardIpc.launch(launchParamsOf(childId, choice)) }),
    // Descartar no espera al aviso de main: la línea «No lanzada» sale en cuanto main lo acepta.
    cancelDelegatedLaunch: (childId) => answerLaunchCard(set, childId, { kind: 'cancel', call: async () => {
      await launchCardIpc.cancel(childId);
      set((s) => ({ launchCards: patchLaunchCard(s.launchCards, childId, { outcome: { launched: false } }) }));
    } }),

    movePaneTab: (draggedTabId, targetPath, zone) => {
      set((s) => ({ activeTabId: draggedTabId, splitLayout: applyDrop(s.splitLayout, draggedTabId, targetPath, zone) }));
      schedulePersist(mage, get);
    },

    dropTabOnTab: (draggedTabId, targetTabId, side) => {
      set((s) => ({ activeTabId: draggedTabId, splitLayout: dropTabBeside(s.splitLayout, draggedTabId, targetTabId, side) }));
      schedulePersist(mage, get);
    },

    resizeSplitAt: (path, ratio, totalPx = 0) => {
      // `totalPx` lo mide el renderer sobre el contenedor real: sin él, el mínimo por panel solo se puede acotar en
      // fracción y un panel se queda en 40 px con la ventana pequeña.
      set((s) => ({ splitLayout: resizeAt(s.splitLayout, path, ratio, totalPx) }));
      schedulePersist(mage, get);
    },

    toggleTabPinned: (tabId) => {
      const target = get().tabs.find((t) => t.id === tabId);
      if (target === undefined) return;
      const pinned = target.pinned !== true;
      const conversationId = conversationIdOfTab(target, get().sessionIdByChat[tabId]);
      set((s) => ({
        tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, pinned } : t)),
        // La pestaña fijada y su conversación van a la par (grupo «Fijadas» del lateral).
        ...(conversationId === undefined ? {} : { settings: { ...s.settings, pinnedConversations: withIdPresence(s.settings.pinnedConversations, conversationId, pinned) } }),
      }));
      schedulePersist(mage, get);
      if (conversationId !== undefined) scheduleSettingsPersist(mage, get);
    },

    setTabColor: (tabId, colorIndex) => {
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.id !== tabId) return t;
          // Se QUITA la clave al volver al acento de la cuenta: un `undefined` explícito viajaría al JSON persistido.
          const { colorIndex: _previous, ...rest } = t;
          return colorIndex === undefined ? rest : { ...rest, colorIndex };
        }),
      }));
      schedulePersist(mage, get);
    },

    cycleTab: (direction) => {
      const { tabs, activeTabId } = get();
      if (tabs.length === 0) return;
      const currentIndex = Math.max(0, tabs.findIndex((t) => t.id === activeTabId));
      const nextIndex = nextIndexForArrow(tabs.length, currentIndex, direction === 'next' ? 'ArrowRight' : 'ArrowLeft');
      const next = tabs[nextIndex];
      if (next === undefined) return;
      get().setActiveTab(next.id);
      get().focusPrompt(); // el teclado va con la pestaña marcada, no se queda en el otro panel
    },

    // Import DINÁMICO a propósito: uno estático de `panelLayoutStore` cerraría el ciclo de evaluación y el registro de
    // paneles se quedaría sin `PANEL_REGISTRY`. El aviso de Rollup («no se moverá a otro chunk») es esperado. Ver
    // docs/arquitectura/interfaz.md#invariantes-y-trampas.
    toggleSidebar: () => void import('./panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().togglePanelById('conversations')),
    toggleInspector: () => void import('./panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().togglePanelById('permissions')),
    focusPrompt: () => set((s) => ({ promptFocusToken: s.promptFocusToken + 1 })),
    openDocumentAnchor: (tabId, anchor) => {
      set({ documentTarget: { tabId, docId: anchor.docId, key: anchor.key, line: null, at: Date.now() } });
      void import('./panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().revealPanelById('files'));
    },
    // Abre un fichero en Ficheros (ficha del chat): `key` vacía = sin punto que buscar; con `line`, va a esa línea.
    openFileInPanel: (tabId, docId, line = null) => {
      set((s) => {
        const opened = s.openedFromChatByChat[tabId] ?? [];
        return {
          documentTarget: { tabId, docId, key: '', line, at: Date.now() },
          openedFromChatByChat: opened.includes(docId) ? s.openedFromChatByChat : { ...s.openedFromChatByChat, [tabId]: [...opened, docId] },
        };
      });
      void import('./panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().revealPanelById('files'));
    },
    clearDocumentTarget: () => set({ documentTarget: null }),

    focusNotificationTarget: (target) => {
      const s = get();
      const destination = resolveNotificationTarget(target, {
        tabs: s.tabs,
        sessionIdByChat: s.sessionIdByChat,
        backgroundAccountBySession: Object.fromEntries(Object.values(s.backgroundSessions).map((b) => [b.sessionId, b.accountId])),
        historySessionIds: new Set(s.conversationHistory.map((c) => c.sessionId)),
      });
      if (destination.kind === 'none') return;
      if (destination.kind === 'history') {
        if (destination.accountId !== null) s.setActiveAccount(destination.accountId);
        set({ highlightedSessionId: destination.sessionId });
        return;
      }
      s.setActiveAccount(destination.accountId);
      s.setActiveTab(destination.tabId);
      s.focusPrompt();
      if (target.opensActivity === true) s.openActivity(destination.tabId, null);
    },

    locateConversation: (tabId) => {
      set({ locatedTabId: tabId });
      void import('./panelLayoutStore').then((m) => m.usePanelLayoutStore.getState().revealPanelById('conversations'));
    },

    // Arranque del shell: suscribe UNA vez el stream del motor y carga las cuentas reales.
    init: () => {
      if (!engineSubscribed) {
        engineSubscribed = true;
        mage.onSessionEvent((payload: SessionEventPayload) =>
          get().handleEvent(payload.sessionId, payload.event, payload.seq),
        );
      }
      // main solo anuncia las sesiones del host a la ventana principal.
      if (!adoptableSubscribed) {
        adoptableSubscribed = true;
        mage.onSessionAdoptable((session) => {
          void get().adoptLiveSession(session);
        });
      }
      // Widget flotante: cablea una sola vez el espejo de estado. Empuja un snapshot ante cualquier cambio del store;
      // el clic en un agente del widget activa su pestaña (y su cuenta); si la preferencia cambia fuera del renderer
      // (bandeja, cierre), la refleja y persiste sin re-notificar a main (evita el bucle).
      if (!widgetSubscribed) {
        widgetSubscribed = true;
        api.subscribe(() => scheduleWidgetPush(mage, get));
        mage.onWidgetFocusTab((tabId) => {
          const tab = get().tabs.find((t) => t.id === tabId);
          if (tab === undefined) return;
          get().setActiveAccount(tab.accountId);
          get().setActiveTab(tabId);
          get().focusPrompt();
        });
        mage.onNotificationClicked((target) => get().focusNotificationTarget(target));
        mage.onWidgetEnabledChanged((enabled) => {
          set((s) => ({ settings: { ...s.settings, widgetEnabled: enabled } }));
          scheduleSettingsPersist(mage, get);
          if (enabled) pushWidgetSnapshotNow(mage, get());
        });
        // Jump list de Windows. Main ya resolvió la conversación en disco: aquí solo se activa la cuenta y se abre. Sin
        // conversación, la entrada era la de la cuenta: diálogo de conversación nueva.
        mage.onJumpListOpen(({ accountDir, conversation }) => {
          if (!get().accounts.some((a) => a.id === accountDir)) return; // cuenta borrada desde que se pinto
          get().setActiveAccount(accountDir);
          if (conversation === undefined) get().openNewTab();
          else get().openConversation(conversation);
        });
      }
      const workspaceRestored = get()
        .refreshAccounts()
        .then(() => get().restoreWorkspace()) // reabre las pestanas guardadas (tras conocer las cuentas)
        // Y DESPUÉS lo que otra ventana le mandó al abrirla: con las cuentas ya cargadas, que es lo que `adoptTab`
        // necesita para no descartarla.
        .then(() => get().adoptPendingTabs())
        .then(() => adoptHostSessionsIfMain(mage, get));
      void workspaceRestored.then(
        () => set({ workspaceReady: true }),
        (err: unknown) => {
          console.warn('El espacio de trabajo no se restauró del todo:', describeError(err));
          set({ workspaceReady: true });
        },
      );
      void workspaceRestored
        .then(() => get().refreshActiveUsage())
        .then(() => get().loadConversationHistory()); // historial de la cuenta activa
      void get().refreshStatus();
      // Modos de permiso leídos de cada CLI. Sin ellos, la lista fija de Mage.
      void mage
        .listPermissionModes()
        .then((permissionModes) => set({ permissionModes }))
        .catch((err: unknown) => console.warn('No se pudieron leer los modos de permiso de los CLI:', describeError(err)));
      // Ajustes de la app: carga tolerante (main devuelve los valores por defecto si no hay fichero). Al llegar,
      // reconcilia el tema (el *hint* de localStorage se aplicó antes de montar) con la preferencia real y lo aplica al DOM.
      const settingsLoaded = mage.loadSettings().then((settings) => {
        applyThemeFromSettings(settings, systemPrefersDark());
        mage.setUiScale(settings.uiScale);
        set((s) => ({ settings, settingsLoaded: true, accounts: applyAccountOverrides(s.accounts, settings) }));
      });
      settingsLoaded.catch((err: unknown) => console.warn('No se pudo cargar la configuracion:', describeError(err)));
      // Novedades: DESPUÉS de restaurar el espacio de trabajo (restaurar reescribe `splitLayout` y se comería la
      // pestaña) y con los ajustes reales. Si alguno falla no se decide nada: con los ajustes por defecto esto parece
      // una instalación nueva y guardaría encima de los del usuario.
      void Promise.all([workspaceRestored, settingsLoaded])
        .then(() => {
          settingsReady = true;
          get().assignAccountAccents();
        })
        .catch((err: unknown) => reportActionError(t('errors.workbench.assignAccentsFailed'), err, 'accounts'));
      void Promise.all([workspaceRestored, settingsLoaded])
        .then(() => get().showReleaseNotesIfUpdated(isReleaseNotesDevRun()))
        .catch((err: unknown) => console.warn('No se pudieron comprobar las novedades:', describeError(err)));

      // Los ajustes son COMPARTIDOS entre ventanas: un cambio hecho en otra llega aquí. main ya lo guardó y NUNCA se lo
      // reenvía a la ventana que lo originó, así que solo se aplica al estado y al DOM (guardarlo de nuevo montaría
      // un ping-pong de escrituras entre ventanas).
      mage.onSettingsChanged((settings) => {
        applyThemeFromSettings(settings, systemPrefersDark());
        mage.setUiScale(settings.uiScale);
        set((s) => ({ settings, accounts: applyAccountOverrides(s.accounts, settings) }));
      });

      // Una pestaña que llega de otra ventana (arrastrada fuera o mandada por el menú): se adopta tal cual y se abre
      // en el panel enfocado.
      mage.onTabReceived((persisted) => {
        get().adoptTab(persisted);
      });

      // main pide los diálogos propios de cierre y de actualización. El estado de la actualización se pide además al
      // arrancar: una ventana que carga tarde (o se recarga) no ha recibido la difusión.
      mage.onClosePrompt(() => set({ closePromptOpen: true }));
      mage.onUpdateState((updateState) => set({ updateState }));
      mage.onUpdatePrompt((version) => set({ updatePromptVersion: version }));
      void mage
        .getUpdateState()
        .then((updateState) => set({ updateState }))
        .catch((err: unknown) => console.warn('No se pudo leer el estado de la actualización:', describeError(err)));

      // PR vigilados: cada lectura de main llega aquí, solo a esta ventana.
      mage.onGhPrUpdate((update) => get().applyGhPrUpdate(update));

      // El sondeo de modelos de arranque termina cuando el selector ya está pintado.
      mage.onModelCatalogChanged(({ configDir, models }) => {
        set((s) => ({ modelCatalogByAccount: { ...s.modelCatalogByAccount, [configDir]: models } }));
      });
      // Main renovó una sesión (detección, «Refrescar sesión», uso, voz o artifacts), en esta ventana o en otra.
      mage.onAccountLoginChanged((change) => get().applyAccountLoginChange(change));
      // Una skill añadida o quitada desde Mage, en esta ventana o en otra.
      mage.onCommandCatalogChanged((change) => {
        set((s) => ({ skillChangesByAccount: { ...s.skillChangesByAccount, [change.configDir]: applySkillChange(s.skillChangesByAccount[change.configDir], change) } }));
      });
    },

    // A una ventana NUEVA por el transporte «pull»: empujar la pestaña antes de que su renderer escuche la perdería.
    openInNewWindow: async (tabId) => {
      const persisted = movableTab(get(), tabId);
      await mage.openWindowWithTab(persisted);
      await get().closeTab(tabId, { moved: true });
      await closeWindowIfEmptyAfterMove(mage, get);
    },

    moveTabToWindow: async (tabId, targetWindowId) => {
      const persisted = movableTab(get(), tabId);
      // La pestaña se cierra AQUÍ solo si la otra ventana la aceptó: si la ventana destino ya no existe el IPC lanza, y
      // cerrarla antes habría perdido la conversación.
      await mage.moveTabToWindow({ targetWindowId, tab: persisted });
      await get().closeTab(tabId, { moved: true });
      await closeWindowIfEmptyAfterMove(mage, get);
    },

    dropTabOutside: async (tabId) => {
      const persisted = movableTab(get(), tabId);
      const outcome = await mage.dropTabOutside(persisted);
      if (outcome !== 'moved') return;
      await get().closeTab(tabId, { moved: true });
      await closeWindowIfEmptyAfterMove(mage, get);
    },

    openConversationInNewWindow: async (item) => {
      const openTab = tabOfConversation(get(), item.sessionId);
      if (openTab !== undefined) return get().openInNewWindow(openTab.id);
      await mage.openWindowWithTab(await conversationForOtherWindow(mage, get, item));
    },

    dropConversationOutside: async (item) => {
      const openTab = tabOfConversation(get(), item.sessionId);
      if (openTab !== undefined) return get().dropTabOutside(openTab.id);
      await mage.dropTabOutside(await conversationForOtherWindow(mage, get, item));
    },

    adoptPendingTabs: async () => {
      const pending = await mage.takePendingTabs();
      for (const persisted of pending) get().adoptTab(persisted);
    },

    adoptLiveSession: (session) => (adoptsWithoutTab(get(), session) ? trackDelegatedSession(mage, get, set, session) : adoptLiveSessionInto(mage, get, set, session)),

    adoptTab: (persisted) => {
      const { accounts } = get();
      const restored = restoreTabs({ version: 1, activeTabId: persisted.id, tabs: [persisted] }, new Set(accounts.map((a) => a.id)));
      const [received] = restored.tabs;
      // Una pestaña de una cuenta que esta ventana no conoce no se puede abrir: se dice, no se traga.
      if (received === undefined) {
        console.warn('Llego una pestaña de otra ventana para una cuenta que no existe aqui:', persisted.accountId);
        return;
      }
      // Id LOCAL nuevo: cada ventana cuenta sus `tabN` desde 1 y el de origen puede estar ya ocupado aquí (dos pestañas
      // con el mismo id comparten bloques, estado y panel).
      advanceTabSeqPast(get().tabs);
      const tab: Tab = { ...received, id: nextTabId() };
      set((s) => ({
        tabs: [...s.tabs, tab],
        activeTabId: tab.id,
        splitLayout: addTabToLeaf(s.splitLayout, findLeafPath(s.splitLayout, s.activeTabId) ?? firstLeafPath(s.splitLayout), tab.id),
      }));
      schedulePersist(mage, get);
      // Su PR se vigila ahora desde esta ventana (la de origen lo soltó al cerrarla).
      if (tab.prNumber !== undefined) void get().refreshPr(tab.id);
    },

    // Restaura las pestañas del arranque anterior. Descarta las de cuentas ya inexistentes; NO arranca sesiones
    // (`ensureSession` usa `--resume` al primer mensaje). No hace nada si no hay estado guardado o no queda ninguna
    // pestaña restaurable.
    restoreWorkspace: async () => {
      const persisted = await mage.loadWorkspace();
      if (persisted === null) return;
      const existing = new Set(get().accounts.map((a) => a.id));
      const { tabs, activeTabId, splitLayout } = restoreTabs(persisted, existing);
      if (tabs.length === 0) return;
      advanceTabSeqPast(tabs); // evita que una pestaña nueva reutilice un id restaurado
      set((s) => ({
        tabs,
        activeTabId,
        splitLayout,
        activeAccountId: tabs.find((t) => t.id === activeTabId)?.accountId ?? s.activeAccountId,
      }));
      // Los PR vinculados se vuelven a vigilar al arrancar, estén o no a la vista.
      for (const tab of tabs) if (tab.prNumber !== undefined) void get().refreshPr(tab.id);
      for (const tab of tabs) void seedSavedUsageOfRestoredTab(mage, get, set, tab);
    },

    ...createAccountsActions({
      mage,
      get,
      set,
      persistSettings: () => scheduleSettingsPersist(mage, get),
      isSettingsReady: () => settingsReady,
    }),

    // Abre una pestaña ligada a {cuenta, proyecto, modelo}. La sesión del motor se crea al primer mensaje
    // (`ensureSession`) para no lanzar procesos hasta que se use.
    newTab: async ({ accountId, cwd, model, provider, title, effort, ultracode, maxBudgetUsdCents, permissionMode, projectId, forkFrom }) => {
      // El runtime propio no necesita cuenta: una pestaña de Ollama abre aunque no haya ninguna cuenta de Claude, Codex ni agy.
      const accountRequired = !runsOnMageRuntime(provider);
      if ((accountRequired && accountId.length === 0) || cwd.length === 0 || model.length === 0 || provider.length === 0) {
        throw new Error(`Parametros de pestana invalidos: cuenta="${accountId}" cwd="${cwd}" modelo="${model}" proveedor="${provider}"`);
      }
      const account = get().accounts.find((candidate) => candidate.id === accountId);
      if (accountRequired && account?.providerId !== provider) {
        throw new Error(`La cuenta ${JSON.stringify(accountId)} no pertenece al proveedor ${JSON.stringify(provider)}`);
      }
      const alias = get().accounts.find((a) => a.id === accountId)?.alias ?? (accountId || providerLabel(provider, get().settings.customProviders));
      // TODAS las rutas que crean pestañas pasan por aquí (nueva conversación, diálogo, clon): el modo por defecto de
      // Ajustes se aplica en un solo sitio. Claude tiene el suyo; Codex y agy, el de su ficha.
      const settings = get().settings;
      const initialMode = permissionMode ?? (provider === 'claude' ? settings.defaultPermissionMode : defaultPermissionForProvider(settings.defaultModelByProvider, provider));
      const tab: Tab = {
        id: nextTabId(),
        accountId,
        accountAlias: alias,
        cwd,
        model,
        provider,
        ...(initialMode.length === 0 ? {} : { permissionMode: initialMode }),
        title: title ?? deriveTitle(cwd),
        ...(projectId === undefined ? {} : { projectId }),
        // Una conversación recién creada es la más reciente de su sección hasta que se escriba en otra.
        createdAtMs: Date.now(),
        // Worktree desactivado por defecto en las conversaciones nuevas; las ya guardadas conservan el suyo.
        worktreeOff: true,
        ...(effort === undefined || effort.length === 0 ? {} : { effort }),
        ...(provider === 'claude' && ultracode === true ? { ultracode: true } : {}),
        ...(maxBudgetUsdCents === undefined ? {} : { maxBudgetUsdCents }),
      };
      if (forkFrom !== undefined) forkFromByTab.set(tab.id, forkFrom);
      // La pestaña nueva ocupa el sitio EXACTO del panel enfocado, como `setActiveTab` con un tabId que no estaba visible:
      // nunca resetea una división que hubiera.
      set((s) => ({
        tabs: [...s.tabs, tab],
        activeTabId: tab.id,
        activeAccountId: accountId,
        splitLayout: addTabToLeaf(s.splitLayout, paneForNewTab(s), tab.id),
        newTabAnchorTabId: null,
      }));
      get().focusPrompt(); // el cursor queda listo para escribir
      schedulePersist(mage, get);
    },

    // Crea una conversación sin fricción: la cuenta activa, una carpeta temporal, el modelo auto-resuelto (último usado
    // en la cuenta → configurado → sonnet) y el título provisional (el primer prompt lo fija).
    createConversation: async (folder = {}) => {
      const accountId = get().activeAccountId;
      const account = get().accounts.find((a) => a.id === accountId);
      if (account === undefined) {
        // Sin ninguna cuenta: si hay un proveedor del usuario, la conversación es suya.
        const fallback = runtimeTabWithoutAccount(get().settings);
        if (fallback !== null) await get().newTab({ ...fallback, cwd: await resolveNewConversationCwd(mage, get(), folder), projectId: folder.projectId });
        return;
      }
      const cwd = await resolveNewConversationCwd(mage, get(), folder);
      // Una cuenta de otro CLI (Codex, agy por clave) abre conversaciones de SU proveedor.
      if (account.providerId === CODEX_PROVIDER_ID || account.providerId === AGY_PROVIDER_ID) {
        await get().newTab({ ...newTabForProviderAccount(account, cwd, get().settings), projectId: folder.projectId });
        return;
      }
      // Última conversación Claude de la cuenta (las pestañas se añaden al final, así que la última es la más
      // reciente); su modelo es el «último usado». Sobrevive a reinicios porque las pestañas se restauran.
      const lastTab = [...get().tabs].reverse().find((t) => t.accountId === accountId && t.provider === 'claude');
      const model = resolveDefaultModel({
        lastUsedModel: lastTab?.model ?? null,
        accountDefaultModel: account.defaultModel,
        // El modelo configurado para el proveedor manda sobre la heurística del último usado.
        providerDefaultModel: get().settings.defaultModelByProvider.claude ?? null,
      });
      // El ESFUERZO por defecto del proveedor, igual que el modelo. '' = «Automático»: no se pasa el flag y manda el
      // último valor de la conversación o el del CLI.
      const effort = defaultEffortForProvider(get().settings.defaultModelByProvider, 'claude');
      await get().newTab({
        accountId,
        cwd,
        model,
        provider: 'claude',
        title: '',
        projectId: folder.projectId,
        ...(effort.length === 0 ? {} : { effort }),
      });
    },

    // Renombra una pestaña. Ignora un título vacío (no deja la pestaña sin nombre). Persiste.
    setDraft: (tabId, draft) => {
      if (tabId.length === 0) return;
      // Un borrador VACÍO se borra en vez de guardarse: cada pestaña por la que se pasa dejaría una entrada muerta.
      const vacio = draft === null || (draft.text.length === 0 && draft.attachments.length === 0 && draft.mentions.length === 0 && draft.documents.length === 0 && draft.quotes.length === 0);
      set((s) => ({ draftByChat: vacio ? without(s.draftByChat, tabId) : { ...s.draftByChat, [tabId]: draft } }));
    },

    removeQueuedMessage: async (tabId, id) => {
      await takeQueuedMessage(mage, get, set, tabId, id);
    },

    updateQueuedMessage: async (tabId, id, text) => {
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId === undefined) return;
      try {
        await mage.updateQueuedMessage({ sessionId, messageId: id, text });
      } catch (err) {
        failChat(set, tabId, describeError(err));
      }
    },

    getRewindPlan: (tabId, blockId, action) => {
      const { sessionId, point } = rewindTargetOf(get(), tabId, blockId);
      return mage.rewindPlan({ sessionId, point, action });
    },

    rewindTo: async (tabId, blockId, options) => {
      rewindsInFlight.add(tabId);
      try {
        await applyRewind(mage, get, set, tabId, blockId, options);
      } catch (err) {
        reportActionError(t('chat.rewind.failed'), err, 'chat');
        throw err;
      } finally {
        rewindsInFlight.delete(tabId);
      }
    },

    divergeFrom: async (tabId, blockId) => {
      const { sessionId, point } = rewindTargetOf(get(), tabId, blockId);
      const origin = get().tabs.find((tab) => tab.id === tabId);
      if (origin === undefined) throw new Error(`No hay ninguna pestaña con id ${JSON.stringify(tabId)} desde la que divergir`);
      const result = await mage.divergeConversation({ sessionId, point });
      await openDivergedTab(mage, get, set, { origin, result, title: divergeTitle(origin.title, t) });
    },

    updateLegacyCodex: (tabId, accountDir, threadId) => updateLegacyCodexConversation(mage, get, { tabId, accountDir, threadId }),

    renameTab: (tabId, title) => {
      const clean = title.trim();
      if (clean.length === 0) return;
      set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, title: clean } : t)) }));
      schedulePersist(mage, get);
    },

    // El usuario renombra la conversacion en Mage: ademas del titulo local, la transcripcion —y `/resume` en el
    // terminal— dicen lo mismo. Gana el ultimo nombre. Claude y el runtime propio con la sesion viva: control
    // `rename_session`, también con un turno en marcha; sin ella (o si el control falla), el nombre queda pendiente:
    // Claude sale con `-n` en el siguiente arranque y el runtime lo manda en cuanto arranca su sesion.
    renameConversation: (tabId, title) => {
      const clean = title.trim();
      if (clean.length === 0) return;
      get().renameTab(tabId, clean);
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab === undefined || !writesClaudeTranscript(tab.provider)) return;
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId !== undefined) {
        renameLiveSession(mage, get, set, { tabId, sessionId, title: clean });
        return;
      }
      setPendingCliTitle(mage, get, set, tabId, clean);
    },

    ...createHistoryActions({
      mage,
      get,
      set,
      persistSettings: () => scheduleSettingsPersist(mage, get),
      persistTabs: () => schedulePersist(mage, get),
    }),

    // Abre una conversación del historial. La cuenta ACTIVA es la que manda: una conversación compartida se abre con la
    // cuenta seleccionada, sin que la app cambie de cuenta por detrás (`projects/` es común a todas). La única
    // excepción es que ya esté VIVA bajo otra cuenta: se va a donde está, porque dos procesos del CLI sobre la misma
    // transcripción la corromperían. La decisión vive en `planOpenConversation` (pura). La sesión arranca al primer
    // mensaje (`ensureSession` con `--resume`).
    openConversation: async (item, accountIdOverride, options) => {
      // Subsesión del MCP sin pestaña: se engancha a la viva, no se corta.
      const delegated = backgroundOfConversation(get().backgroundSessions, item.sessionId);
      if (delegated?.hostSession !== undefined) {
        const live = await get().openDelegatedSession(delegated.sessionId).catch((err: unknown) => {
          reportActionError(t('errors.workbench.openDelegatedFailed'), err, 'chat');
          return true; // ya avisado: no seguir con la ruta normal
        });
        // Si se cerró sola, la entrada ya está fuera: sigue la apertura normal de una conversación del historial.
        if (live) return;
      }
      // Reabrir una conversación que quedó en segundo plano CORTA su sesión viva y la reanuda con `--resume`: dos
      // procesos del CLI no pueden escribir la misma transcripción. Si estaba esperando un permiso, ese turno se
      // pierde y hay que repetir la orden.
      await get().discardBackgroundConversation(item.sessionId);
      // Índice propio de Mage: modelo, esfuerzo y modo de permiso con los que se dejó ESTA conversación. Se lee ANTES de
      // construir la Tab porque `effort` es un flag de ARRANQUE del CLI: ponerlo después del primer `ensureSession` no
      // tendría efecto. También ANTES de decidir la cuenta: una conversación creada fuera de la ventana se abre
      // siempre con la cuenta de su sesión (`hostOwnerAccountId`), elija lo que elija el lateral, y nunca con otra
      // (facturación) salvo que el usuario pida otra explícitamente (migrarla): entonces manda la pedida.
      const indexPrefs = await loadConversationPrefsSafely(mage, item.sessionId);
      const explicit = options?.explicitAccount === true && accountIdOverride !== undefined;
      const owner = explicit ? undefined : indexPrefs?.hostOwnerAccountId;
      const accountId = owner ?? accountIdOverride ?? get().activeAccountId;
      const account = get().accounts.find((a) => a.id === accountId);
      const plan = planOpenConversation({
        tabs: get().tabs,
        sessionIdByChat: get().sessionIdByChat,
        activeAccountId: accountId,
        sessionId: item.sessionId,
      });
      if (plan.action !== 'create') {
        set((s) => ({
          activeTabId: plan.tabId,
          // Misma regla que `setActiveTab`; no se delega en ella porque este `set()` toca a la vez otros campos
          // (cuenta activa, reasignación).
          splitLayout:
            findLeafPath(s.splitLayout, plan.tabId) !== null
              ? activateTab(s.splitLayout, plan.tabId)
              : addTabToLeaf(s.splitLayout, findLeafPath(s.splitLayout, s.activeTabId) ?? firstLeafPath(s.splitLayout), plan.tabId),
          // 'follow': la conversación está VIVA bajo otra cuenta, así que el raíl va con ella. En los demás casos la
          // cuenta activa NO se toca: es ella la que manda al abrir del historial.
          ...(plan.action === 'follow' ? { activeAccountId: plan.accountId } : {}),
          // 'reassign': la pestaña estaba abierta en otra cuenta pero sin sesión viva: pasa a la cuenta activa (con su
          // alias y su config dir efectivo), que es lo que se espera de una conversación compartida. El aviso de límite
          // era de la cuenta vieja: dejarlo ofrecería volver a ella como si no se hubiera continuado en ninguna parte.
          ...(plan.action === 'reassign'
            ? {
                tabs: s.tabs.map((t) =>
                  t.id === plan.tabId
                    ? pinOpenedTab({ ...t, accountId, accountAlias: account?.alias ?? aliasFromConfigDir(accountId), resolvedConfigDir: item.configDir }, { owner, explicit })
                    : t,
                ),
                rateLimitByChat: without(s.rateLimitByChat, plan.tabId),
              }
            : {}),
        }));
        get().focusPrompt();
        schedulePersist(mage, get);
        // La cuenta con la que se reasigna queda apuntada en el índice (lateral de todas las cuentas).
        persistConversationPrefs(mage, get(), plan.tabId);
        return;
      }
      const prefs = resolveReopenedTabPrefs({
        indexPrefs,
        accountDefaultModel: account?.defaultModel ?? null,
        // Reabrir del historial respeta el ajuste de «Modelos» igual que `createConversation`.
        providerDefaultModel: get().settings.defaultModelByProvider.claude ?? null,
      });
      // El modelo de Claude de la cuenta/índice no vale para otro CLI: el que el índice guardó con ese CLI, si sigue en su
      // catálogo, o el suyo.
      const providerModel = item.providerId === undefined || item.providerId === 'claude' ? null
        : (get().settings.defaultModelByProvider[item.providerId] ?? providerFallbackModel(item.providerId, get().settings.customProviders));
      const model = providerModel === null ? null : reopenedProviderModel(indexPrefs, item.providerId, providerModel, reopenCatalog(get(), item, accountId));
      const reopened = tabFromConversation({ id: nextTabId(), item, accountId, accountAlias: account?.alias ?? aliasFromConfigDir(accountId),
        prefs: model === null ? prefs : { ...prefs, model: model.model } });
      const project = projectForRow({ kind: 'history', item }, get().settings.chatProjects, get().sessionIdByChat);
      const tab = project === undefined ? reopened : { ...reopened, projectId: project.id };
      const pinned = pinOpenedTab(tab, { owner, explicit });
      // Sin la cuenta dueña la pestaña se abre de solo lectura y la cuenta activa no cambia (no existe esa cuenta).
      const readOnly = pinnedAccountMissing(pinned, get().accounts);
      set((s) => ({
        tabs: [...s.tabs, pinned],
        activeTabId: pinned.id,
        ...(readOnly ? {} : { activeAccountId: accountId }),
        splitLayout: addTabToLeaf(s.splitLayout, paneForNewTab(s), pinned.id),
        newTabAnchorTabId: null,
        ...seedSavedProviderUsage(s, pinned.id, ownsConversation(pinned.provider) ? indexPrefs?.providerUsage : undefined),
        // El historial se antepone al hidratarse: el aviso queda después, junto al prompt.
        ...(model === null || model.replaced === null ? {} : withBlocks(s, pinned.id, appendSystemBlock(EMPTY_BLOCKS, t('chat.reopen.modelReplaced', { saved: model.replaced, model: model.model }), nextBlockId()))),
      }));
      get().focusPrompt();
      schedulePersist(mage, get);
      persistConversationPrefs(mage, get(), pinned.id);
    },

    // Cierra la pestaña abierta de una conversación (por sessionId) para que ningún proceso siga escribiendo su
    // .jsonl antes de borrarlo o moverlo. No hace nada si no está abierta.
    deleteConversation: async (sessionId, cwd, accountDirOverride) => {
      const accountDir = accountDirOverride ?? get().activeAccountId;
      if (accountDir.length === 0 || sessionId.length === 0) return;
      // ORDEN: primero cerrar la pestaña, DESPUÉS parar la sesión. Al revés no vale: `closeTab` manda a segundo plano
      // (sin parar el CLI) la conversación que esté trabajando, el `discard` previo no haría nada y el .jsonl se
      // borraría con el proceso escribiéndolo.
      await closeMatchingTab(get, sessionId);
      await get().discardBackgroundConversation(sessionId);
      try {
        await mage.deleteConversation({ accountDir, sessionId, cwd });
      } catch (err) {
        reportActionError(t('errors.workbench.deleteConversationFailed'), err, 'history');
      }
      set((s) => ({ settings: settingsWithoutConversation(s.settings, sessionId) }));
      scheduleSettingsPersist(mage, get);
      await get().loadConversationHistory();
    },

    moveConversation: async (sessionId, cwd, destAccountDir, sourceAccountDir) => {
      const accountDir = sourceAccountDir ?? get().activeAccountId;
      if (accountDir.length === 0 || sessionId.length === 0) return;
      // Sin cambio real de ubicación: nada que hacer.
      if (accountDir === destAccountDir) return;
      await closeMatchingTab(get, sessionId); // mismo orden que al borrar: cerrar y LUEGO parar
      await get().discardBackgroundConversation(sessionId);
      // El error SUBE: tragárselo dejaría a `continueInAccount` cambiando de cuenta y reabriendo nada, sin decir por
      // qué. El historial se refresca igual.
      try {
        await mage.moveConversation({ accountDir, sessionId, cwd, destAccountDir });
      } finally {
        await get().loadConversationHistory();
      }
    },

    // Continuar en otra cuenta al agotarse el uso: encadena mover el .jsonl y reabrirlo (el CLI reanuda con
    // `--resume <sessionId>`). El orden importa: primero soltar la sesión de la pestaña (sin cerrarla), luego MOVER
    // con la cuenta origen explícita (con el espacio dividido no es por fuerza la activa), activar la cuenta destino
    // y recargar su historial: la reapertura encuentra la misma pestaña y la reasigna, así que conserva su sitio, su
    // título y su borrador.
    continueInAccount: async (tabId, destAccountId) => {
      const tab = get().tabs.find((t) => t.id === tabId);
      // Una pestaña restaurada no tiene sesión viva, solo `resumeSessionId`: sin esto no haría nada, en silencio.
      const sessionId = tab === undefined ? undefined : conversationIdOfTab(tab, get().sessionIdByChat[tabId]);
      if (tab === undefined || sessionId === undefined || sessionId.length === 0) return;
      if (destAccountId === tab.accountId) return;
      // Entre cuentas de Claude se mueve la transcripción; en cualquier otro caso se traduce a formato nativo del
      // destino y sigue siendo LA MISMA conversación (la de origen se retira).
      if (![tab.accountId, destAccountId].every((id) => get().accounts.find((a) => a.id === id)?.providerId === 'claude')) {
        await migrateToOtherProvider(get, set, mage, { tabId, sessionId, destAccountId });
        return;
      }
      // La pestaña se queda (sitio, título y borrador): solo se suelta su sesión y, movida la transcripción, la reapertura la
      // reasigna a la cuenta destino. Se llama a main directamente: la acción `moveConversation` cerraría la pestaña.
      await releaseTabSessionForMigration(mage, get, set, { tabId, conversationId: sessionId });
      await get().discardBackgroundConversation(sessionId);
      try {
        await mage.moveConversation({ accountDir: tab.accountId, sessionId, cwd: tab.cwd, destAccountDir: destAccountId });
      } finally {
        await get().loadConversationHistory();
      }
      // Movida la transcripción, la destino pasa a ser la dueña de una conversación creada fuera (subsesión del MCP o
      // terminal), ANTES de reabrirla: si no, la reapertura y el siguiente arranque de Mage volverían a la cuenta vieja.
      await mage.transferHostOwner({ sessionId, destAccountId });
      get().setActiveAccount(destAccountId);
      await get().loadConversationHistory();
      const moved = get().conversationHistory.find((c) => c.sessionId === sessionId);
      // Sin entrada en el historial no se reabre nada: la pestaña apuntaría a un fichero que no apareció.
      if (moved === undefined) return get().closeTab(tabId, { moved: true });
      await get().openConversation(moved, destAccountId, { explicitAccount: true });
    },

    copyLightIn: async (tabId, destAccountId) => {
      const result = await mage.migrateConversation({ ...migrationParamsOf(get(), tabId, destAccountId), mode: 'light' });
      get().setActiveAccount(destAccountId);
      await get().loadConversationHistory();
      const copy = get().conversationHistory.find((c) => c.sessionId === result.sessionId);
      if (copy === undefined) throw new Error(`La copia ligera no aparece en el historial de ${destAccountId}: ${result.sessionId}`);
      await get().openConversation(copy);
    },

    estimateMigration: async (tabId, destAccountId) => mage.estimateMigration({ ...migrationParamsOf(get(), tabId, destAccountId), mode: 'light' }),

    answerTrustRequest: async (folder, granted, trustParent = false) => {
      const normalized = folder.replaceAll('\\', '/').replace(/\/+$/, '');
      const parent = normalized.slice(0, normalized.lastIndexOf('/')) || '/';
      const folders = trustParent ? [folder, parent.endsWith(':') ? parent + '/' : parent] : [folder];
      const pending = trustAnswersInFlight.get(folder);
      trustAnswersInFlight.delete(folder);
      set((s) => ({
        trustRequests: s.trustRequests.filter((f) => f !== folder),
        // La carpeta se guarda TAL CUAL la dio el selector: main la normaliza al comparar y el renderer no necesita
        // una copia de la lógica de rutas (que es de `node:path`).
        ...(granted ? { settings: { ...s.settings, trustedFolders: [...new Set([...s.settings.trustedFolders, ...folders])], distrustedFolders: (s.settings.distrustedFolders ?? []).filter(entry => !folders.includes(entry)) } } : {}),
      }));
      // Se guarda AQUÍ, sin debounce y ESPERANDO, y no con `scheduleSettingsPersist`: main decide si deja arrancar la
      // sesión leyendo `trustedFolders` del fichero, y la sesión que espera al diálogo arranca en cuanto se le contesta.
      // Con debounce pediría permiso antes de que estuviera escrito y main se lo negaría.
      if (granted) {
        try {
          await mage.saveSettings(get().settings);
        } catch (err) {
          // No se convierte en un «no» a espaldas del usuario: se traza y se deja pasar. Main volverá a mirar el
          // fichero y negará el arranque con su mensaje, más claro que un diálogo que se cierra y no hace nada.
          console.warn('No se pudo guardar la carpeta autorizada:', describeError(err));
        }
      }
      pending?.answer(granted);
    },

    ensureScratchDir: async () => {
      if (get().scratchDir !== null) return;
      try {
        const scratchDir = await mage.getScratchRoot();
        set({ scratchDir, scratchRoots: await mage.getScratchRoots?.() ?? [scratchDir] });
      } catch (err) {
        // Sin esto la etiqueta de carpeta enseña el último segmento (un UUID) en vez de «Scratchpad»: peor, pero no
        // roto. Se traza y no se reintenta en bucle.
        console.warn('No se pudo resolver la carpeta de borradores:', describeError(err));
      }
    },

    revokeTrustedFolder: async (folder) => {
      set((s) => ({ settings: { ...s.settings, trustedFolders: s.settings.trustedFolders.filter((f) => f !== folder), distrustedFolders: [...new Set([...(s.settings.distrustedFolders ?? []), folder])] } }));
      // También sin debounce: un permiso quitado que sigue escrito en disco durante medio segundo es el lado MALO de
      // equivocarse.
      try {
        await mage.saveSettings(get().settings);
      } catch (err) {
        console.warn('No se pudo retirar la carpeta autorizada:', describeError(err));
      }
    },

    // El camino POR DEFECTO de «pestaña nueva» no pasa por el diálogo: se abre con los valores por defecto (cuenta
    // activa, modelo y esfuerzo resueltos) en una carpeta temporal, como `createConversation`. El diálogo es para
    // quien quiera elegir carpeta, proveedor o modelo: `openNewTabDialog` (clic derecho sobre el ＋).
    openNewTab: () => {
      set({ newTabAnchorTabId: null });
      void get().createConversation();
    },
    addTabToPane: async (path) => {
      const { splitLayout } = get();
      // El ancla es la pestaña activa de ESA hoja: la nueva aterriza en el panel que pulsó su ＋.
      set({ newTabAnchorTabId: leafAt(splitLayout, path).activeTabId });
      await get().createConversation();
    },
    openNewTabDialog: (path) => {
      const { splitLayout } = get();
      set({ newTabOpen: true, newTabAnchorTabId: path === undefined ? null : leafAt(splitLayout, path).activeTabId });
    },
    closeNewTab: () => set({ newTabOpen: false, newTabAnchorTabId: null }),
    openAddAccount: () => set({ settingsOpen: true, settingsSection: 'accounts', settingsIntent: { kind: 'addAccount' } }),
    openSettings: (section, intent) => set({ settingsOpen: true, settingsSection: section ?? null, settingsIntent: intent ?? null }),
    closeSettings: () => set({ settingsOpen: false, settingsIntent: null }),
    loadAgentDetection: async () => {
      try {
        const isMainWindow = (await mage.listWindows()).find((w) => w.isCurrent)?.windowId === MAIN_WINDOW_ID;
        set({ isMainWindow });
        if (isMainWindow) set({ agentDetection: await mage.detectAgents() });
      } catch (err) {
        console.warn('No se pudieron comprobar las IAs del equipo:', describeError(err));
      }
    },
    recheckAgents: async () => {
      if (get().agentsChecking) return;
      set({ agentsChecking: true });
      try {
        set({ agentDetection: await mage.recheckAgents() });
      } catch (err) {
        console.warn('No se pudieron volver a comprobar las IAs del equipo:', describeError(err));
      } finally {
        set({ agentsChecking: false });
      }
    },
    openAccountsUsage: (accountId) => {
      if (accountId !== undefined) get().patchViewState(ACCOUNTS_USAGE_TAB_ID, { accountId });
      get().setActiveTab(ACCOUNTS_USAGE_TAB_ID);
    },
    openScheduledTasks: () => set({ toolDialog: 'scheduledTasks' }),
    openArtifactsLibrary: () => set({ toolDialog: 'artifacts' }),
    closeToolDialog: () => set({ toolDialog: null }),
    patchViewState: (id, patch) => set((s) => ({ viewStates: withViewState(s.viewStates, id, patch) })),

    openReleaseNotes: (version) => {
      set({ releaseNotesVersion: version ?? null });
      get().setActiveTab(RELEASE_NOTES_TAB_ID);
    },

    answerClosePrompt: (answer) => {
      set({ closePromptOpen: false });
      void mage.answerClose(answer).catch((err: unknown) => console.warn('No se pudo contestar el cierre:', describeError(err)));
    },

    openUpdatePrompt: () => {
      const state = get().updateState;
      if (state.kind === 'ready') set({ updatePromptVersion: state.version });
    },
    dismissUpdatePrompt: () => set({ updatePromptVersion: null }),
    installUpdate: () => {
      set({ updatePromptVersion: null });
      void mage.installUpdate().catch((err: unknown) => reportActionError(t('errors.workbench.installUpdateFailed'), err, 'update'));
    },
    checkForUpdates: () => {
      void mage.checkForUpdates().catch((err: unknown) => reportActionError(t('errors.workbench.checkUpdatesFailed'), err, 'update'));
    },

    showReleaseNotesIfUpdated: async (isDev) => {
      const [current, windows] = await Promise.all([mage.getAppVersion(), mage.listWindows()]);
      set({ appVersion: current });
      const { settings } = get();
      const decision = releaseNotesDecision({
        lastSeen: settings.lastSeenReleaseNotesVersion,
        current,
        onboardingDone: settings.onboardingCompletedVersion > 0,
        isDev,
        isMainWindow: windows.find((w) => w.isCurrent)?.windowId === MAIN_WINDOW_ID,
      });
      const { remember } = decision;
      if (remember !== null) {
        set((s) => ({ settings: { ...s.settings, lastSeenReleaseNotesVersion: remember } }));
        scheduleSettingsPersist(mage, get);
      }
      if (decision.open) get().openReleaseNotes();
    },

    ...createSettingsActions({
      mage,
      get,
      set,
      persistSettings: () => scheduleSettingsPersist(mage, get),
      persistSettingsNow: () => persistSettingsNow(mage, get),
      saveSettingsConfirmed: () => saveSettingsConfirmed(mage, get),
      pushWidgetSnapshot: () => pushWidgetSnapshotNow(mage, get()),
      isReleaseNotesDevRun,
    }),

    // Elimina una cuenta: cierra sus pestañas (para sus sesiones) y vuelve a descubrir; `refreshAccounts` reajusta la
    // cuenta activa si era la borrada. El ORDEN importa: primero se cierran sus pestañas y se ESPERA, y solo después
    // se borra el config dir (en Windows borrarlo con procesos `claude` corriendo bajo él falla o deja residuo). Las
    // pestañas que estuvieran trabajando se van a segundo plano al cerrarlas: hay que descartarlas a mano, o quedaría
    // un CLI vivo apuntando a una cuenta que ya no existe, sin fila en el lateral que lo muestre.
    deleteAccount: async (configDir) => {
      await Promise.all(get().tabs.filter((t) => t.accountId === configDir).map((t) => get().closeTab(t.id)));
      const huerfanas = Object.values(get().backgroundSessions).filter((b) => b.accountId === configDir);
      await Promise.all(huerfanas.map((b) => get().discardBackgroundSession(b.sessionId)));
      await mage.deleteAccount(configDir);
      await get().refreshAccounts();
    },

    hydrateBlocks: (tabId, blocks) => {
      if (blocks.length === 0) return;
      set((s) => {
        const vivos = s.blocksByChat[tabId] ?? EMPTY_BLOCKS;
        // El historial se ANTEPONE, no se descarta: si el usuario escribe antes de que la transcripción termine de
        // cargar, su bloque optimista no debe dejar el historial sin volver hasta cerrar y reabrir la pestaña (y
        // `openConversation` ya enfoca el prompt, que invita a escribir). Sigue siendo idempotente: si ya se
        // hidrató, `vivos` empieza por esos mismos bloques.
        if (vivos.length === 0) return { blocksByChat: { ...s.blocksByChat, [tabId]: blocks } };
        // Una pestaña adoptada sin historial hidratado solo tiene bloques EN VIVO, que su transcripción ya contiene. Con
        // el turno acabado la transcripción los sustituye (anteponerla duplicaba la respuesta); en pleno turno se espera.
        if (adoptedTabIds.has(tabId) && !vivos.some((b) => b.id.startsWith(TRANSCRIPT_BLOCK_ID_PREFIX))) {
          return (s.statusByChat[tabId] ?? 'idle') === 'idle' ? { blocksByChat: { ...s.blocksByChat, [tabId]: blocks } } : {};
        }
        // Conversación NUEVA con contenido ya en pantalla: no hay nada que rescatar. Anteponer vale para la
        // conversación REANUDADA, donde el historial vive en disco y el chat arranca vacío. En una nueva el primer
        // `open()` no encuentra .jsonl y los bloques llevan ids del STREAM (`blk<n>`); cuando llega la transcripción
        // con los suyos (`tb-<i>-<slot>`), la guarda de idempotencia compararía ids que NUNCA coinciden y
        // antepondría otra vez el turno que ya estaba (cubierto en `workbenchStore.test.ts`).
        const tab = s.tabs.find((t) => t.id === tabId);
        if (tab !== undefined && tab.resumeSessionId === undefined) return {};
        const yaHidratado = vivos[0] !== undefined && blocks[0] !== undefined && vivos[0].id === blocks[0].id;
        if (yaHidratado) return {};
        // Una conversación grande se hidrata primero con su cola y después con todo: lo hidratado antes se sustituye.
        const enVivo = vivos.filter((b) => !b.id.startsWith(TRANSCRIPT_BLOCK_ID_PREFIX));
        return { blocksByChat: { ...s.blocksByChat, [tabId]: [...blocks, ...enVivo] } };
      });
    },

    attachTaskToTab: (tabId, taskId) => {
      if (tabId.length === 0 || taskId.length === 0) throw new Error(`attachTaskToTab necesita pestaña e id de tarea: ${JSON.stringify({ tabId, taskId })}`);
      taskIdByTab.set(tabId, taskId);
    },

    ensureSession: (tabId) => {
      const target = get().tabs.find((t) => t.id === tabId);
      // Solo lectura: la cuenta de su sesión ya no está, y no se arranca con otra.
      if (target !== undefined && pinnedAccountMissing(target, get().accounts)) {
        return Promise.reject(new Error(t('chat.hostOwner.accountMissing', { account: target.accountAlias })));
      }
      const existing = get().sessionIdByChat[tabId];
      if (existing !== undefined) return Promise.resolve(existing);
      // Guarda de REENTRADA. El `if` de arriba no basta: entre que la primera llamada mira el mapa y que
      // `createSession` responde hay un viaje de ida y vuelta por IPC entero, y una segunda llamada en esa ventana
      // vería `undefined` también: DOS procesos `claude` para una pestaña (en una conversación nueva no hay guarda en
      // main, porque el sessionId es un randomUUID distinto). Pasa de verdad: «Compactar ahora» dispara
      // `sendActiveMessage` y basta con pulsar Enter en el borrador mientras va el viaje.
      const inFlight = sessionCreationInFlight.get(tabId);
      if (inFlight !== undefined) return inFlight;
      const creation = createSessionFor(mage, get, set, tabId).finally(() => sessionCreationInFlight.delete(tabId));
      sessionCreationInFlight.set(tabId, creation);
      return creation;
    },

    releaseIdleSession: (tabId) => releaseIdleTabSession(mage, get, set, tabId),

    // Sin sesión, o sin conversación todavía (no hay a qué volver), no se suelta nada y su «/» se queda como estaba.
    restartSessionForSkills: async (tabId) => {
      if (get().sessionIdByChat[tabId] === undefined) return;
      await releaseIdleTabSession(mage, get, set, tabId);
      if (get().sessionIdByChat[tabId] !== undefined) return;
      set((s) => ({ slashCommandsByChat: without(s.slashCommandsByChat, tabId) }));
    },

    // Envía un mensaje del usuario en la pestaña activa: bloque optimista, sesión y envío al motor.
    sendActiveMessage: (text, attachments = [], options = {}) => get().sendMessageToTab(get().activeTabId, text, attachments, options),

    setRateLimitAutoContinue: (tabId, enabled) => {
      const notice = get().rateLimitByChat[tabId];
      if (notice === undefined) return;
      const { autoContinue: _previo, ...rest } = notice;
      set((s) => ({ rateLimitByChat: { ...s.rateLimitByChat, [tabId]: enabled ? { ...rest, autoContinue: true } : rest } }));
      syncAutoContinueTimer(get);
    },

    sendMessageToTab: async (tabId, text, attachments = [], options = {}) => {
      const { mode = 'queue', attachmentPaths, documents = [] } = options;
      const trimmed = text.trim();
      // Un mensaje SIN texto pero CON imagen o documento es válido (mandar solo un pantallazo o un PDF es un caso real).
      if ((trimmed.length === 0 && attachments.length === 0 && documents.length === 0) || tabId.length === 0) return;
      // En solo lectura no se escribe en la conversación (la tiene otra instancia de Mage).
      const lock = get().lockByChat[tabId];
      if (lock !== undefined && !lock.owner) throw new Error(renderLocalized(t, readOnlyLockMessage(lock.profile)));
      // `/rename <nombre>` tecleado: la pestaña cambia AL MOMENTO, también con un turno en marcha, y el motor lo recibe por
      // `renameConversation` (el control de Claude o del runtime propio). Mismo nombre final en el índice y en el
      // motor, sin esperar a la cola. `/rename` a secas, con adjuntos o en otro proveedor, como siempre.
      const typedTitle = attachments.length === 0 && documents.length === 0 ? typedRenameTitle(trimmed) : null;
      if (typedTitle !== null && writesClaudeTranscript(get().tabs.find((t) => t.id === tabId)?.provider ?? '')) {
        get().renameConversation(tabId, typedTitle);
        return;
      }
      // Un `/rename` tecleado es el nombre más nuevo: el pendiente de la UI ya no debe pisarlo al acabar el turno
      // (gana el último). También si espera en la cola: saldría detrás del pendiente.
      if (get().tabs.find((t) => t.id === tabId)?.pendingCliTitle !== undefined && /^\/rename\b/.test(trimmed)) {
        set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? withoutPendingCliTitle(t) : t)) }));
      }
      // Un proceso que arrancó al otro lado de «Omitir permisos» se suelta ANTES de pintar nada: así la burbuja y el
      // envío van ya a la sesión relanzada (`ensureSession`), y la suelta encuentra la pestaña en reposo.
      const staleRelease = staleReleaseByTab.get(tabId) ?? releaseStaleLaunch(mage, get, set, tabId);
      if (staleRelease !== undefined) await staleRelease;
      // Main decide si sale ya o espera en su cola. Aquí solo se ADELANTA lo que se ve: con un turno en marcha no hay
      // burbuja ni reloj nuevo (la cola se pinta con `queue_changed`); sin él, la burbuja sale al instante. Si main
      // decide otra cosa, `reconcileReceipt` lo corrige.
      const commandId = crypto.randomUUID();
      const paths = attachmentPaths === undefined ? {} : { attachmentPaths };
      const sentDocuments = sentDocumentsOf(documents);
      const optimisticBlockId = isTurnRunning(get().statusByChat[tabId]) ? null : beginTurnLocally(mage, get, set, tabId, { text: trimmed, attachments, nativeId: commandId, ...paths, ...sentDocuments });
      // Una parada que aún no ha salido (sesión por crear) va ANTES que este mensaje: si saliera detrás, main lo
      // devolvería al input al vaciar la cola para interrumpir.
      const behindStop = stopHoldOf(tabId);
      beginMessageSend(tabId);
      try {
        const sessionId = await get().ensureSession(tabId);
        await behindStop;
        const receipt = await mage.sendMessage({
          sessionId, text: trimmed, commandId,
          ...(attachments.length === 0 ? {} : { attachments }),
          ...(documents.length === 0 ? {} : { documents: documentRefsOf(documents) }),
          ...(mode === 'steer' ? { mode } : {}),
        });
        reconcileReceipt(mage, get, set, { tabId, receipt, optimisticBlockId, text: trimmed, attachments, commandId, sentDocuments, ...paths });
        dispatchPendingStop(mage, get, set, { tabId, sessionId });
      } catch (err) {
        // La parada pendiente es del primer mensaje: uno que salía detrás de ella no la olvida si falla.
        if (behindStop === undefined) forgetStop(set, tabId);
        failChat(set, tabId, describeError(err));
        restoreDraftAfterFailedSend(set, tabId, { text: trimmed, attachments, documents, ...paths });
      } finally {
        endMessageSend(tabId);
      }
    },

    // Compacta el contexto de la sesión activa (solo Claude): envía `/compact` como mensaje de usuario (no es un
    // control_request). El `compact_boundary` resultante pinta el marcador «Contexto compactado».
    compactActiveSession: async () => {
      const tab = get().tabs.find((t) => t.id === get().activeTabId);
      if (tab === undefined || tab.provider !== 'claude') return;
      await get().sendActiveMessage('/compact');
    },

    // Cambia el modelo de la pestaña activa (solo Claude). La Tab se actualiza siempre (el modelo ya se persiste con el
    // espacio de trabajo); `set_model` solo se envía si hay sesión viva.
    setActiveCwd: (cwd, targetTabId) => {
      const trimmed = cwd.trim();
      if (trimmed.length === 0) throw new Error(`cwd vacio al cambiar la carpeta: ${JSON.stringify(cwd)}`);
      const tabId = targetTabId ?? get().activeTabId;
      const tab = tabWithChangeableCwd(get(), tabId);
      if (tab.cwd === trimmed) return;
      // El título se deriva del último segmento del cwd (como al crear la pestaña), pero solo si el usuario no le
      // había puesto uno propio: no se pisa un título escrito a mano. Una carpeta temporal no da título: su último
      // segmento es un UUID, y una conversación nueva en el scratchpad nace sin él.
      const keepsDerivedTitle = tab.title === deriveTitle(tab.cwd) || isPlaceholderTitle(tab.title);
      const derivedTitle = isInsideScratch(get(), trimmed) ? '' : deriveTitle(trimmed);
      const title = keepsDerivedTitle ? derivedTitle : tab.title;
      set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, cwd: trimmed, title } : t)) }));
      schedulePersist(mage, get);
    },

    resetActiveCwdToScratch: async (targetTabId) => {
      const tabId = targetTabId ?? get().activeTabId;
      // Primero las comprobaciones: acuñar la carpeta temporal la crea en disco, y no debe quedar una huérfana.
      const tab = tabWithChangeableCwd(get(), tabId);
      await get().ensureScratchDir();
      if (isInsideScratch(get(), tab.cwd)) return;
      get().setActiveCwd(await mage.getScratchDir(), tabId);
    },

    setActiveModel: (model) => {
      const trimmed = model.trim();
      const tabId = get().activeTabId;
      const tab = get().tabs.find((t) => t.id === tabId);
      if (!isAcceptableModelId(trimmed) || tab === undefined || tab.model === trimmed) return;
      const supported = (get().modelCatalogByAccount[tab.accountId] ?? providerModels(CODEX_PROVIDER_ID, []) ?? [])
        .find((option) => option.id === trimmed)?.supportedEfforts;
      const effort = tab.provider === CODEX_PROVIDER_ID && supported !== undefined && tab.effort !== undefined && !supported.includes(tab.effort)
        ? undefined : tab.effort;
      set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, model: trimmed, effort } : t)) }));
      persistConversationPrefs(mage, get(), tabId);
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId !== undefined) {
        void mage
          .setModel({ sessionId, model: trimmed })
          .catch((err: unknown) => failChat(set, tabId, describeError(err)));
        if (tab.provider === CODEX_PROVIDER_ID && effort === undefined && tab.effort !== undefined) {
          void mage.setEffort({ sessionId, effort: '' })
            .catch((err: unknown) => failChat(set, tabId, describeError(err)));
        }
      }
      schedulePersist(mage, get);
    },

    // Fija el modo de permiso de la pestaña activa. La Tab se actualiza siempre (persiste y se aplica al arrancar con
    // `--permission-mode`); si hay sesión viva envía `set_permission_mode`.
    setActivePermissionMode: (mode) => {
      const tabId = get().activeTabId;
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab === undefined || !hasPermissionModes(tab.provider) || (tab.permissionMode ?? defaultModeOf(tab.provider)) === mode) return;
      set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, permissionMode: mode } : t)) }));
      persistConversationPrefs(mage, get(), tabId);
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId !== undefined) {
        void mage
          .setPermissionMode({ sessionId, mode })
          .catch((err: unknown) => failChat(set, tabId, describeError(err)));
      }
      schedulePersist(mage, get);
    },

    // Rota el modo de permiso de la pestaña activa por PERMISSION_MODES (Manual → Auto-editar → Plan → Auto → Omitir permisos).
    cyclePermissionMode: () => {
      const tab = get().tabs.find((t) => t.id === get().activeTabId);
      if (tab === undefined) return;
      const current = tab.permissionMode ?? 'default';
      // El ciclo sigue el orden de siempre con los modos que de verdad expone el CLI (en el runtime propio, los cinco
      // de Mage). Un modo desconocido (`dontAsk`) no está en el ciclo: -1, y el siguiente es el primero.
      const cycle = permissionCycleForProvider(tab.provider, get().permissionModes?.claude ?? null);
      if (cycle.length === 0) return;
      const index = cycle.findIndex((mode) => mode === current);
      const next = cycle[(index + 1) % cycle.length] ?? 'default';
      get().setActivePermissionMode(next);
    },

    // Fija el nivel de esfuerzo de la pestaña activa. `--effort` es un flag de ARRANQUE del CLI (no hay control_request
    // para cambiarlo en caliente): se guarda en la Tab, se persiste y se aplica la próxima vez que arranque o reanude
    // la sesión. Cadena vacía = sin flag (el del CLI).
    setActiveEffort: (effort) => {
      const clean = effort.trim().toLowerCase();
      const tabId = get().activeTabId;
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab === undefined || !['claude', CODEX_PROVIDER_ID, AGY_PROVIDER_ID].includes(tab.provider) || (tab.effort ?? '') === clean) return;
      const supported = (get().modelCatalogByAccount[tab.accountId] ?? providerModels(CODEX_PROVIDER_ID, []) ?? [])
        .find((option) => option.id === tab.model)?.supportedEfforts;
      if (tab.provider === CODEX_PROVIDER_ID && clean.length > 0 && !supported?.includes(clean)) return;
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.id !== tabId) return t;
          const { effort: _dropped, ...rest } = t;
          return clean.length === 0 ? rest : { ...rest, effort: clean };
        }),
      }));
      persistConversationPrefs(mage, get(), tabId);
      if (tab.provider === CODEX_PROVIDER_ID || tab.provider === AGY_PROVIDER_ID) {
        const sessionId = get().sessionIdByChat[tabId];
        if (sessionId !== undefined) void mage.setEffort({ sessionId, effort: clean })
          .catch((err: unknown) => failChat(set, tabId, describeError(err)));
      }
      schedulePersist(mage, get);
    },

    // Ultracode de la pestaña activa (solo Claude). Como el esfuerzo, es de ARRANQUE: se guarda en la Tab, se persiste
    // y vale al arrancar o reanudar la sesión. `false` quita el campo.
    setActiveUltracode: (on) => {
      const tabId = get().activeTabId;
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab === undefined || tab.provider !== 'claude' || (tab.ultracode === true) === on) return;
      set((s) => ({
        tabs: s.tabs.map((t) => {
          if (t.id !== tabId) return t;
          const { ultracode: _dropped, ...rest } = t;
          return on ? { ...rest, ultracode: true } : rest;
        }),
      }));
      persistConversationPrefs(mage, get(), tabId);
      schedulePersist(mage, get);
    },

    // «Continuar al restablecerse»: no se persiste (main tampoco lo recuerda tras reiniciar). Con sesion viva main es
    // quien decide si la cuenta lo admite; si lanza, la pestana vuelve a como estaba.
    setActiveResumeOnReset: async (on) => {
      const tabId = get().activeTabId;
      const tab = get().tabs.find((t) => t.id === tabId);
      if (tab === undefined || !offersResumeOnReset(tab, get().accounts) || (tab.resumeOnReset === true) === on) return;
      const apply = (enabled: boolean): void => set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? withResumeOnReset(t, enabled) : t)) }));
      apply(on);
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId === undefined) return;
      try {
        await mage.setResumeOnReset({ sessionId, enabled: on });
      } catch (err) {
        apply(!on);
        throw err;
      }
    },

    // Interrumpe el turno en curso de la pestaña activa (botón «Parar» y Escape). La pestaña vuelve a reposo AL
    // INSTANTE, sin esperar a que el agente atienda la orden: la orden sale ya y, si el agente aún no puede aceptarla
    // (sesión sin crear, CLI arrancando), queda pendiente. Lo que llegue del turno parado no lo reabre.
    interruptActiveSession: () => {
      const tabId = get().activeTabId;
      // Un Stop no envía la cola: main la vacía ANTES de interrumpir (su `result` ya no encuentra nada que mandar) y
      // devuelve sus mensajes, que vuelven al input para que el usuario decida.
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId === undefined || messageSendsInFlight.has(tabId)) {
        requestStopBeforeSend(get, set, tabId);
        return;
      }
      if (isTurnRunning(get().statusByChat[tabId])) stopTurnLocally(set, tabId);
      interruptSession(mage, get, set, { tabId, sessionId });
    },

    stopSubagent: (tabId, taskId) => {
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId === undefined || taskId.length === 0) return;
      void mage.stopTask({ sessionId, taskId }).catch((err: unknown) => failChat(set, tabId, describeError(err)));
    },

    // Responde a una elicitación MCP. La tarjeta se cierra cuando main confirma con `elicitation_resolved`.
    answerElicitation: async (tabId, answer) => {
      const sessionId = get().sessionIdByChat[tabId];
      if (sessionId === undefined) return;
      const request = get().elicitationsByChat[tabId]?.find((e) => e.request.requestId === answer.requestId)?.request;
      if (request?.mode === 'url' && answer.action === 'accept') await mage.openExternal(request.url);
      await mage.answerElicitation({ ...answer, sessionId });
    },

    // Responde al permiso pendiente de la pestaña activa y limpia el panel.
    answerActivePermission: (decision) => get().answerPermissionFor(get().activeTabId, decision),

    // Responde el permiso pendiente de UNA pestaña. NO predice el resultado: la petición pasa a «enviando» y la
    // tarjeta se cierra con `permission_resolved`, que main difunde a todos los clientes. Un recibo `rejected` no es
    // un error: ganó otro cliente y su `permission_resolved` cierra la tarjeta con la decisión buena. Si la llamada
    // lanza, se ve el error y la petición vuelve a quedar pendiente.
    answerPermissionFor: (tabId, decision, requestId) => {
      const queue = get().pendingByChat[tabId] ?? [];
      const pending = requestId === undefined ? queue[0] : queue.find((p) => p.requestId === requestId);
      const sessionId = get().sessionIdByChat[tabId];
      if (pending === undefined || sessionId === undefined || pending.sending === true) return;
      set((s) => markPermissionSending(s, tabId, pending.requestId, true));
      void mage.answerPermission({ sessionId, requestId: pending.requestId, decision }).catch((err: unknown) => {
        set((s) => ({
          ...markPermissionSending(s, tabId, pending.requestId, false),
          ...withBlocks(s, tabId, appendErrorBlock(blocksOf(s, tabId), describeError(err), nextBlockId())),
        }));
      });
    },

    requestAlwaysAllow: (tabId, requestId) => {
      const queue = get().pendingByChat[tabId] ?? [];
      const pending = requestId === undefined ? queue[0] : queue.find((p) => p.requestId === requestId);
      if (pending === undefined || !pending.view.allowScopes.includes('always')) return;
      set((s) => ({ alwaysPromptByChat: { ...s.alwaysPromptByChat, [tabId]: pending.requestId } }));
    },

    confirmAlwaysAllow: (tabId) => {
      const requestId = get().alwaysPromptByChat[tabId];
      if (requestId === undefined) return;
      set((s) => ({ alwaysPromptByChat: without(s.alwaysPromptByChat, tabId) }));
      get().answerPermissionFor(tabId, { behavior: 'allow', scope: 'always' }, requestId);
    },

    cancelAlwaysAllow: (tabId) => set((s) => ({ alwaysPromptByChat: without(s.alwaysPromptByChat, tabId) })),

    // Revoca una regla desde el panel de Permisos. No toca ningún permiso en vuelo: solo deja de auto-aprobar los SIGUIENTES.
    revokeAlwaysAllow: (tabId, toolName) => {
      set((s) => ({
        tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, alwaysAllowTools: removeAlwaysAllow(t.alwaysAllowTools ?? [], toolName) } : t)),
      }));
      persistConversationPrefs(mage, get(), tabId);
    },

    // Contesta una tarjeta de AskUserQuestion. Es EL MISMO can_use_tool que vería el panel de permiso y va por la misma
    // vía: `allow` con `updatedInput = {...input, answers}` (sin ese `updatedInput` el CLI usa el input original y el
    // modelo recibe «no me han contestado»). Guarda por requestId: si la petición ya no está en la cola (se canceló o
    // ya se contestó), no se contesta nada; contestar dos veces el mismo can_use_tool hace que main lance.
    answerQuestion: (requestId, answers) => {
      const tabId = get().activeTabId;
      const pending = (get().pendingByChat[tabId] ?? []).find((p) => p.requestId === requestId);
      if (pending === undefined) return;
      // Las respuestas se pintan al llegar `permission_resolved`, que las trae.
      get().answerPermissionFor(tabId, { behavior: 'allow', updatedInput: buildUpdatedInput(pending.input, answers) }, requestId);
    },

    // Enruta un evento del motor a la pestana correspondiente y aplica el reducer puro.
    handleEvent: (sessionId, event, seq) => {
      if (isStartupEvent(sessionId, seq)) return;
      // Un MCP del runtime pide login: aviso con botón, uno por login aunque lo pidan varias pestañas (el login es de
      // la app). Vale igual con la pestaña cerrada.
      if (event.kind === 'mcp_login_required') {
        notifyMcpLogin(mage, event.server, event.loginId);
        return;
      }
      const tabId = tabIdForSession(get(), sessionId);
      // Sin pestaña: una sesión en SEGUNDO PLANO (se cerró con trabajo en vuelo y sigue viva), la que se está creando
      // y aún no volvió de `createSession`, o un evento rezagado de una sesión ya parada, que se ignora.
      if (tabId === null) {
        if (get().backgroundSessions[sessionId] === undefined && sessionCreationInFlight.size > 0) earlyEvents.hold(sessionId, { event, seq, atMs: Date.now() });
        else applyBackgroundEvent(mage, get, set, sessionId, event);
        return;
      }
      if (consumedByStoppedTurn(get, set, tabId, event)) return;
      // UN SOLO `set` por evento: cada `set` de zustand ejecuta los selectores de TODOS los componentes montados. La
      // señal de actividad (la usa el indicador de «pensando» para el reloj y para detectar cuelgues) viaja en el
      // mismo parche que el reductor.
      const activeAt = Date.now();
      const blocksBefore = get().blocksByChat[tabId] ?? EMPTY_BLOCKS;
      set((s) => {
        const reduced = reduceEvent(s, tabId, event, activeAt);
        // Un turno que abre el CLI solo (sin mensaje del usuario) arranca su reloj con el evento que lo pone vivo, sea
        // `request_started`, `session_state` o la primera salida tras un error.
        const wasLive = isTurnLive(s.statusByChat[tabId]);
        const isLive = isTurnLive((reduced.statusByChat ?? s.statusByChat)[tabId]);
        const turnStart = nextTurnStart({ previous: s.turnStartByChat[tabId] ?? null, wasLive, isLive, nowMs: activeAt });
        return {
          ...reduced,
          lastActivityByChat: { ...s.lastActivityByChat, [tabId]: activeAt },
          turnStartByChat: withTurnStart(s.turnStartByChat, tabId, turnStart),
          ...unseenTurnPatch(s, tabId, event.kind === 'result', isLive && !wasLive),
        };
      });
      // El registro de artifacts vive AQUÍ y no dentro de `reduceEvent`: el reductor es PURO y llamar al IPC desde
      // dentro lo haría mentir (y reventaría en Vitest, donde no hay `window`). Solo en `tool_result`, el único evento
      // en el que una escritura puede haber TERMINADO o `applyToolResult` puede completar la publicación de un
      // artifact: así este barrido de bloques no se paga en cada delta de texto (miles por turno).
      if (event.kind === 'tool_result') {
        const blocksAfter = get().blocksByChat[tabId] ?? EMPTY_BLOCKS;
        recordPublishedArtifacts(mage, get(), tabId, blocksBefore, blocksAfter);
      }
      // Se deja `find` a propósito: `tabs` son unidades, no miles, y un índice por id habría que mantenerlo
      // sincronizado en cada alta, baja y reorden de pestañas.
      const tab = get().tabs.find((t) => t.id === tabId);
      // Al terminar un turno, refresca el uso de la cuenta de esa pestaña (el consumo acaba de subir). main cachea
      // ≥ 180 s: llamadas seguidas no golpean la red de más.
      if (event.kind === 'result' && tab !== undefined) void get().refreshUsage(tab.accountId);
      // Y su login: el CLI pudo renovar el token durante el turno, y la ficha seguía con la lectura anterior.
      if (event.kind === 'result' && tab !== undefined) {
        void get().reloadLogin(tab.accountId).catch((err: unknown) => console.warn('No se pudo releer la sesión de la cuenta:', describeError(err)));
      }
      // Y el de git: el agente acaba de tocar ficheros, quizá de hacer commit.
      if (event.kind === 'result' && tab !== undefined) void get().refreshGit(tab.id);
      // Y el del PR: quizá acaba de hacer push o de abrirlo.
      if (event.kind === 'result' && tab !== undefined) {
        void get().refreshPr(tab.id).catch((err: unknown) => console.warn('No se pudo leer el PR:', describeError(err)));
      }
      detectPrBinding(get, tabId, event);
      // El id de conversación de Codex/agy se conoce al arrancar: se persiste para poder reabrir la conversación.
      // Y sus preferencias: main ya liga la sesión a la conversación, así que lo elegido antes del arranque deja de
      // estar bajo el id de sesión de Mage y queda en la conversación que se reabrirá.
      // Los modos que ofrece agy (sin `auto` donde no funciona su sandbox): los selectores de modo de agy ofrecen esos.
      if (event.kind === 'session_init' && tab?.provider === AGY_PROVIDER_ID && event.permissionModes !== undefined) set({ agyPermissionModes: event.permissionModes });
      if (event.kind === 'session_init' && tab !== undefined && ownsConversation(tab.provider)) {
        schedulePersist(mage, get);
        persistConversationPrefs(mage, get(), tab.id);
        // Con el hilo ya conocido, el proyecto de la pestaña pasa a guardar ese id: cerrada la pestaña, es lo único que
        // el historial puede casar.
        if (tab.projectId !== undefined) get().assignChatProject(tab.resumeSessionId, tab.id, tab.projectId);
      }
      // El título que generó el CLI tras el primer turno (Claude): la pestaña lo toma como su nombre.
      if (event.kind === 'session_title') get().renameTab(tabId, event.title);
      if (event.kind === 'conversation_reset') carryLaunchMode(sessionId, event.newSessionId);
      // La propia sesión activó o quitó «Continuar al restablecerse» por el MCP: el interruptor del menú «+» lo refleja.
      if (event.kind === 'resume_on_reset_changed') set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? withResumeOnReset(t, event.enabled) : t)) }));
      // Main sacó de su cola el primero como turno propio: se pinta como si se acabara de enviar. Si no pudo
      // enviarlo, vuelve al input con el error.
      if (event.kind === 'queued_message_sent') beginTurnLocally(mage, get, set, tabId, { text: event.message.text, attachments: event.message.attachments, nativeId: event.message.id });
      // Mage mandó un mensaje a la conversación libre (la respuesta de una subsesión): el CLI no lo reemite y la pestaña
      // no lo escribió, así que se pinta igual que uno enviado desde aquí.
      if (event.kind === 'injected_message_sent') beginTurnLocally(mage, get, set, tabId, { text: event.text, attachments: [], nativeId: null });
      if (event.kind === 'queued_message_failed') {
        failChat(set, tabId, renderLocalized(t, event.localized));
        restoreDraftAfterFailedSend(set, tabId, { text: event.message.text, attachments: event.message.attachments });
      }
      // Destino real de un directo. Y con el fin del turno, «Enviar ahora» vuelve a estar disponible.
      if (event.kind === 'message_delivery') settleDelivery(mage, get, set, tabId, event);
      if (event.kind === 'result') set((s) => ({ notSteerableByChat: without(s.notSteerableByChat, tabId) }));
      // Comandos locales con efecto en la pestaña: `/rename` la renombra al instante y `/clear` deja persistido el id
      // nuevo, para que reabrir Mage reanude la conversación de después.
      if (event.kind === 'local_command_output' && event.command === 'rename') applyCliRename(get, tabId, event);
      // La terminal (u otra vista) rebobinó esta conversación; la pestaña relee su rama vigente.
      if (event.kind === 'conversation_rewound' && !rewindsInFlight.has(tabId)) transcriptStoreForTab(tabId).getState().refresh();
      if (event.kind === 'conversation_reset') {
        schedulePersist(mage, get);
        persistConversationPrefs(mage, get(), tabId);
      }
      // Notificación del SO: main solo la muestra si la ventana no tiene el foco. Se pasa el título de la pestaña como
      // cuerpo; los eventos de ruido devuelven null (no se notifica). Un permiso que main contestó solo (una regla) no
      // llega aquí como petición: no avisa.
      if (tab !== undefined) {
        const isSubsession = tab.createdBy !== undefined;
        const content = notificationForEvent(event, { tabTitle: displayTitle(tab.title), rules: get().settings.notificationRules, isSubsession });
        if (content !== null) void mage.notify(toNotifyParams(content, { tabId, sessionId })).catch(() => undefined);
        toastIfHidden(get, event, { tabId, tabTitle: displayTitle(tab.title), target: { tabId, sessionId }, isSubsession });
      }
    },
  }));
  followFocusedTabAccount(store);
  notifyBypassActivations(store);
  return store;
}

// «Tu turno»: un `result` en una pestaña que no está en ningún panel visible la marca; empezar otro turno la
// desmarca. Cualquier otro evento no toca el mapa (parche vacío).
function unseenTurnPatch(s: WorkbenchState, tabId: string, turnEnded: boolean, turnStarted: boolean): Partial<WorkbenchState> {
  if (turnEnded) return { unseenTurnByChat: markTurnEnded(s.unseenTurnByChat, tabId, [s.activeTabId, ...visibleTabIds(s.splitLayout)]) };
  if (turnStarted) return { unseenTurnByChat: clearUnseenTurn(s.unseenTurnByChat, tabId) };
  return {};
}

// Si el envío falla, lo enviado vuelve a la caja para reintentar sin reescribirlo. Solo si la caja sigue vacía: lo que
// el usuario haya empezado a escribir después no se pisa.
// Los documentos por ruta vuelven como fichas: main los lee al enviar, asi que un documento que falla (ya no existe, es
// demasiado grande…) deja el mensaje sin salir y el usuario lo corrige sin volver a adjuntarlo todo. Las citas vuelven como
// fichas, no como etiquetas en el texto.
function restoreDraftAfterFailedSend(set: SetFn, tabId: string, sent: { readonly text: string; readonly attachments: readonly ImageAttachment[]; readonly attachmentPaths?: readonly (string | null)[]; readonly documents?: readonly DocumentRef[] }): void {
  const { attachments } = sent;
  set((s) => {
    if (s.draftByChat[tabId] !== undefined) return {};
    const { text, quotes } = draftPartsOf(sent.text);
    const restored = attachments.map((attachment, index) => ({ attachment, byteLength: base64ByteLength(attachment.data), sourcePath: sent.attachmentPaths?.[index] ?? null }));
    return { draftByChat: { ...s.draftByChat, [tabId]: { text, attachments: restored, mentions: [], documents: draftDocumentsOf(sent.documents ?? []), quotes } } };
  });
}

type DeliveryEvent = Extract<MageEvent, { kind: 'message_delivery' }>;

// Avisos para todos los clientes (también los directos que mandó otro); la burbuja, solo si es de este cliente.
function settleDelivery(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string, event: DeliveryEvent): void {
  if (event.into === 'queue' && event.turnKind !== null) {
    const turnKind = event.turnKind;
    set((s) => ({ notSteerableByChat: { ...s.notSteerableByChat, [tabId]: turnKind } }));
  }
  for (const notice of deliveryNotices(event)) patchBlocks(set, tabId, (blocks) => appendSystemBlock(blocks, renderLocalized(t, notice), nextBlockId()));
  const blockId = get().steeringByChat[tabId]?.[event.commandId];
  if (blockId === undefined) return;
  set((s) => ({ steeringByChat: { ...s.steeringByChat, [tabId]: without(s.steeringByChat[tabId] ?? {}, event.commandId) } }));
  settleOwnSteer(mage, get, set, { tabId, blockId, event });
}

// Dentro del turno la burbuja se queda; con turno propio arranca el reloj; a la cola sale del hilo (la pinta la
// cola); fallido sale, deja el error SIN cambiar el estado del turno y el texto vuelve al borrador. Un turno nuevo ya cerrado no arranca nada.
function settleOwnSteer(mage: MageClient, get: () => WorkbenchState, set: SetFn, own: { readonly tabId: string; readonly blockId: string; readonly event: DeliveryEvent }): void {
  const { tabId, blockId, event } = own;
  if (event.into === 'active_turn') return;
  // Turno ya cerrado (lo dedujo main tras su `result`): el mensaje se envió y la burbuja se queda, pero no hay reloj que arrancar.
  if (event.into === 'new_turn' && event.turnClosed === true) return;
  if (event.into === 'new_turn') return startTurnClock(mage, get, set, tabId);
  patchBlocks(set, tabId, (blocks) => blocks.filter((b) => b.id !== blockId));
  if (event.into === 'queue') return;
  const reason = renderLocalized(t, event.localized ?? localized('chat.steer.failed'));
  patchBlocks(set, tabId, (blocks) => appendErrorBlock(blocks, reason, nextBlockId()));
  // Delante de lo que ya se haya escrito, sin pisarlo (p. ej. el directo que el CLI no llegó a enviar).
  returnMessagesToDraft(get, tabId, [event.message]);
}

// Aviso de «Omitir permisos» al ACTIVARLO, venga de donde venga (chip, Shift+Tab, atajo o evento del CLI). Es una
// suscripción y no un efecto de componente: el efecto avisaría en cada montaje con el modo activo. Mismo aviso que el de
// coste de la pestaña (`cost-advice:<tab>`): se sustituyen entre sí.
function notifyBypassActivations(store: { subscribe: (fn: (s: WorkbenchState, prev: WorkbenchState) => void) => unknown }): void {
  store.subscribe((state, prev) => {
    for (const tab of bypassActivatedTabs(prev.tabs, state.tabs)) {
      notify({ level: 'warning', title: bypassPermissionsAdvice(), body: displayTitle(tab.title), dedupeKey: `cost-advice:${tab.id}`, source: 'prompt' });
    }
  });
}

// La cuenta activa sigue a la conversación enfocada. Es una suscripción y no un cambio en `setActiveTab`: el foco cambia
// por muchos caminos (cerrar, mover, adoptar, restaurar) y todos pasan por `activeTabId`. `setActiveAccount` refresca
// uso e historial de la cuenta nueva.
function followFocusedTabAccount(store: { subscribe: (fn: (s: WorkbenchState, prev: WorkbenchState) => void) => unknown }): void {
  store.subscribe((state, prev) => {
    if (state.activeTabId === prev.activeTabId) return;
    const tab = state.tabs.find((t) => t.id === state.activeTabId);
    if (tab === undefined || tab.accountId === state.activeAccountId) return;
    if (!state.accounts.some((a) => a.id === tab.accountId)) return; // cuenta borrada o aun sin descubrir
    state.setActiveAccount(tab.accountId);
  });
}

// `window.mage` se resuelve EN CADA LLAMADA, no al importar el módulo: así un test de Vitest (entorno node, sin
// `window`) puede importar este fichero; solo estalla si de verdad se llama al IPC.
const browserMage: MageClient = new Proxy({} as MageClient, {
  get: (_target, prop: string | symbol) => (window.mage as unknown as Record<string | symbol, unknown>)[prop],
});

// Instancia de la app. Los tests no usan esta: crean la suya con `createWorkbenchStore(mock)`.
export const useWorkbenchStore = createWorkbenchStore(browserMage);

// ¿Esta tool tiene «Permitir siempre aquí» en ESTA conversación? Lo consultan los dos lados de la misma decisión (el
// reductor, para no pintar tarjeta, y `handleEvent`, para mandar la respuesta) y tienen que coincidir exactamente: con
// dos criterios distintos saldría una tarjeta que se contesta sola, o una petición colgada sin tarjeta.
export interface PendingPermission {
  readonly requestId: string;
  // La respuesta de este cliente va de camino a main: botones desactivados hasta `permission_resolved`.
  readonly sending?: true;
  // El `input` original de la tool: hace falta para responder a un AskUserQuestion, donde la respuesta viaja como
  // `updatedInput = {...input, answers}`.
  readonly input: Readonly<Record<string, unknown>>;
  readonly view: PermissionView;
}

// La petición que contestan el panel de Permisos, los atajos y el dock de preguntas: la que MÁS lleva esperando.
// Devuelve la referencia guardada, así que vale como selector de zustand sin renderizados de más.
// Cierra una elicitation (queda como registro en la lista) y devuelve la pestaña a 'streaming' si ya no
// espera nada del usuario.
function settleElicitation(state: WorkbenchState, tabId: string, requestId: string, outcome: 'accept' | 'decline' | 'cancel'): Partial<WorkbenchState> {
  const list = state.elicitationsByChat[tabId] ?? [];
  if (!list.some((e) => e.request.requestId === requestId && e.state === 'pending')) return {};
  const next = list.map((e) => (e.request.requestId === requestId ? { ...e, state: outcome } : e));
  const waiting = next.some((e) => e.state === 'pending') || (state.pendingByChat[tabId]?.length ?? 0) > 0;
  return {
    elicitationsByChat: { ...state.elicitationsByChat, [tabId]: next },
    ...(waiting || state.statusByChat[tabId] !== 'needs_permission' ? {} : { statusByChat: { ...state.statusByChat, [tabId]: 'streaming' as const } }),
  };
}

// Suelta la sesión de una pestaña que se va a migrar SIN cerrarla: la pestaña conserva su sitio, su título y su
// borrador, y queda apuntando a su conversación (`resumeSessionId`) para que reabrirla la reutilice. Una sesión que main
// deja en segundo plano al cerrarla (turno en marcha o permiso pendiente) se para igual: migrar descarta ese turno.
// La pestaña que abre o reasigna `openConversation`: fijada si la conversación tiene dueña; suelta si el usuario pidió
// otra cuenta (la migró), aunque viniera fijada.
function pinOpenedTab(tab: Tab, pin: { readonly owner: string | undefined; readonly explicit: boolean }): Tab {
  if (pin.explicit) {
    const { accountPinned: _suelta, ...rest } = tab;
    return rest;
  }
  return pin.owner === undefined ? tab : { ...tab, accountPinned: true };
}

async function releaseTabSessionForMigration(mage: MageClient, get: () => WorkbenchState, set: SetFn, target: { readonly tabId: string; readonly conversationId: string }): Promise<void> {
  const { tabId, conversationId } = target;
  const live = get().sessionIdByChat[tabId];
  detachLiveSession(set, tabId, conversationId);
  if (live === undefined) return;
  if (await closeSessionInMain(mage, live)) await mage.stop(live);
}

// La pestaña se queda apuntando a su conversación (`resumeSessionId`) y olvida su estado de motor.
function detachLiveSession(set: SetFn, tabId: string, conversationId: string): void {
  set((s) => detachedPatch(s, tabId, conversationId));
}

function detachedPatch(s: WorkbenchState, tabId: string, conversationId: string): Partial<WorkbenchState> {
  return {
    tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, resumeSessionId: conversationId } : t)),
    sessionIdByChat: without(s.sessionIdByChat, tabId),
    statusByChat: without(s.statusByChat, tabId),
    pendingByChat: without(s.pendingByChat, tabId),
    elicitationsByChat: without(s.elicitationsByChat, tabId),
    streamingIdByChat: without(s.streamingIdByChat, tabId),
    queuedByChat: without(s.queuedByChat, tabId),
    steeringByChat: without(s.steeringByChat, tabId),
  };
}

// Main cerró la sesión de esta pestaña (subsesión terminada o `mage_close_session`): la pestaña hace lo de soltar una
// sesión inactiva —queda apuntando a su conversación— y lo dice en el hilo; escribir de nuevo la reabre con `--resume`.
// Sin conversación todavía (el CLI no llegó a dar su id) no hay a qué apuntar y no se toca nada.
function closedByMagePatch(state: WorkbenchState, tabId: string): Partial<WorkbenchState> {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined) return {};
  const conversationId = conversationIdOfTab(tab, state.sessionIdByChat[tabId]);
  if (conversationId === undefined) return {};
  const line = appendSystemBlock(blocksOf(state, tabId), closedByMageText(), nextBlockId());
  return { ...detachedPatch(state, tabId, conversationId), ...withBlocks(state, tabId, line) };
}

// Suelta el proceso de una pestaña inactiva sin cerrarla; escribir la reanuda (`ensureSession` con `resumeSessionId`).
// No llama a `mage.stop`: si main contesta `background` (algo empezó justo ahora), queda en segundo plano como una pestaña cerrada.
async function releaseIdleTabSession(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string): Promise<void> {
  const tab = get().tabs.find((t) => t.id === tabId);
  const live = get().sessionIdByChat[tabId];
  if (tab === undefined || live === undefined) return;
  const conversationId = conversationIdOfTab(tab, live);
  if (conversationId === undefined) return;
  detachLiveSession(set, tabId, conversationId);
  await closeSessionInMain(mage, live);
}

// Suelta el proceso de una pestaña de Claude que arrancó al otro lado de «Omitir permisos» que su modo actual: el envío
// que viene detrás lo relanza (`ensureSession` con `--resume`) con las reglas de acciones externas que tocan. undefined
// si no hay nada que soltar, y el envío sigue sin esperar. Con turno, permisos abiertos, cola o trabajo en segundo
// plano no se suelta: el mensaje va al proceso de siempre y se vuelve a mirar en el siguiente envío.
function releaseStaleLaunch(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string): Promise<void> | undefined {
  const state = get();
  const tab = state.tabs.find((t) => t.id === tabId);
  const sessionId = state.sessionIdByChat[tabId];
  if (tab?.provider !== CLAUDE_PROVIDER_ID || sessionId === undefined) return undefined;
  if (!isExternalActionAskStale(launchModeBySession.get(sessionId), tab.permissionMode)) return undefined;
  if (decideStaleLaunchRelease(idleFactsOf(state, tabId, Date.now())).kind !== 'close') return undefined;
  const release = releaseIfMainAllows(mage, get, set, { tabId, sessionId }).finally(() => staleReleaseByTab.delete(tabId));
  staleReleaseByTab.set(tabId, release);
  return release;
}

// Main tiene la última palabra (keep-alive, otros clientes). Mientras contesta pudo empezar algo (la cola de main, un
// mensaje inyectado) o cambiar la sesión: entonces no se suelta.
async function releaseIfMainAllows(mage: MageClient, get: () => WorkbenchState, set: SetFn, target: { readonly tabId: string; readonly sessionId: string }): Promise<void> {
  if (!(await mainAllowsRelease(mage, target.sessionId))) return;
  if (get().sessionIdByChat[target.tabId] !== target.sessionId) return;
  if (decideStaleLaunchRelease(idleFactsOf(get(), target.tabId, Date.now())).kind !== 'close') return;
  await releaseIdleTabSession(mage, get, set, target.tabId);
}

// La pestaña de la conversación migrada ocupa el sitio exacto de la vieja, con su título, su borrador, su proyecto y su
// chincheta; después la vieja se cierra como «movida» (sin sesión y fuera del árbol: no colapsa ningún panel ni archiva
// el worktree). La migrada tiene otro id, y el proyecto y las fijadas van por id: el nuevo sustituye al viejo.
async function placeMigratedTab(
  get: () => WorkbenchState,
  set: SetFn,
  target: { readonly oldTabId: string; readonly newTabId: string; readonly fromId: string; readonly toId: string },
): Promise<void> {
  const { oldTabId, newTabId } = target;
  const old = get().tabs.find((t) => t.id === oldTabId);
  if (old === undefined) throw new Error(`Pestaña migrada inexistente: ${oldTabId}`);
  const draft = get().draftByChat[oldTabId];
  set((s) => ({
    splitLayout: replaceTabInPlace(s.splitLayout, oldTabId, newTabId),
    activeTabId: newTabId,
    tabs: s.tabs.map((t) => (t.id === newTabId ? migratedTabFrom(t, old) : t)),
    draftByChat: draft === undefined ? s.draftByChat : { ...s.draftByChat, [newTabId]: draft },
    settings: settingsWithRenamedConversation(s.settings, target),
  }));
  await get().closeTab(oldTabId, { moved: true });
}

function migratedTabFrom(created: Tab, old: Tab): Tab {
  return {
    ...created,
    ...(isPlaceholderTitle(old.title) ? {} : { title: old.title }),
    ...(old.projectId === undefined ? {} : { projectId: old.projectId }),
    ...(old.pinned === undefined ? {} : { pinned: old.pinned }),
  };
}

// Migra la conversación de una pestaña a una cuenta de otro proveedor (o de otra cuenta de Codex/agy). La pestaña no se
// cierra antes: se suelta su sesión, y la conversación nueva ocupa después su sitio con su título y su borrador.
async function migrateToOtherProvider(
  get: () => WorkbenchState,
  set: SetFn,
  mage: MageClient,
  ctx: { readonly tabId: string; readonly sessionId: string; readonly destAccountId: string },
): Promise<void> {
  const params = migrationParamsOf(get(), ctx.tabId, ctx.destAccountId);
  await releaseTabSessionForMigration(mage, get, set, { tabId: ctx.tabId, conversationId: ctx.sessionId });
  await get().discardBackgroundConversation(ctx.sessionId);
  const result = await mage.migrateConversation({ ...params, sessionId: ctx.sessionId });
  get().setActiveAccount(ctx.destAccountId);
  await get().loadConversationHistory();
  const migrated = get().conversationHistory.find((c) => c.sessionId === result.sessionId);
  if (migrated === undefined) return get().closeTab(ctx.tabId, { moved: true });
  await get().openConversation(migrated);
  const created = get().tabs.find((t) => t.id !== ctx.tabId && t.resumeSessionId === result.sessionId);
  if (created === undefined) throw new Error(`La conversación migrada no se abrió: ${result.sessionId}`);
  const settingsBefore = get().settings;
  await placeMigratedTab(get, set, { oldTabId: ctx.tabId, newTabId: created.id, fromId: ctx.sessionId, toId: result.sessionId });
  if (get().settings !== settingsBefore) persistSettingsNow(mage, get);
}

// Lo que main necesita para migrar (o estimar) la conversación de una pestaña a otra cuenta.
function migrationParamsOf(state: WorkbenchState, tabId: string, destAccountId: string): MigrateConversationParams {
  const tab = state.tabs.find((t) => t.id === tabId);
  const source = state.accounts.find((a) => a.id === tab?.accountId);
  const dest = state.accounts.find((a) => a.id === destAccountId);
  const sessionId = tab === undefined ? undefined : conversationIdOfTab(tab, state.sessionIdByChat[tabId]);
  if (tab === undefined || source === undefined || dest === undefined || sessionId === undefined || tab.provider !== source.providerId) {
    throw new Error(`Esta conversacion (${tab?.provider ?? 'sin pestana'}) no se puede migrar a ${dest?.providerId ?? destAccountId}`);
  }
  return {
    sourceAccountDir: source.id, sourceProvider: asAccountProvider(source.providerId), sessionId, cwd: tab.cwd,
    destAccountDir: dest.id, destProvider: asAccountProvider(dest.providerId), sourceAccountLabel: source.alias,
    ...(isPlaceholderTitle(tab.title) ? {} : { title: tab.title }),
  };
}

function asAccountProvider(id: string): AccountProviderId {
  if (id === 'claude' || id === 'codex' || id === 'agy') return id;
  throw new Error(`Proveedor de cuenta desconocido: ${JSON.stringify(id)}`);
}

function lastTurnUsagePatch(state: WorkbenchState, tabId: string, usage: TurnUsage | undefined): Partial<WorkbenchState> {
  if (usage === undefined || !countsAsLastTurn(usage)) return {};
  return { lastTurnUsageByChat: { ...state.lastTurnUsageByChat, [tabId]: usage } };
}

// Acumula el uso del turno de una pestaña de Codex o agy (las de Claude lo leen de su transcripción).
function providerUsagePatch(state: WorkbenchState, tabId: string, usage: TurnUsage | undefined): Partial<WorkbenchState> {
  if (usage === undefined) return {};
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined || !ownsConversation(tab.provider)) return {};
  const next = accumulateProviderUsage(state.providerUsageByChat[tabId], usage);
  return next === null ? {} : { providerUsageByChat: { ...state.providerUsageByChat, [tabId]: next } };
}

// El id de conversación de una pestaña de Codex o agy, la primera vez que se conoce. Es lo que permite
// reabrirla (`thread/resume`, `--conversation`) y leer su historial; Claude y el runtime propio usan el de Mage.
function codexThreadBinding(state: WorkbenchState, tabId: string, threadId: string): Partial<WorkbenchState> {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined || !ownsConversation(tab.provider) || tab.resumeSessionId !== undefined || threadId.length === 0) return {};
  return { tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, resumeSessionId: threadId } : t)) };
}

// Pestaña de Codex o agy cuyo id de conversación no existe en su cuenta. Sin emparejar por heurística con ningún
// rollout: se olvida el id —el primer turno abre un hilo nuevo en vez de reanudar uno inexistente, y el espacio de
// trabajo deja de guardarlo— y se marca para el aviso. Solo si el id sigue siendo el de la pestaña y no hay sesión
// viva: una lectura tardía no toca una pestaña que ya cambió de conversación.
export function missingConversationPatch(
  state: Pick<WorkbenchState, 'tabs' | 'sessionIdByChat' | 'missingConversationByChat'>,
  tabId: string,
  conversationId: string,
): Pick<WorkbenchState, 'tabs' | 'missingConversationByChat'> | null {
  const tab = state.tabs.find((t) => t.id === tabId);
  if (tab === undefined || !ownsConversation(tab.provider)) return null;
  if (tab.resumeSessionId !== conversationId || state.sessionIdByChat[tabId] !== undefined) return null;
  return {
    tabs: state.tabs.map((t) => (t.id === tabId ? withoutResume(t) : t)),
    missingConversationByChat: { ...state.missingConversationByChat, [tabId]: tab.provider },
  };
}

function withoutResume(tab: Tab): Tab {
  const { resumeSessionId: _forgotten, ...rest } = tab;
  return rest;
}

export function headPermission(state: Pick<WorkbenchState, 'pendingByChat'>, tabId: string): PendingPermission | null {
  return state.pendingByChat[tabId]?.[0] ?? null;
}

// --- Reductor del motor (fuera del store: lógica pura sobre el estado) ----------------

// Función PURA (evento + estado → parche de estado), exportada para probarla sin montar el store ni simular
// `window.mage`. No es API de los componentes: ellos usan `handleEvent`. Una PREGUNTA no se auto-permite ni habiendo
// regla: no es una autorización, es un turno de palabra que hay que contestar con datos (y su regla no puede existir:
// la tarjeta de permiso, la única que crea reglas, no se pinta para preguntas).
export function reduceEvent(state: WorkbenchState, tabId: string, event: MageEvent, nowMs: number = Date.now()): Partial<WorkbenchState> {
  const blocks = blocksOf(state, tabId);
  const streamingId = state.streamingIdByChat[tabId] ?? null;
  switch (event.kind) {
    case 'stream_delta': {
      // Un delta de texto cierra el pensamiento en curso: el agente ha pasado de pensar a escribir.
      const result = appendDelta(closeThinking(blocks, null), streamingId, event.text, { id: nextBlockId(), atMs: nowMs });
      // Solo se emiten las claves que CAMBIAN de verdad: un mapa nuevo en cada delta re-renderizaría `TabBar` y
      // `ChatSidebar` (se suscriben al mapa entero) aunque el estado ya fuese «streaming».
      const sameStreamingId = state.streamingIdByChat[tabId] === result.streamingId;
      const alreadyStreaming = state.statusByChat[tabId] === 'streaming';
      return {
        ...withBlocks(state, tabId, result.blocks),
        ...(sameStreamingId ? {} : { streamingIdByChat: { ...state.streamingIdByChat, [tabId]: result.streamingId } }),
        ...(alreadyStreaming ? {} : { statusByChat: { ...state.statusByChat, [tabId]: 'streaming' } }),
      };
    }
    case 'tool_use': {
      // Un `Task`/`Agent` NO es una tool más: tiene bloque propio, con su transcripción aparte. Al empezar una tool
      // también se cierra el pensamiento en curso.
      const closed = closeThinking(closeStreaming(blocks, streamingId), null);
      const next = SUBAGENT_TOOL_NAMES.has(event.tool.toolName)
        ? appendSubagentBlock(closed, event.tool, nextBlockId())
        : appendToolUse(closed, event.tool, nextBlockId());
      return {
        ...withBlocks(state, tabId, next),
        streamingIdByChat: { ...state.streamingIdByChat, [tabId]: null },
        statusByChat: { ...state.statusByChat, [tabId]: 'streaming' },
      };
    }
    case 'tool_result': {
      // Un `Task`/`Agent` tiene bloque propio: su resultado rellena el subagente, no una caja de tool.
      const withSubagent = applySubagentResult(blocks, event.result);
      if (withSubagent !== blocks) return withBlocks(state, tabId, withSubagent);
      const next = applyToolResult(blocks, event.result);
      return withBlocks(state, tabId, next);
    }
    // Nueva petición al modelo con la pestaña parada: el CLI abre un turno solo (el de la notificación de una tarea
    // en segundo plano). Cuenta como turno en marcha: la cola de Mage espera.
    case 'request_started': {
      const idle = (state.statusByChat[tabId] ?? 'idle') === 'idle';
      return idle ? { statusByChat: { ...state.statusByChat, [tabId]: 'streaming' } } : {};
    }
    // Progreso o fin de un subagente en segundo plano: llega aunque la pestaña esté `idle`.
    case 'subagent_update': {
      const next = applySubagentUpdate(blocks, event);
      if (next === blocks) return {};
      return withBlocks(state, tabId, next);
    }
    // Pensamiento EN VIVO: solo existe mientras el turno corre; al reanudar, el CLI persiste los bloques `thinking`
    // vacíos (medido) y queda el «▸ Pensó» sin cuerpo.
    case 'thinking_delta':
      return withBlocks(state, tabId, appendThinkingDelta(blocks, event.text, nextBlockId()));
    case 'permission_request': {
      // Una petición de permiso deja SIEMPRE la petición pendiente (`pendingByChat`) y, salvo que haya regla, una
      // tarjeta en el hilo. Panel y tarjeta comparten esa petición: quien contesta primero deja al otro sin nada que
      // contestar, lo que hace estructuralmente imposible la doble respuesta (contestar dos veces el mismo
      // can_use_tool hace que main lance). AskUserQuestion es un can_use_tool como cualquier otro, pero se pinta
      // como tarjeta de PREGUNTA: se reconoce por la FORMA del input, no por el nombre de la tool.
      const questions = parseAskUserQuestion(event.request.input);
      const view = mapPermissionToView(event.request);
      const queue = state.pendingByChat[tabId] ?? [];
      // Un reenvío del mismo can_use_tool no se encola dos veces: se contestaría dos veces.
      const pending = queue.some((p) => p.requestId === event.request.requestId)
        ? {}
        : { pendingByChat: { ...state.pendingByChat, [tabId]: [...queue, { requestId: event.request.requestId, input: event.request.input, view }] } };

      // Lo que cubre una regla «Permitir siempre» lo contesta main y no llega aquí como petición. La tarjeta: de
      // pregunta si el input tiene esa forma, de permiso si no. En los dos casos, una sola por requestId.
      const yaTieneTarjeta = questions === null
        ? hasPermissionBlock(blocks, event.request.requestId)
        : hasQuestionBlock(blocks, event.request.requestId);
      const conTarjeta = yaTieneTarjeta
        ? {}
        : withBlocks(
            state,
            tabId,
            questions === null
              ? appendPermissionBlock(blocks, {
                  id: nextBlockId(),
                  requestId: event.request.requestId,
                  toolName: event.request.toolName,
                  prompt: view.prompt,
                  target: view.target,
                  summary: view.summary,
                  allowScopes: view.allowScopes,
                  rule: view.rule,
                  ...(event.request.reason === undefined ? {} : { reason: event.request.reason }),
                })
              : appendQuestionBlock(blocks, { id: nextBlockId(), requestId: event.request.requestId, questions }),
          );

      return {
        ...conTarjeta,
        ...pending,
        statusByChat: { ...state.statusByChat, [tabId]: 'needs_permission' },
      };
    }
    case 'elicitation_request': {
      const list = state.elicitationsByChat[tabId] ?? [];
      if (list.some((e) => e.request.requestId === event.request.requestId)) return {};
      return {
        elicitationsByChat: { ...state.elicitationsByChat, [tabId]: [...list, { request: event.request, state: 'pending' }] },
        statusByChat: { ...state.statusByChat, [tabId]: 'needs_permission' },
      };
    }
    case 'elicitation_cancelled':
      return settleElicitation(state, tabId, event.requestId, 'cancel');
    case 'elicitation_resolved':
      return settleElicitation(state, tabId, event.requestId, event.action);
    // main aceptó UNA respuesta (de esta ventana o de otro cliente): cierra la tarjeta con la decisión y quita la
    // petición de pendientes; si esta ventana ya lo había hecho al contestar, no cambia nada.
    case 'permission_resolved':
      return resolvedPermissionPatch(state, tabId, event);
    // main contestó solo, por una regla. No deja rastro (el usuario ya dijo que sí).
    case 'permission_auto_answered':
      return {};
    case 'permission_cancelled': {
      // Si no había tarjeta para ese requestId, `cancelQuestionBlock` devuelve el MISMO array y no se emite parche
      // de bloques: un parche vacío tiene que seguir siendo vacío.
      const cancelled = resolvePermissionBlock(cancelQuestionBlock(blocks, event.requestId), event.requestId, 'cancelled');
      return {
        ...(cancelled === blocks ? {} : withBlocks(state, tabId, cancelled)),
        ...clearPermissionIfMatches(state, tabId, event.requestId),
      };
    }
    // Fin de turno. Si el proveedor reporta uso en su terminador (`agy`), se guarda por pestaña y lo pinta el panel
    // Contexto («Tokens del último turno»); no entra al hilo.
    case 'result': {
      const closed = closeStreaming(blocks, streamingId);
      return {
        ...providerUsagePatch(state, tabId, event.result.usage),
        ...lastTurnUsagePatch(state, tabId, event.result.usage),
        ...withBlocks(state, tabId, closed),
        streamingIdByChat: { ...state.streamingIdByChat, [tabId]: null },
        statusByChat: { ...state.statusByChat, [tabId]: 'idle' },
      };
    }
    case 'session_state':
      return { statusByChat: { ...state.statusByChat, [tabId]: mapSessionState(event.state) } };
    // Reinicio automático del agente: marcador de sistema y estado a 'idle'. Se cierra el bloque en streaming (si había
    // uno a medias, ese texto ya no continuará) y se deja la pestaña viva: el motor reanuda la conversación por su cuenta.
    case 'session_restarting': {
      const next = appendSystemBlock(
        closeStreaming(blocks, streamingId),
        restartingText(event.attempt, event.delayMs),
        nextBlockId(),
      );
      return {
        ...withBlocks(state, tabId, next),
        streamingIdByChat: { ...state.streamingIdByChat, [tabId]: null },
        statusByChat: { ...state.statusByChat, [tabId]: 'idle' },
        // El proceso murió: sus tareas en segundo plano con él.
        backgroundTasksByChat: without(state.backgroundTasksByChat, tabId),
      };
    }
    // Modo de permiso: refleja el modo actual venga de donde venga (nuestro cambio, ExitPlanMode, /plan…). Se ENSEÑA
    // el que diga el CLI, también uno que Mage no ofrece: coaccionarlo a 'default' haría que la pestaña dijera
    // «Manual» con el CLI en otro modo.
    case 'permission_mode':
      return { tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, permissionMode: event.mode } : t)) };
    // La delegada espera (o ya no) la respuesta de su creadora; lo pinta el chip de ChatInfoBar.
    case 'delegation_launch':
    case 'delegation_launch_settled':
      return { launchCards: applyLaunchEvent(state.launchCards, event) };
    case 'delegation_waiting':
      return { tabs: state.tabs.map((t) => (t.id === tabId ? { ...t, awaitingCreator: event.waiting } : t)) };
    case 'error': {
      const next = appendErrorBlock(closeStreaming(blocks, streamingId), renderLocalized(t, event.localized), nextBlockId());
      return {
        ...withBlocks(state, tabId, next),
        streamingIdByChat: { ...state.streamingIdByChat, [tabId]: null },
        statusByChat: { ...state.statusByChat, [tabId]: 'error' },
      };
    }
    // `session_init` no cambia la conversación, pero trae los comandos «/» REALES de la sesión (solo los NOMBRES; las
    // descripciones llegan luego en `commands_available`) y los servidores MCP que REALMENTE cargó.
    case 'session_init':
      return {
        // Codex lleva su propia conversación: su id de hilo es lo que reanuda y lo que localiza su historial.
        ...codexThreadBinding(state, tabId, event.sessionId),
        slashCommandsByChat: {
          ...state.slashCommandsByChat,
          [tabId]: event.slashCommands.map((name) => ({ name, description: '', argumentHint: null, aliases: [] })),
        },
        mcpServersByChat: { ...state.mcpServersByChat, [tabId]: event.mcpServers },
        toolsByChat: { ...state.toolsByChat, [tabId]: event.tools },
        extensionsByChat: { ...state.extensionsByChat, [tabId]: { skills: event.skills, plugins: event.plugins, pluginErrors: event.pluginErrors } },
        resolvedModelByChat: { ...state.resolvedModelByChat, [tabId]: event.model },
      };
    // Catálogo de comandos con DESCRIPCIÓN real, de la respuesta al `initialize`. Pisa lo del init: es la misma lista,
    // con mejor información.
    case 'commands_available':
      return { slashCommandsByChat: { ...state.slashCommandsByChat, [tabId]: event.commands } };
    // Subagentes declarados por el CLI al arrancar.
    case 'subagents_available':
      return { subagentsByChat: { ...state.subagentsByChat, [tabId]: event.subagents } };
    // Catálogo de modelos de la sesión viva: manda sobre la caché y va por el config dir EFECTIVO (el perfil privado
    // tiene el suyo: medido, 5 modelos frente a 11).
    case 'models_available': {
      const tab = state.tabs.find((t) => t.id === tabId);
      if (tab === undefined) return {};
      const configDir = tab.resolvedConfigDir ?? tab.accountId;
      return { modelCatalogByAccount: { ...state.modelCatalogByAccount, [configDir]: event.models } };
    }
    // Salida de un comando local: el CLI no manda deltas para un comando local, solo un `assistant` sintético.
    case 'local_command_output':
      return withBlocks(state, tabId, appendCommandOutputBlock(blocks, event, nextBlockId()));
    // `/clear`: conversación nueva en el mismo proceso. El chat se vacía y la pestaña adopta el id nuevo, que es el
    // que leen la transcripción, la persistencia y el `--resume`. La anterior sigue en el historial. El desglose de
    // contexto era de la vieja: fuera hasta el siguiente.
    case 'conversation_reset':
      return {
        blocksByChat: { ...state.blocksByChat, [tabId]: appendSystemBlock(EMPTY_BLOCKS, conversationResetText(), nextBlockId()) },
        streamingIdByChat: { ...state.streamingIdByChat, [tabId]: null },
        sessionIdByChat: { ...state.sessionIdByChat, [tabId]: event.newSessionId },
        contextUsageByChat: without(state.contextUsageByChat, tabId),
        tabs: state.tabs.map((t) => (t.id === tabId && t.resumeSessionId !== undefined ? { ...t, resumeSessionId: event.newSessionId } : t)),
      };
    // Main cierra la sesión de la pestaña (subsesión terminada o `mage_close_session`): queda reanudable.
    case 'closed_by_mage':
      return closedByMagePatch(state, tabId);
    // Cola de main: el renderer la PINTA tal cual llega, entera. Los otros dos avisos de la cola tienen efecto en el
    // store (`handleEvent`), no en el hilo.
    case 'queue_changed':
      return { queuedByChat: event.queue.length === 0 ? without(state.queuedByChat, tabId) : { ...state.queuedByChat, [tabId]: event.queue } };
    case 'queued_message_sent':
    case 'injected_message_sent':
    case 'queued_message_failed':
    case 'message_delivery':
    // «Continuar al restablecerse» cambiado desde main: lo aplica `handleEvent` a la pestaña, no toca el hilo.
    case 'resume_on_reset_changed':
      return {};
    // Rebobinar: quien rebobina recibe la cola y la proyección en el resultado de `rewindApply`, y solo hay
    // una pestaña por conversación; no hay nada que hacer con estos avisos. `thread_history` lo usa main en el plan.
    case 'queue_returned':
    case 'conversation_rewound':
    case 'thread_history':
    // El título generado por el CLI renombra la pestaña en `handleEvent` (`renameTab`, que persiste): no toca el hilo.
    case 'session_title':
      return {};
    // Tareas en segundo plano: el CLI manda la lista ENTERA; vacía, se quita la entrada.
    case 'background_tasks': {
      const next = mergeBackgroundTasks(state.backgroundTasksByChat[tabId], event.tasks, Date.now());
      if (next === state.backgroundTasksByChat[tabId]) return {};
      return { backgroundTasksByChat: next.length === 0 ? without(state.backgroundTasksByChat, tabId) : { ...state.backgroundTasksByChat, [tabId]: next } };
    }
    // Desglose de contexto del propio CLI: no toca la conversación, alimenta el Inspector.
    case 'context_usage':
      return { contextUsageByChat: { ...state.contextUsageByChat, [tabId]: event.usage } };
    // Límite de uso. Además de la línea tenue en el hilo queda MARCADO en `rateLimitByChat`, que es lo que enciende
    // la oferta de continuar en otra cuenta (la línea sola dejaba al usuario sin salida). El CLI avisa dos veces del
    // mismo límite: la segunda funde la marca y reescribe la línea que ya hay en vez de añadir otra. El texto del CLI
    // va al tooltip.
    case 'rate_limit': {
      const previous = state.rateLimitByChat[tabId];
      const merged = mergeRateLimitNotice(previous, event);
      const marked = { rateLimitByChat: { ...state.rateLimitByChat, [tabId]: merged } };
      const line = { text: rateLimitLineText(merged.resetsAtMs), ...(merged.summary.length === 0 ? {} : { tip: merged.summary }) };
      const lastIndex = previous === undefined ? -1 : lastRateLimitLineIndex(blocks);
      if (lastIndex < 0) return { ...marked, ...withBlocks(state, tabId, [...blocks, { kind: 'system', id: nextBlockId(), ...line }]) };
      return { ...marked, ...withBlocks(state, tabId, blocks.map((b, i) => (i === lastIndex && b.kind === 'system' ? { ...b, ...line } : b))) };
    }
    default: {
      // Avisos del CLI que SÍ van al hilo como línea de sistema (límite de uso, cambio de modo de permiso y las
      // notificaciones que piden atención). Lo decide `cliNotices`; lo que no entra se queda en el panel de Logs.
      const notice = noticeTextFor(event);
      if (notice === null) return {};
      return withBlocks(state, tabId, appendSystemBlock(blocks, notice, nextBlockId()));
    }
  }
}

// Última línea de límite de uso del hilo (para fundir el segundo aviso en ella), o -1.
function lastRateLimitLineIndex(blocks: readonly Block[]): number {
  const line = rateLimitLine();
  for (let i = blocks.length - 1; i >= 0; i--) {
    const block = blocks[i];
    if (block?.kind === 'system' && block.text.startsWith(line)) return i;
  }
  return -1;
}

function resolvedPermissionPatch(state: WorkbenchState, tabId: string, event: Extract<MageEvent, { kind: 'permission_resolved' }>): Partial<WorkbenchState> {
  const blocks = blocksOf(state, tabId);
  const withDecision = resolvePermissionBlock(blocks, event.requestId, event.behavior === 'allow' ? 'allowed' : 'denied');
  const answered = event.answers === undefined ? withDecision : answerPendingQuestion(withDecision, event.requestId, event.answers);
  const queue = state.pendingByChat[tabId] ?? [];
  const rest = queue.filter((p) => p.requestId !== event.requestId);
  return {
    ...(answered === blocks ? {} : withBlocks(state, tabId, answered)),
    ...(rest.length === queue.length ? {} : {
      pendingByChat: { ...state.pendingByChat, [tabId]: rest },
      statusByChat: { ...state.statusByChat, [tabId]: rest.length > 0 ? 'needs_permission' : 'streaming' },
    }),
  };
}

// Solo una tarjeta de pregunta aún PENDIENTE: la que ya contestó esta ventana conserva lo que se pintó.
function answerPendingQuestion(blocks: readonly Block[], requestId: string, answers: Readonly<Record<string, string>>): readonly Block[] {
  const pending = blocks.some((b) => b.kind === 'question' && b.requestId === requestId && b.state === 'pending');
  return pending ? answerQuestionBlock(blocks, requestId, answers) : blocks;
}

// Marca (o desmarca) una petición como «enviando». Si ya no está pendiente (la cerró otro evento), no cambia nada.
function markPermissionSending(state: WorkbenchState, tabId: string, requestId: string, sending: boolean): Partial<WorkbenchState> {
  const queue = state.pendingByChat[tabId] ?? [];
  if (!queue.some((p) => p.requestId === requestId)) return {};
  const mark = (p: PendingPermission): PendingPermission => (sending ? { ...p, sending: true } : withoutSending(p));
  const next = queue.map((p) => (p.requestId === requestId ? mark(p) : p));
  return { pendingByChat: { ...state.pendingByChat, [tabId]: next } };
}

function withoutSending({ sending: _sending, ...rest }: PendingPermission): PendingPermission {
  return rest;
}

// ¿La respuesta a esta peticion (o, sin id, a la primera de la cola) va de camino a main?
export function isPermissionSending(state: WorkbenchState, tabId: string, requestId?: string): boolean {
  const queue = state.pendingByChat[tabId] ?? [];
  const pending = requestId === undefined ? queue[0] : queue.find((p) => p.requestId === requestId);
  return pending?.sending === true;
}

function clearPermissionIfMatches(
  state: WorkbenchState,
  tabId: string,
  requestId: string,
): Partial<WorkbenchState> {
  const queue = state.pendingByChat[tabId] ?? [];
  const rest = queue.filter((p) => p.requestId !== requestId);
  if (rest.length === queue.length) return {};
  return {
    pendingByChat: { ...state.pendingByChat, [tabId]: rest },
    statusByChat: { ...state.statusByChat, [tabId]: rest.length > 0 ? 'needs_permission' : 'idle' },
  };
}

function mapSessionState(sessionState: 'idle' | 'running' | 'requires_action'): ChatStatus {
  if (sessionState === 'running') return 'streaming';
  if (sessionState === 'requires_action') return 'needs_permission';
  return 'idle';
}

// --- Helpers de mutación -------------------------------------

type SetFn = (fn: (s: WorkbenchState) => Partial<WorkbenchState>) => void;

// Generando o esperando permiso: un mensaje nuevo espera en la cola.
function isTurnRunning(status: ChatStatus | undefined): boolean {
  return status === 'streaming' || status === 'needs_permission';
}

const NO_DRAFT: PromptDraft = { text: '', attachments: [], mentions: [], documents: [], quotes: [] };

// Al acabar un turno sale el PRIMERO de la cola; el siguiente espera a que acabe ese.
// Vinculación del PR (`prBinding.ts`): la URL del `gh pr create` o la marca `<pr-created>`.
function detectPrBinding(get: () => WorkbenchState, tabId: string, event: MageEvent): void {
  if (event.kind === 'tool_use' && event.tool.toolName === 'Bash' && isPrCreateCommand(String(event.tool.input.command ?? ''))) {
    prCreateToolUses.add(`${tabId}:${event.tool.toolUseId}`);
    return;
  }
  let number: number | null = null;
  if (event.kind === 'tool_result' && prCreateToolUses.delete(`${tabId}:${event.result.toolUseId}`) && !event.result.isError) number = prNumberFromUrl(event.result.output);
  if (event.kind === 'assistant_text') number = prNumberFromCreatedTag(event.text);
  if (number !== null) get().bindPr(tabId, number);
}

// Worktree de la pestaña al arrancar su sesión. Nueva + casilla marcada + repo con rama: se crea desde la rama del
// selector con el nombre del primer mensaje. Ya en un worktree de Mage: se recrea si no existe (se archivó limpio).
async function prepareWorktree(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string): Promise<void> {
  const tab = get().tabs.find((t) => t.id === tabId);
  if (tab === undefined) return;
  if (worktreeOfCwd(tab.cwd) !== null) {
    await mage.worktreeRestore({ cwd: tab.cwd, accountDir: tab.accountId });
    return;
  }
  const snapshot = get().gitByCwd[tab.cwd]?.snapshot;
  if (!wantsNewWorktree(tab, snapshot)) return;
  const firstMessage = (get().blocksByChat[tabId] ?? []).find((b) => b.kind === 'user');
  const created = await mage.worktreeCreate({ cwd: tab.cwd, accountDir: tab.accountId, base: snapshot.branch, firstMessage: firstMessage?.kind === 'user' ? firstMessage.text : '' });
  if (created === null) return;
  set((s) => ({ tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, cwd: created.path } : t)) }));
  schedulePersist(mage, get);
}

function wantsNewWorktree(tab: Tab, snapshot: GitSnapshot | undefined): snapshot is Extract<GitSnapshot, { kind: 'repo' }> & { readonly branch: string } {
  return tab.resumeSessionId === undefined && tab.worktreeOff !== true && snapshot?.kind === 'repo' && snapshot.branch !== null;
}

const KEPT_WORKTREE_REASON = {
  dirty: 'notifications.worktree.reasonDirty',
  unknown: 'notifications.worktree.reasonUnknown',
} as const;

// Con cambios (o sin poder comprobarlo) el worktree se queda y se avisa con una notificación: la pestaña que lo
// explicaría ya no existe. No se pierde nada: vuelve al reabrir la conversación.
function archiveWorktree(mage: MageClient, tab: Tab): void {
  if (worktreeOfCwd(tab.cwd) === null) return;
  const path = tab.cwd;
  const dedupeKey = `worktree-kept:${path}`;
  void mage
    .worktreeRemove({ cwd: path, accountDir: tab.accountId })
    .then((result) => {
      if (result.removed) return;
      const reason = t(KEPT_WORKTREE_REASON[result.reason]);
      console.warn(`Worktree conservado (${reason}): ${path}`);
      notify({
        level: 'warning',
        title: t('notifications.worktree.keptTitle', { reason }),
        body: path,
        source: 'worktree',
        dedupeKey,
        actions: [
          { label: t('notifications.worktree.openFolder'), run: () => mage.openPath(path) },
          { label: t('notifications.worktree.copyPath'), run: () => navigator.clipboard.writeText(path) },
        ],
      });
    })
    .catch((err: unknown) => {
      console.warn('No se pudo archivar el worktree:', describeError(err));
      notify({ level: 'error', title: t('notifications.worktree.archiveFailed'), body: `${path}: ${describeError(err)}`, source: 'worktree', dedupeKey });
    });
}

// Con la ventana enfocada main no enseña la notificacion del SO: si la conversacion que avisa no esta a la
// vista (otra pestaña, segundo plano), sale un toast que lleva a ella. Sin foco manda la del SO.
interface HiddenConversationContext {
  readonly tabId: string | null;
  readonly tabTitle: string;
  readonly target: NotificationTarget;
  readonly isSubsession: boolean;
}

function toastIfHidden(get: () => WorkbenchState, event: MageEvent, context: HiddenConversationContext): void {
  if (typeof document === 'undefined' || !document.hasFocus()) return;
  if (context.tabId !== null && visibleTabIds(get().splitLayout).includes(context.tabId)) return;
  const notice = inAppNoticeForEvent(event, { tabTitle: context.tabTitle, rules: get().settings.notificationRules, isSubsession: context.isSubsession });
  if (notice === null) return;
  const target: NotificationTarget = notice.content.opensActivity === true ? { ...context.target, opensActivity: true } : context.target;
  notify({
    level: notice.level,
    title: notice.content.title,
    body: notice.content.body,
    source: 'conversation',
    dedupeKey: `conversation:${context.target.sessionId}:${notice.content.title}`,
    actions: [{ label: t('notifications.conversation.goTo'), run: () => get().focusNotificationTarget(target) }],
  });
}

// Lo que se ve al EMPEZAR un turno del usuario: auto-titulo, burbuja, estado, reloj y avisos que caducan.
// Lo usan el envio directo y el mensaje que main saca de su cola. Devuelve el id de la burbuja.
function beginTurnLocally(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string, message: Omit<NewUserBlock, 'id' | 'time'>): string {
  const { text } = message;
  // Auto-título: el primer mensaje de una conversación aún sin título lo fija desde el prompt. Un comando «/» no
  // titula: la pestaña sigue «Nuevo chat» hasta el primer prompt real.
  const tab = get().tabs.find((t) => t.id === tabId);
  if (tab !== undefined && shouldAutoTitle(tab, get().blocksByChat[tabId] ?? EMPTY_BLOCKS, text)) get().renameTab(tabId, deriveTitleFromPrompt(text));
  // El bloque optimista lleva ya los adjuntos, asi que la miniatura se ve al instante.
  const blockId = nextBlockId();
  patchBlocks(set, tabId, (blocks) => appendUserBlock(blocks, { ...message, id: blockId, ...currentTimeStamp() }));
  startTurnClock(mage, get, set, tabId);
  return blockId;
}

// Marca el inicio de un turno en la pestaña: estado, reloj y actividad. Con el turno ya vivo (un inyectado, un
// encolado o un recibo que el renderer no esperaba) el reloj sigue donde estaba.
function startTurnClock(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string): void {
  const wasLive = isTurnLive(get().statusByChat[tabId]);
  setStatus(set, tabId, 'streaming');
  // El aviso de límite se retira al escribir: o la ventana ya se restableció, o el CLI lo volverá a mandar en este
  // mismo turno; dejarlo puesto ofrecería mudarse de cuenta por un límite caducado. Se marca también la actividad
  // (detección de cuelgue). ESCRIBIR es lo que sube la conversación al principio del lateral (abrirla no).
  const startedAt = Date.now();
  set((s) => ({
    rateLimitByChat: without(s.rateLimitByChat, tabId),
    turnStartByChat: withTurnStart(s.turnStartByChat, tabId, nextTurnStart({ previous: s.turnStartByChat[tabId] ?? null, wasLive, isLive: true, nowMs: startedAt })),
    lastActivityByChat: { ...s.lastActivityByChat, [tabId]: startedAt },
    // Un turno nuevo (el mensaje que main saca de la cola también) deja de ser «Tu turno».
    unseenTurnByChat: clearUnseenTurn(s.unseenTurnByChat, tabId),
    tabs: s.tabs.map((t) => (t.id === tabId ? { ...t, lastMessageAtMs: startedAt } : t)),
  }));
  schedulePersist(mage, get);
}

// El mismo mapa si el inicio no cambia: con miles de deltas por turno, un mapa nuevo en cada uno no sirve de nada.
function withTurnStart(starts: Readonly<Record<string, number>>, tabId: string, start: number | null): Readonly<Record<string, number>> {
  if (start === null) return tabId in starts ? without(starts, tabId) : starts;
  return starts[tabId] === start ? starts : { ...starts, [tabId]: start };
}

interface ReceiptContext {
  readonly tabId: string;
  readonly receipt: SendReceipt;
  readonly optimisticBlockId: string | null;
  readonly text: string;
  readonly attachments: readonly ImageAttachment[];
  readonly attachmentPaths?: readonly (string | null)[];
  readonly sentDocuments?: SentDocuments;
  readonly commandId: string;
}

// La burbuja propia del mensaje que se envió (con sus rutas y sus documentos, si los trae).
function ownUserMessage(context: ReceiptContext): Omit<NewUserBlock, 'id' | 'time'> {
  const { text, attachments, attachmentPaths, commandId } = context;
  return { text, attachments, nativeId: commandId, ...(attachmentPaths === undefined ? {} : { attachmentPaths }), ...context.sentDocuments };
}

// El renderer adelanto lo que creia (burbuja o nada); main decidio. Si no coinciden (un turno que el renderer
// aun no habia visto empezar, o que ya habia acabado en main), se corrige: fuera la burbuja de un mensaje que
// espera en la cola, o se pinta el inicio de uno que salio.
function reconcileReceipt(mage: MageClient, get: () => WorkbenchState, set: SetFn, context: ReceiptContext): void {
  const { tabId, receipt, optimisticBlockId } = context;
  if (receipt.status === 'steering') return acceptSteering(set, context, receipt.awaitsAnswer);
  if (receipt.status === 'queued' && optimisticBlockId !== null) {
    patchBlocks(set, tabId, (blocks) => blocks.filter((b) => b.id !== optimisticBlockId));
    return;
  }
  if (receipt.status === 'accepted' && optimisticBlockId === null) beginTurnLocally(mage, get, set, tabId, ownUserMessage(context));
}

// Directo dentro del turno en marcha: su burbuja sale ya, sin reloj nuevo (el turno sigue siendo el mismo), y espera
// su destino en `steeringByChat`. Si la burbuja optimista ya existía (el renderer creía la pestaña en reposo), es
// esa. Con un permiso pendiente, el aviso de que llegará al contestarlo.
function acceptSteering(set: SetFn, context: ReceiptContext, awaitsAnswer: boolean): void {
  const { tabId, commandId } = context;
  const blockId = context.optimisticBlockId ?? nextBlockId();
  if (context.optimisticBlockId === null) {
    patchBlocks(set, tabId, (blocks) => appendUserBlock(blocks, { ...ownUserMessage(context), id: blockId, ...currentTimeStamp() }));
  }
  set((s) => ({ steeringByChat: { ...s.steeringByChat, [tabId]: { ...(s.steeringByChat[tabId] ?? {}), [commandId]: blockId } } }));
  if (awaitsAnswer) patchBlocks(set, tabId, (blocks) => appendSystemBlock(blocks, t('chat.steer.awaitsAnswer'), nextBlockId()));
}

// Quita un mensaje de la cola de main y lo devuelve (null si ya no estaba o no hay sesion).
async function takeQueuedMessage(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string, messageId: string): Promise<QueuedMessage | null> {
  const sessionId = get().sessionIdByChat[tabId];
  if (sessionId === undefined) return null;
  try {
    return await mage.removeQueuedMessage({ sessionId, messageId });
  } catch (err) {
    failChat(set, tabId, describeError(err));
    return null;
  }
}

// Devuelve mensajes de la cola al input, en orden y delante de lo que ya hubiera escrito.
function returnMessagesToDraft(get: () => WorkbenchState, tabId: string, messages: readonly QueuedMessage[]): void {
  if (messages.length === 0) return;
  get().setDraft(tabId, mergeIntoDraft(messages, get().draftByChat[tabId] ?? NO_DRAFT));
}

function patchBlocks(set: SetFn, tabId: string, fn: (blocks: readonly Block[]) => readonly Block[]): void {
  set((s) => withBlocks(s, tabId, fn(blocksOf(s, tabId))));
}

function setStatus(set: SetFn, tabId: string, status: ChatStatus): void {
  set((s) => ({ statusByChat: { ...s.statusByChat, [tabId]: status } }));
}

// Interrumpe el turno de una sesión viva. Main vacía la cola ANTES y devuelve sus mensajes, que vuelven al input.
function interruptSession(mage: MageClient, get: () => WorkbenchState, set: SetFn, target: { readonly tabId: string; readonly sessionId: string }): void {
  const { tabId, sessionId } = target;
  void mage
    .interrupt(sessionId)
    .then((taken) => returnMessagesToDraft(get, tabId, taken))
    .catch((err: unknown) => {
      // La orden no llegó: el turno no se cerrará con un `result` que la marca espere.
      set((s) => ({ stoppedTurnByChat: without(s.stoppedTurnByChat, tabId) }));
      failChat(set, tabId, describeError(err));
    });
}

// La pestaña pasa a reposo en el acto: el texto que se escribía se cierra y el turno se marca como parado, de modo que
// lo que el agente aún mande de él no lo reabre (`consumedByStoppedTurn`).
function stopTurnLocally(set: SetFn, tabId: string): void {
  set((s) => ({
    ...withBlocks(s, tabId, closeStreaming(closeThinking(blocksOf(s, tabId), null), s.streamingIdByChat[tabId] ?? null)),
    streamingIdByChat: { ...s.streamingIdByChat, [tabId]: null },
    statusByChat: { ...s.statusByChat, [tabId]: 'idle' },
    stoppedTurnByChat: { ...s.stoppedTurnByChat, [tabId]: Date.now() },
  }));
}

// true si el evento es de un turno que el usuario paró y no debe llegar al reductor. El `result` que cierra el turno
// retira la marca sin tocar el estado (ya puede haber un turno nuevo, el que esperaba en la cola de main) y refresca
// lo que el agente pudo cambiar antes de parar; si el turno no puede cerrarse con un `result` o main anuncia uno nuevo,
// la marca se retira y el evento se aplica. Una marca caducada (`STOPPED_TURN_TTL_MS`) se retira sin mirar el evento.
function consumedByStoppedTurn(get: () => WorkbenchState, set: SetFn, tabId: string, event: MageEvent): boolean {
  const stoppedAt = get().stoppedTurnByChat[tabId];
  if (stoppedAt === undefined) return false;
  if (stoppedTurnExpired(stoppedAt, Date.now())) {
    set((s) => ({ stoppedTurnByChat: without(s.stoppedTurnByChat, tabId) }));
    return false;
  }
  const verdict = stoppedTurnVerdict(event);
  if (verdict === 'apply') return false;
  if (verdict === 'drop') return true;
  set((s) => ({ stoppedTurnByChat: without(s.stoppedTurnByChat, tabId) }));
  if (verdict === 'release') return false;
  const tab = get().tabs.find((t) => t.id === tabId);
  if (tab === undefined) return true;
  void get().refreshUsage(tab.accountId);
  void get().refreshGit(tabId);
  return true;
}

// Envíos de la pestaña que aún no han llegado a main (con su creación de sesión, si hace falta), contados por pestaña. Una
// interrupción que saliera antes que el mensaje no pararía nada: el CLI aún no tendría turno.
const messageSendsInFlight = new Map<string, number>();

function beginMessageSend(tabId: string): void {
  messageSendsInFlight.set(tabId, (messageSendsInFlight.get(tabId) ?? 0) + 1);
}

function endMessageSend(tabId: string): void {
  const remaining = (messageSendsInFlight.get(tabId) ?? 1) - 1;
  if (remaining > 0) messageSendsInFlight.set(tabId, remaining);
  else messageSendsInFlight.delete(tabId);
}

// Parar con el turno en marcha pero el mensaje aún sin llegar a main (sesión por crear: confianza de carpeta, worktree,
// arranque del CLI; o sesión ya creada con el envío en camino): la pestaña se para ya, y la orden se recuerda y
// `sendMessageToTab` la manda en cuanto el mensaje ha salido. Sin turno o sin envío en curso no hay nada que recordar, y
// una parada vieja no puede matar el turno siguiente.
function requestStopBeforeSend(get: () => WorkbenchState, set: SetFn, tabId: string): void {
  const sending = sessionCreationInFlight.has(tabId) || messageSendsInFlight.has(tabId);
  if (!isTurnRunning(get().statusByChat[tabId]) || !sending) return;
  stopTurnLocally(set, tabId);
  holdForStop(tabId);
  set((s) => ({ stoppingByChat: { ...s.stoppingByChat, [tabId]: true } }));
}

// Consume la parada recordada de la pestaña: true si había una.
function takeStopRequest(set: SetFn, get: () => WorkbenchState, tabId: string): boolean {
  if (get().stoppingByChat[tabId] !== true) return false;
  set((s) => ({ stoppingByChat: without(s.stoppingByChat, tabId) }));
  return true;
}

// Manda la parada recordada, si la hay, y deja salir a los mensajes que esperaban detrás de ella.
function dispatchPendingStop(mage: MageClient, get: () => WorkbenchState, set: SetFn, target: { readonly tabId: string; readonly sessionId: string }): void {
  if (takeStopRequest(set, get, target.tabId)) interruptSession(mage, get, set, target);
  releaseStopHold(target.tabId);
}

// El mensaje que debía parar no salió (la creación o el envío fallaron): no hay turno que parar ni orden que mandar.
function forgetStop(set: SetFn, tabId: string): void {
  set((s) => ({ stoppingByChat: without(s.stoppingByChat, tabId), stoppedTurnByChat: without(s.stoppedTurnByChat, tabId) }));
  releaseStopHold(tabId);
}

// Paradas pedidas antes de que exista la sesión que aún no han salido, por pestaña. A nivel de módulo por el mismo motivo
// que `sessionCreationInFlight`: nadie lo pinta.
const stopHolds = new Map<string, { readonly released: Promise<void>; readonly release: () => void }>();

function holdForStop(tabId: string): void {
  if (stopHolds.has(tabId)) return;
  let release: () => void = () => undefined;
  const released = new Promise<void>((resolve) => { release = resolve; });
  stopHolds.set(tabId, { released, release });
}

// Lo que un mensaje nuevo debe esperar antes de salir; `undefined` si no hay parada pendiente.
function stopHoldOf(tabId: string): Promise<void> | undefined {
  return stopHolds.get(tabId)?.released;
}

function releaseStopHold(tabId: string): void {
  stopHolds.get(tabId)?.release();
  stopHolds.delete(tabId);
}

function failChat(set: SetFn, tabId: string, message: string): void {
  set((s) => ({
    ...withBlocks(s, tabId, appendErrorBlock(blocksOf(s, tabId), message, nextBlockId())),
    statusByChat: { ...s.statusByChat, [tabId]: 'error' },
  }));
}

function blocksOf(state: WorkbenchState, tabId: string): readonly Block[] {
  return state.blocksByChat[tabId] ?? EMPTY_BLOCKS;
}

// Contra qué catálogo se comprueba el modelo guardado de una conversación de otro CLI al reabrirla: el vivo de la cuenta
// con que se abre (sesión o sondeo) o, sin él, el de respaldo del proveedor.
function reopenCatalog(state: WorkbenchState, item: ConversationSummary, accountId: string): readonly ProviderModel[] | null {
  const live = state.modelCatalogByAccount[accountId];
  if (live !== undefined && live.length > 0) return live;
  return item.providerId === undefined ? null : providerModels(item.providerId, state.settings.customProviders);
}

function withBlocks(state: WorkbenchState, tabId: string, blocks: readonly Block[]): Partial<WorkbenchState> {
  return { blocksByChat: { ...state.blocksByChat, [tabId]: blocks } };
}

function tabIdForSession(state: WorkbenchState, sessionId: string): string | null {
  for (const [tabId, id] of Object.entries(state.sessionIdByChat)) {
    if (id === sessionId) return tabId;
  }
  return null;
}

// Devuelve una copia del record sin la clave indicada (para limpiar el estado de una pestaña cerrada).
function without<T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> {
  const { [key]: _removed, ...rest } = record;
  return rest;
}

// Cierra la pestaña cuya sesión (viva o a reanudar) coincide con sessionId, si existe: evita que el CLI siga con el
// fichero abierto al borrarlo o moverlo.
async function closeMatchingTab(get: () => WorkbenchState, sessionId: string): Promise<void> {
  const state = get();
  const tab = state.tabs.find((t) => conversationIdOfTab(t, state.sessionIdByChat[t.id]) === sessionId);
  if (tab !== undefined) await state.closeTab(tab.id);
}

// --- Rebobinar, reintentar y divergir ---

interface RewindTarget {
  readonly sessionId: string;
  readonly point: RewindPointRef;
  readonly attachments: readonly ImageAttachment[];
  readonly documentRefs: readonly DocumentRef[];
}

// Sesión, punto, adjuntos y documentos por ruta de la burbuja pulsada. Sin sesión viva o sin burbuja de usuario no hay a qué aplicarlo.
function rewindTargetOf(state: WorkbenchState, tabId: string, blockId: string): RewindTarget {
  const sessionId = state.sessionIdByChat[tabId];
  const blocks = blocksOf(state, tabId);
  const point = rewindPointOf(blocks, blockId);
  const block = blocks.find((candidate) => candidate.id === blockId);
  if (sessionId === undefined || point === null || block?.kind !== 'user') {
    throw new Error(`No se puede rebobinar: pestaña=${JSON.stringify(tabId)} bloque=${JSON.stringify(blockId)} sesión=${JSON.stringify(sessionId)}`);
  }
  return { sessionId, point, attachments: block.attachments, documentRefs: block.documentRefs ?? [] };
}

// La conversación vigente tras rebobinar SUSTITUYE a los bloques (no `hydrateBlocks`, que solo antepone y no
// quitaría lo descartado). Sin proyección, main no pudo releerla: se pide otra lectura a la transcripción.
function adoptProjection(set: SetFn, tabId: string, projection: TranscriptBatch | null): void {
  if (projection === null) {
    transcriptStoreForTab(tabId).getState().refresh();
    return;
  }
  set((s) => ({
    ...withBlocks(s, tabId, transcriptToBlocks(projection.entries)),
    streamingIdByChat: { ...s.streamingIdByChat, [tabId]: null },
  }));
}

function pendingAttachmentsOf(attachments: readonly ImageAttachment[]): PromptDraft['attachments'] {
  return attachments.map((attachment) => ({ attachment, byteLength: base64ByteLength(attachment.data), sourcePath: null }));
}

async function applyRewind(mage: MageClient, get: () => WorkbenchState, set: SetFn, tabId: string, blockId: string, options: RewindOptions): Promise<void> {
  const { sessionId, point, attachments, documentRefs } = rewindTargetOf(get(), tabId, blockId);
  const { action, restoreFiles, saveCopy } = options;
  const discarded = discardedBranchOf(blocksOf(get(), tabId), blockId);
  const result = await mage.rewindApply({
    sessionId, point, action, restoreFiles, saveCopy,
    ...(action === 'retry' && attachments.length > 0 ? { attachments } : {}),
    ...(action === 'retry' && documentRefs.length > 0 ? { documents: documentRefs } : {}),
  });
  // Solo se guarda la rama del último rebobinado.
  set((s) => ({ discardedBranchByChat: { ...s.discardedBranchByChat, [tabId]: discarded } }));
  adoptProjection(set, tabId, result.projection);
  // En `rewind` el mensaje vuelve al cuadro de texto; en `retry` ya salió, salvo que main no pudiera enviarlo
  // (`retried` null): entonces su texto también vuelve, para no perderlo.
  if (action === 'rewind' || result.retried === null) get().setDraft(tabId, { ...draftPartsOf(result.draft), attachments: pendingAttachmentsOf(attachments), mentions: [], documents: draftDocumentsOf(documentRefs) });
  returnMessagesToDraft(get, tabId, result.returnedQueue);
  if (result.retried === null) return;
  // `reconcileReceipt` pinta la burbuja del reintento (y el reloj del turno) si el recibo es `accepted`: no se
  // añade aparte, saldría dos veces. La proyección se leyó ANTES de enviarlo.
  reconcileReceipt(mage, get, set, { tabId, receipt: result.retried, optimisticBlockId: null, text: point.text, attachments, sentDocuments: sentDocumentsOf(documentRefs), commandId: result.retried.commandId });
}

interface DivergedTarget {
  readonly origin: Tab;
  readonly result: DivergeResult;
  readonly title: string;
}

// «Divergir»: Claude abre una pestaña nueva cuya primera sesión es un fork; Codex y agy abren la conversación nueva
// del historial.
async function openDivergedTab(mage: MageClient, get: () => WorkbenchState, set: SetFn, target: DivergedTarget): Promise<void> {
  const { origin, result, title } = target;
  if (result.kind === 'codex') {
    await openConversationById(get, result.threadId);
    get().renameTab(get().activeTabId, title);
    return;
  }
  if (result.kind === 'agy') {
    await openDivergedAgyTab(mage, get, { origin, conversationId: result.conversationId, title });
    return;
  }
  await get().newTab({
    accountId: origin.accountId, cwd: origin.cwd, model: origin.model, provider: origin.provider, title,
    forkFrom: result.forkFrom,
    ...(origin.effort === undefined ? {} : { effort: origin.effort }),
    ...(origin.ultracode === true ? { ultracode: true } : {}),
    ...(isPermissionMode(origin.permissionMode) ? { permissionMode: origin.permissionMode } : {}),
    ...(origin.projectId === undefined ? {} : { projectId: origin.projectId }),
  });
  // `newTab` deja la pestaña nueva como activa. Se arranca ya su sesión: es el fork, y con su id la pestaña se
  // reanuda como una conversación normal.
  const forkTabId = get().activeTabId;
  const forkSessionId = await get().ensureSession(forkTabId);
  set((s) => ({ tabs: s.tabs.map((tab) => (tab.id === forkTabId ? { ...tab, resumeSessionId: forkSessionId } : tab)) }));
}

// La bifurcación de agy ya existe en su almacén (la hizo `session/fork`): se reabre como cualquier conversación del
// historial, en la cuenta y el proyecto de la original y con lo que el índice de Mage guardaba de ella y agy no
// (modelo, esfuerzo y modo). La sesión arranca cuando el usuario escribe, con `session/load`.
async function openDivergedAgyTab(mage: MageClient, get: () => WorkbenchState, target: { readonly origin: Tab; readonly conversationId: string; readonly title: string }): Promise<void> {
  const { origin, conversationId, title } = target;
  await mage.saveConversationPrefs({ sessionId: conversationId, prefs: toConversationPrefs(origin) });
  if (origin.projectId !== undefined) get().assignChatProject(conversationId, undefined, origin.projectId);
  await openConversationById(get, conversationId, origin.accountId);
  get().renameTab(get().activeTabId, title);
}

// Abre una conversación por su id: la busca en el historial (recién cargado, el de todas las cuentas) y la reabre
// como lo haría un clic en él, en `accountId` si se da. Sin ella, `Error` con el id.
async function openConversationById(get: () => WorkbenchState, conversationId: string, accountId?: string): Promise<void> {
  await get().loadConversationHistory();
  const { allConversationHistory, conversationHistory } = get();
  const item = conversationHistory.find((candidate) => candidate.sessionId === conversationId)
    ?? allConversationHistory.find((candidate) => candidate.item.sessionId === conversationId)?.item;
  if (item === undefined) throw new Error(`No se encontró la conversación ${JSON.stringify(conversationId)} en el historial`);
  // `openConversation` está tipada como void pero es async: se espera a que la pestaña exista.
  await Promise.resolve(get().openConversation(item, accountId));
}

interface LegacyCodexTarget {
  readonly tabId: string | null;
  readonly accountDir: string;
  readonly threadId: string;
}

// Actualiza una conversación legacy de Codex. Con pestaña abierta, primero para su sesión (cerrar SIN dejarla en
// segundo plano: dos procesos no pueden tocar el mismo hilo, mismo orden que «borrar conversación») y después la
// reabre, aunque la actualización falle: el hilo original sigue intacto.
async function updateLegacyCodexConversation(mage: MageClient, get: () => WorkbenchState, target: LegacyCodexTarget): Promise<string> {
  const { tabId, accountDir, threadId } = target;
  const wasOpen = tabId !== null || tabOfConversation(get(), threadId) !== undefined;
  if (tabId === null) await closeMatchingTab(get, threadId);
  else await get().closeTab(tabId);
  await get().discardBackgroundConversation(threadId);
  try {
    return (await mage.updateLegacyCodexConversation({ accountDir, threadId })).backupDir;
  } finally {
    if (wasOpen) await openConversationById(get, threadId);
  }
}

// Pestaña nueva en una cuenta de otro CLI: su proveedor, el modelo por defecto de ese proveedor (o el
// primero de su catalogo) y su esfuerzo por defecto.
function newTabForProviderAccount(
  account: Account,
  cwd: string,
  settings: AppSettings,
): Parameters<WorkbenchState['newTab']>[0] {
  const provider = account.providerId;
  const model = defaultModelForProvider(settings.defaultModelByProvider, provider) || (providerFallbackModel(provider, settings.customProviders) ?? '');
  const effort = defaultEffortForProvider(settings.defaultModelByProvider, provider);
  return {
    accountId: account.id,
    cwd,
    model,
    provider,
    title: '',
    ...(effort.length === 0 ? {} : { effort }),
  };
}

export function notifyMcpLogin(mage: Pick<MageClient, 'openMcpLogin'>, server: string, loginId: string): void {
  notify({
    level: 'warning',
    title: t('notifications.mcpLogin.title', { server }),
    body: t('notifications.mcpLogin.body'),
    actions: [{ label: t('notifications.mcpLogin.action'), run: () => mage.openMcpLogin(loginId) }],
    timeoutMs: null,
    dedupeKey: `mcp-login:${loginId}`,
    source: 'mcp-login',
  });
}

// Pestaña del runtime propio cuando no hay ninguna cuenta: el proveedor por defecto si es del usuario y,
// si no, el primero que haya dado de alta. null = no hay ninguno (no se puede abrir nada).
function runtimeTabWithoutAccount(settings: AppSettings): Omit<Parameters<WorkbenchState['newTab']>[0], 'cwd'> | null {
  const byDefault = settings.customProviders.find((p) => p.id === settings.defaultProvider);
  const provider = byDefault ?? settings.customProviders[0];
  if (provider === undefined) return null;
  const model = defaultModelForProvider(settings.defaultModelByProvider, provider.id) || (providerFallbackModel(provider.id, settings.customProviders) ?? '');
  if (model.length === 0) return null;
  return { accountId: '', model, provider: provider.id, title: '' };
}

function providerLabel(provider: string, customProviders: readonly CustomProvider[]): string {
  return customProviders.find((p) => p.id === provider)?.label ?? provider;
}

// Titulo de pestana: ultimo segmento no vacio del cwd (cross-platform: separa por / y \).
function deriveTitle(cwd: string): string {
  const segments = cwd.split(/[\\/]+/).filter((s) => s.length > 0);
  return segments[segments.length - 1] ?? cwd;
}

// Hora local HH:MM y epoch del bloque de usuario (presentacion; el store no depende de esto para logica).
function currentTimeStamp(): { readonly time: string; readonly atMs: number } {
  const atMs = Date.now();
  return { time: formatClockTime(atMs), atMs };
}

const EMPTY_BLOCKS: readonly Block[] = [];

// Línea que deja `/clear` en el chat vaciado.
export const conversationResetText = (): string => t('chat.system.conversationReset');
export const closedByMageText = (): string => t('chat.system.closedByMage');

export function selectAccount(state: WorkbenchState, accountId: string): Account | undefined {
  return state.accounts.find((a) => a.id === accountId);
}

// Panel (camino) donde debe aterrizar una pestaña nueva: el que la pidio por su ancla, y si esa
// pestaña ya no existe —se cerro con el dialogo abierto—, el panel enfocado. Nunca lanza: 'firstLeafPath'
// siempre devuelve una hoja porque el arbol nunca esta vacio.
// A quien pasa el foco al cerrar la pestaña ACTIVA: la primera conversacion; sin ninguna, la primera
// vista (novedades, cuentas y consumo) que siga abierta en algun panel (si no, el panel mostraria la
// pantalla vacia con la pestaña de la vista al lado sin seleccionar); y si no, nadie.
// Hereda el foco la vecina en el orden que se VE en su barra (fijadas primero): la siguiente y, si
// no hay, la anterior. Si su panel se queda vacio, la activa del panel que ocupa su sitio. `tabs` son las
// de ANTES de cerrar.
function nextActiveAfterClose(tabs: readonly Tab[], layout: SplitLayout, closedTabId: string): string {
  const path = findLeafPath(layout, closedTabId);
  if (path !== null) {
    const byId = new Map(tabs.map((tab) => [tab.id, tab]));
    const shown = orderTabsForDisplay(leafAt(layout, path).tabIds.map((id) => byId.get(id)).filter((tab): tab is Tab => tab !== undefined));
    const neighbor = neighborOf(shown.map((tab) => tab.id), closedTabId) ?? activeTabReplacingLeaf(layout, closedTabId);
    if (neighbor !== null) return neighbor;
  }
  const first = tabs.find((tab) => tab.id !== closedTabId)?.id;
  if (first !== undefined) return first;
  return remainingViewTab(layout, closedTabId) ?? '';
}

// En dev la regla de novedades dice «no abrir» (el dev comparte `userData` con la instalada). El harness
// de `verify:gui` la quiere medir, asi que puede levantar esa condicion con una variable de Vite.
function isReleaseNotesDevRun(): boolean {
  return import.meta.env.DEV && import.meta.env.VITE_MAGE_RELEASE_NOTES_IN_DEV !== '1';
}

function paneForNewTab(s: { readonly splitLayout: SplitLayout; readonly activeTabId: string; readonly newTabAnchorTabId: string | null }): SplitPath {
  const porAncla = s.newTabAnchorTabId === null ? null : findLeafPath(s.splitLayout, s.newTabAnchorTabId);
  return porAncla ?? findLeafPath(s.splitLayout, s.activeTabId) ?? firstLeafPath(s.splitLayout);
}
