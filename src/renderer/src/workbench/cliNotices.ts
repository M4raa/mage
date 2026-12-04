import type { MageEvent } from '@shared/events';
import { rateLimitLineText } from './rateLimit';
import { renderLocalized } from '@shared/i18n/localizedText';
import { t } from '../i18n/uiLanguage';

// Avisos del propio CLI que van al HILO como línea de sistema tenue, con su texto en castellano.
//
// Qué entra y qué no es una decisión de producto, no un detalle de render: al hilo solo va lo que INTERRUMPE o
// EXPLICA la conversación (una notificación que pide atención, un límite de uso, un cambio de modo de permiso, una
// compactación). Todo lo demás (hooks de ciclo de vida, uso de contexto, comandos disponibles) se queda en el panel
// de Logs.
//
// PURO y con un `switch` exhaustivo por `kind`: al añadir una variante a `MageEvent`, el compilador obliga a decidir
// si va al hilo.

// Hooks que SÍ merecen una línea en el hilo. El resto (Stop, UserPromptSubmit, PreCompact…) es ruido: `Stop` ya se
// ve por el fin de turno y `UserPromptSubmit` lo acaba de hacer el usuario.
//
// `Notification` NO está: es el hook que el CLI dispara cuando necesita atención (casi siempre un permiso) y solo
// diría «Claude necesita tu atención»; la petición ya se pinta como TARJETA en el hilo, con la acción y los botones,
// así que la línea avisaría de algo que ya está a la vista. Las notificaciones del SO (notify.ts) sí lo usan, porque
// la ventana no tiene el foco.
// Guarda las CLAVES del catálogo (sin detalle y con detalle): se traducen al montar el texto.
interface HookNoticeKeys {
  readonly plain: 'chat.notice.subagentStop';
  readonly withDetail: 'chat.notice.subagentStopDetail';
}
const NOTICEABLE_HOOKS: ReadonlyMap<string, HookNoticeKeys> = new Map([
  ['SubagentStop', { plain: 'chat.notice.subagentStop', withDetail: 'chat.notice.subagentStopDetail' }],
]);

// Sin emoji a proposito (2026-09-17): la linea de aviso ya es visualmente distinta —tenue y centrada—
// y su texto se basta solo. El emoji ademas viajaba a las notificaciones del SO via notify.ts.
export function noticeTextFor(event: MageEvent): string | null {
  switch (event.kind) {
    case 'notice':
      return renderLocalized(t, event.localized);
    case 'compacted':
      return event.trigger === 'auto' ? t('chat.notice.compactedAuto') : t('chat.notice.compactedManual');
    case 'permission_mode':
      return t('chat.notice.permissionMode', { mode: permissionModeLabel(event.mode) });
    case 'rate_limit':
      // Texto de Mage en castellano, con la hora si la trae el stream. El del CLI ("You've
      // hit your session limit · resets 3pm") ya no va al hilo: el reductor lo pone en el tooltip.
      return rateLimitLineText(event.resetsAtMs);
    case 'hook_fired': {
      const keys = NOTICEABLE_HOOKS.get(event.event);
      if (keys === undefined) return null;
      return event.detail === null || event.detail.trim().length === 0 ? t(keys.plain) : t(keys.withDetail, { detail: event.detail.trim() });
    }
    default:
      // Todo lo demas vive en Logs. Un `default` y no un caso por variante: son 20 y crecen; lo que
      // importa es que añadir una NO la mete en el hilo por accidente.
      return null;
  }
}

// Vocabulario de Mage para el modo de permiso. El CLI usa el suyo (`auto`, `plan`...) y puede traer
// valores que Mage no conoce: entonces se pinta el crudo en vez de esconder el cambio. Guarda la CLAVE.
const PERMISSION_MODE_LABELS = {
  default: 'chat.notice.mode.default',
  acceptEdits: 'chat.notice.mode.acceptEdits',
  plan: 'chat.notice.mode.plan',
  auto: 'chat.notice.mode.auto',
  bypassPermissions: 'chat.notice.mode.bypassPermissions',
} as const;

function permissionModeLabel(mode: string): string {
  return Object.hasOwn(PERMISSION_MODE_LABELS, mode) ? t(PERMISSION_MODE_LABELS[mode as keyof typeof PERMISSION_MODE_LABELS]) : mode;
}
