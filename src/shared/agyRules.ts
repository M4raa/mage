import { renderForLog, type LocalizedText } from './i18n/localizedText';
import {
  EMPTY_ALWAYS_RULES,
  parseEditFolderRule,
  setRuleVerdict,
  validateAlwaysCommand,
  validateAlwaysRule,
  type AlwaysRules,
  type AlwaysVerdict,
} from './alwaysRules';

// Reglas de agy (el grupo «Gemini (agy)» de Ajustes › Hooks y permisos). Puro: lo usan el renderer (Ajustes › Hooks y permisos) y main (el adapter las
// aplica a cada peticion de permiso; «Siempre» guarda ahi la linea exacta, la regla MCP o la de edicion de la carpeta; y
// se escriben en el settings.json de la carpeta de cuenta). Medido en agy 1.5.25 con un turno: por ACP agy NO aplica las
// reglas de ese settings.json (una `command(<linea>)` exacta sigue preguntando), por eso las aplica Mage (agyAdapter.ts).
// Los comandos y las carpetas siguen el modelo comun con Codex (alwaysRules.ts); las reglas MCP son solo de agy.
//
// Medido en agy 1.2.14 sin ACP (`node spike/agy-spike.mjs --permissions`, `--profile` y `--mcp-rules`):
//   - `command(<línea>)` casa la línea EXACTA, redirecciones incluidas; no es un prefijo;
//   - `command(regex:<re>)` casa por expresión: la UI NO ofrece regex, así que un comando que empiece
//     por `regex:` se rechaza (escrito tal cual se leería como expresión);
//   - `deny` gana a `allow`; agy lee las reglas SOLO al lanzar (cambiarlas a mitad no afecta a la sesión);
//   - una tool MCP pide `mcp(<servidor>/<tool>)`; `mcp(<servidor>/*)` vale para todas las del servidor, y un
//     deny exacto gana a ese comodín.

// Un comando exacto (sin el envoltorio `command(…)`), una regla MCP ya en su forma de agy, `mcp(<servidor>/<tool>)`, o
// una de edicion de carpeta, `edit(<carpeta>)`. Comparten lista para que el aviso de denegado y el guardado no
// distingan: un comando nunca empieza por `mcp(` ni por `edit(` (se rechaza al validarlo).
export type AgyCommandRules = AlwaysRules;

export const EMPTY_AGY_COMMAND_RULES: AgyCommandRules = EMPTY_ALWAYS_RULES;

export type AgyCommandVerdict = AlwaysVerdict;

// Linea de comando valida para una regla, o el motivo por el que no lo es.
export function validateAgyCommand(input: string): { readonly ok: true; readonly command: string } | { readonly ok: false; readonly message: LocalizedText } {
  return validateAlwaysCommand(input);
}

const MCP_RULE_PREFIX = 'mcp(';
// Comodin de herramienta: todas las del servidor (medido). De servidor no se ofrece: no esta medido.
export const AGY_MCP_ANY_TOOL = '*';
// Servidor y herramienta sin `/`, parentesis ni espacios (romperian la regla).
const MCP_RULE = /^mcp\(([^\s/()]+)\/([^\s/()]+)\)$/;

export interface AgyMcpTool {
  readonly server: string;
  readonly tool: string; // nombre exacto o AGY_MCP_ANY_TOOL
}

// Servidor y herramienta de una regla MCP guardada (null = es un comando).
export function parseAgyMcpRule(rule: string): AgyMcpTool | null {
  const match = MCP_RULE.exec(rule);
  return match === null ? null : { server: match[1] ?? '', tool: match[2] ?? '' };
}

// La regla que guarda «Siempre» para una herramienta concreta, o null si su nombre no cabe en una regla (nunca el
// comodín: abriría paso a todo el servidor).
export function agyMcpRuleOf(call: AgyMcpTool): string | null {
  if (call.tool === AGY_MCP_ANY_TOOL) return null;
  const rule = `${MCP_RULE_PREFIX}${call.server}/${call.tool})`;
  return parseAgyMcpRule(rule) === null ? null : rule;
}

// Veredicto de las reglas MCP guardadas para una herramienta (`tool` exacta, nunca el comodín): la regla exacta o la de
// todo el servidor; cualquier denegada gana a cualquier permitida (como medía agy en 1.2.14). null = ninguna casa.
export function agyMcpRuleVerdict(rules: AgyCommandRules, call: AgyMcpTool): AgyCommandVerdict | null {
  const matches = (rule: string): boolean => {
    const parsed = parseAgyMcpRule(rule);
    return parsed !== null && parsed.server === call.server && (parsed.tool === call.tool || parsed.tool === AGY_MCP_ANY_TOOL);
  };
  if (rules.deny.some(matches)) return 'deny';
  return rules.allow.some(matches) ? 'allow' : null;
}

// Pone `input` (un comando exacto, una regla MCP o una de edicion de carpeta) en la lista del veredicto y lo quita de la
// otra (null = quitarlo de las dos).
export function setAgyCommandVerdict(rules: AgyCommandRules, input: string, verdict: AgyCommandVerdict | null): AgyCommandRules {
  const trimmed = input.trim();
  const checked = parseAgyMcpRule(trimmed) === null ? validateAlwaysRule(input) : ({ ok: true, rule: trimmed } as const);
  if (!checked.ok) throw new Error(`Comando de agy invalido ${JSON.stringify(input)}: ${renderForLog(checked.message)}`);
  return setRuleVerdict(rules, checked.rule, verdict);
}

// Reglas en el formato del settings.json de agy. Las de edicion de carpeta no van: agy lee sus reglas de ruta como
// prefijos (medido sin ACP), asi que la de `C:\repo` le valdria tambien para `C:\repo2`.
export function toAgyPermissionRules(rules: AgyCommandRules): AgyCommandRules {
  const forAgy = (rule: string): boolean => parseEditFolderRule(rule) === null;
  const wrap = (rule: string): string => (parseAgyMcpRule(rule) === null ? `command(${rule})` : rule);
  return { allow: rules.allow.filter(forAgy).map(wrap), deny: rules.deny.filter(forAgy).map(wrap) };
}
