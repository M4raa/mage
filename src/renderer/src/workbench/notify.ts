import type { MageEvent } from '@shared/events';
import type { NotificationRule } from '@shared/settings';
import type { NotificationTarget, NotifyParams } from '@shared/ipc';
import type { NotifyLevel } from './notifications';
import { renderLocalized } from '@shared/i18n/localizedText';
import { t } from '../i18n/uiLanguage';

// Contenido de una notificación del SO derivado de un evento del motor. PURO: la decisión de MOSTRARLA (solo si la
// ventana no tiene el foco) vive en main; aquí solo el «qué decir».
export interface NotificationContent {
  readonly title: string;
  readonly body: string;
  // «Subagente terminado»: el clic abre además el panel de Actividad.
  readonly opensActivity?: boolean;
}

// Lo que viaja a main: el contenido y adónde lleva el clic (la conversación que la disparó).
export function toNotifyParams(content: NotificationContent, target: Omit<NotificationTarget, 'opensActivity'>): NotifyParams {
  return { title: content.title, body: content.body, target: { ...target, ...(content.opensActivity === true ? { opensActivity: true } : {}) } };
}

// Aviso DENTRO de Mage de lo que pasa en una conversación que no está a la vista (otra pestaña, segundo plano) con la
// ventana enfocada: con foco, main no enseña la del SO. Lo mismo que la del SO, más el límite de uso (que al SO no va:
// su banner ya lo dice en la pestaña) y un nivel para el aviso.
export interface InAppConversationNotice {
  readonly level: NotifyLevel;
  readonly content: NotificationContent;
}

export function inAppNoticeForEvent(event: MageEvent, context: NotificationContext): InAppConversationNotice | null {
  if (event.kind === 'rate_limit') {
    const body = event.summary.trim().length === 0 ? context.tabTitle : `${context.tabTitle}: ${excerpt(event.summary)}`;
    return { level: 'warning', content: { title: t('notifications.event.rateLimit'), body } };
  }
  const content = notificationForEvent(event, context);
  return content === null ? null : { level: inAppLevelFor(event), content };
}

function inAppLevelFor(event: MageEvent): NotifyLevel {
  if (event.kind === 'result') return event.result.isError ? 'error' : 'success';
  if (event.kind === 'error') return 'error';
  if (event.kind === 'permission_request' || event.kind === 'elicitation_request') return 'warning';
  return 'info';
}

// `origin.kind` del `result` de un turno abierto por la notificacion de una tarea (medido en 2.1.284).
const TASK_NOTIFICATION_ORIGIN = 'task-notification';

// Longitud maxima del extracto del texto que caso con una regla (cuerpo de la notificacion).
const MATCH_EXCERPT_MAX_CHARS = 120;

const SUBAGENT_STOP_HOOK = 'SubagentStop';

// Hooks del CLI que merecen avisar al usuario, con el título de su notificación. Fuente FIABLE: el CLI dice cuándo
// necesita atención, en vez de deducirlo de su texto con una regex. Deliberadamente FUERA: `Stop` (ya se avisa con el
// evento `result`; notificar los dos sería spam), `UserPromptSubmit` (lo acaba de hacer el usuario) y
// `PreCompact`/`SessionEnd` (ruido).
// El valor es la CLAVE del título: se traduce al avisar, no al importar.
type HookTitleKey = 'notifications.event.needsAttention' | 'notifications.event.subagentDone';
const NOTIFIABLE_HOOKS: ReadonlyMap<string, HookTitleKey> = new Map<string, HookTitleKey>([
  ['Notification', 'notifications.event.needsAttention'],
  [SUBAGENT_STOP_HOOK, 'notifications.event.subagentDone'],
]);

// Eventos que merecen avisar al usuario cuando no esta mirando: fin de turno, permiso pendiente
// (bloquea el avance), error, y texto del asistente que casa con una regla regex del usuario
// (assistant_text llega UNA vez por turno, no por delta -> sin spam). El resto es ruido -> null.
export interface NotificationContext {
  readonly tabTitle: string;
  readonly rules?: readonly NotificationRule[];
  // Conversación creada por otra (pestaña con `createdBy` o segundo plano con `hostSession.createdBy`).
  readonly isSubsession?: boolean;
}

export function notificationForEvent(event: MageEvent, context: NotificationContext): NotificationContent | null {
  const { tabTitle, rules = [] } = context;
  switch (event.kind) {
    case 'result':
      // Un turno que abrió el CLI solo al terminar un subagente en segundo plano: con nueve agentes serían nueve
      // «Turno completado» que el usuario no pidió. Ya avisa `SubagentStop`.
      if (event.result.origin === TASK_NOTIFICATION_ORIGIN) return null;
      // Una subsesión que acaba bien se lo cuenta a su creadora, no al usuario: solo avisa si falla.
      if (context.isSubsession === true && !event.result.isError) return null;
      return { title: t('notifications.event.turnComplete'), body: tabTitle };
    case 'permission_request':
      // Lo que contesta main sola (una regla) no llega como petición: ésta SÍ pide al usuario.
      return { title: t('notifications.event.permissionRequired'), body: `${tabTitle}: ${event.request.toolName}` };
    case 'elicitation_request':
      return { title: t('notifications.event.mcpFormPending'), body: `${tabTitle}: ${event.request.server}` };
    case 'error':
      return { title: t('notifications.event.conversationError'), body: `${tabTitle}: ${renderLocalized(t, event.localized)}` };
    case 'assistant_text':
      return matchAgainstRules(event.text, tabTitle, rules);
    case 'hook_fired':
      return notificationForHook(event.event, event.detail, tabTitle);
    default:
      return null;
  }
}

// Notificación de un hook del CLI. El cuerpo usa el `detail` cuando lo hay (el mensaje que manda el propio CLI en
// Notification); si no, el título de la pestaña basta para saber de dónde viene.
function notificationForHook(hookEvent: string, detail: string | null, tabTitle: string): NotificationContent | null {
  const titleKey = NOTIFIABLE_HOOKS.get(hookEvent);
  if (titleKey === undefined) return null;
  const title = t(titleKey);
  const body = detail === null || detail.trim().length === 0 ? tabTitle : `${tabTitle}: ${excerpt(detail)}`;
  return hookEvent === SUBAGENT_STOP_HOOK ? { title, body, opensActivity: true } : { title, body };
}

// Prueba el texto contra las reglas activas. La compilacion del patron va con try/catch: una regex
// invalida se ignora (nunca lanza ni rompe el flujo de eventos). Gana la primera regla que casa.
function matchAgainstRules(
  text: string,
  tabTitle: string,
  rules: readonly NotificationRule[],
): NotificationContent | null {
  for (const rule of rules) {
    if (!rule.enabled) continue;
    if (compileSafely(rule.pattern)?.test(text) === true) {
      return { title: t('notifications.event.ruleMatch', { label: rule.label }), body: `${tabTitle}: ${excerpt(text)}` };
    }
  }
  return null;
}

// Compila un patrón de usuario; null si es una regex inválida (frontera segura, nunca lanza). Exportada para que la
// pantalla de Ajustes pruebe un patrón con el MISMO compilador que el matcher real.
export function compileSafely(pattern: string): RegExp | null {
  try {
    return new RegExp(pattern);
  } catch {
    return null;
  }
}

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length <= MATCH_EXCERPT_MAX_CHARS ? flat : `${flat.slice(0, MATCH_EXCERPT_MAX_CHARS)}…`;
}
