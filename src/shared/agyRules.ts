import { localized, renderForLog, type LocalizedText } from './i18n/localizedText';

// Reglas de comandos de agy (los «Comandos de agy»). Puro: lo usan el renderer (Ajustes › Permisos) y main (el adapter las
// aplica a cada peticion de permiso; «Siempre» guarda ahi la linea exacta; y se escriben en el settings.json de la carpeta
// de cuenta). Medido en agy 1.5.25 con un turno: por ACP agy NO aplica las reglas de ese settings.json (una
// `command(<linea>)` exacta sigue preguntando), por eso las aplica Mage (agyAdapter.ts).
//
// Medido en agy 1.2.14 sin ACP (`node spike/agy-spike.mjs --permissions`, `--profile` y `--mcp-rules`):
//   - `command(<línea>)` casa la línea EXACTA, redirecciones incluidas; no es un prefijo;
//   - `command(regex:<re>)` casa por expresión: la UI NO ofrece regex, así que un comando que empiece
//     por `regex:` se rechaza (escrito tal cual se leería como expresión);
//   - `deny` gana a `allow`; agy lee las reglas SOLO al lanzar (cambiarlas a mitad no afecta a la sesión);
//   - una tool MCP pide `mcp(<servidor>/<tool>)`; `mcp(<servidor>/*)` vale para todas las del servidor, y un
//     deny exacto gana a ese comodín.

// Un comando exacto (sin el envoltorio `command(…)`) o una regla MCP ya en su forma de agy,
// `mcp(<servidor>/<tool>)`. Comparten lista para que el aviso de denegado y el guardado no distingan: un
// comando nunca empieza por `mcp(` (se rechaza al validarlo).
export interface AgyCommandRules {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

export const EMPTY_AGY_COMMAND_RULES: AgyCommandRules = { allow: [], deny: [] };

export type AgyCommandVerdict = 'allow' | 'deny';

const REGEX_RULE_PREFIX = 'regex:';

// Linea de comando valida para una regla, o el motivo por el que no lo es.
export function validateAgyCommand(input: string): { readonly ok: true; readonly command: string } | { readonly ok: false; readonly message: LocalizedText } {
  const command = input.trim();
  if (command.length === 0) return { ok: false, message: localized('settings.agy.commandEmpty') };
  if (/[\r\n]/.test(command)) return { ok: false, message: localized('settings.agy.commandMultiline') };
  if (command.startsWith(REGEX_RULE_PREFIX)) {
    return { ok: false, message: localized('settings.agy.commandRegexPrefix', { prefix: REGEX_RULE_PREFIX }) };
  }
  if (command.startsWith(MCP_RULE_PREFIX)) return { ok: false, message: localized('settings.agy.commandIsMcpRule') };
  return { ok: true, command };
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

// Pone `command` (un comando exacto o una regla MCP) en la lista del veredicto y lo quita de la otra
// (null = quitarlo de las dos).
export function setAgyCommandVerdict(rules: AgyCommandRules, input: string, verdict: AgyCommandVerdict | null): AgyCommandRules {
  const trimmed = input.trim();
  const checked = parseAgyMcpRule(trimmed) === null ? validateAgyCommand(input) : ({ ok: true, command: trimmed } as const);
  if (!checked.ok) throw new Error(`Comando de agy invalido ${JSON.stringify(input)}: ${renderForLog(checked.message)}`);
  const { command } = checked;
  const allow = rules.allow.filter((entry) => entry !== command);
  const deny = rules.deny.filter((entry) => entry !== command);
  if (verdict === 'allow') return { allow: [...allow, command], deny };
  if (verdict === 'deny') return { allow, deny: [...deny, command] };
  return { allow, deny };
}

// Reglas en el formato del settings.json de agy.
export function toAgyPermissionRules(rules: AgyCommandRules): AgyCommandRules {
  const wrap = (rule: string): string => (parseAgyMcpRule(rule) === null ? `command(${rule})` : rule);
  return { allow: rules.allow.map(wrap), deny: rules.deny.map(wrap) };
}
