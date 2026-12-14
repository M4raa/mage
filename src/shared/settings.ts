// Configuración de la app persistida en userData/app-settings.json. Separada del workspace
// (workspace = sesiones y pestañas; settings = preferencias globales de la app).

import { EMPTY_AGY_COMMAND_RULES, type AgyCommandRules } from './agyRules';
import type { AlwaysRulesByAccount } from './alwaysRules';
import type { CustomProvider } from './providers';
import type { UiLanguagePreference } from './i18n/language';
import type { VscodeTokenColor } from './themeMarket';
import type { ToolAccessRule } from './toolAccess';

// Shell de la herramienta `Bash` del runtime propio.
export const RUNTIME_SHELLS = ['auto', 'bash', 'powershell'] as const;
export type RuntimeShell = (typeof RUNTIME_SHELLS)[number];

// Regla de notificación: si el texto del asistente al terminar un turno casa con `pattern` (RegExp) y la regla
// está activa, se dispara una notificación del SO. El patrón se guarda como string y se compila en la
// frontera con try/catch (un patrón inválido nunca rompe el flujo).
export interface NotificationRule {
  readonly id: string;
  readonly label: string;
  readonly pattern: string;
  readonly enabled: boolean;
}

// Proyecto que crea el usuario a mano. `cwd` es la carpeta por defecto de las conversaciones nuevas que se crean dentro
// (null = scratchpad); `sessionIds` son las conversaciones que se crearon en él o se movieron a él, sea cual sea su carpeta.
export interface ChatProject {
  readonly id: string;
  readonly name: string;
  readonly instructions: string;
  readonly cwd: string | null;
  readonly sessionIds: readonly string[];
}

export const APP_SETTINGS_VERSION = 1;

// Largo máximo de un alias de cuenta: cabe en la barra de cuentas y en la sublínea.
export const ACCOUNT_ALIAS_MAX = 40;
// Largo máximo del nombre de una carpeta de cuentas de la barra, por la misma razón que el alias.
export const ACCOUNT_FOLDER_NAME_MAX = 40;

// Un sitio de la barra de cuentas: una cuenta suelta o una carpeta con las suyas en orden.
export type AccountLayoutItem =
  | { readonly kind: 'account'; readonly accountId: string }
  | { readonly kind: 'folder'; readonly folderId: string; readonly name: string; readonly accountIds: readonly string[] };
// Tope del precio del plan que se acepta (10 000 $ al mes en micro-USD): por encima es un error de teclado.
export const PLAN_PRICE_MAX_MICRO_USD = 10_000_000_000;
// Tope de aviso de la ventana semanal por cuenta, en %: el valor sin elegir y el rango y el paso del control.
export const WEEKLY_WARN_DEFAULT_PCT = 70;
export const WEEKLY_WARN_MIN_PCT = 10;
export const WEEKLY_WARN_MAX_PCT = 100;
export const WEEKLY_WARN_STEP_PCT = 5;

// Modo de permiso con el que arrancan las conversaciones nuevas de Claude. '' = el de la cuenta (Mage adopta
// el que reporta el CLI). «Omitir permisos» arranca en `bypassPermissions` con `--permission-mode` + el flag
// de `claudeAdapter` (medido en el CLI 2.1.285). Ajustes lo avisa con una línea fija y cada conversación
// nueva con el aviso temporal de PromptBar.
export const DEFAULT_PERMISSION_MODES = ['', 'plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'] as const;
export type DefaultPermissionMode = (typeof DEFAULT_PERMISSION_MODES)[number];

// Preferencia de tema: 'system' sigue al SO (prefers-color-scheme), 'light'/'dark' lo fuerzan.
// El tema RESUELTO (siempre 'light'|'dark') se calcula en el renderer con resolveTheme(pref, prefersDark).
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

