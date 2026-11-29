import { join } from 'node:path';
import { EFFORT_LEVELS, PERMISSION_MODES, type CreateSessionParams } from '@shared/ipc';
import { localized, UserFacingError } from '@shared/i18n/localizedText';
import type { LaunchParams, SharedLaunchConfig } from './providerAdapter';
import { runsOnMageRuntime } from '@shared/providers';
import { MAX_TITLE_CHARS } from '@shared/sessionInput';

// Dependencias inyectables (FS/HOME) -> testable.
export interface DefaultsDeps {
  readonly homedir: string;
  readonly fileExists: (path: string) => boolean;
  readonly listHome: () => string[];
  // Resuelve lo comun (MCP de mcp-common.json y extensiones, settings-common.json) para ESTE proveedor y
  // cuenta; se llama en cada sesion nueva para leerlo fresco (nunca se cachea).
  readonly resolveShared: (provider: string, accountDir: string, sessionId: string) => SharedLaunchConfig;
  // ¿Puede autenticar esta cuenta de Claude? Login del CLI o, en una cuenta de API, clave en la boveda
  // (grupo E). Ausente = solo el login del CLI (`.credentials.json`).
  readonly hasClaudeLogin?: (accountDir: string) => boolean;
  // ¿Acepta el CLI de ese proveedor este modo de permiso? Los modos se leen del CLI (respuesta 18);
  // ausente = la lista fija de Mage.
  readonly isKnownPermissionMode?: (provider: string, mode: string) => boolean;
}

// Un CLAUDE_CONFIG_DIR es una cuenta valida si tiene credenciales OAuth.
const CREDENTIALS_FILE = '.credentials.json';
// Nombres de dir de config de Claude: .claude, .claude-<algo>, .claude<digitos>.
const CONFIG_DIR_PATTERN = /^\.claude(-.*|\d*)$/;

// Resuelve los parametros de lanzamiento validando en la frontera. Rellena cuenta/cwd por defecto
// cuando vienen vacios (los selectores explicitos llegan en M1.2). Nunca defaults silenciosos:
// si no hay cuenta con login, lanza Error con el valor recibido.
export function resolveLaunchParams(
  sessionId: string,
  params: CreateSessionParams,
  deps: DefaultsDeps,
  resume = false,
): LaunchParams {
  const model = params.model.trim();
  // Solo Codex arranca sin modelo (una delegada sin modelo conocido): su adapter lo omite y elige el app-server.
  if (model.length === 0 && params.provider !== 'codex') {
    throw new Error(`El modelo no puede estar vacio (proveedor ${params.provider}): ${JSON.stringify(params.model)}`);
  }

  // El runtime propio (P-032) no corre bajo ninguna cuenta de Claude: sin cuenta, no se busca una.
  const accountDir = params.accountDir.trim() || (runsOnMageRuntime(params.provider) ? '' : resolveDefaultAccountDir(deps));
  const isClaude = params.provider === 'claude';
  const hasLogin = deps.hasClaudeLogin ?? ((dir: string) => deps.fileExists(join(dir, CREDENTIALS_FILE)));
  if (isClaude && !hasLogin(accountDir)) {
    throw new UserFacingError(localized('errors.engine.accountNoLogin', { credentialsFile: CREDENTIALS_FILE, accountDir }));
  }

  const cwd = params.cwd.trim() || deps.homedir;
  const effort = resolveEffort(params.effort);
  const maxBudgetUsdCents = resolveBudgetCents(params.maxBudgetUsdCents);
  const permissionMode = resolvePermissionMode(params.provider, params.permissionMode, deps.isKnownPermissionMode);
  const title = resolveTitle(params.title);
  return {
    sessionId,
    accountDir,
    model,
    cwd,
    resume,
    shared: deps.resolveShared(params.provider, accountDir, sessionId),
    ...(params.projectInstructions === undefined ? {} : { projectInstructions: params.projectInstructions }),
    ...(effort === undefined ? {} : { effort }),
    ...(resolveUltracode(params.ultracode) ? { ultracode: true } : {}),
    ...(maxBudgetUsdCents === undefined ? {} : { maxBudgetUsdCents }),
    ...(permissionMode === undefined ? {} : { permissionMode }),
    ...(title === undefined ? {} : { title }),
  };
}

