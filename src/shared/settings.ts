// Configuracion de la app (M2.3) persistida en userData/app-settings.json. Separada del workspace
// (workspace = sesiones/pestanas; settings = preferencias globales de la app). Crece por secciones;
// la primera son las reglas de notificacion por regex.

import { EMPTY_AGY_COMMAND_RULES, type AgyCommandRules } from './agyRules';
import type { CustomProvider } from './providers';
import type { UiLanguagePreference } from './i18n/language';
import type { VscodeTokenColor } from './themeMarket';
import type { ToolAccessRule } from './toolAccess';

// Shell de la herramienta `Bash` del runtime propio (ficha D4 de P-032).
export const RUNTIME_SHELLS = ['auto', 'bash', 'powershell'] as const;
export type RuntimeShell = (typeof RUNTIME_SHELLS)[number];

// Regla de notificacion: si el texto del asistente al terminar un turno casa con `pattern` (RegExp)
// y la regla esta activa, se dispara una notificacion del SO. El patron se guarda como string y se
// compila en la frontera con try/catch (un patron invalido nunca rompe el flujo).
export interface NotificationRule {
  readonly id: string;
  readonly label: string;
  readonly pattern: string;
  readonly enabled: boolean;
}

// Carpetas lógicas del historial. `cwd` vincula opcionalmente el proyecto a una aplicación en disco;
// `sessionIds` permite incluir chats de otras carpetas sin mover sus transcripciones.
export interface ChatProject {
  readonly id: string;
  readonly name: string;
  readonly instructions: string;
  readonly cwd: string | null;
  readonly sessionIds: readonly string[];
}

export const APP_SETTINGS_VERSION = 1;

// Largo máximo de un alias de cuenta (P-038 V16): cabe en la barra de cuentas y en la sublínea.
export const ACCOUNT_ALIAS_MAX = 40;
// Tope del precio del plan que se acepta (10 000 $ al mes en micro-USD): por encima es un error de teclado.
export const PLAN_PRICE_MAX_MICRO_USD = 10_000_000_000;
// Tope de aviso de la ventana semanal por cuenta, en %: el valor sin elegir y el rango y el paso del control.
export const WEEKLY_WARN_DEFAULT_PCT = 70;
export const WEEKLY_WARN_MIN_PCT = 10;
export const WEEKLY_WARN_MAX_PCT = 100;
export const WEEKLY_WARN_STEP_PCT = 5;

// Modo de permiso con el que arrancan las conversaciones nuevas de Claude (P-028 6). '' = el de la cuenta
// (Mage adopta el que reporta el CLI). «Omitir permisos» se ofrece desde la 0.1.1 R2 (punto 6): medido en el
// CLI 2.1.285 que arranca en `bypassPermissions` con `--permission-mode` + el flag de `claudeAdapter`. Ajustes
// lo avisa con una linea fija y cada conversacion nueva con el aviso temporal de PromptBar.
export const DEFAULT_PERMISSION_MODES = ['', 'plan', 'default', 'acceptEdits', 'auto', 'bypassPermissions'] as const;
export type DefaultPermissionMode = (typeof DEFAULT_PERMISSION_MODES)[number];

// Preferencia de tema (M3): 'system' sigue al SO (prefers-color-scheme), 'light'/'dark' lo fuerzan.
// El tema RESUELTO (siempre 'light'|'dark') se calcula en el renderer con resolveTheme(pref, prefersDark).
export const THEME_PREFERENCES = ['system', 'light', 'dark'] as const;
export type ThemePreference = (typeof THEME_PREFERENCES)[number];

// Dónde se pintan los avatares de cuenta: en la barra de título o en la columna del rail izquierdo (U1).
export const ACCOUNT_AVATARS_PLACEMENTS = ['top', 'rail'] as const;
export type AccountAvatarsPlacement = (typeof ACCOUNT_AVATARS_PLACEMENTS)[number];