// Dónde se pintan los avatares de cuenta: en la barra de título o en la columna del rail izquierdo.
export const ACCOUNT_AVATARS_PLACEMENTS = ['top', 'rail'] as const;
export type AccountAvatarsPlacement = (typeof ACCOUNT_AVATARS_PLACEMENTS)[number];

// Fuerza de las separaciones del tema: suave, la del tema o marcada.
export const SEPARATOR_CONTRASTS = ['soft', 'normal', 'strong'] as const;
export type SeparatorContrast = (typeof SEPARATOR_CONTRASTS)[number];

// Tema de color importado desde Open VSX (VS Code). Se guarda YA MAPEADO a los tokens de Mage
// (--color-mg-* -> color), asi aplicarlo en runtime es solo inyectar variables. `type` decide el tema
// base (data-theme) para los tokens no mapeados.
export interface ImportedTheme {
  readonly id: string; // estable, p.ej. "ovsx:<namespace>.<name>"
  readonly label: string; // nombre visible del tema
  readonly type: 'light' | 'dark'; // base para los tokens no mapeados
  readonly tokens: Readonly<Record<string, string>>; // overrides de --color-mg-* ya mapeados
  // Reglas `tokenColors` del tema de VS Code, guardadas TAL CUAL para alimentar al resaltador de sintaxis del
  // chat (shiki consume esta misma forma). OPCIONAL a propósito: un app-settings.json anterior no las tiene y
  // debe seguir cargando (los bloques de código caen al tema base).
  readonly tokenColors?: readonly VscodeTokenColor[];
}

// Cuanto se conservan las carpetas de trabajo de las conversaciones "sin friccion" (el scratchpad de
// `<temp>/mage-scratch/<uuid>`). MEDIDO en el fuente del CLI: Claude Code NO barre su temp nunca — su
// `cleanupPeriodDays` (30 por defecto) purga cosas de `~/.claude`, incluidas las TRANSCRIPCIONES, pero
// no el directorio de trabajo. Son dos limpiezas disjuntas: a los 30 dias el CLI se lleva el `.jsonl`
// de la conversacion aunque Mage conserve su carpeta.
//   'never'   — no se borra nada (DEFAULT: Mage no toca ficheros del disco del usuario sin permiso).
//   'session' — incognito: se vacia al cerrar Mage y al arrancar. Reabrir esa conversacion la deja sin cwd.
//   '7d'/'30d'— por antiguedad de la carpeta; '30d' es el plazo que usa el CLI para lo suyo.
export const SCRATCH_RETENTIONS = ['never', 'session', '7d', '30d'] as const;
export type ScratchRetention = (typeof SCRATCH_RETENTIONS)[number];

// Qué hace la X de la ventana principal cuando es la última a la vista.
//   'ask'        — pregunta con un dialogo nativo (DEFAULT) hasta que el usuario marque «Recordar».
//   'background' — la oculta: Mage sigue en la bandeja con sus agentes trabajando.
//   'quit'       — sale de Mage (para los agentes).
export const CLOSE_BEHAVIORS = ['ask', 'background', 'quit'] as const;
export type CloseBehavior = (typeof CLOSE_BEHAVIORS)[number];

// Qué hace cerrar una pestaña con trabajo vivo (turno en marcha o permiso pendiente).
//   'ask'        — pregunta (DEFAULT) hasta que el usuario marque «No volver a preguntar».
//   'background' — la deja en segundo plano: termina sola y sale en Conversaciones.
//   'stop'       — la cierra y para su sesión.
export const RUNNING_TAB_CLOSE_BEHAVIORS = ['ask', 'background', 'stop'] as const;
export type RunningTabCloseBehavior = (typeof RUNNING_TAB_CLOSE_BEHAVIORS)[number];

// Carpeta con la que nace «Nuevo chat».
//   'scratch'     — una carpeta temporal propia (DEFAULT, lo de siempre).
//   'lastProject' — la carpeta de la conversacion compartida mas reciente del historial; si no hay
//                   ninguna (o ya no existe), la temporal.
export const NEW_CONVERSATION_FOLDERS = ['scratch', 'lastProject'] as const;
export type NewConversationFolder = (typeof NEW_CONVERSATION_FOLDERS)[number];

