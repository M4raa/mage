import { CODEX_PROVIDER_ID } from '@shared/providers';
import { rulesOfAccount, validateAlwaysRule, type AlwaysRulesByAccount } from '@shared/alwaysRules';
import type { LocalizedText } from '@shared/i18n/localizedText';
import type { AgyCommandVerdict } from '@shared/agyRules';
import { agyRuleItems, savedAgyRule, type AgyRuleItem } from './agyRulesModel';

// Las reglas de «Siempre» de Codex en Ajustes › Hooks y permisos, una lista por cuenta. Las filas son las mismas que las de agy
// (modelo común, alwaysRules.ts): comandos exactos y carpetas de edición; Codex no tiene reglas MCP.

export interface CodexRuleGroup {
  readonly accountDir: string;
  readonly label: string;
  readonly items: readonly AgyRuleItem[];
}

export interface CodexRuleAccount {
  readonly id: string;
  readonly alias: string;
  readonly providerId: string;
}

// Cada cuenta de Codex, en su orden y aunque no tenga reglas (para poder añadirlas); después, las reglas de carpetas de
// cuenta que ya no están entre las cuentas, con la carpeta como nombre (se pueden ver y quitar).
export function codexRuleGroups(byAccount: AlwaysRulesByAccount, accounts: readonly CodexRuleAccount[]): readonly CodexRuleGroup[] {
  const codex = accounts.filter((account) => account.providerId === CODEX_PROVIDER_ID);
  const known = new Set(codex.map((account) => account.id));
  const orphans = Object.keys(byAccount).filter((accountDir) => !known.has(accountDir)).sort((a, b) => a.localeCompare(b));
  const groupOf = (accountDir: string, label: string): CodexRuleGroup => ({ accountDir, label, items: agyRuleItems(rulesOfAccount(byAccount, accountDir)) });
  return [...codex.map((account) => groupOf(account.id, account.alias)), ...orphans.map((accountDir) => groupOf(accountDir, accountDir))];
}

export interface CodexRuleItem extends AgyRuleItem {
  readonly accountDir: string;
  readonly accountLabel: string;
}

export interface CodexRuleDraft {
  readonly accountDir: string;
  readonly rule: string;
  readonly verdict: AgyCommandVerdict;
}

export type SetCodexVerdict = (accountDir: string, rule: string, verdict: AgyCommandVerdict | null) => void;

// Una fila por regla, con su cuenta; el id lleva la cuenta (la misma regla puede estar en dos).
export function codexRuleItems(groups: readonly CodexRuleGroup[]): readonly CodexRuleItem[] {
  return groups.flatMap((group) => group.items.map((item) => ({ ...item, id: codexRuleId(group.accountDir, item.verdict, item.rule), accountDir: group.accountDir, accountLabel: group.label })));
}

function codexRuleId(accountDir: string, verdict: AgyCommandVerdict, rule: string): string {
  return `${accountDir}|${verdict}:${rule}`;
}

// Guarda un alta o una edición (la regla, normalizada) y devuelve el id de la fila. Si cambia la regla o la cuenta, la
// vieja se quita de la suya.
export function saveCodexRule(setVerdict: SetCodexVerdict, item: CodexRuleItem | null, draft: CodexRuleDraft): string {
  const rule = savedAgyRule(draft.rule);
  if (item !== null && (item.rule !== rule || item.accountDir !== draft.accountDir)) setVerdict(item.accountDir, item.rule, null);
  setVerdict(draft.accountDir, rule, draft.verdict);
  return codexRuleId(draft.accountDir, draft.verdict, rule);
}

// Por qué no se puede guardar (null si vale): un comando exacto o una carpeta de edición.
export function codexRuleDraftIssue(rule: string): LocalizedText | null {
  const checked = validateAlwaysRule(rule);
  return checked.ok ? null : checked.message;
}