// Fuerza de las separaciones del tema: suave, la del tema o marcada (U7).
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
  // Reglas `tokenColors` del tema de VS Code, guardadas TAL CUAL para alimentar al resaltador de
  // sintaxis del chat (F4): shiki consume esta misma forma. OPCIONAL a proposito — un app-settings.json
  // escrito antes de F4 no las tiene y debe seguir cargando (los bloques de codigo caen al tema base).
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

// Que hace la X de la ventana principal cuando es la ultima a la vista (P-028, punto 17).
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

// Carpeta con la que nace «Nuevo chat» (P-028, punto 16).
//   'scratch'     — una carpeta temporal propia (DEFAULT, lo de siempre).
//   'lastProject' — la carpeta de la conversacion compartida mas reciente del historial; si no hay
//                   ninguna (o ya no existe), la temporal.
export const NEW_CONVERSATION_FOLDERS = ['scratch', 'lastProject'] as const;
export type NewConversationFolder = (typeof NEW_CONVERSATION_FOLDERS)[number];

// Límites del historial importado de otro proveedor (se entrega como instrucciones de arranque, que cuentan en el
// contexto del modelo). `max` es también el tope que main aplica a lo que le llega por IPC.
export const IMPORTED_CONTEXT_LIMITS = { default: 24_000, min: 4_000, max: 120_000 } as const;

// Punto 23 (D2): minutos sin turno tras los que se suelta el proceso de una pestaña fuera de la vista; 0 = nunca.
export const IDLE_CLOSE_LIMITS = { default: 30, min: 0, max: 1440 } as const;

// Tope de creadoras plegadas que se recuerdan (`AppSettings.collapsedBranches`).
export const MAX_COLLAPSED_BRANCHES = 500;