// Filtro por proveedor de Ajustes. `agy` es el proveedor de Gemini; `other` agrupa los modelos sin CLI de fabricante
// (los endpoints que da de alta el usuario y ejecuta el runtime propio).
export const PROVIDER_FILTERS = ['all', 'claude', 'codex', 'agy', 'other'] as const;
export type ProviderFilter = (typeof PROVIDER_FILTERS)[number];

// Minutos sin turno tras los que se suelta el proceso de una pestaña fuera de la vista; 0 = nunca.
export const IDLE_CLOSE_LIMITS = { default: 30, min: 0, max: 1440 } as const;

// Tope de creadoras plegadas que se recuerdan (`AppSettings.collapsedBranches`).
export const MAX_COLLAPSED_BRANCHES = 500;

export interface AppSettings {
  readonly version: number;
  readonly notificationRules: readonly NotificationRule[];
  readonly chatProjects: readonly ChatProject[];
  // Ids de conversación fijadas en el lateral (grupo «Fijadas»). Una pestaña fijada y su conversación van a la par.
  readonly pinnedConversations: readonly string[];
  // Ids de los proyectos fijados (salen arriba de los proyectos, en su orden manual). Se guardan entre arranques.
  readonly pinnedProjects: readonly string[];
  // Orden de los proyectos del lateral, por clave de grupo (`p:<projectId>`). Solo lo cambia el usuario al arrastrar
  // uno; uno nuevo entra arriba del todo. Las claves `d:<carpeta>` de perfiles viejos se ignoran y se quitan al
  // escribir. Solo lo lee el renderer.
  readonly projectOrder: readonly string[];
  // Tarjetas de proyecto PLEGADAS en el lateral, por clave de grupo (`p:<projectId>`, mismas reglas que
  // `projectOrder`). Se guarda lo plegado: un proyecto nuevo nace desplegado. Solo lo lee el renderer.
  readonly collapsedProjects: readonly string[];
  // Ids de las conversaciones creadoras con sus subsesiones PLEGADAS en el lateral. Se guarda lo plegado (una
  // conversación nueva nace desplegada) y lleva tope `MAX_COLLAPSED_BRANCHES`: al pasarlo se descartan las más viejas.
  readonly collapsedBranches: readonly string[];
  // Ids de conversación archivadas: salen del lateral salvo con el chip «Archivadas».
  readonly archivedConversations: readonly string[];
  // Preferencia de tema base (claro/oscuro/sistema). Default 'dark' para preservar el aspecto actual.
  readonly theme: ThemePreference;
  // Dónde van los avatares de cuenta. Default 'top' (barra de título).
  readonly accountAvatarsPlacement: AccountAvatarsPlacement;
  // Fuerza de las separaciones. Default 'normal' = lo que traiga el tema.
  readonly separatorContrast: SeparatorContrast;
  // Versión de los valores por defecto del dock que ya se aplicaron a este perfil (0 = ninguna). Permite cambiar un
  // defecto del dock UNA vez por perfil sin pisar después el layout guardado.
  readonly dockDefaultsVersion: number;
  // Widget flotante always-on-top: si está activo, se abre al arrancar. Default false (opt-in).
  readonly widgetEnabled: boolean;
  // Tareas programadas: impide la suspensión del equipo mientras haya alguna activa. Default false.
  readonly scheduledTasksKeepAwake: boolean;
  // MCP de Mage: activado, TODA conversación de Claude o Codex nueva o reabierta lo recibe al lanzarse
  // (también las privadas). Default false (opt-in).
  readonly mageMcpEnabled: boolean;
  // Opacidad de los FONDOS de la app, 50..100 (%). 100 = opaco. Por debajo, las superficies (ventana, rail,
  // paneles, bloques) se pintan con alfa para dejar ver lo que hay detrás (en Windows 11, el material acrílico
  // que activa main). El suelo es 50 A PROPÓSITO: por debajo el texto deja de leerse sobre un escritorio
  // cualquiera. Default 100.
  readonly backgroundOpacity: number;
  // Temas de color importados desde Open VSX. Default [].
  readonly importedThemes: readonly ImportedTheme[];
  // Id del tema importado activo, o null para usar el tema base (`theme`). Default null.
  readonly activeThemeId: string | null;
  // Modelo por defecto POR PROVEEDOR: id de proveedor -> id de modelo. Una conversación nueva de ese proveedor
  // arranca con ese modelo. Un proveedor ausente del mapa = sin preferencia (se resuelve por el último usado o
  // el de reserva del proveedor; ver modelDefaults.ts). Default {}.
  readonly defaultModelByProvider: Readonly<Record<string, string>>;
  // Modo de permiso por defecto de las conversaciones nuevas de Claude. Default ''.
  readonly defaultPermissionMode: DefaultPermissionMode;
  // Overrides de atajos de teclado: solo lo que el usuario CAMBIÓ respecto al catálogo por defecto
  // (actionCatalog.ts), nunca una copia completa, así los defaults nuevos llegan solos. Una entrada con
  // actionId que ya no existe en el catálogo se conserva en el fichero (no se pierde el ajuste) pero se ignora
  // al resolver; la UI de Ajustes la lista como «ya no aplica». Default [].
  readonly keybindingOverrides: readonly KeybindingOverride[];
  // Proveedores compatibles con la API de OpenAI añadidos por el usuario: runtimes locales (Ollama, LM Studio)
  // o cualquier endpoint remoto. Cada uno trae su URL base, sus modelos y una api key opcional; el runtime
  // propio los resuelve por id sin código específico. Default [].
  readonly customProviders: readonly CustomProvider[];
  // Carpetas en las que el usuario ha AUTORIZADO lanzar un agente. Lanzar el CLI en una carpeta ejecuta
  // lo que esa carpeta traiga —sus hooks, su `.claude/settings.json`, sus servidores MCP—, asi que
  // abrir un repo ajeno es ejecutar codigo ajeno. En modo headless (que es como Mage lanza SIEMPRE) el
  // CLI NO pregunta: su dialogo de confianza es solo de la TUI interactiva, medido en el codigo del
  // propio CLI. Por eso la pregunta la tiene que hacer Mage.
  //
  // Se guardan NORMALIZADAS (ver `trustKey` en main/os/workspaceTrust.ts) y la comprobacion sube por
  // los padres, igual que hace el CLI: confiar en `C:/sourcecode` cubre todo lo que hay debajo.
  // Default []: no se estrena confiando en nada.
  readonly trustedFolders: readonly string[];
  readonly distrustedFolders?: readonly string[];
  // Retención de los scratchpads. Default 'never': borrar ficheros del disco es una decisión del usuario, no un defecto.
  readonly scratchRetention: ScratchRetention;
  // Filtro por proveedor de las secciones de Ajustes que listan cosas de varios. Se recuerda entre arranques. Default 'all'.
  readonly settingsProviderFilter: ProviderFilter;
  // Cerrar la ventana principal. Lo escribe también MAIN (el «Recordar mi decisión» del
  // dialogo nativo) y lo difunde a todas las ventanas. Default 'ask'.
  readonly closeBehavior: CloseBehavior;
  readonly runningTabClose: RunningTabCloseBehavior;
  // Carpeta de «Nuevo chat». Default 'scratch'.
  readonly newConversationFolder: NewConversationFolder;
  // Asistente de primer arranque: version del asistente que el usuario ya COMPLETO. 0 = nunca lo vio,
  // que es el default y lo que hace que salga en la primera apertura. Es un NUMERO y no un booleano a
  // proposito: el dia que el asistente gane un paso que haya que enseñar a quien ya lo hizo, basta
  // subir ONBOARDING_VERSION y vuelve a salir una sola vez.
  readonly onboardingCompletedVersion: number;
  // Ultima version de Mage cuyas notas ya se enseñaron (o se dieron por vistas en una instalacion
  // nueva). '' = nunca se guardó (instalación nueva o anterior al campo). Con
  // él se decide si al arrancar se abre la pestaña de novedades (ver releaseNotes.ts). Default ''.
  readonly lastSeenReleaseNotesVersion: string;
  // Escala de la interfaz en % (80..150). Se aplica con el zoom del propio Chromium (`webFrame`), asi
  // que escala TODO —texto, iconos, separaciones— sin que ningun componente tenga que saberlo.
  // Default 100. El suelo y el techo estan medidos por legibilidad: por debajo de 80 el texto de 10 px
  // del chat deja de leerse, y por encima de 150 el dialogo de Ajustes ya no cabe en 800 px.
  readonly uiScale: number;
  // Proveedor con el que se abre "Nueva conversacion" (lo elige el asistente, y se puede cambiar en
  // Ajustes). Default 'claude', que es lo que estaba escrito a mano en el dialogo.
  readonly defaultProvider: string;
  // Color de cada cuenta elegido por el usuario: config dir -> índice de acento (0..ACCOUNT_ACCENT_COUNT-1).
  // Una cuenta ausente usa el de su posición. Default {}.
  readonly accentByAccount: Readonly<Record<string, number>>;
  // Nombre elegido a mano para una cuenta («Cuentas y consumo»). Sin entrada, el de su carpeta.
  readonly aliasByAccount: Readonly<Record<string, string>>;
  // Precio mensual del plan de cada cuenta en micro-USD enteros: con él, «Cuentas y consumo» dice cuántas
  // veces lo que se paga vale el consumo a precio de API. Sin entrada, no se calcula. Default {}.
  readonly planPriceMicroUsdByAccount: Readonly<Record<string, number>>;
  // Tope de aviso de la ventana semanal de cada cuenta, en % entero (WEEKLY_WARN_MIN_PCT..WEEKLY_WARN_MAX_PCT): la barra,
  // el panel y el widget avisan al llegar a él o al 80 %, lo que ocurra antes. La de 5 h no lo usa: se agota y se espera.
  // Sin entrada vale WEEKLY_WARN_DEFAULT_PCT. Default {}.
  readonly weeklyWarnPctByAccount: Readonly<Record<string, number>>;
  // Modo admin: enseña las métricas de actividad, proyectos y herramientas y picos de ventana. Se recuerda
  // entre arranques. Default false.
  readonly adminMode: boolean;
  // Cuentas ocultas: fuera de la barra de cuentas, del selector y del popover de uso; su sesión,
  // conversaciones y ficheros no se tocan. Se reactivan desde Ajustes › Cuentas.
  readonly hiddenAccounts: readonly string[];
  // Orden de la barra de cuentas, con sus carpetas. Solo lo cambia el usuario; una cuenta que no está en la lista va al
  // final en el orden de descubrimiento, y un id que no es de ninguna cuenta se conserva (puede faltar un arranque).
  // Ver docs/arquitectura/cuentas.md. Solo lo lee el renderer.
  readonly accountLayout: readonly AccountLayoutItem[];
  // Cuentas de Claude (config dir) con los conectores de claude.ai APAGADOS: sus sesiones se lanzan con
  // `ENABLE_CLAUDEAI_MCP_SERVERS=false` (medido en 2.1.285: 0 conectores). No se escribe nada en su
  // config dir. Default []: todas los usan, como siempre.
  readonly claudeAiConnectorsOff: readonly string[];
  // Aviso «PR: instala gh / inicia sesión en gh» descartado para siempre. Ajustes ›
  // General lo vuelve a encender. Default false.
  readonly ghNoticeDismissed: boolean;
  // Archivar sola la conversacion (cerrar su pestaña y borrar su worktree si esta limpio) cuando su PR se
  // fusiona o se cierra, como el «Auto-archive» de Claude Desktop. Solo con la pestaña parada. Default false.
  readonly autoArchiveOnPrClose: boolean;
  // Reglas de agy, permitidas o denegadas por línea EXACTA (el grupo «Gemini (agy)» de Ajustes › Hooks y permisos). Mage las
  // escribe en el settings.json del perfil de agy antes de lanzarlo; agy las lee al arrancar. Default: ninguna.
  readonly agyCommandRules: AgyCommandRules;
  // Reglas de «Siempre» de Codex, por cuenta (la carpeta de la cuenta): Codex no tiene «permitir siempre» y las aplica
  // Mage a cada petición de aprobación (codexAdapter.ts). Nunca van a `~/.codex` ni a la carpeta de la cuenta. Default: ninguna.
  readonly codexAlwaysRules: AlwaysRulesByAccount;
  // Shell con la que el runtime propio ejecuta `Bash`: 'auto' = Git Bash si existe y
  // si no PowerShell (en Windows; en macOS/Linux, la del usuario). Default 'auto'.
  readonly runtimeShell: RuntimeShell;
  // Acceso a herramientas por modelo de cada proveedor del usuario, por id de proveedor. Default {} (todo permitido).
  readonly runtimeToolAccess: Readonly<Record<string, readonly ToolAccessRule[]>>;
  // Idioma de la interfaz. AUSENTE = el usuario no ha elegido nada: main usa la preferencia inicial (la del
  // instalador de Windows) y, sin ella, «Sistema». Elegir «Sistema» en Ajustes lo guarda explícito y
  // ya no se hereda nada. Default: ausente.
  readonly uiLanguage?: UiLanguagePreference;
  // Keep-alive de la caché de Claude: un mensaje oculto que la mantiene caliente mientras la pestaña
  // sigue abierta. Default: activado en suscripción, apagado en cuentas por clave de API.
  readonly keepAlive: KeepAliveSettings;
  // Minutos de inactividad para soltar el proceso de una pestaña fuera de la vista; 0 = nunca.
  readonly idleCloseMinutes: number;
  // Delegación entre conversaciones: profundidad máxima de la cadena de creadoras.
  readonly delegation: DelegationSettings;
  // `mage chat` puede contestar permisos. Default false.
  readonly hostPermissionAnswers: boolean;
  // Enlaces del chat: true = el clic normal abre en el navegador del sistema y Ctrl/clic central en el de Mage.
  readonly linksOpenExternally: boolean;
}