// Valida el nombre de arranque en la frontera: undefined -> sin `-n`; si viene, texto de UNA línea, no vacío y acotado
// (lanza con el valor recibido: nunca un argumento raro al hijo).
function resolveTitle(title: string | undefined): string | undefined {
  if (title === undefined) return undefined;
  const clean = typeof title === 'string' ? title.trim() : '';
  if (clean.length === 0 || clean.length > MAX_TITLE_CHARS || /[\r\n]/.test(clean)) {
    throw new Error(`Nombre de conversación inválido (una línea, 1-${MAX_TITLE_CHARS} caracteres): ${JSON.stringify(title)}`);
  }
  return clean;
}

// Valida el modo de permiso en la frontera (M2.6): undefined -> sin flag, y el CLI arranca en el modo
// que tenga configurado la cuenta (P-026 2.3: Mage lo adopta de su `initialize`). Cualquier valor DEBE
// ser un PERMISSION_MODES conocido (si no, lanza: nunca un flag invalido al hijo). `default` SI se
// pasa: si el usuario eligio Manual, el `defaultMode` de la cuenta no puede cambiarselo por detras.
function resolvePermissionMode(
  provider: string,
  mode: string | undefined,
  isKnown: ((provider: string, mode: string) => boolean) | undefined,
): string | undefined {
  if (mode === undefined || mode.length === 0) return undefined;
  const known = isKnown?.(provider, mode) ?? (PERMISSION_MODES as readonly string[]).includes(mode);
  if (!known) {
    throw new Error(`Modo de permiso invalido para ${provider}: ${JSON.stringify(mode)} (validos de Mage: ${PERMISSION_MODES.join(', ')})`);
  }
  return mode;
}

// Valida el tope de gasto en la frontera: undefined -> sin tope; si viene, debe ser un entero > 0
// (centavos). Un no-entero (float) o <= 0 lanza con el valor recibido — el dinero es entero por
// estandar y un tope de 0/negativo no tiene sentido.
function resolveBudgetCents(cents: number | undefined): number | undefined {
  if (cents === undefined) return undefined;
  if (!Number.isInteger(cents) || cents <= 0) {
    throw new Error(`Tope de presupuesto invalido (centavos enteros > 0): ${JSON.stringify(cents)}`);
  }
  return cents;
}

// Valida el nivel de esfuerzo en la frontera: undefined/'' -> sin effort (default CLI); cualquier otro
// valor DEBE ser un EFFORT_LEVELS conocido (si no, lanza con el valor recibido: nunca un flag invalido
// al hijo, que abortaria la sesion).
function resolveEffort(effort: string | undefined): string | undefined {
  if (effort === undefined || effort.length === 0) return undefined;
  if (!(EFFORT_LEVELS as readonly string[]).includes(effort)) {
    throw new Error(`Nivel de effort invalido: ${JSON.stringify(effort)} (validos: ${EFFORT_LEVELS.join(', ')})`);
  }
  return effort;
}

// Valida `ultracode` en la frontera: undefined -> apagado; si viene, DEBE ser booleano (lanza con el valor recibido).
function resolveUltracode(ultracode: boolean | undefined): boolean {
  if (ultracode === undefined) return false;
  if (typeof ultracode !== 'boolean') throw new Error(`ultracode debe ser booleano: ${JSON.stringify(ultracode)}`);
  return ultracode;
}

// Cuenta por defecto: ~/.claude si tiene login; si no, la primera cuenta con login descubierta.
function resolveDefaultAccountDir(deps: DefaultsDeps): string {
  const main = join(deps.homedir, '.claude');
  if (deps.fileExists(join(main, CREDENTIALS_FILE))) return main;

  for (const name of deps.listHome()) {
    if (!CONFIG_DIR_PATTERN.test(name)) continue;
    const dir = join(deps.homedir, name);
    if (deps.fileExists(join(dir, CREDENTIALS_FILE))) return dir;
  }
  throw new UserFacingError(localized('errors.engine.noClaudeAccount', { homeDir: deps.homedir }));
}
