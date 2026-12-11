import type { PermissionReason } from '@shared/events';
import type { Translate } from '@shared/i18n/translator';

// La línea que dice por qué pregunta el CLI. Solo informa: Mage nunca decide nada por este motivo.

// Las reglas que pone Mage van por el `--settings` del arranque, que el CLI atribuye a `flagSettings`.
const MAGE_RULE_SOURCE = 'flagSettings';

function ruleText(source: string | undefined, t: Translate): string {
  switch (source) {
    case MAGE_RULE_SOURCE: return t('chat.permission.reason.mageRule');
    case 'userSettings': return t('chat.permission.reason.userRule');
    case 'projectSettings':
    case 'localSettings': return t('chat.permission.reason.projectRule');
    case 'policySettings': return t('chat.permission.reason.policyRule');
    case undefined: return t('chat.permission.reason.rule');
    default: return t('chat.permission.reason.otherRule', { source });
  }
}

function typeText(reason: PermissionReason, t: Translate): string {
  switch (reason.type) {
    case 'rule': return ruleText(reason.ruleSource, t);
    case 'hook': return t('chat.permission.reason.hook');
    case 'mode': return t('chat.permission.reason.mode');
    case 'classifier': return t('chat.permission.reason.classifier');
    case 'safetyCheck': return t('chat.permission.reason.safetyCheck');
    case 'workingDir': return t('chat.permission.reason.workingDir');
    case 'subcommandResults': return t('chat.permission.reason.subcommand');
    default: return t('chat.permission.reason.other', { type: reason.type });
  }
}

// El texto del motivo, con el detalle del CLI (su primera línea) entre paréntesis; null si la petición no trae motivo.
export function permissionReasonText(reason: PermissionReason | undefined, t: Translate): string | null {
  if (reason === undefined) return null;
  const text = typeText(reason, t);
  const detail = reason.text?.split(/\r?\n/, 1)[0]?.trim() ?? '';
  return detail.length === 0 ? text : t('chat.permission.reason.withDetail', { reason: text, detail });
}