export interface DelegationSettings {
  readonly maxDepth: number;
}

// Límites de `delegation.maxDepth`: coinciden con los del núcleo MCP (src/main/mcpServer/delegation.ts).
export const DELEGATION_DEPTH_MIN = 1;
export const DELEGATION_DEPTH_MAX = 5;
export const DEFAULT_DELEGATION: DelegationSettings = { maxDepth: 3 };

export interface KeepAliveSettings {
  // Activado por defecto en las cuentas de suscripción.
  readonly subscriptionEnabled: boolean;
  // Apagado por defecto en las cuentas por clave de API (cada keep-alive se factura).
  readonly apiKeyEnabled: boolean;
  // Solo se mantiene la caché de conversaciones con al menos estos tokens de contexto (100 000 por defecto).
  readonly minContextTokens: number;
  // Horas máximas de pausa del usuario durante las que se sigue manteniendo (plan: 8).
  readonly maxPauseHours: number;
}

// Límites de `keepAlive`, compartidos por Ajustes y el store.
export const KEEP_ALIVE_MIN_CONTEXT_MIN = 0;
export const KEEP_ALIVE_MIN_CONTEXT_MAX = 2_000_000;
export const KEEP_ALIVE_MAX_PAUSE_MIN = 1;
export const KEEP_ALIVE_MAX_PAUSE_MAX = 24;

