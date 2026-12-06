import { localized, type LocalizedText } from './i18n/localizedText';

// Reglas de «Siempre» que aplica MAGE en el adapter de los CLI que no lo tienen (Codex y agy): Codex app-server solo
// ofrece «esta vez» y «esta sesión», y agy por ACP no aplica las reglas de su settings.json. Puro: lo usan main (el
// adapter decide cada petición) y el renderer (Ajustes › Hooks y permisos valida y pinta las reglas). Dos formas:
//   - un comando: la LÍNEA EXACTA, sin prefijos ni comodines. Un comando con `;`, `&&`, `|`, comillas o saltos de línea
//     solo casa consigo mismo;
//   - `edit(<carpeta absoluta>)`: editar ficheros dentro de esa carpeta. Casa solo si TODAS las rutas de la petición
//     están dentro. Una ruta con `..` no casa nunca (se decidiría antes de resolver enlaces y podría salir de la carpeta);
//     los enlaces los resuelve main antes de preguntar aquí.
// Las mayúsculas solo se ignoran en Windows; en POSIX la barra invertida es parte del nombre, no un separador.

export interface AlwaysRules {
  readonly allow: readonly string[];
  readonly deny: readonly string[];
}

export const EMPTY_ALWAYS_RULES: AlwaysRules = { allow: [], deny: [] };

export type AlwaysVerdict = 'allow' | 'deny';

export type PathPlatform = 'win32' | 'posix';

export type AlwaysRequest =
  | { readonly kind: 'command'; readonly command: string }
  | { readonly kind: 'edit'; readonly paths: readonly string[] };

export type AlwaysRuleCheck = { readonly ok: true; readonly rule: string } | { readonly ok: false; readonly message: LocalizedText };

const REGEX_RULE_PREFIX = 'regex:';
// Las otras formas de regla empiezan así: un comando no puede, para que una regla se lea de una sola manera.
const MCP_RULE_PREFIX = 'mcp(';
const EDIT_RULE_PREFIX = 'edit(';
const EDIT_RULE = /^edit\((.+)\)$/;

// Línea de comando válida para una regla, o el motivo por el que no lo es. `regex:` se rechaza porque agy la leería
// como expresión en su settings.json.
export function validateAlwaysCommand(input: string): { readonly ok: true; readonly command: string } | { readonly ok: false; readonly message: LocalizedText } {
  const command = typeof input === 'string' ? input.trim() : '';
  if (command.length === 0) return { ok: false, message: localized('settings.agy.commandEmpty') };
  if (/[\r\n]/.test(command)) return { ok: false, message: localized('settings.agy.commandMultiline') };
  if (command.startsWith(REGEX_RULE_PREFIX)) {
    return { ok: false, message: localized('settings.agy.commandRegexPrefix', { prefix: REGEX_RULE_PREFIX }) };
  }
  if (command.startsWith(MCP_RULE_PREFIX)) return { ok: false, message: localized('settings.agy.commandIsMcpRule') };
  if (command.startsWith(EDIT_RULE_PREFIX)) return { ok: false, message: localized('settings.alwaysRules.commandIsEditRule') };
  return { ok: true, command };
}

// Una regla escrita a mano (Ajustes): de carpeta, ya normalizada, o un comando exacto.
export function validateAlwaysRule(input: string): AlwaysRuleCheck {
  const trimmed = typeof input === 'string' ? input.trim() : '';
  if (trimmed.startsWith(EDIT_RULE_PREFIX)) {
    const folder = parseEditFolderRule(trimmed);
    const rule = folder === null ? null : editFolderRuleOf(folder);
    return rule === null ? { ok: false, message: localized('settings.alwaysRules.editFolderInvalid') } : { ok: true, rule };
  }
  const checked = validateAlwaysCommand(input);
  return checked.ok ? { ok: true, rule: checked.command } : checked;
}

// La regla que guarda «Siempre» para esa línea, o null si no cabe tal cual (vacía, con espacios en los extremos —se
// guardaría otra—, de varias líneas o con la forma de otra regla).
export function commandRuleOf(command: string): string | null {
  const checked = validateAlwaysCommand(command);
  return checked.ok && checked.command === command ? command : null;
}

// La regla de edición de esa carpeta (absoluta en cualquiera de los dos sistemas), o null si no vale.
export function editFolderRuleOf(folder: string): string | null {
  const normalized = normalizeRulePath(folder, platformOfPath(folder));
  return normalized === null ? null : `${EDIT_RULE_PREFIX}${normalized})`;
}

// La carpeta de una regla de edición, o null si no lo es (o su carpeta no es absoluta o lleva `..`).
export function parseEditFolderRule(rule: string): string | null {
  const match = typeof rule === 'string' ? EDIT_RULE.exec(rule) : null;
  const folder = match?.[1];
  if (folder === undefined) return null;
  return normalizeRulePath(folder, platformOfPath(folder)) === null ? null : folder;
}

// Una ruta de Windows empieza por unidad o por `\\`; cualquier otra se lee como de POSIX.
function platformOfPath(path: string): PathPlatform {
  return typeof path === 'string' && (WIN_DRIVE.test(path) || WIN_UNC.test(path)) ? 'win32' : 'posix';
}

const WIN_DRIVE = /^[A-Za-z]:[\\/]/;
const WIN_UNC = /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/;

interface SplitPath {
  readonly root: string; // `C:\`, `\\srv\share\` o `/`
  readonly rest: string;
}

