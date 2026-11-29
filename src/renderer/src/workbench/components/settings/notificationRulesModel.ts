import type { NotificationRule } from '@shared/settings';
import type { MessageKey } from '@shared/i18n/messageKeys.generated';
import type { Translate } from '@shared/i18n/translator';

// Lógica pura de las reglas de notificación por contenido. La compilación del patrón es la del matcher real
// (`compileSafely`, en `notify.ts`) para que lo que el banco de pruebas diga sea lo que pasará.

// Id de regla nueva: sufijo numérico por encima del mayor existente (las reglas persisten entre
// arranques; un contador que reinicia a 0 colisionaría con ids restaurados).
export function nextRuleId(rules: readonly NotificationRule[]): string {
  let max = 0;
  for (const rule of rules) {
    const match = /^rule(\d+)$/.exec(rule.id);
    if (match !== null) max = Math.max(max, Number(match[1]));
  }
  return `rule${max + 1}`;
}

// Ejemplos de un clic: el usuario no tenía por dónde empezar con las regex. Van con clases [Aa] porque el
// matcher compila SIN el flag `i`. `label` es la clave del nombre: se traduce al crear la regla (el nombre
// guardado es texto del usuario).
export const RULE_PRESETS = [
  { label: 'settings.notifications.presets.error', pattern: '[Ee]rror|[Ff]all(o|ó|ido)|[Ff]ailed' },
  { label: 'settings.notifications.presets.decision', pattern: '[Cc]onfirma|[Nn]ecesito que|¿[Qq]uieres' },
  { label: 'settings.notifications.presets.longTask', pattern: '[Cc]ompletado|[Tt]erminado|[Dd]esplegado' },
] as const satisfies readonly { readonly label: MessageKey; readonly pattern: string }[];

export type RulePreset = (typeof RULE_PRESETS)[number];

// Valida un patrón; devuelve el mensaje de error o null si compila (vacío compila). Frontera segura.
export function validatePattern(pattern: string): string | null {
  try {
    new RegExp(pattern);
    return null;
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

// Lo que se edita de una regla (el id lo pone la lista).
export type RuleDraft = Pick<NotificationRule, 'label' | 'pattern' | 'enabled'>;

export type RuleDraftError =
  | { readonly code: 'nameMissing' }
  | { readonly code: 'patternMissing' }
  | { readonly code: 'patternInvalid'; readonly reason: string };

// Por qué un borrador no se puede guardar. Una regex rota gana: es lo que el usuario está escribiendo ahora.
export function validateRuleDraft(draft: RuleDraft): RuleDraftError | null {
  const reason = validatePattern(draft.pattern);
  if (reason !== null) return { code: 'patternInvalid', reason };
  if (draft.label.trim().length === 0) return { code: 'nameMissing' };
  if (draft.pattern.length === 0) return { code: 'patternMissing' };
  return null;
}

// Resultado del banco de pruebas: raya sin texto, y si no, si casa o no.
export function probeResultText(probe: string, matches: boolean, t: Translate): string {
  if (probe.length === 0) return '—';
  return matches ? t('settings.notifications.probeMatches') : t('settings.notifications.probeNoMatch');
}