export const DEFAULT_KEEP_ALIVE: KeepAliveSettings = { subscriptionEnabled: true, apiKeyEnabled: false, minContextTokens: 100_000, maxPauseHours: 8 };

// Nº de acentos del tema (--mg-accent-<i>-* en index.css); lo comparten cuentas y pestañas.
export const ACCOUNT_ACCENT_COUNT = 6;

// Version del asistente de primer arranque. Subirla hace que vuelva a salir UNA vez a quien ya lo
// completo con una version anterior.
export const ONBOARDING_VERSION = 1;

// Limites de `uiScale`, exportados porque los usan el asistente, Ajustes y el store (un rango
// escrito tres veces se desincroniza a la tercera).
export const UI_SCALE_MIN = 80;
export const UI_SCALE_MAX = 150;
export const UI_SCALE_STEP = 10;

// Acota una escala a lo que la UI soporta. Cualquier entrada (un ajuste editado a mano, un valor de
// una version futura) sale dentro de rango y redondeada al entero.
export function clampUiScale(percent: number): number {
  if (!Number.isFinite(percent)) return 100;
  return Math.min(UI_SCALE_MAX, Math.max(UI_SCALE_MIN, Math.round(percent)));
}

// Override de un atajo: qué acción (id estable del catálogo) usa qué combinación (formato
// canonico, p.ej. "CmdOrCtrl+Shift+K"). `keys: null` es «sin combinación», que no es lo mismo que no tener override
// (la de serie). Ver actionCatalog.ts/keyParser.ts en el renderer.
export interface KeybindingOverride {
  readonly actionId: string;
  readonly keys: string | null;
}