function splitAbsolute(path: string, platform: PathPlatform): SplitPath | null {
  if (platform === 'posix') return path.startsWith('/') ? { root: '/', rest: path } : null;
  const drive = /^([A-Za-z]):[\\/]/.exec(path);
  if (drive !== null) return { root: `${drive[1]}:\\`, rest: path.slice(2) };
  const unc = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(path);
  return unc === null ? null : { root: `\\\\${unc[1]}\\${unc[2]}\\`, rest: path.slice(unc[0].length) };
}

// Forma canónica de una ruta absoluta (separador del sistema, sin `.` ni dobles ni barra final), o null si no es
// absoluta ni hay base para ella, o si lleva `..`. Una relativa cuelga de `base`.
export function normalizeRulePath(path: string, platform: PathPlatform, base?: string): string | null {
  if (typeof path !== 'string' || path.length === 0) return null;
  const separator = platform === 'win32' ? '\\' : '/';
  const absolute = splitAbsolute(path, platform);
  if (absolute === null && (base === undefined || isRootRelative(path, platform))) return null;
  const split = absolute ?? splitAbsolute(`${base}${separator}${path}`, platform);
  if (split === null) return null;
  const parts = split.rest.split(platform === 'win32' ? /[\\/]+/ : /\/+/).filter((part) => part.length > 0 && part !== '.');
  if (parts.includes('..')) return null;
  return `${split.root}${parts.join(separator)}`;
}

// En Windows, `\a` (raíz de la unidad actual) y `C:a` (relativa a la unidad) no cuelgan de la base.
function isRootRelative(path: string, platform: PathPlatform): boolean {
  return platform === 'win32' && (/^[\\/]/.test(path) || /^[A-Za-z]:/.test(path));
}

// ¿Está `path` en `folder` o dentro? Las dos se normalizan; una que no se pueda normalizar no está dentro.
export function isWithinFolder(folder: string, path: string, platform: PathPlatform): boolean {
  const root = normalizeRulePath(folder, platform);
  const target = normalizeRulePath(path, platform);
  if (root === null || target === null) return false;
  const key = (value: string): string => (platform === 'win32' ? value.toLowerCase() : value);
  const separator = platform === 'win32' ? '\\' : '/';
  const prefix = root.endsWith(separator) ? key(root) : `${key(root)}${separator}`;
  return key(target) === key(root) || key(target).startsWith(prefix);
}

export function alwaysRuleMatches(rule: string, request: AlwaysRequest, platform: PathPlatform): boolean {
  const folder = parseEditFolderRule(rule);
  if (request.kind === 'command') return folder === null && rule === request.command;
  return folder !== null && request.paths.length > 0 && request.paths.every((path) => isWithinFolder(folder, path, platform));
}

// Lo que dicen las reglas guardadas de esa petición: cualquier denegada gana a cualquier permitida. null = ninguna casa.
export function alwaysRuleVerdict(rules: AlwaysRules, request: AlwaysRequest, platform: PathPlatform): AlwaysVerdict | null {
  const matches = (rule: string): boolean => alwaysRuleMatches(rule, request, platform);
  if (rules.deny.some(matches)) return 'deny';
  return rules.allow.some(matches) ? 'allow' : null;
}

// Reglas de Codex por cuenta (clave: la carpeta de la cuenta, la que lleva la pestaña).
export type AlwaysRulesByAccount = Readonly<Record<string, AlwaysRules>>;

export function rulesOfAccount(byAccount: AlwaysRulesByAccount, account: string): AlwaysRules {
  return Object.hasOwn(byAccount, account) ? (byAccount[account] ?? EMPTY_ALWAYS_RULES) : EMPTY_ALWAYS_RULES;
}

// Pone una regla (comando o carpeta; se valida y se normaliza) en la lista del veredicto de esa cuenta. Una cuenta sin
// reglas sale del mapa. Lanza con el valor si la regla o la cuenta no valen.
export function setAccountRuleVerdict(byAccount: AlwaysRulesByAccount, account: string, input: string, verdict: AlwaysVerdict | null): AlwaysRulesByAccount {
  if (typeof account !== 'string' || account.length === 0) throw new Error(`Regla de Siempre sin cuenta: ${JSON.stringify(account)}`);
  const checked = validateAlwaysRule(input);
  if (!checked.ok) throw new Error(`Regla de Siempre invalida ${JSON.stringify(input)}: ${checked.message.key}`);
  const next = setRuleVerdict(rulesOfAccount(byAccount, account), checked.rule, verdict);
  const { [account]: _previous, ...others } = byAccount;
  return next.allow.length === 0 && next.deny.length === 0 ? others : { ...others, [account]: next };
}

// Quita las reglas de las cuentas que cumplan `isAccount` (al borrar una cuenta). Sin ninguna, devuelve el mismo objeto.
export function withoutAccountRules(byAccount: AlwaysRulesByAccount, isAccount: (account: string) => boolean): AlwaysRulesByAccount {
  const kept = Object.entries(byAccount).filter(([account]) => !isAccount(account));
  return kept.length === Object.keys(byAccount).length ? byAccount : Object.fromEntries(kept);
}

// Pone `rule` (ya validada) en la lista del veredicto y la quita de la otra (null = de las dos).
export function setRuleVerdict(rules: AlwaysRules, rule: string, verdict: AlwaysVerdict | null): AlwaysRules {
  const allow = rules.allow.filter((entry) => entry !== rule);
  const deny = rules.deny.filter((entry) => entry !== rule);
  if (verdict === 'allow') return { allow: [...allow, rule], deny };
  if (verdict === 'deny') return { allow, deny: [...deny, rule] };
  return { allow, deny };
}
