import { parseAgyMcpRule, validateAgyCommand, type AgyCommandRules, type AgyCommandVerdict, type AgyMcpTool } from '@shared/agyRules';
import type { LocalizedText } from '@shared/i18n/localizedText';

// Los «Comandos de agy» como filas de Ajustes › Permisos: comandos exactos (los que guarda «Siempre») y reglas MCP.

export interface AgyRuleItem {
  readonly id: string;
  readonly rule: string; // lo que se guarda: comando exacto o `mcp(<servidor>/<tool>)`
  readonly verdict: AgyCommandVerdict;
  readonly mcp: AgyMcpTool | null; // null = es un comando
}

export interface AgyRuleDraft {
  readonly rule: string;
  readonly verdict: AgyCommandVerdict;
}

export type SetAgyVerdict = (rule: string, verdict: AgyCommandVerdict | null) => void;

// Primero las permitidas y después las denegadas, cada una en el orden en que se guardó.
export function agyRuleItems(rules: AgyCommandRules): readonly AgyRuleItem[] {
  const toItem = (verdict: AgyCommandVerdict) => (rule: string): AgyRuleItem => ({ id: `${verdict}:${rule}`, rule, verdict, mcp: parseAgyMcpRule(rule) });
  return [...rules.allow.map(toItem('allow')), ...rules.deny.map(toItem('deny'))];
}

// Por qué no se puede guardar (null si vale): una regla MCP bien formada o un comando exacto válido.
export function agyRuleDraftIssue(rule: string): LocalizedText | null {
  if (parseAgyMcpRule(rule.trim()) !== null) return null;
  const checked = validateAgyCommand(rule);
  return checked.ok ? null : checked.message;
}

// Guarda un alta o una edición. Si la regla cambia (sin contar espacios de los extremos), la vieja se quita: una regla
// está en una sola de las dos listas y el veredicto nuevo la mueve.
export function saveAgyRule(setVerdict: SetAgyVerdict, item: AgyRuleItem | null, draft: AgyRuleDraft): void {
  const rule = draft.rule.trim();
  if (item !== null && item.rule !== rule) setVerdict(item.rule, null);
  setVerdict(rule, draft.verdict);
}