export interface AppSettings {
  readonly version: number;
  readonly notificationRules: readonly NotificationRule[];
  readonly chatProjects: readonly ChatProject[];
  // Ids de conversación fijadas en el lateral (grupo «Fijadas»). Una pestaña fijada y su conversación van a la par.
  readonly pinnedConversations: readonly string[];
  // Orden de las carpetas de proyecto del lateral, por clave de grupo (`p:<projectId>` o `d:<carpeta>`). Solo lo
  // cambia el usuario al arrastrar una carpeta; una carpeta nueva entra arriba del todo. Solo lo lee el renderer.
  readonly projectOrder: readonly string[];
  // Tarjetas de proyecto PLEGADAS en el lateral, por clave de grupo (`p:<projectId>` o `d:<carpeta>`). Se guarda lo
  // plegado: lo desplegado es lo de por defecto, así que una carpeta nueva nace desplegada. Solo lo lee el renderer.
  readonly collapsedProjects: readonly string[];
  // Ids de las conversaciones creadoras con sus subsesiones PLEGADAS en el lateral. Se guarda lo plegado (una
  // conversación nueva nace desplegada) y lleva tope `MAX_COLLAPSED_BRANCHES`: al pasarlo se descartan las más viejas.
  readonly collapsedBranches: readonly string[];
  // Ids de conversación archivadas: salen del lateral salvo con el chip «Archivadas».
  readonly archivedConversations: readonly string[];
  // Preferencia de tema base (claro/oscuro/sistema). Default 'dark' para preservar el aspecto actual.
  readonly theme: ThemePreference;
  // Dónde van los avatares de cuenta (U1). Default 'top' (barra de título).
  readonly accountAvatarsPlacement: AccountAvatarsPlacement;
  // Fuerza de las separaciones (U7). Default 'normal' = lo que traiga el tema.
  readonly separatorContrast: SeparatorContrast;
  // Versión de los valores por defecto del dock que ya se aplicaron a este perfil (0 = ninguna). Permite cambiar un
  // defecto del dock UNA vez por perfil sin pisar después el layout guardado.
  readonly dockDefaultsVersion: number;
  // Widget flotante always-on-top (M3): si esta activo, se abre al arrancar. Default false (opt-in).
  readonly widgetEnabled: boolean;
  // Tareas programadas: impide la suspensión del equipo mientras haya alguna activa. Default false.
  readonly scheduledTasksKeepAwake: boolean;
  // MCP de Mage (P-038 V7): activado, TODA conversación de Claude o Codex nueva o reabierta lo recibe al lanzarse
  // (también las privadas). Default false (opt-in).
  readonly mageMcpEnabled: boolean;
  // Opacidad de los FONDOS de la app, 50..100 (%). 100 = opaco, como siempre. Por debajo, las
  // superficies (ventana, rail, paneles, bloques) se pintan con alfa para dejar ver lo que hay detras
  // — en Windows 11, el material acrilico que activa el proceso main. El suelo es 50 A PROPOSITO:
  // por debajo el texto deja de leerse sobre un escritorio cualquiera, y un ajuste que permite
  // romper la app no es un ajuste. Default 100 (nadie estrena Mage translucida sin pedirlo).
  readonly backgroundOpacity: number;
  // Temas de color importados desde Open VSX (M3). Default [].
  readonly importedThemes: readonly ImportedTheme[];
  // Id del tema importado activo, o null para usar el tema base (`theme`). Default null.
  readonly activeThemeId: string | null;
  // Modelo por defecto POR PROVEEDOR (F3): id de proveedor -> id de modelo. Una conversacion nueva de
  // ese proveedor arranca con ese modelo. Un proveedor ausente del mapa = sin preferencia (se resuelve
  // por el ultimo usado o el fallback del proveedor; ver modelDefaults.ts). Default {}.
  readonly defaultModelByProvider: Readonly<Record<string, string>>;
  // Modo de permiso por defecto de las conversaciones nuevas de Claude (P-028 6). Default ''.
  readonly defaultPermissionMode: DefaultPermissionMode;
  // Overrides de atajos de teclado (D5): solo lo que el usuario CAMBIO respecto al catalogo por
  // defecto (actionCatalog.ts) — nunca una copia completa, asi los defaults nuevos de futuras versiones
  // llegan solos. Una entrada con actionId que ya no existe en el catalogo se conserva en el fichero
  // (no se pierde el ajuste del usuario) pero se ignora al resolver; la UI de Configuracion la lista
  // como "ya no aplica". Default [].
  readonly keybindingOverrides: readonly KeybindingOverride[];
  // Proveedores compatibles con la API de OpenAI anadidos por el usuario (E2): runtimes locales
  // (Ollama, LM Studio) o cualquier endpoint remoto. Cada uno trae su URL base, sus modelos y una api
  // key opcional; el runtime propio los resuelve por id sin codigo especifico. Default [].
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
  // Retencion de los scratchpads (auditoria B.4.2). Default 'never': borrar ficheros del disco es una
  // decision del usuario, no un defecto.
  readonly scratchRetention: ScratchRetention;
  // Cerrar la ventana principal (P-028, 17). Lo escribe tambien MAIN (el «Recordar mi decisión» del
  // dialogo nativo) y lo difunde a todas las ventanas. Default 'ask'.
  readonly closeBehavior: CloseBehavior;
  readonly runningTabClose: RunningTabCloseBehavior;
  // Carpeta de «Nuevo chat» (P-028, 16). Default 'scratch'.
  readonly newConversationFolder: NewConversationFolder;
  // Tope (en caracteres) del historial que arranca una conversación importada de otro proveedor.
  readonly importedContextMaxChars: number;
  // Asistente de primer arranque: version del asistente que el usuario ya COMPLETO. 0 = nunca lo vio,
  // que es el default y lo que hace que salga en la primera apertura. Es un NUMERO y no un booleano a
  // proposito: el dia que el asistente gane un paso que haya que enseñar a quien ya lo hizo, basta
  // subir ONBOARDING_VERSION y vuelve a salir una sola vez.
  readonly onboardingCompletedVersion: number;
  // Ultima version de Mage cuyas notas ya se enseñaron (o se dieron por vistas en una instalacion
  // nueva). '' = nunca se guardo: una instalacion nueva, o una 0.1.0/0.1.1, que no tenian el campo. Con
  // el se decide si al arrancar se abre la pestaña de novedades (ver releaseNotes.ts). Default ''.
  readonly lastSeenReleaseNotesVersion: string;
  // Escala de la interfaz en % (80..150). Se aplica con el zoom del propio Chromium (`webFrame`), asi
  // que escala TODO —texto, iconos, separaciones— sin que ningun componente tenga que saberlo.
  // Default 100. El suelo y el techo estan medidos por legibilidad: por debajo de 80 el texto de 10 px
  // del chat deja de leerse, y por encima de 150 el dialogo de Configuracion ya no cabe en 800 px.
  readonly uiScale: number;
  // Proveedor con el que se abre "Nueva conversacion" (lo elige el asistente, y se puede cambiar en
  // Configuracion). Default 'claude', que es lo que estaba escrito a mano en el dialogo.
  readonly defaultProvider: string;
  // Color de cada cuenta elegido por el usuario (PERS-3, P-028 punto 2): config dir -> indice de acento
  // (0..ACCOUNT_ACCENT_COUNT-1). Una cuenta ausente usa el de su posicion, como siempre. Default {}.
  readonly accentByAccount: Readonly<Record<string, number>>;
  // Nombre elegido a mano para una cuenta («Cuentas y consumo», P-038 V16). Sin entrada, el de su carpeta.
  readonly aliasByAccount: Readonly<Record<string, string>>;
  // Precio mensual del plan de cada cuenta en micro-USD enteros (P-039 D6): con él, «Cuentas y consumo» dice cuántas
  // veces lo que se paga vale el consumo a precio de API. Sin entrada, no se calcula. Default {}.
  readonly planPriceMicroUsdByAccount: Readonly<Record<string, number>>;
  // Tope de aviso de la ventana semanal de cada cuenta, en % entero (WEEKLY_WARN_MIN_PCT..WEEKLY_WARN_MAX_PCT): la barra,
  // el panel y el widget avisan al llegar a él o al 80 %, lo que ocurra antes. La de 5 h no lo usa: se agota y se espera.
  // Sin entrada vale WEEKLY_WARN_DEFAULT_PCT. Default {}.
  readonly weeklyWarnPctByAccount: Readonly<Record<string, number>>;
  // Modo admin (P-039 D5): enseña las métricas de actividad, proyectos y herramientas y picos de ventana. Se recuerda
  // entre arranques. Default false.
  readonly adminMode: boolean;
  // Cuentas ocultas (P-038 V16): fuera de la barra de cuentas, del selector y del popover de uso; su sesión,
  // conversaciones y ficheros no se tocan. Se reactivan desde Ajustes › Cuentas.
  readonly hiddenAccounts: readonly string[];
  // Cuentas de Claude (config dir) con los conectores de claude.ai APAGADOS: sus sesiones se lanzan con
  // `ENABLE_CLAUDEAI_MCP_SERVERS=false` (medido en 2.1.285: 0 conectores). No se escribe nada en su
  // config dir. Default []: todas los usan, como siempre.
  readonly claudeAiConnectorsOff: readonly string[];
  // Aviso «PR: instala gh / inicia sesión en gh» (grupo D, DA-3) descartado para siempre. Ajustes ›
  // General lo vuelve a encender. Default false.
  readonly ghNoticeDismissed: boolean;
  // Archivar sola la conversacion (cerrar su pestaña y borrar su worktree si esta limpio) cuando su PR se
  // fusiona o se cierra, como el «Auto-archive» de Claude Desktop. Solo con la pestaña parada. Default false.
  readonly autoArchiveOnPrClose: boolean;
  // Comandos de agy permitidos o denegados por linea EXACTA (grupo E, fase 2). Mage los escribe en el
  // settings.json del perfil de agy antes de lanzarlo; agy los lee al arrancar. Default: ninguno.
  readonly agyCommandRules: AgyCommandRules;
  // Carpetas extra (relativas a la casa del usuario) que Mage enlaza en el perfil de agy, ademas de
  // `.gemini/config` y `.ssh`. Default [].
  readonly agyLinkedPaths: readonly string[];
  // Shell con la que el runtime propio (P-032, ficha D4) ejecuta `Bash`: 'auto' = Git Bash si existe y
  // si no PowerShell (en Windows; en macOS/Linux, la del usuario). Default 'auto'.
  readonly runtimeShell: RuntimeShell;
  // Acceso a herramientas por modelo de cada proveedor del usuario (§8.1 D10 de P-032), por id de
  // proveedor. Default {} (todo permitido).
  readonly runtimeToolAccess: Readonly<Record<string, readonly ToolAccessRule[]>>;
  // Idioma de la interfaz (F3). AUSENTE = el usuario no ha elegido nada: main usa la preferencia inicial (la del
  // instalador de Windows, U3/F3.7) y, sin ella, «Sistema». Elegir «Sistema» en Configuración lo guarda explícito y
  // ya no se hereda nada. Default: ausente.
  readonly uiLanguage?: UiLanguagePreference;
  // Keep-alive de la caché de Claude (F4.6, D-K4): un mensaje oculto que la mantiene caliente mientras la pestaña
  // sigue abierta. Default: activado en suscripción, apagado en cuentas por clave de API.
  readonly keepAlive: KeepAliveSettings;
  // Punto 23 (D2): minutos de inactividad para soltar el proceso de una pestaña fuera de la vista; 0 = nunca.
  readonly idleCloseMinutes: number;
  // Delegacion entre conversaciones (U10): profundidad maxima de la cadena de creadoras.
  readonly delegation: DelegationSettings;
  // Revisión de seguridad, H1 (b): `mage chat` puede contestar permisos. Default false.
  readonly hostPermissionAnswers: boolean;
  // Enlaces del chat: true = el clic normal abre en el navegador del sistema y Ctrl/clic central en el de Mage.
  readonly linksOpenExternally: boolean;
}