// Defaults de arranque limpio (sin fichero o corrupto): sin reglas, tema oscuro, widget apagado, sin
// temas importados y sin modelos por defecto fijados.
export const DEFAULT_APP_SETTINGS: AppSettings = {
  version: APP_SETTINGS_VERSION,
  notificationRules: [],
  chatProjects: [],
  pinnedConversations: [],
  pinnedProjects: [],
  projectOrder: [],
  collapsedProjects: [],
  collapsedBranches: [],
  archivedConversations: [],
  theme: 'dark',
  accountAvatarsPlacement: 'top',
  separatorContrast: 'normal',
  dockDefaultsVersion: 0,
  widgetEnabled: false,
  scheduledTasksKeepAwake: false,
  mageMcpEnabled: false,
  backgroundOpacity: 100,
  importedThemes: [],
  activeThemeId: null,
  defaultModelByProvider: {},
  defaultPermissionMode: '',
  keybindingOverrides: [],
  customProviders: [],
  trustedFolders: [],
  distrustedFolders: [],
  scratchRetention: 'never',
  settingsProviderFilter: 'all',
  closeBehavior: 'ask',
  runningTabClose: 'ask',
  newConversationFolder: 'scratch',
  onboardingCompletedVersion: 0,
  lastSeenReleaseNotesVersion: '',
  uiScale: 100,
  defaultProvider: 'claude',
  accentByAccount: {},
  aliasByAccount: {},
  planPriceMicroUsdByAccount: {},
  weeklyWarnPctByAccount: {},
  adminMode: false,
  hiddenAccounts: [],
  accountLayout: [],
  claudeAiConnectorsOff: [],
  ghNoticeDismissed: false,
  autoArchiveOnPrClose: false,
  agyCommandRules: EMPTY_AGY_COMMAND_RULES,
  codexAlwaysRules: {},
  runtimeShell: 'auto',
  runtimeToolAccess: {},
  keepAlive: DEFAULT_KEEP_ALIVE,
  idleCloseMinutes: IDLE_CLOSE_LIMITS.default,
  delegation: DEFAULT_DELEGATION,
  hostPermissionAnswers: false,
  linksOpenExternally: false,
};
