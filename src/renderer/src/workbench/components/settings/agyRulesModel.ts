import { parseAgyMcpRule, type AgyCommandRules, type AgyCommandVerdict, type AgyMcpTool } from '@shared/agyRules';
import { parseEditFolderRule, validateAlwaysRule } from '@shared/alwaysRules';
import type { LocalizedText } from '@shared/i18n/localizedText';

// Los «Comandos de agy» como filas de Ajustes › Hooks y permisos: comandos exactos y carpetas de edición (los que guarda
// «Siempre», con el modelo común con Codex) y reglas MCP.

export interface AgyRuleItem {
  readonly id: string;
  readonly rule: string; // lo que se guarda: comando exacto, `mcp(<servidor>/<tool>)` o `edit(<carpeta>)`
  readonly verdict: AgyCommandVerdict;
  readonly mcp: AgyMcpTool | null; // null = no es una regla MCP
  readonly folder: string | null; // la carpeta de una regla de edición; null = no lo es
}

export interface AgyRuleDraft {
  readonly rule: string;
  readonly verdict: AgyCommandVerdict;
}

export type SetAgyVerdict = (rule: string, verdict: AgyCommandVerdict | null) => void;

// Primero las permitidas y después las denegadas, cada una en el orden en que se guardó.
export function agyRuleItems(rules: AgyCommandRules): readonly AgyRuleItem[] {
  const toItem = (verdict: AgyCommandVerdict) => (rule: string): AgyRuleItem => ({
    id: `${verdict}:${rule}`,
    rule,
    verdict,
    mcp: parseAgyMcpRule(rule),
    folder: parseEditFolderRule(rule),
  });
  return [...rules.allow.map(toItem('allow')), ...rules.deny.map(toItem('deny'))];
}

// Por qué no se puede guardar (null si vale): una regla MCP bien formada, una de carpeta o un comando exacto válido.
export function agyRuleDraftIssue(rule: string): LocalizedText | null {
  if (parseAgyMcpRule(rule.trim()) !== null) return null;
  const checked = validateAlwaysRule(rule);
  return checked.ok ? null : checked.message;
}

// Guarda un alta o una edición. Si la regla cambia (sin contar espacios de los extremos), la vieja se quita: una regla
// está en una sola de las dos listas y el veredicto nuevo la mueve.
export function saveAgyRule(setVerdict: SetAgyVerdict, item: AgyRuleItem | null, draft: AgyRuleDraft): void {
  const rule = savedAgyRule(draft.rule);
  if (item !== null && item.rule !== rule) setVerdict(item.rule, null);
  setVerdict(rule, draft.verdict);
}

// Lo que se guarda de un borrador válido: una regla de carpeta, normalizada (la que casa con la de «Siempre»); lo demás,
// sin los espacios de los extremos.
export function savedAgyRule(draft: string): string {
  const trimmed = draft.trim();
  if (parseAgyMcpRule(trimmed) !== null) return trimmed;
  const checked = validateAlwaysRule(trimmed);
  return checked.ok ? checked.rule : trimmed;
}