export interface DelegationSettings {
  readonly maxDepth: number;
}

// Limites de `delegation.maxDepth` (U10): coinciden con los del nucleo MCP (src/main/mcpServer/delegation.ts).
export const DELEGATION_DEPTH_MIN = 1;
export const DELEGATION_DEPTH_MAX = 5;
export const DEFAULT_DELEGATION: DelegationSettings = { maxDepth: 3 };

export interface KeepAliveSettings {
  // U11: activado por defecto en las cuentas de suscripción.
  readonly subscriptionEnabled: boolean;
  // U15: apagado por defecto en las cuentas por clave de API (cada keep-alive se factura).
  readonly apiKeyEnabled: boolean;
  // Solo se mantiene la caché de conversaciones con al menos estos tokens de contexto (U11: 100 000).
  readonly minContextTokens: number;
  // Horas máximas de pausa del usuario durante las que se sigue manteniendo (plan: 8).
  readonly maxPauseHours: number;
}

// Límites de `keepAlive`, compartidos por Configuración y el store.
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

// Limites de `uiScale`, exportados porque los usan el asistente, Configuracion y el store (un rango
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

// Override de un atajo (D5): que accion (id estable del catalogo) usa que combinacion (formato
// canonico, p.ej. "CmdOrCtrl+Shift+K"). Ver actionCatalog.ts/keyParser.ts en el renderer.
export interface KeybindingOverride {
  readonly actionId: string;
  readonly keys: string;
}

// Defaults de arranque limpio (sin fichero o corrupto): sin reglas, tema oscuro, widget apagado, sin
// temas importados y sin modelos por defecto fijados.
export const DEFAULT_APP_SETTINGS: AppSettings = {
  version: APP_SETTINGS_VERSION,
  notificationRules: [],
  chatProjects: [],
  pinnedConversations: [],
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
  closeBehavior: 'ask',
  runningTabClose: 'ask',
  newConversationFolder: 'scratch',
  importedContextMaxChars: IMPORTED_CONTEXT_LIMITS.default,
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
  claudeAiConnectorsOff: [],
  ghNoticeDismissed: false,
  autoArchiveOnPrClose: false,
  agyCommandRules: EMPTY_AGY_COMMAND_RULES,
  agyLinkedPaths: [],
  runtimeShell: 'auto',
  runtimeToolAccess: {},
  keepAlive: DEFAULT_KEEP_ALIVE,
  idleCloseMinutes: IDLE_CLOSE_LIMITS.default,
  delegation: DEFAULT_DELEGATION,
  hostPermissionAnswers: false,
  linksOpenExternally: false,
};
